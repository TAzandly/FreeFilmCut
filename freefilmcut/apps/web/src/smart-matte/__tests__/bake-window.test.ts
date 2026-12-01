import { describe, expect, test } from "bun:test";
import { mediaTimeFromSeconds } from "@/wasm";
import { clipSourceWindow } from "../bake";

describe("clipSourceWindow", () => {
	test("uses trimStart and clip duration at 1x", () => {
		const w = clipSourceWindow({
			trimStart: mediaTimeFromSeconds({ seconds: 12 }),
			duration: mediaTimeFromSeconds({ seconds: 5 }),
		});
		expect(w.startSec).toBeCloseTo(12, 5);
		expect(w.durationSec).toBeCloseTo(5, 5);
	});

	test("retime 2x doubles source span (faster playback through media)", () => {
		const w = clipSourceWindow({
			trimStart: mediaTimeFromSeconds({ seconds: 0 }),
			duration: mediaTimeFromSeconds({ seconds: 10 }),
			retime: { rate: 2 },
		});
		expect(w.startSec).toBeCloseTo(0, 5);
		expect(w.durationSec).toBeCloseTo(20, 5);
	});

	test("clamps to media duration", () => {
		const w = clipSourceWindow({
			trimStart: mediaTimeFromSeconds({ seconds: 8 }),
			duration: mediaTimeFromSeconds({ seconds: 10 }),
			mediaDurationSec: 10,
		});
		expect(w.startSec).toBeCloseTo(8, 5);
		expect(w.durationSec).toBeCloseTo(2, 5);
	});
});
