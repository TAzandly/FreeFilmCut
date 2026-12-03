import { describe, expect, test } from "bun:test";
import { detectPauses } from "@/smart-cut/detect-pauses";
import { detectFillers } from "@/smart-cut/detect-fillers";
import type { SmartCutWord } from "@/smart-cut/types";

const words: SmartCutWord[] = [
	{ id: "w0", text: "今天", start: 0, end: 0.3 },
	{ id: "w1", text: "呃", start: 0.9, end: 1.0 },
	{ id: "w2", text: "我们", start: 1.05, end: 1.3 },
];

describe("detectPauses", () => {
	test("inserts pause when gap >= 0.35s", () => {
		const tokens = detectPauses({ words, pauseMinSec: 0.35, suggestPauseSec: 0.5 });
		const pause = tokens.find((t) => t.kind === "pause");
		expect(pause).toMatchObject({
			kind: "pause",
			start: 0.3,
			end: 0.9,
			suggested: true,
		});
	});
});

describe("detectFillers", () => {
	test("marks 呃 as filler suggested", () => {
		const marked = detectFillers({ words });
		expect(marked.find((w) => w.id === "w1")).toMatchObject({
			isFiller: true,
			suggested: true,
		});
	});
});