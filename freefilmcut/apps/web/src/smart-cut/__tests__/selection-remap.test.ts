import { describe, expect, test } from "bun:test";
import { selectionToPaddedRanges } from "@/smart-cut/selection";
import { remapTokensAfterDeletes } from "@/smart-cut/remap-tokens";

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
});