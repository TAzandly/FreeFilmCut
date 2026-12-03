import { describe, expect, test } from "bun:test";
import { localSecToTimelineTicks, timelineTicksToLocalSec } from "@/smart-cut/time";
import { TICKS_PER_SECOND } from "@/wasm";

describe("smart-cut time", () => {
	test("round-trips local seconds through timeline ticks", () => {
		const startTime = 2 * TICKS_PER_SECOND;
		const ticks = localSecToTimelineTicks({ localSec: 1.5, elementStartTime: startTime });
		expect(ticks).toBe(startTime + 1.5 * TICKS_PER_SECOND);
		expect(
			timelineTicksToLocalSec({ timelineTicks: ticks, elementStartTime: startTime }),
		).toBeCloseTo(1.5);
	});
});