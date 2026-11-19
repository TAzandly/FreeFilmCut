import EventEmitter from "eventemitter3";

import {
	Output,
	Mp4OutputFormat,
	WebMOutputFormat,
	BufferTarget,
	CanvasSource,
	AudioBufferSource,
	QUALITY_LOW,
	QUALITY_MEDIUM,
	QUALITY_HIGH,
	QUALITY_VERY_HIGH,
} from "mediabunny";
import type { FrameRate } from "opencut-wasm";
import { mediaTimeToSeconds } from "opencut-wasm";
import { TICKS_PER_SECOND } from "@/wasm";
import { frameRateToFloat } from "@/fps/utils";
import type { RootNode } from "./nodes/root-node";
import type { ExportFormat, ExportQuality } from "@/export";
import { CanvasRenderer } from "./canvas-renderer";
import { threeCompositor } from "./compositor/three-compositor";
import {
	ExportProfiler,
	dumpExportPerfSummary,
} from "@/diagnostics/export-perf";
import { shouldEmitExportProgress } from "./export-progress";
import {
	buildPreferredExportVideoConfig,
	buildSoftwareExportVideoConfig,
} from "./export-encode-config";

/**
 * First video `add` failed before any frame was accepted. Caller retries once
 * with {@link buildSoftwareExportVideoConfig}.
 */
const SOFTWARE_ENCODE_FALLBACK = Symbol("software-encode-fallback");

type InflightEncode = {
	/** Settles when `add` settles. Does not reject. */
	done: Promise<void>;
	/** Rejection from `add`, if it failed. */
	failure: () => unknown;
};

/**
 * Attach a handler immediately so an encode rejection during the overlapped
 * render is not an unhandled rejection. Callers inspect `failure()` after `done`.
 */
function trackEncode(pending: Promise<void>): InflightEncode {
	let captured: unknown;
	let failed = false;
	const done = pending.then(
		() => undefined,
		(error: unknown) => {
			failed = true;
			captured = error;
		},
	);
	return {
		done,
		failure: () =>
			failed
				? (captured ?? new Error("Failed to encode video frame"))
				: undefined,
	};
}

function asExportError(error: unknown): Error {
	if (error instanceof Error) return error;
	if (typeof error === "string" && error.length > 0) return new Error(error);
	return new Error("Failed to export video");
}

async function cancelOutputQuietly(output: Output): Promise<void> {
	try {
		await output.cancel();
	} catch {
		// Best-effort release when the output is already canceled or finalized.
	}
}

type ExportParams = {
	/** Project / logical canvas size (element layout space). */
	width: number;
	height: number;
	/**
	 * Output buffer scale relative to logical size.
	 * Export resolution presets set this to exportWidth / projectWidth.
	 */
	contentScale?: number;
	fps: FrameRate;
	format: ExportFormat;
	quality: ExportQuality;
	shouldIncludeAudio?: boolean;
	audioBuffer?: AudioBuffer;
};

const qualityMap = {
	low: QUALITY_LOW,
	medium: QUALITY_MEDIUM,
	high: QUALITY_HIGH,
	very_high: QUALITY_VERY_HIGH,
};

export type SceneExporterEvents = {
	progress: [progress: number];
	complete: [buffer: ArrayBuffer];
	error: [error: Error];
	cancelled: [];
};

export class SceneExporter extends EventEmitter<SceneExporterEvents> {
	private renderer: CanvasRenderer;
	private format: ExportFormat;
	private quality: ExportQuality;
	private shouldIncludeAudio: boolean;
	private audioBuffer?: AudioBuffer;

	private isCancelled = false;

	constructor({
		width,
		height,
		contentScale,
		fps,
		format,
		quality,
		shouldIncludeAudio,
		audioBuffer,
	}: ExportParams) {
		super();
		this.renderer = new CanvasRenderer({
			width,
			height,
			fps,
			contentScale: contentScale ?? 1,
		});

		this.format = format;
		this.quality = quality;
		this.shouldIncludeAudio = shouldIncludeAudio ?? false;
		this.audioBuffer = audioBuffer;
	}

	cancel(): void {
		this.isCancelled = true;
	}

	async export({
		rootNode,
	}: {
		rootNode: RootNode;
	}): Promise<ArrayBuffer | null> {
		// Lock shared threeCompositor to project size so preview quality cannot
		// resize the CanvasSource canvas mid-encode (1080→540).
		threeCompositor.setExportSizeLock({
			width: this.renderer.width,
			height: this.renderer.height,
		});
		try {
			return await this.exportLocked({ rootNode });
		} finally {
			threeCompositor.setExportSizeLock(null);
		}
	}

