import { describe, expect, test } from "bun:test";
import {
	clipsOverlap,
	findNonOverlappingStart,
	clampClipAgainstNeighbors,
	normalizeTrackClipsNoOverlap,
	normalizeAnimationTracksInAsset,
} from "../timeline-clip-layout";

describe("clipsOverlap", () => {
	test("half-open intervals: abutting does not overlap", () => {
		expect(
			clipsOverlap(
				{ start: 0, duration: 1 },
				{ start: 1, duration: 1 },
			),
		).toBe(false);
	});
	test("detects intersection", () => {
		expect(
			clipsOverlap(
				{ start: 0, duration: 1.5 },
				{ start: 1, duration: 1 },
			),
		).toBe(true);
	});
});

describe("findNonOverlappingStart", () => {
	const clips = [
		{ id: "a", start: 0, duration: 1 },
		{ id: "b", start: 2, duration: 1 },
	];
	test("keeps preferStart when free", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 1.0,
				duration: 0.5,
				fps: 30,
			}),
		).toBe(1);
	});
	test("skips into next gap when preferStart overlaps", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 0.5,
				duration: 0.5,
				fps: 30,
			}),
		).toBe(1);
	});
	test("appends after last when no gap fits", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 0,
				duration: 1.5,
				fps: 30,
			}),
		).toBe(3);
	});
	test("excludeId ignores self when re-placing", () => {
		expect(
			findNonOverlappingStart({
				clips,
				preferStart: 0,
				duration: 1,
				fps: 30,
				excludeId: "a",
			}),
		).toBe(0);
	});
});

describe("clampClipAgainstNeighbors", () => {
	const others = [
		{ id: "a", start: 0, duration: 1 },
		{ id: "c", start: 3, duration: 1 },
	];
	test("move cannot enter left or right neighbor", () => {
		const r = clampClipAgainstNeighbors({
			clip: { id: "b", start: 1.5, duration: 1 },
			mode: "move",
			proposedStart: 0.5,
			proposedDuration: 1,
			others,
			fps: 30,
			minDuration: 0.1,
		});
		expect(r.start).toBe(1);
		expect(r.duration).toBe(1);
	});
	test("right edge stops at next start", () => {
		const r = clampClipAgainstNeighbors({
			clip: { id: "b", start: 1, duration: 1 },
			mode: "right",
			proposedStart: 1,
			proposedDuration: 3,
			others,
			fps: 30,
			minDuration: 0.1,
		});
		expect(r.start).toBe(1);
		expect(r.duration).toBe(2);
	});
});

describe("normalizeTrackClipsNoOverlap", () => {
	test("sorts and de-overlaps without dropping", () => {
		const out = normalizeTrackClipsNoOverlap(
			[
				{ id: "b", start: 0.5, duration: 1 },
				{ id: "a", start: 0, duration: 1 },
			],
			30,
		);
		expect(out.map((c) => c.id)).toEqual(["a", "b"]);
		expect(out[0].start).toBe(0);
		expect(out[1].start).toBe(1);
		expect(out[0].duration).toBe(1);
		expect(out[1].duration).toBe(1);
	});
});

describe("normalizeAnimationTracksInAsset", () => {
	test("only touches animation tracks and extends duration", () => {
		const asset = {
			format: "freecapcut-timeline/1",
			name: "T",
			fps: 30,
			duration: 1,
			tracks: [
				{
					type: "animation",
					clips: [
						{ id: "a", start: 0, duration: 1 },
						{ id: "b", start: 0.5, duration: 1 },
					],
				},
				{
					type: "video",
					clips: [{ id: "v", start: 0, duration: 0.5 }],
				},
			],
		};
		const { changed, asset: next } = normalizeAnimationTracksInAsset(asset);
		expect(changed).toBe(true);
		expect(next.tracks[0].clips?.[1].start).toBe(1);
		expect(next.tracks[1].clips?.[0].start).toBe(0);
		expect(next.duration).toBeGreaterThanOrEqual(2);
	});
});