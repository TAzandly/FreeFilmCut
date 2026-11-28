/**
 * Export memory sampler: periodic snapshots of the big allocators (compose
 * RTs, video decoders, GL objects, JS heap) and a first/middle/last summary
 * that separates resident cost from per-frame growth.
 *
 * Dumps with the export perf summary (`window.__exportPerf = true`).
 */
import { isExportPerfDumpEnabled } from "./export-perf";

export type ExportMemorySample = {
	frameIndex: number;
	/** Chromium-only `performance.memory.usedJSHeapSize`. */
	jsHeapBytes: number | null;
	videoStreams: number;
	videoStreamKeys: string[];
	prefetchedFrames: number;
	rtCount: number;
	rtBytes: number;
	packComposers: number;
	textureCacheEntries: number;
	flowerTextScenes: number;
	glTextures: number;
	glGeometries: number;
};

export type ExportMemoryCollector = (frameIndex: number) => ExportMemorySample;

/** Numeric fields compared across samples (keys list excluded). */
export const EXPORT_MEMORY_METRICS = [
	"jsHeapBytes",
	"videoStreams",
	"prefetchedFrames",
	"rtCount",
	"rtBytes",
	"packComposers",
	"textureCacheEntries",
	"flowerTextScenes",
	"glTextures",
	"glGeometries",
] as const satisfies readonly (keyof ExportMemorySample)[];

export type ExportMemoryMetric = (typeof EXPORT_MEMORY_METRICS)[number];

export type ExportMemorySummary = {
	sampleCount: number;
	first: ExportMemorySample | null;
	middle: ExportMemorySample | null;
	last: ExportMemorySample | null;
	peak: Partial<Record<ExportMemoryMetric, number>>;
	/** Metrics whose second half kept rising past the first-half level. */
	growing: ExportMemoryMetric[];
};

const BYTE_METRICS = new Set<ExportMemoryMetric>(["jsHeapBytes", "rtBytes"]);

/** Relative rise (and absolute floor for byte metrics) that counts as growth. */
const GROWTH_RATIO = 1.2;
const GROWTH_MIN_BYTES = 64 * 1024 * 1024;

function metricValue(
	sample: ExportMemorySample,
	metric: ExportMemoryMetric,
): number | null {
	const value = sample[metric];
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isGrowing(
	metric: ExportMemoryMetric,
	middle: number,
	last: number,
): boolean {
	if (last <= middle) return false;
	if (BYTE_METRICS.has(metric)) {
		return last - middle >= GROWTH_MIN_BYTES && last >= middle * GROWTH_RATIO;
	}
	return last >= Math.max(middle + 2, middle * GROWTH_RATIO);
}

export function summarizeExportMemory(
	samples: readonly ExportMemorySample[],
): ExportMemorySummary {
	if (samples.length === 0) {
		return {
			sampleCount: 0,
			first: null,
			middle: null,
			last: null,
			peak: {},
			growing: [],
		};
	}
	const first = samples[0];
	const middle = samples[Math.floor((samples.length - 1) / 2)];
	const last = samples[samples.length - 1];

	const peak: Partial<Record<ExportMemoryMetric, number>> = {};
	for (const metric of EXPORT_MEMORY_METRICS) {
		for (const sample of samples) {
			const value = metricValue(sample, metric);
			if (value === null) continue;
			peak[metric] = Math.max(peak[metric] ?? value, value);
		}
	}

	const growing: ExportMemoryMetric[] = [];
	if (samples.length >= 3) {
		for (const metric of EXPORT_MEMORY_METRICS) {
			const mid = metricValue(middle, metric);
			const end = metricValue(last, metric);
			if (mid === null || end === null) continue;
			if (isGrowing(metric, mid, end)) growing.push(metric);
		}
	}

	return { sampleCount: samples.length, first, middle, last, peak, growing };
}

function formatValue(metric: ExportMemoryMetric, value: number | null): string {
	if (value === null) return "n/a";
	if (BYTE_METRICS.has(metric)) return `${(value / (1024 * 1024)).toFixed(0)}MB`;
	return String(value);
}

export function formatExportMemorySummary(summary: ExportMemorySummary): string {
	const { first, middle, last } = summary;
	if (!first || !middle || !last) return "[export memory] no samples";
	const lines = [
		`[export memory] ${summary.sampleCount} samples (frames ${first.frameIndex} / ${middle.frameIndex} / ${last.frameIndex})`,
	];
	for (const metric of EXPORT_MEMORY_METRICS) {
		const row = [first, middle, last]
			.map((sample) => formatValue(metric, metricValue(sample, metric)))
			.join(" / ");
		const peak = formatValue(metric, summary.peak[metric] ?? null);
		const flag = summary.growing.includes(metric) ? "  <- growing" : "";
		lines.push(`  ${metric}: ${row}  peak=${peak}${flag}`);
	}
	lines.push(`  video streams at end: ${last.videoStreamKeys.join(", ") || "-"}`);
	return lines.join("\n");
}

export class ExportMemorySampler {
	private readonly samples: ExportMemorySample[] = [];
	private readonly intervalFrames: number;
	private readonly collect: ExportMemoryCollector;

	constructor({
		collect,
		intervalFrames = 30,
	}: {
		collect: ExportMemoryCollector;
		intervalFrames?: number;
	}) {
		this.collect = collect;
		this.intervalFrames = Math.max(1, Math.floor(intervalFrames));
	}

	maybeSample(frameIndex: number): void {
		if (frameIndex % this.intervalFrames !== 0) return;
		this.sample(frameIndex);
	}

	sample(frameIndex: number): void {
		const previous = this.samples[this.samples.length - 1];
		if (previous && previous.frameIndex === frameIndex) return;
		this.samples.push(this.collect(frameIndex));
	}

	finish(frameIndex: number): ExportMemorySummary {
		this.sample(frameIndex);
		return summarizeExportMemory(this.samples);
	}
}

export function readJsHeapBytes(): number | null {
	const memory = (
		globalThis.performance as Performance & {
			memory?: { usedJSHeapSize?: number };
		}
	)?.memory;
	return typeof memory?.usedJSHeapSize === "number"
		? memory.usedJSHeapSize
		: null;
}

export function dumpExportMemorySummary(summary: ExportMemorySummary): string {
	const text = formatExportMemorySummary(summary);
	if (isExportPerfDumpEnabled()) {
		console.info(text);
	}
	return text;
}
