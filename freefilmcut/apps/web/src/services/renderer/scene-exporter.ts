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
import { buildPreferredExportVideoConfig } from "./export-encode-config";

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

		const outputFormat =
			this.format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat();

		const output = new Output({
			format: outputFormat,
			target: new BufferTarget(),
		});

		const videoCodec = this.format === "webm" ? "vp9" : "avc";
		const videoBitrate = qualityMap[this.quality];
		const profiler = new ExportProfiler({ hardwareEncode: true });
		profiler.beginExport();

		const videoSource = new CanvasSource(
			this.renderer.getOutputCanvas(),
			buildPreferredExportVideoConfig({
				codec: videoCodec,
				bitrate: videoBitrate,
				fpsFloat,
			}),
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
				bitrate: qualityMap[this.quality],
			});
			output.addAudioTrack(audioSource);
		}

		await output.start();

		if (audioSource && this.audioBuffer) {
			await audioSource.add(this.audioBuffer);
			audioSource.close();
		}

		for (let i = 0; i < frameCount; i++) {
			if (this.isCancelled) {
				await output.cancel();
				dumpExportPerfSummary(
					profiler.endExport({ frameCount: i, cancelled: true }),
				);
				this.emit("cancelled");
				return null;
			}

			const timeTicks = i * ticksPerFrame;
			const timeSeconds = mediaTimeToSeconds({ time: timeTicks });

			profiler.beginFrame(i);
			const compositeStart = performance.now();
			await this.renderer.render({
				node: rootNode,
				time: timeTicks,
				waitForFlowerText: true,
			});
			profiler.markPhase("composite", performance.now() - compositeStart);

			const encodeWaitStart = performance.now();
			await videoSource.add(timeSeconds, 1 / fpsFloat);
			profiler.markPhase("encodeWait", performance.now() - encodeWaitStart);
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
			await output.cancel();
			dumpExportPerfSummary(
				profiler.endExport({ frameCount, cancelled: true }),
			);
			this.emit("cancelled");
			return null;
		}

		videoSource.close();
		await output.finalize();
		this.emit("progress", 1);

		dumpExportPerfSummary(
			profiler.endExport({ frameCount, cancelled: false }),
		);

		const buffer = output.target.buffer;
		if (!buffer) {
			this.emit("error", new Error("Failed to export video"));
			return null;
		}

		this.emit("complete", buffer);
		return buffer;
	}
}
