import { describe, expect, test } from "bun:test";
import { layoutVerticalText } from "@/text/vertical-layout";

describe("layoutVerticalText", () => {
	test("single column top-to-bottom", () => {
		const layout = layoutVerticalText({
			text: "甲乙丙",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 10,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		expect(layout.columns).toHaveLength(1);
		expect(layout.glyphs.map((g) => g.char)).toEqual(["甲", "乙", "丙"]);
		expect(layout.glyphs[0]!.y).toBeLessThan(layout.glyphs[1]!.y);
		expect(layout.glyphs[1]!.y).toBeLessThan(layout.glyphs[2]!.y);
	});

	test("wraps to next column on the left", () => {
		const layout = layoutVerticalText({
			text: "一二三四五",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 8,
			// one glyph ~20px tall → only 2 fit per column
			maxColumnHeight: 45,
			blockAlign: "vertical-center",
		});
		expect(layout.columns.length).toBeGreaterThan(1);
		// First column is rightmost (CJK vertical)
		expect(layout.columns[0]!.x).toBeGreaterThan(layout.columns[1]!.x);
	});

	test("letterSpacing increases vertical gap", () => {
		const tight = layoutVerticalText({
			text: "甲乙",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 0,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		const loose = layoutVerticalText({
			text: "甲乙",
			fontSize: 20,
			letterSpacing: 10,
			columnGap: 0,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		const d0 = tight.glyphs[1]!.y - tight.glyphs[0]!.y;
		const d1 = loose.glyphs[1]!.y - loose.glyphs[0]!.y;
		expect(d1).toBeGreaterThan(d0);
		expect(d1 - d0).toBe(10);
	});

	test("empty text yields zero bounds", () => {
		const layout = layoutVerticalText({
			text: "",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 10,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		expect(layout.columns).toHaveLength(0);
		expect(layout.glyphs).toHaveLength(0);
		expect(layout.width).toBe(0);
		expect(layout.height).toBe(0);
	});

	test("vertical-right shifts block right vs vertical-left", () => {
		const opts = {
			text: "一二三四",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 8,
			maxColumnHeight: 45,
		} as const;
		const left = layoutVerticalText({ ...opts, blockAlign: "vertical-left" });
		const right = layoutVerticalText({ ...opts, blockAlign: "vertical-right" });
		const maxX = (layout: typeof left) => Math.max(...layout.glyphs.map((g) => g.x));
		const minX = (layout: typeof left) => Math.min(...layout.glyphs.map((g) => g.x));
		// Left align anchors min x at 0; right align anchors max x at 0.
		expect(minX(left)).toBeGreaterThan(minX(right));
		expect(maxX(left)).toBeGreaterThan(maxX(right));
	});

	test("non-empty layout has positive bounds", () => {
		const layout = layoutVerticalText({
			text: "甲",
			fontSize: 20,
			letterSpacing: 0,
			columnGap: 10,
			maxColumnHeight: 1000,
			blockAlign: "vertical-left",
		});
		expect(layout.width).toBeGreaterThan(0);
		expect(layout.height).toBeGreaterThan(0);
	});
});
