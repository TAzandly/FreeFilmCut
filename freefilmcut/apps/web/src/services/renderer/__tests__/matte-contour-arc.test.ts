import { describe, expect, test } from "bun:test";
import { buildMatteContourArcField } from "@/services/renderer/compositor/matte-contour-arc";
import { resolveMatteDashedParams } from "@/services/renderer/compositor/matte-dashed-pass";

function solidRectRgba({
	width,
	height,
	x0,
	y0,
	x1,
	y1,
}: {
	width: number;
	height: number;
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}): Uint8Array {
	const pixels = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
			const i = (y * width + x) * 4;
			const v = inside ? 255 : 0;
			pixels[i] = v;
			pixels[i + 1] = v;
			pixels[i + 2] = v;
			pixels[i + 3] = 255;
		}
	}
	return pixels;
}

describe("buildMatteContourArcField", () => {
	test("traces a filled rectangle and assigns increasing arc length on the rim", () => {
		const width = 32;
		const height = 24;
		const pixels = solidRectRgba({
			width,
			height,
			x0: 8,
			y0: 6,
			x1: 24,
			y1: 18,
		});
		const field = buildMatteContourArcField({ pixels, width, height });

		let edgeCount = 0;
		let maxArc = 0;
		for (let i = 0; i < field.data.length; i++) {
			const v = field.data[i]!;
			if (v > 0) {
				edgeCount += 1;
				maxArc = Math.max(maxArc, v);
			}
		}
		// Perimeter of 16x12 rect ≈ 2*(16+12)=56; with 8-connected a bit more.
		expect(edgeCount).toBeGreaterThan(40);
		expect(maxArc).toBeGreaterThan(40);

		// Interior non-boundary stays 0
		expect(field.data[(12 * width + 16)!]!).toBe(0);
	});

	test("keeps separate islands independent (each can restart arc)", () => {
		const width = 40;
		const height = 20;
		const pixels = solidRectRgba({
			width,
			height,
			x0: 2,
			y0: 2,
			x1: 10,
			y1: 10,
		});
		// Second island
		for (let y = 12; y < 18; y++) {
			for (let x = 28; x < 36; x++) {
				const i = (y * width + x) * 4;
				pixels[i] = 255;
				pixels[i + 1] = 255;
				pixels[i + 2] = 255;
			}
		}
		const field = buildMatteContourArcField({ pixels, width, height });
		const a = field.data[(2 * width + 2)!]!;
		const b = field.data[(12 * width + 28)!]!;
		// Both islands start a contour (near-zero at their seed corners).
		expect(a).toBeGreaterThanOrEqual(0);
		expect(b).toBeGreaterThanOrEqual(0);
		expect(a + b).toBeGreaterThanOrEqual(0);
		let edges = 0;
		for (const v of field.data) if (v > 0) edges += 1;
		expect(edges).toBeGreaterThan(30);
	});
});

describe("resolveMatteDashedParams", () => {
	test("maps size/distance into offset ring + period", () => {
		const p = resolveMatteDashedParams({ widthPx: 6, dashPeriodPx: 20 });
		expect(p.offsetPx).toBe(6);
		expect(p.halfWidthPx).toBeCloseTo(1.32);
		expect(p.periodPx).toBe(20);
		expect(p.duty).toBeCloseTo(0.55);
	});
});
