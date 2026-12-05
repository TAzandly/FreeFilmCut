import { describe, expect, test } from "bun:test";
import { layoutUiVerticalText } from "@/text/vertical-troika-sync";

describe("layoutUiVerticalText wrap policy", () => {
	test("ignores NLE sizeDelta fontSize*3 when rect is not a wrap box", () => {
		const fontSize = 100;
		const layout = layoutUiVerticalText(
			{
				text: "Default text",
				fontSize,
				letterSpacing: 0,
				lineHeight: 1.2,
				align: "vertical-center",
				// Timeline flower heuristic — must NOT wrap by itself
				sizeDelta: [972, fontSize * 3],
			},
			null,
		);
		expect(layout).not.toBeNull();
		expect(layout!.columns).toHaveLength(1);
		expect(layout!.width).toBe(100);
		expect(layout!.height).toBe(1200);
	});

	test("wraps only when explicit rect.h is a short authored box", () => {
		const layout = layoutUiVerticalText(
			{
				text: "ABCDEF",
				fontSize: 20,
				letterSpacing: 0,
				lineHeight: 1,
				align: "vertical-center",
				sizeDelta: [200, 200],
			},
			{ w: 200, h: 45 },
		);
		expect(layout).not.toBeNull();
		expect(layout!.columns.length).toBeGreaterThan(1);
	});

	test("Infinity rect.h keeps a single column (NLE sync path)", () => {
		const layout = layoutUiVerticalText(
			{
				text: "Default text",
				fontSize: 100,
				letterSpacing: 0,
				lineHeight: 1.2,
				align: "vertical-center",
				sizeDelta: [972, 300],
			},
			{ w: 972, h: Number.POSITIVE_INFINITY },
		);
		expect(layout).not.toBeNull();
		expect(layout!.columns).toHaveLength(1);
		expect(layout!.height).toBe(1200);
	});
});
