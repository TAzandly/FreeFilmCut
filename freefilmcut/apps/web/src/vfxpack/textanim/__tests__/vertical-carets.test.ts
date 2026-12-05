import { describe, expect, test } from "bun:test";
import {
	buildVerticalCaretPositions,
	verticalGlyphCenterToCaretBox,
	verticalLayoutWipeBounds,
	wipeDirectionForWritingMode,
} from "@/vfxpack/textanim/clip-char-sync";

describe("vertical textanim carets", () => {
	test("Infinity rect yields single-column centers (NLE path)", () => {
		const fontSize = 100;
		const carets = buildVerticalCaretPositions(
			{
				text: "默认文本",
				fontSize,
				letterSpacing: 0,
				lineHeight: 1.2,
				align: "vertical-center",
				sizeDelta: [972, fontSize * 3],
			},
			{ w: 972, h: Number.POSITIVE_INFINITY },
		);
		expect(carets).not.toBeNull();
		// 4 CJK chars → 4 caret boxes stacked on x≈0
		const centers: Array<{ x: number; y: number }> = [];
		for (let i = 0; i < 4; i++) {
			const x0 = carets![i * 4]!;
			const x1 = carets![i * 4 + 1]!;
			const y0 = carets![i * 4 + 2]!;
			const y1 = carets![i * 4 + 3]!;
			centers.push({ x: (x0 + x1) * 0.5, y: (y0 + y1) * 0.5 });
		}
		for (const c of centers) {
			expect(Math.abs(c.x)).toBeLessThan(1);
		}
		// Top → bottom in THREE Y-up: first char highest Y
		expect(centers[0]!.y).toBeGreaterThan(centers[1]!.y);
		expect(centers[1]!.y).toBeGreaterThan(centers[2]!.y);
		expect(centers[2]!.y).toBeGreaterThan(centers[3]!.y);
		// Vertical spacing ≈ fontSize
		expect(centers[0]!.y - centers[1]!.y).toBeCloseTo(fontSize, 5);
	});

	test("short rect.h multi-column carets diverge from Infinity (bug regress)", () => {
		const ui = {
			text: "Default text",
			fontSize: 100,
			letterSpacing: 0,
			lineHeight: 1.2,
			align: "vertical-center" as const,
			sizeDelta: [972, 300] as [number, number],
		};
		const single = buildVerticalCaretPositions(ui, {
			w: 972,
			h: Number.POSITIVE_INFINITY,
		});
		const wrapped = buildVerticalCaretPositions(ui, { w: 972, h: 300 });
		expect(single).not.toBeNull();
		expect(wrapped).not.toBeNull();
		// Same first glyph index — X should differ once wrap makes multiple columns
		const sx = (single![0]! + single![1]!) * 0.5;
		const wx = (wrapped![0]! + wrapped![1]!) * 0.5;
		const sy = (single![2]! + single![3]!) * 0.5;
		const wy = (wrapped![2]! + wrapped![3]!) * 0.5;
		// Wrapped layout is shorter/wider — centers must not all match single-column
		const same =
			Math.abs(sx - wx) < 0.01 && Math.abs(sy - wy) < 0.01;
		expect(same).toBe(false);
	});

	test("verticalGlyphCenterToCaretBox flips layout Y to THREE Y-up", () => {
		const box = verticalGlyphCenterToCaretBox(0, 50, 200, 100);
		// gy=50 from top → cy = 100 - 50 = 50
		expect(box[0]).toBe(-50);
		expect(box[1]).toBe(50);
		expect(box[2]).toBe(0);
		expect(box[3]).toBe(100);
	});

	test("verticalLayoutWipeBounds is tall×narrow (not horizontal)", () => {
		const b = verticalLayoutWipeBounds(
			{
				text: "默认文本",
				fontSize: 100,
				letterSpacing: 0,
				lineHeight: 1.2,
				align: "vertical-center",
				sizeDelta: [972, 300],
			},
			{ w: 972, h: Number.POSITIVE_INFINITY },
		);
		expect(b).not.toBeNull();
		const w = b!.maxX - b!.minX;
		const h = b!.maxY - b!.minY;
		expect(h).toBeGreaterThan(w);
		expect(h).toBeGreaterThan(350);
		expect(w).toBeLessThan(200);
	});

	test("wipeDirectionForWritingMode follows writing axis", () => {
		expect(wipeDirectionForWritingMode("ltr", "center")).toBe("ltr");
		expect(wipeDirectionForWritingMode("rtl", "left")).toBe("rtl");
		expect(wipeDirectionForWritingMode("ttb", "center")).toBe("ltr");
		expect(wipeDirectionForWritingMode("btt", "right")).toBe("rtl");
		expect(wipeDirectionForWritingMode("ltr", "vertical-center")).toBe("ttb");
		expect(wipeDirectionForWritingMode("rtl", "vertical-left")).toBe("btt");
		expect(wipeDirectionForWritingMode("ttb", "vertical-right")).toBe("ttb");
		expect(wipeDirectionForWritingMode("btt", "vertical-center")).toBe("btt");
	});
});
