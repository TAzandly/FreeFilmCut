import { describe, expect, test } from "bun:test";
import { selectionToPaddedRanges } from "@/smart-cut/selection";
import {
	remapSegmentsAfterDeletes,
	remapTokensAfterDeletes,
} from "@/smart-cut/remap-tokens";

describe("selectionToPaddedRanges", () => {
	test("merges overlapping token ranges and pads", () => {
		const ranges = selectionToPaddedRanges({
			tokens: [
				{ kind: "word", id: "w0", text: "a", start: 1.0, end: 1.2 },
				{ kind: "pause", id: "p0", start: 1.2, end: 1.8 },
			],
			selectedIds: new Set(["w0", "p0"]),
			paddingSec: 0.04,
			clipDurationSec: 10,
		});
		expect(ranges).toEqual([{ start: 0.96, end: 1.84 }]);
	});
});

describe("remapTokensAfterDeletes", () => {
	test("drops deleted tokens and shifts later times left", () => {
		const next = remapTokensAfterDeletes({
			tokens: [
				{ kind: "word", id: "w0", text: "a", start: 0, end: 0.5 },
				{ kind: "word", id: "w1", text: "b", start: 1.0, end: 1.5 },
				{ kind: "word", id: "w2", text: "c", start: 2.0, end: 2.5 },
			],
			deletedRanges: [{ start: 0.9, end: 1.6 }],
		});
		expect(next.map((t) => t.id)).toEqual(["w0", "w2"]);
		expect(next.find((t) => t.id === "w2")).toMatchObject({
			start: 1.3,
			end: 1.8,
		});
	});

	test("shifts words whose start sits inside a padded pause cut", () => {
		// Pause 2–3s with 0.04s padding → [1.96, 3.04]. Next word starts at 3.0.
		const next = remapTokensAfterDeletes({
			tokens: [
				{ kind: "word", id: "w0", text: "前", start: 1.5, end: 2.0 },
				{ kind: "pause", id: "p0", start: 2.0, end: 3.0 },
				{ kind: "word", id: "w1", text: "后", start: 3.0, end: 3.5 },
			],
			deletedRanges: [{ start: 1.96, end: 3.04 }],
		});
		expect(next.map((t) => t.id)).toEqual(["w0", "w1"]);
		expect(next.find((t) => t.id === "w0")).toMatchObject({
			start: 1.5,
			end: 1.96,
		});
		expect(next.find((t) => t.id === "w1")).toMatchObject({
			start: 1.96,
			end: 2.42,
		});
	});
});

describe("remapSegmentsAfterDeletes", () => {
	test("rebuilds ASR segments onto the shortened timeline", () => {
		const next = remapSegmentsAfterDeletes({
			segments: [
				{
					text: "ab",
					start: 0,
					end: 1.5,
					words: [
						{ text: "a", start: 0, end: 0.5 },
						{ text: "b", start: 1.0, end: 1.5 },
					],
				},
				{
					text: "c",
					start: 2.0,
					end: 2.5,
					words: [{ text: "c", start: 2.0, end: 2.5 }],
				},
			],
			deletedRanges: [{ start: 0.9, end: 1.6 }],
		});
		expect(next).toEqual([
			{
				text: "a",
				start: 0,
				end: 0.5,
				words: [{ text: "a", start: 0, end: 0.5 }],
			},
			{
				text: "c",
				start: 1.3,
				end: 1.8,
				words: [{ text: "c", start: 1.3, end: 1.8 }],
			},
		]);
	});

	test("keeps neighboring caption segments when only a pause is cut", () => {
		// Padding around a pause often nicks adjacent segment edges.
		const next = remapSegmentsAfterDeletes({
			segments: [
				{ text: "前一句", start: 0, end: 2.0 },
				{ text: "后一句", start: 3.0, end: 5.0 },
			],
			deletedRanges: [{ start: 1.96, end: 3.04 }],
		});
		expect(next).toHaveLength(2);
		expect(next[0]).toMatchObject({
			text: "前一句",
			start: 0,
			end: 1.96,
		});
		expect(next[1]).toMatchObject({
			text: "后一句",
			start: 1.96,
			end: 3.92,
		});
	});
});
