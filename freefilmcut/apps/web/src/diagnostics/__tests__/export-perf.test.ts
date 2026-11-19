import { describe, expect, test } from "bun:test";
import {
	ExportProfiler,
	formatExportPerfSummary,
} from "../export-perf";

describe("ExportProfiler", () => {
	test("records phases and builds summary with means", () => {
		const p = new ExportProfiler({ hardwareEncode: true });
		p.beginExport();
		p.beginFrame(0);
		p.markPhase("resolve", 10);
		p.markPhase("composite", 20);
		p.markPhase("encodeWait", 5);
		p.endFrame();
		p.beginFrame(1);
		p.markPhase("resolve", 12);
		p.markPhase("composite", 18);
		p.markPhase("encodeWait", 7);
		p.endFrame();
		const summary = p.endExport({ frameCount: 2, cancelled: false });
		expect(summary.frameCount).toBe(2);
		expect(summary.hardwareEncode).toBe(true);
		expect(summary.phases.resolve.count).toBe(2);
		expect(summary.phases.resolve.meanMs).toBeCloseTo(11, 5);
		const text = formatExportPerfSummary(summary);
		expect(text).toContain("export perf");
		expect(text).toContain("resolve");
	});
});