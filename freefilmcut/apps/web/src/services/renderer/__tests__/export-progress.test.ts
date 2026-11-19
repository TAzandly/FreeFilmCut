import { describe, expect, test } from "bun:test";
import { shouldEmitExportProgress } from "../export-progress";

describe("shouldEmitExportProgress", () => {
	test("always emits first and last", () => {
		expect(
			shouldEmitExportProgress({
				frameIndex: 0,
				frameCount: 100,
				lastEmitMs: 0,
				lastEmitRatio: -1,
				nowMs: 1000,
			}),
		).toBe(true);
		expect(
			shouldEmitExportProgress({
				frameIndex: 99,
				frameCount: 100,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1001,
			}),
		).toBe(true);
	});

	test("emits when 100ms elapsed or ratio advanced by >= 1%", () => {
		expect(
			shouldEmitExportProgress({
				frameIndex: 5,
				frameCount: 1000,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1099,
			}),
		).toBe(false);
		expect(
			shouldEmitExportProgress({
				frameIndex: 5,
				frameCount: 1000,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1100,
			}),
		).toBe(true);
		expect(
			shouldEmitExportProgress({
				frameIndex: 20,
				frameCount: 1000,
				lastEmitMs: 1000,
				lastEmitRatio: 0,
				nowMs: 1010,
			}),
		).toBe(true);
	});
});