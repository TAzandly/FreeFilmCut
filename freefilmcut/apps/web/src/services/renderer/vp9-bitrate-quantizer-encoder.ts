import {
	CustomVideoEncoder,
	EncodedPacket,
	registerEncoder,
	type VideoCodec,
	type VideoSample,
} from "mediabunny";
import { EXPORT_CLARITY_BITRATE_BPS } from "./export-encode-config";

/** VP9 QP range. */
const QP_MIN = 0;
const QP_MAX = 63;

/**
 * Rough starting QP from target bits-per-pixel. Lower QP → more bits.
 * Tuned so 4K ~75 Mbps starts near QP 12–18 rather than Chrome CBR's soft floor.
 */
export function estimateInitialVp9Quantizer({
	bitrate,
	width,
	height,
	fps,
}: {
	bitrate: number;
	width: number;
	height: number;
	fps: number;
}): number {
	const pixels = Math.max(1, width * height);
	const bpp = bitrate / (pixels * Math.max(1, fps));
	// Empirical ladder for 4K/1080p CapCut-like targets under Chrome libvpx.
	if (bpp >= 0.12) return 8;
	if (bpp >= 0.08) return 12;
	if (bpp >= 0.05) return 16;
	if (bpp >= 0.03) return 22;
	if (bpp >= 0.02) return 28;
	return 36;
}

export function adjustVp9Quantizer({
	qp,
	actualBps,
	targetBps,
}: {
	qp: number;
	actualBps: number;
	targetBps: number;
}): number {
	if (targetBps <= 0) return qp;
	const ratio = actualBps / targetBps;
	let next = qp;
	if (ratio < 0.7) next -= 4;
	else if (ratio < 0.85) next -= 2;
	else if (ratio < 0.95) next -= 1;
	else if (ratio > 1.4) next += 4;
	else if (ratio > 1.2) next += 2;
	else if (ratio > 1.08) next += 1;
	return Math.min(QP_MAX, Math.max(QP_MIN, next));
}

type QuantizerEncodeOptions = VideoEncoderEncodeOptions & {
	vp9?: { quantizer?: number };
};

/**
 * Chrome's built-in VP9 CBR path uses VPX_DL_REALTIME and often undershoots high
 * CapCut-like bitrates (~12 Mbps vs ~75 Mbps). This encoder uses WebCodecs
 * `bitrateMode: "quantizer"` and a feedback loop so average bitrate tracks the
 * requested target.
 */
export class Vp9BitrateQuantizerEncoder extends CustomVideoEncoder {
	static supports(codec: VideoCodec, config: VideoEncoderConfig): boolean {
		if (codec !== "vp9") return false;
		if (typeof config.bitrate !== "number") return false;
		if (config.bitrate < EXPORT_CLARITY_BITRATE_BPS) return false;
		return config.hardwareAcceleration === "prefer-software";
	}

	private encoder: VideoEncoder | null = null;
	private qp = 16;
	private targetBps = 0;
	private fps = 30;
	private windowBits = 0;
	private windowFrames = 0;
	private closed = false;

	async init(): Promise<void> {
		if (typeof VideoEncoder === "undefined") {
			throw new Error("VideoEncoder is not supported by this browser.");
		}

		this.targetBps =
			typeof this.config.bitrate === "number" ? this.config.bitrate : 0;
		this.fps =
			typeof this.config.framerate === "number" && this.config.framerate > 0
				? this.config.framerate
				: 30;
		this.qp = estimateInitialVp9Quantizer({
			bitrate: this.targetBps,
			width: this.config.width,
			height: this.config.height,
			fps: this.fps,
		});

		const quantConfig = {
			codec: this.config.codec,
			width: this.config.width,
			height: this.config.height,
			framerate: this.fps,
			latencyMode: "quality" as const,
			hardwareAcceleration: "prefer-software" as const,
			bitrateMode: "quantizer" as VideoEncoderConfig["bitrateMode"],
		};

		const support = await VideoEncoder.isConfigSupported(quantConfig);
		if (!support.supported) {
			throw new Error(
				"VP9 quantizer bitrate mode is not supported; cannot honor export bitrate.",
			);
		}

		this.encoder = new VideoEncoder({
			output: (chunk, meta) => {
				this.observeEncodedBits(chunk.byteLength * 8);
				this.onPacket(EncodedPacket.fromEncodedChunk(chunk), meta);
			},
			error: (error) => {
				console.error("[export vp9 quantizer]", error);
			},
		});
		this.encoder.configure(quantConfig);

		console.info("[export vp9 quantizer init]", {
			targetBps: this.targetBps,
			fps: this.fps,
			initialQp: this.qp,
			codec: this.config.codec,
			width: this.config.width,
			height: this.config.height,
		});
	}

	async encode(
		videoSample: VideoSample,
		options: VideoEncoderEncodeOptions,
	): Promise<void> {
		if (!this.encoder || this.closed) {
			throw new Error("VP9 quantizer encoder is not initialized.");
		}

		const frame = videoSample.toVideoFrame();
		const encodeOptions: QuantizerEncodeOptions = {
			keyFrame: options.keyFrame,
			vp9: { quantizer: this.qp },
		};
		try {
			this.encoder.encode(frame, encodeOptions);
		} finally {
			frame.close();
		}

		if (this.encoder.encodeQueueSize >= 4) {
			await new Promise<void>((resolve) => {
				this.encoder?.addEventListener("dequeue", () => resolve(), {
					once: true,
				});
			});
		}
	}

	async flush(): Promise<void> {
		await this.encoder?.flush();
	}

	async close(): Promise<void> {
		this.closed = true;
		try {
			this.encoder?.close();
		} catch {
			// Encoder may already be closed after error.
		}
		this.encoder = null;
	}

	private observeEncodedBits(bits: number): void {
		this.windowBits += bits;
		this.windowFrames += 1;
		// Wait for a short window so keyframes don't yank QP every frame.
		if (this.windowFrames < 12) return;

		const actualBps = this.windowBits / (this.windowFrames / this.fps);
		const prevQp = this.qp;
		this.qp = adjustVp9Quantizer({
			qp: this.qp,
			actualBps,
			targetBps: this.targetBps,
		});

		if (this.qp !== prevQp && this.windowFrames % 30 === 0) {
			console.info("[export vp9 quantizer adjust]", {
				qp: this.qp,
				actualBps: Math.round(actualBps),
				targetBps: this.targetBps,
			});
		}

		if (this.windowFrames >= 45) {
			this.windowBits = 0;
			this.windowFrames = 0;
		}
	}
}

let registered = false;

/** Idempotent — safe to call from the exporter module. */
export function ensureVp9BitrateQuantizerEncoderRegistered(): void {
	if (registered) return;
	registerEncoder(Vp9BitrateQuantizerEncoder);
	registered = true;
}
