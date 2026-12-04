import { describe, expect, test } from "bun:test";
import {
	normalizeTextSlots,
	updateTextSlotContent,
	primaryTextContent,
	slotsFromTemplateTexts,
} from "@/text/text-slots";

describe("normalizeTextSlots", () => {
	test("upgrades legacy content", () => {
		expect(normalizeTextSlots({ content: "你好", textSlots: null })).toEqual([
			{ id: "slot0", content: "你好" },
		]);
	});

	test("keeps existing slots", () => {
		const slots = [
			{ id: "a", content: "特邀嘉宾" },
			{ id: "b", content: "小助理" },
		];
		expect(normalizeTextSlots({ content: "ignored", textSlots: slots })).toEqual(
			slots,
		);
	});
});

describe("updateTextSlotContent", () => {
	test("does not clobber other slots", () => {
		const next = updateTextSlotContent({
			slots: [
				{ id: "a", content: "特邀嘉宾" },
				{ id: "b", content: "小助理" },
			],
			slotId: "b",
			content: "主演",
		});
		expect(next[0]?.content).toBe("特邀嘉宾");
		expect(next[1]?.content).toBe("主演");
	});
});

describe("primaryTextContent", () => {
	test("returns first slot or legacy", () => {
		expect(primaryTextContent({ content: "x", textSlots: [] })).toBe("x");
		expect(
			primaryTextContent({
				content: "",
				textSlots: [{ id: "a", content: "甲" }],
			}),
		).toBe("甲");
	});
});

describe("slotsFromTemplateTexts", () => {
	test("maps texts to CapCut-style slot labels", () => {
		expect(
			slotsFromTemplateTexts([
				{ id: "uuid-a", content: "特邀嘉宾" },
				{ id: "uuid-b", content: "小助理", textAlign: "vertical-center" },
			]),
		).toEqual([
			{ id: "uuid-a", label: "第 1 段文本", content: "特邀嘉宾" },
			{
				id: "uuid-b",
				label: "第 2 段文本",
				content: "小助理",
				textAlign: "vertical-center",
			},
		]);
	});
});