	private async exportLocked({
		rootNode,
	}: {
		rootNode: RootNode;
	}): Promise<ArrayBuffer | null> {
		const fps = this.renderer.fps;
		const fpsFloat = frameRateToFloat(fps);
		const ticksPerFrame = Math.round(
			(TICKS_PER_SECOND * fps.denominator) / fps.numerator,
		);
		const frameCount = Math.floor(rootNode.duration / ticksPerFrame);
		const attempt = {
			rootNode,
			fpsFloat,
			ticksPerFrame,
			frameCount,
		};

		// One software retry when the preferred encoder rejects the first add
		// before any frame is accepted. Later failures are not retried.
		const preferred = await this.exportAttempt({
			...attempt,
			hardwareEncode: true,
		});
		if (preferred !== SOFTWARE_ENCODE_FALLBACK) return preferred;

		const software = await this.exportAttempt({
			...attempt,
			hardwareEncode: false,
		});
		return software === SOFTWARE_ENCODE_FALLBACK ? null : software;
	}

	private async exportAttempt({
		rootNode,
		fpsFloat,
		ticksPerFrame,
		frameCount,
		hardwareEncode,
	}: {
		rootNode: RootNode;
		fpsFloat: number;
		ticksPerFrame: number;
		frameCount: number;
		hardwareEncode: boolean;
	}): Promise<ArrayBuffer | null | typeof SOFTWARE_ENCODE_FALLBACK> {
		const outputFormat =
			this.format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat();

		const output = new Output({
			format: outputFormat,
			target: new BufferTarget(),
		});

		const videoCodec = this.format === "webm" ? "vp9" : "avc";
		const videoBitrate = qualityMap[this.quality];
		const profiler = new ExportProfiler({ hardwareEncode });
		profiler.beginExport();

		const videoConfig = hardwareEncode
			? buildPreferredExportVideoConfig({
					codec: videoCodec,
					bitrate: videoBitrate,
					fpsFloat,
				})
			: buildSoftwareExportVideoConfig({
					codec: videoCodec,
					bitrate: videoBitrate,
					fpsFloat,
				});

		const videoSource = new CanvasSource(
			this.renderer.getOutputCanvas(),
			videoConfig,
		);

		let lastEmitMs = 0;
		let lastEmitRatio = -1;
		// Frames whose add() promise resolved. Stays 0 until the first success,
		// which is what gates the single software retry.
		let acceptedFrames = 0;

		output.addVideoTrack(videoSource, { frameRate: fpsFloat });

		let audioSource: AudioBufferSource | null = null;
		if (this.shouldIncludeAudio && this.audioBuffer) {
			let audioCodec: "aac" | "opus" = this.format === "webm" ? "opus" : "aac";

			if (audioCodec === "aac" && typeof AudioEncoder !== "undefined") {
				const { supported } = await AudioEncoder.isConfigSupported({
					codec: "mp4a.40.2",
					sampleRate: this.audioBuffer.sampleRate,
					numberOfChannels: this.audioBuffer.numberOfChannels,
					bitrate: 192000,
				});
				if (!supported) audioCodec = "opus";
			}

			audioSource = new AudioBufferSource({
				codec: audioCodec,
				bitrate: qualityMap[this.quality],
			});
			output.addAudioTrack(audioSource);
		}

		try {
			await output.start();
		} catch (error) {
			await cancelOutputQuietly(output);
			dumpExportPerfSummary(
				profiler.endExport({ frameCount: 0, cancelled: this.isCancelled }),
			);
			throw error;
		}

		if (audioSource && this.audioBuffer) {
			try {
				await audioSource.add(this.audioBuffer);
				audioSource.close();
			} catch (error) {
				await cancelOutputQuietly(output);
				dumpExportPerfSummary(
					profiler.endExport({ frameCount: 0, cancelled: this.isCancelled }),
				);
				throw error;
			}
		}

		const failEncode = async ({
			error,
			reportedFrames,
			extra,
		}: {
			error: unknown;
			reportedFrames: number;
			extra: InflightEncode | null;
		}): Promise<ArrayBuffer | null | typeof SOFTWARE_ENCODE_FALLBACK> => {
			if (extra) await extra.done;
			if (this.isCancelled) {
				await cancelOutputQuietly(output);
				dumpExportPerfSummary(
					profiler.endExport({ frameCount: reportedFrames, cancelled: true }),
				);
				this.emit("cancelled");
				return null;
			}
			await cancelOutputQuietly(output);
			// Config/encode errors surface on the first add (often after await of
			// isConfigSupported). Retry only before any add has resolved.
			if (hardwareEncode && acceptedFrames === 0) {
				dumpExportPerfSummary(
					profiler.endExport({
						frameCount: reportedFrames,
						cancelled: false,
					}),
				);
				return SOFTWARE_ENCODE_FALLBACK;
			}
			dumpExportPerfSummary(
				profiler.endExport({ frameCount: reportedFrames, cancelled: false }),
			);
			this.emit("error", asExportError(error));
			return null;
		};

		// Depth-1 pipeline. CanvasSource.add snapshots the canvas synchronously:
		// mediabunny CanvasSource.add (media-source.ts) constructs a VideoSample
		// from the canvas, and VideoSample (sample.ts) runs `new VideoFrame(canvas)`
		// before VideoEncoderWrapper.add awaits encoder setup or backpressure.
		// The next render may therefore overlap the in-flight encode. No canvas copy.
		let inflight: InflightEncode | null = null;

		for (let i = 0; i < frameCount; i++) {
			if (this.isCancelled) {
				if (inflight) await inflight.done;
				await cancelOutputQuietly(output);
				dumpExportPerfSummary(
					profiler.endExport({ frameCount: i, cancelled: true }),
				);
				this.emit("cancelled");
				return null;
			}

			profiler.beginFrame(i);
			const c0 = performance.now();
			try {
				await this.renderer.render({
					node: rootNode,
					time: i * ticksPerFrame,
					waitForFlowerText: true,
				});
			} catch (error) {
				if (inflight) await inflight.done;
				await cancelOutputQuietly(output);
				dumpExportPerfSummary(
					profiler.endExport({ frameCount: i, cancelled: this.isCancelled }),
				);
				throw error;
			}
			profiler.markPhase("composite", performance.now() - c0);

			const timeSeconds = mediaTimeToSeconds({ time: i * ticksPerFrame });
			// add(i-1) can reject during render(i) (encoder config). Skip another
			// add in that case; otherwise capture frame i before awaiting it.
			const earlyEncodeError = inflight?.failure();
			if (inflight && earlyEncodeError) {
				await inflight.done;
				return failEncode({
					error: earlyEncodeError,
					reportedFrames: i,
					extra: null,
				});
			}

			let addPromise: Promise<void>;
			try {
				// Sync capture of frame i happens before this promise yields.
				addPromise = videoSource.add(timeSeconds, 1 / fpsFloat);
			} catch (error) {
				if (inflight) {
					await inflight.done;
					if (!inflight.failure()) acceptedFrames += 1;
				}
				return failEncode({ error, reportedFrames: i, extra: null });
			}

			const tracked = trackEncode(addPromise);
			if (inflight) {
				const w0 = performance.now();
				await inflight.done;
				const encodeError = inflight.failure();
				if (encodeError) {
					return failEncode({
						error: encodeError,
						reportedFrames: i,
						extra: tracked,
					});
				}
				profiler.markPhase("encodeWait", performance.now() - w0);
				acceptedFrames += 1;
			}
			inflight = tracked;
			profiler.endFrame();

			const nowMs = performance.now();
			if (
				shouldEmitExportProgress({
					frameIndex: i,
					frameCount,
					lastEmitMs,
					lastEmitRatio,
					nowMs,
				})
			) {
				this.emit("progress", i / frameCount);
				lastEmitMs = nowMs;
				lastEmitRatio = i / frameCount;
			}
		}

		if (this.isCancelled) {
			if (inflight) await inflight.done;
			await cancelOutputQuietly(output);
			dumpExportPerfSummary(
				profiler.endExport({ frameCount, cancelled: true }),
			);
			this.emit("cancelled");
			return null;
		}

		if (inflight) {
			// Tail drain of the last add. beginFrame already ended, so this wait
			// is not recorded as encodeWait.
			await inflight.done;
			const encodeError = inflight.failure();
			if (encodeError) {
				return failEncode({
					error: encodeError,
					reportedFrames: frameCount,
					extra: null,
				});
			}
		}

		videoSource.close();
		await output.finalize();
		this.emit("progress", 1);

		dumpExportPerfSummary(profiler.endExport({ frameCount, cancelled: false }));

		const buffer = output.target.buffer;
		if (!buffer) {
			this.emit("error", new Error("Failed to export video"));
			return null;
		}

		this.emit("complete", buffer);
		return buffer;
	}
}
