import { describe, expect, test } from "bun:test";
import { measureTextElement } from "@/text/measure-element";
import type { TextElement } from "@/timeline";

function makeTextElement(params: Record<string, unknown>): TextElement {
	return {
		id: "t1",
		type: "text",
		name: "Text",
		startTime: 0,
		duration: 100,
		trimStart: 0,
		trimEnd: 0,
		params,
		animations: [],
	} as unknown as TextElement;
}

describe("measureTextElement vertical bounds", () => {
	test("vertical align uses tall narrow block unlike horizontal", () => {
		const ctx = {
			save() {},
			restore() {},
			measureText: (s: string) => ({ width: String(s).length * 20 }),
			font: "",
			textBaseline: "middle",
		} as unknown as CanvasRenderingContext2D;

		const base = {
			content: "甲乙丙",
			fontSize: 20,
			fontFamily: "Arial",
			letterSpacing: 0,
			lineHeight: 1.2,
		};

		const horizontal = measureTextElement({
			element: makeTextElement({ ...base, textAlign: "center" }),
			canvasHeight: 1080,
			localTime: 0,
			ctx,
		});
		const vertical = measureTextElement({
			element: makeTextElement({ ...base, textAlign: "vertical-center" }),
			canvasHeight: 1080,
			localTime: 0,
			ctx,
		});

		expect(vertical.visualRect.height).toBeGreaterThan(horizontal.visualRect.height);
		expect(vertical.visualRect.width).toBeLessThan(horizontal.visualRect.width);
		// Three glyphs stacked: height ≈ 3 * fontSize
		expect(vertical.visualRect.height).toBe(60);
		expect(vertical.visualRect.width).toBe(20);
	});

	test("vertical does not wrap long text by canvas height", () => {
		const ctx = {
			save() {},
			restore() {},
			measureText: (s: string) => ({ width: String(s).length * 10 }),
			font: "",
			textBaseline: "middle",
		} as unknown as CanvasRenderingContext2D;

		const vertical = measureTextElement({
			element: makeTextElement({
				content: "Default text",
				fontSize: 100,
				fontFamily: "Arial",
				letterSpacing: 0,
				lineHeight: 1.2,
				textAlign: "vertical-center",
			}),
			canvasHeight: 1080,
			localTime: 0,
			ctx,
		});

		// 12 glyphs × 100px in one column — not multi-column from canvas wrap
		expect(vertical.visualRect.width).toBe(100);
		expect(vertical.visualRect.height).toBe(1200);
	});
});
