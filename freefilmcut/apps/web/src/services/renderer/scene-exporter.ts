import EventEmitter from "eventemitter3";

import {
	Output,
	Mp4OutputFormat,
	WebMOutputFormat,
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
import {
	getExportMimeType,
	type ExportFormat,
	type ExportQuality,
} from "@/export";
import { CanvasRenderer } from "./canvas-renderer";
import { threeCompositor } from "./compositor/three-compositor";
import {
	ExportProfiler,
	dumpExportPerfSummary,
	type ExportPerfSummary,
} from "@/diagnostics/export-perf";
import { shouldEmitExportProgress } from "./export-progress";
import {
	buildExportVideoConfig,
	resolveExportEncodePath,
	resolveExportVideoBitrate,
	type ExportEncodePath,
} from "./export-encode-config";
import { ensureVp9BitrateQuantizerEncoderRegistered } from "./vp9-bitrate-quantizer-encoder";

ensureVp9BitrateQuantizerEncoderRegistered();
import { videoCache } from "@/services/video-cache/service";
import {
	createExportOutputSession,
	type ExportArtifact,
} from "./export-output-target";
import {
	ExportMemorySampler,
	dumpExportMemorySummary,
	readJsHeapBytes,
} from "@/diagnostics/export-memory";

/**
 * Forward video-cache prefetch depth while an export is running. Each queued
 * frame is a full-resolution canvas; deeper queues only trade memory for speed.
 */
const EXPORT_VIDEO_PREFETCH_DEPTH = 1;

/** Seconds a video stream may go unread during export before its decoder closes. */
const EXPORT_STREAM_IDLE_SECONDS = 2;

function createExportMemorySampler(): ExportMemorySampler {
	return new ExportMemorySampler({
		collect: (frameIndex) => {
			const streams = videoCache.getStreamStats();
			const gpu = threeCompositor.getMemoryStats();
			return {
				frameIndex,
				jsHeapBytes: readJsHeapBytes(),
				videoStreams: streams.count,
				videoStreamKeys: streams.keys,
				prefetchedFrames: streams.prefetchedFrames,
				...gpu,
			};
		},
	});
}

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
	/** Suggested download / save-as filename including extension. */
	suggestedName?: string;
};

	/** Audio only — video uses {@link resolveExportVideoBitrate}. */
	const audioQualityMap = {
		low: QUALITY_LOW,
		medium: QUALITY_MEDIUM,
		high: QUALITY_HIGH,
		very_high: QUALITY_VERY_HIGH,
	};

export type SceneExporterEvents = {
	progress: [progress: number];
	complete: [artifact: ExportArtifact];
	error: [error: Error];
	cancelled: [];
};

