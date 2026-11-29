import { describe, expect, test } from "bun:test";
import {
	filmstripTileCount,
	filmstripTileSourceSec,
	quantizeFilmstripSourceSec,
	visibleFilmstripTileRange,
} from "../filmstrip-tiles";

describe("quantizeFilmstripSourceSec", () => {
	test("snaps to 1/30s grid", () => {
		expect(quantizeFilmstripSourceSec(1.01)).toBeCloseTo(1.0, 6);
		expect(quantizeFilmstripSourceSec(1.02)).toBeCloseTo(1.033333, 4);
	});
});

describe("filmstripTileSourceSec", () => {
	test("tile center maps through trim + rate", () => {
		const sourceSec = filmstripTileSourceSec({
			tileIndex: 0,
			tileWidthPx: 100,
			pixelsPerSecond: 50,
			clipDurationSec: 10,
			trimStartSec: 2,
			retime: { rate: 1 },
		});
		// center at 50px → 1s local → source 3
		expect(sourceSec).toBeCloseTo(3, 6);
	});

	test("second tile advances in source time", () => {
		const a = filmstripTileSourceSec({
			tileIndex: 0,
			tileWidthPx: 100,
			pixelsPerSecond: 50,
			clipDurationSec: 10,
			trimStartSec: 0,
		});
		const b = filmstripTileSourceSec({
			tileIndex: 1,
			tileWidthPx: 100,
			pixelsPerSecond: 50,
			clipDurationSec: 10,
			trimStartSec: 0,
		});
		expect(b).toBeGreaterThan(a);
	});
});

describe("visibleFilmstripTileRange", () => {
	test("covers visible px span", () => {
		const range = visibleFilmstripTileRange({
			clipWidthPx: 500,
			tileWidthPx: 100,
			visibleLeftPx: 120,
			visibleRightPx: 350,
		});
		expect(range).toEqual({ start: 1, end: 4 });
	});

	test("empty when no overlap", () => {
		expect(
			visibleFilmstripTileRange({
				clipWidthPx: 200,
				tileWidthPx: 100,
				visibleLeftPx: 250,
				visibleRightPx: 400,
			}),
		).toEqual({ start: 0, end: 0 });
	});
});

describe("filmstripTileCount", () => {
	test("ceils clip width", () => {
		expect(filmstripTileCount({ clipWidthPx: 250, tileWidthPx: 100 })).toBe(3);
	});
});
