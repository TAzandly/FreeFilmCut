import { describe, expect, test } from "bun:test";
import { buildTranscript } from "@/smart-cut/build-transcript";

describe("buildTranscript", () => {
	test("interleaves pauses and words into paragraphs", () => {
		const doc = buildTranscript({
			words: [
				{ text: "你好", start: 0, end: 0.2 },
				{ text: "呃", start: 0.9, end: 1.0 },
				{ text: "世界", start: 1.05, end: 1.3 },
			],
		});
		expect(doc.tokens.some((t) => t.kind === "pause")).toBe(true);
		expect(doc.tokens.some((t) => t.kind === "word" && t.isFiller)).toBe(true);
		expect(doc.paragraphs.length).toBeGreaterThan(0);
	});
});