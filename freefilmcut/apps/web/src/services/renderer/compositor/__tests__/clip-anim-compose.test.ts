import { describe, expect, test } from "bun:test";
import {
	clipAnimFillQuad,
	clipAnimPlaceTransform,
	clipAnimRtSize,
} from "../clip-anim-compose";

describe("clipAnimRtSize", () => {
	test("keeps clip pixels, independent of project canvas", () => {
		const s = clipAnimRtSize({ sourceWidth: 1920, sourceHeight: 1080 });
		expect(s.width).toBe(1920);
		expect(s.height).toBe(1080);
	});

	test("caps max edge without changing aspect", () => {
		const s = clipAnimRtSize({
			sourceWidth: 3840,
			sourceHeight: 2160,
			maxEdge: 1920,
		});
		expect(s.width).toBe(1920);
		expect(s.height).toBe(1080);
	});
});

describe("clipAnimFillQuad", () => {
	test("covers the whole clip RT", () => {
		const q = clipAnimFillQuad({ rtWidth: 1920, rtHeight: 1080 });
		expect(q.centerX).toBe(960);
		expect(q.centerY).toBe(540);
		expect(q.width).toBe(1920);
		expect(q.height).toBe(1080);
		expect(q.rotationDegrees).toBe(0);
	});
});

describe("clipAnimPlaceTransform", () => {
	test("adds V-flip for GPU pack RT vs compositor maps", () => {
		const placed = clipAnimPlaceTransform({
			centerX: 100,
			centerY: 200,
			width: 300,
			height: 400,
			rotationDegrees: 15,
			flipX: true,
			flipY: false,
		});
		expect(placed.flipY).toBe(true);
		expect(placed.flipX).toBe(true);
		expect(placed.centerX).toBe(100);
	});

	test("preserves user NLE flipY by XOR", () => {
		const placed = clipAnimPlaceTransform({
			centerX: 0,
			centerY: 0,
			width: 1,
			height: 1,
			rotationDegrees: 0,
			flipX: false,
			flipY: true,
		});
		expect(placed.flipY).toBe(false);
	});
});
