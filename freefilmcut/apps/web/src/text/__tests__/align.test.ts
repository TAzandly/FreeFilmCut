import { describe, expect, test } from "bun:test";
import {
	isVerticalTextAlign,
	parseTextAlign,
	verticalBlockHorizontalAlign,
	HORIZONTAL_TEXT_ALIGNS,
	VERTICAL_TEXT_ALIGNS,
} from "@/text/align";

describe("parseTextAlign", () => {
	test("keeps horizontal values", () => {
		expect(parseTextAlign({ value: "left", fallback: "center" })).toBe("left");
		expect(parseTextAlign({ value: "center", fallback: "left" })).toBe("center");
		expect(parseTextAlign({ value: "right", fallback: "center" })).toBe("right");
	});

	test("accepts vertical values", () => {
		expect(parseTextAlign({ value: "vertical-left", fallback: "center" })).toBe(
			"vertical-left",
		);
		expect(parseTextAlign({ value: "vertical-center", fallback: "center" })).toBe(
			"vertical-center",
		);
		expect(parseTextAlign({ value: "vertical-right", fallback: "center" })).toBe(
			"vertical-right",
		);
	});

	test("unknown falls back", () => {
		expect(parseTextAlign({ value: "nope", fallback: "center" })).toBe("center");
		expect(parseTextAlign({ value: 1, fallback: "left" })).toBe("left");
	});
});

describe("isVerticalTextAlign", () => {
	test("detects vertical-* only", () => {
		for (const a of VERTICAL_TEXT_ALIGNS) {
			expect(isVerticalTextAlign(a)).toBe(true);
		}
		for (const a of HORIZONTAL_TEXT_ALIGNS) {
			expect(isVerticalTextAlign(a)).toBe(false);
		}
	});
});

describe("verticalBlockHorizontalAlign", () => {
	test("maps vertical alignment to horizontal block placement", () => {
		expect(verticalBlockHorizontalAlign("vertical-left")).toBe("left");
		expect(verticalBlockHorizontalAlign("vertical-center")).toBe("center");
		expect(verticalBlockHorizontalAlign("vertical-right")).toBe("right");
	});
});