import { describe, expect, test } from "bun:test";
import { planClipDeletes } from "@/smart-cut/apply-deletes";

describe("planClipDeletes", () => {
	test("plans back-to-front cut points in local seconds", () => {
		const plan = planClipDeletes({
			clipDurationSec: 10,
			ranges: [
				{ start: 1, end: 2 },
				{ start: 5, end: 5.5 },
			],
		});
		expect(plan.map((p) => p.localStart)).toEqual([5, 1]);
	});

	test("clamps and drops empty ranges", () => {
		const plan = planClipDeletes({
			clipDurationSec: 3,
			ranges: [{ start: 2.9, end: 2.9 }],
		});
		expect(plan).toEqual([]);
	});
});