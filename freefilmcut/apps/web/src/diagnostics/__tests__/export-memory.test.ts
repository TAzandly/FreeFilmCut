import { describe, expect, test } from "bun:test";
import {
	ExportMemorySampler,
	formatExportMemorySummary,
	summarizeExportMemory,
	type ExportMemorySample,
} from "../export-memory";

const MB = 1024 * 1024;

function sample(
	frameIndex: number,
	overrides: Partial<ExportMemorySample> = {},
): ExportMemorySample {
	return {
		frameIndex,
		jsHeapBytes: 500 * MB,
		videoStreams: 2,
		videoStreamKeys: ["a", "b"],
		prefetchedFrames: 2,
		rtCount: 4,
		rtBytes: 400 * MB,
		packComposers: 1,
		textureCacheEntries: 5,
		flowerTextScenes: 2,
		glTextures: 20,
		glGeometries: 10,
		...overrides,
	};
}

describe("summarizeExportMemory", () => {
	test("empty input yields no samples", () => {
		const summary = summarizeExportMemory([]);
		expect(summary.sampleCount).toBe(0);
		expect(formatExportMemorySummary(summary)).toContain("no samples");
	});

	test("flat resident usage is not flagged as growing", () => {
		const summary = summarizeExportMemory([sample(0), sample(30), sample(60)]);
		expect(summary.growing).toEqual([]);
		expect(summary.peak.rtBytes).toBe(400 * MB);
	});

	test("flags metrics that keep rising in the second half", () => {
		const summary = summarizeExportMemory([
			sample(0),
			sample(30, { jsHeapBytes: 600 * MB, glTextures: 30 }),
			sample(60, { jsHeapBytes: 900 * MB, glTextures: 60 }),
		]);
		expect(summary.growing).toContain("jsHeapBytes");
		expect(summary.growing).toContain("glTextures");
		expect(summary.growing).not.toContain("rtBytes");
	});

	test("ignores small byte noise", () => {
		const summary = summarizeExportMemory([
			sample(0),
			sample(30, { jsHeapBytes: 100 * MB }),
			sample(60, { jsHeapBytes: 130 * MB }),
		]);
		expect(summary.growing).not.toContain("jsHeapBytes");
	});

	test("null heap (non-Chromium) is skipped", () => {
		const summary = summarizeExportMemory([
			sample(0, { jsHeapBytes: null }),
			sample(30, { jsHeapBytes: null }),
			sample(60, { jsHeapBytes: null }),
		]);
		expect(summary.peak.jsHeapBytes).toBeUndefined();
		expect(formatExportMemorySummary(summary)).toContain("jsHeapBytes: n/a");
	});
});

describe("ExportMemorySampler", () => {
	test("samples on the interval and once more at finish", () => {
		const seen: number[] = [];
		const sampler = new ExportMemorySampler({
			intervalFrames: 30,
			collect: (frameIndex) => {
				seen.push(frameIndex);
				return sample(frameIndex);
			},
		});
		for (let i = 0; i < 75; i++) sampler.maybeSample(i);
		const summary = sampler.finish(75);
		expect(seen).toEqual([0, 30, 60, 75]);
		expect(summary.first?.frameIndex).toBe(0);
		expect(summary.last?.frameIndex).toBe(75);
		const text = formatExportMemorySummary(summary);
		expect(text).toContain("[export memory] 4 samples");
		expect(text).toContain("rtBytes: 400MB");
	});

	test("does not duplicate a sample for the same frame", () => {
		const sampler = new ExportMemorySampler({
			intervalFrames: 30,
			collect: (frameIndex) => sample(frameIndex),
		});
		sampler.sample(0);
		sampler.maybeSample(0);
		expect(sampler.finish(0).sampleCount).toBe(1);
	});
});