export class SceneExporter extends EventEmitter<SceneExporterEvents> {
	private renderer: CanvasRenderer;
	private format: ExportFormat;
	private quality: ExportQuality;
	private shouldIncludeAudio: boolean;
	private audioBuffer?: AudioBuffer;
	private suggestedName: string;
	private mimeType: string;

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
		suggestedName,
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
		this.mimeType = getExportMimeType({ format });
		this.suggestedName =
			suggestedName?.trim() ||
			`export${format === "webm" ? ".webm" : ".mp4"}`;
	}

	cancel(): void {
		this.isCancelled = true;
	}

	async export({
		rootNode,
	}: {
		rootNode: RootNode;
	}): Promise<ExportArtifact | null> {
		// Lock shared threeCompositor to project size so preview quality cannot
		// resize the CanvasSource canvas mid-encode (1080→540).
		threeCompositor.setExportSizeLock({
			width: this.renderer.width,
			height: this.renderer.height,
		});
		videoCache.setExportPrefetchDepth(EXPORT_VIDEO_PREFETCH_DEPTH);
		videoCache.setExportFrame(0);
		try {
			return await this.exportLocked({ rootNode });
		} finally {
			videoCache.setExportFrame(null);
			videoCache.setExportPrefetchDepth(1);
			videoCache.releaseAllIdleStreams();
			threeCompositor.setExportSizeLock(null);
		}
	}

	private async exportLocked({
		rootNode,
	}: {
		rootNode: RootNode;
	}): Promise<ExportArtifact | null> {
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

		const videoBitrate = resolveExportVideoBitrate({
			width: this.renderer.width,
			height: this.renderer.height,
			quality: this.quality,
		});
		const encodePath = await resolveExportEncodePath({
			format: this.format,
			width: this.renderer.width,
			height: this.renderer.height,
			bitrate: videoBitrate,
			fpsFloat,
		});
		console.info("[export encode path]", {
			requestedBitrate: videoBitrate,
			width: this.renderer.width,
			height: this.renderer.height,
			quality: this.quality,
			...encodePath,
		});

		try {
			return await this.exportAttempt({
				...attempt,
				encodePath,
				videoBitrate,
			});
		} catch (error) {
			if (error instanceof DOMException && error.name === "AbortError") {
				this.emit("cancelled");
				return null;
			}
			throw error;
		}
	}

	private async exportAttempt({
		rootNode,
		fpsFloat,
		ticksPerFrame,
		frameCount,
		encodePath,
		videoBitrate,
		skipSavePicker = false,
	}: {
		rootNode: RootNode;
		fpsFloat: number;
		ticksPerFrame: number;
		frameCount: number;
		encodePath: ExportEncodePath;
		videoBitrate: number;
		skipSavePicker?: boolean;
	}): Promise<ExportArtifact | null> {
		const outputFormat =
			this.format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat();

		const session = await createExportOutputSession({
			suggestedName: this.suggestedName,
			mimeType: this.mimeType,
			skipSavePicker,
		});

		const output = new Output({
			format: outputFormat,
			target: session.target,
		});

		const useHardware =
			encodePath.hardwareAcceleration === "prefer-hardware";
		const profiler = new ExportProfiler({
			hardwareEncode: useHardware,
		});
		profiler.beginExport();
		const memorySampler = createExportMemorySampler();
		memorySampler.sample(0);
		let encodedBits = 0;
		const finishDiagnostics = (summary: ExportPerfSummary) => {
			const durationSec = summary.frameCount / fpsFloat;
			const actualBitrate =
				durationSec > 0 ? Math.round(encodedBits / durationSec) : 0;
			console.info("[export encode result]", {
				requestedBitrate: videoBitrate,
				actualBitrate,
				durationSec,
				codec: encodePath.codec,
				hardwareAcceleration: encodePath.hardwareAcceleration,
			});
			dumpExportPerfSummary(summary);
			dumpExportMemorySummary(memorySampler.finish(summary.frameCount));
		};
		const streamIdleFrames = Math.ceil(EXPORT_STREAM_IDLE_SECONDS * fpsFloat);

		const videoConfig = buildExportVideoConfig({
			codec: encodePath.codec,
			bitrate: videoBitrate,
			hardwareAcceleration: encodePath.hardwareAcceleration,
		});
		videoConfig.onEncoderConfig = (config) => {
			console.info("[export encode]", {
				requestedBitrate: videoBitrate,
				width: this.renderer.width,
				height: this.renderer.height,
				quality: this.quality,
				encodePath,
				encoder: config,
			});
		};
		videoConfig.onEncodedPacket = (packet) => {
			encodedBits += packet.byteLength * 8;
		};

		const videoSource = new CanvasSource(
			this.renderer.getOutputCanvas(),
			videoConfig,
		);

		let lastEmitMs = 0;
		let lastEmitRatio = -1;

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
				bitrate: audioQualityMap[this.quality],
			});
			output.addAudioTrack(audioSource);
		}

		try {
			await output.start();
		} catch (error) {
			await cancelOutputQuietly(output);
			await session.abort();
			finishDiagnostics(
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
				await session.abort();
				finishDiagnostics(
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
		}): Promise<ExportArtifact | null> => {
			if (extra) await extra.done;
			if (this.isCancelled) {
				await cancelOutputQuietly(output);
				await session.abort();
				finishDiagnostics(
					profiler.endExport({ frameCount: reportedFrames, cancelled: true }),
				);
				this.emit("cancelled");
				return null;
			}
			await cancelOutputQuietly(output);
			await session.abort();
			finishDiagnostics(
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
				await session.abort();
				finishDiagnostics(
					profiler.endExport({ frameCount: i, cancelled: true }),
				);
				this.emit("cancelled");
				return null;
			}

			profiler.beginFrame(i);
			videoCache.setExportFrame(i);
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
				await session.abort();
				finishDiagnostics(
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
				if (inflight) await inflight.done;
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
			}
			inflight = tracked;
			profiler.endFrame();
			videoCache.releaseIdleStreams({
				currentFrame: i,
				idleFrames: streamIdleFrames,
			});
			memorySampler.maybeSample(i);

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
			await session.abort();
			finishDiagnostics(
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

		finishDiagnostics(profiler.endExport({ frameCount, cancelled: false }));

		const artifact = await session.finish();
		if (!artifact.alreadySaved && !artifact.blob) {
			this.emit("error", new Error("Failed to export video"));
			return null;
		}

		this.emit("complete", artifact);
		return artifact;
	}
}
