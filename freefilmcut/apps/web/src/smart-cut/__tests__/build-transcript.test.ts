import { describe, expect, test } from "bun:test";
import { buildTranscript, splitParagraphs } from "@/smart-cut/build-transcript";
import { buildCaptionCuesFromTokens } from "@/smart-cut/captions-from-tokens";
import type { SmartCutToken } from "@/smart-cut/types";
import { buildCaptionChunks } from "@/transcription/caption";
import type { TranscriptionSegment } from "@/transcription/types";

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

	test("uses ASR segments for paragraph breaks like Captions panel", () => {
		const segments: TranscriptionSegment[] = [
			{ text: "今天天气不错。", start: 0, end: 1.0 },
			{ text: "我们出去走走看看风景好不好", start: 1.5, end: 3.5 },
		];
		const doc = buildTranscript({
			words: [
				{ text: "今天", start: 0, end: 0.3 },
				{ text: "天气", start: 0.3, end: 0.6 },
				{ text: "不错。", start: 0.6, end: 1.0 },
				{ text: "我们", start: 1.5, end: 1.8 },
				{ text: "出去", start: 1.8, end: 2.1 },
				{ text: "走走看看风景好不好", start: 2.1, end: 3.5 },
			],
			segments,
		});

		const captionChunks = buildCaptionChunks({
			segments,
			minDuration: 0.2,
		});
		const wordParagraphs = doc.paragraphs.filter((paragraph) =>
			paragraph.tokenIds.some((id) => id.startsWith("w")),
		);
		expect(wordParagraphs.length).toBe(captionChunks.length);
		expect(doc.segments).toEqual(segments);
	});
});

describe("splitParagraphs", () => {
	test("follows Captions panel chunks when ASR segments are provided", () => {
		const tokens: SmartCutToken[] = [
			{ kind: "word", id: "w0", text: "今天", start: 0, end: 0.3 },
			{ kind: "word", id: "w1", text: "天气", start: 0.3, end: 0.6 },
			{ kind: "word", id: "w2", text: "不错。", start: 0.6, end: 1.0 },
			{ kind: "pause", id: "p0", start: 1.0, end: 1.5 },
			{ kind: "word", id: "w3", text: "我们", start: 1.5, end: 1.8 },
			{ kind: "word", id: "w4", text: "出去", start: 1.8, end: 2.1 },
			{ kind: "word", id: "w5", text: "走走看看风景好不好", start: 2.1, end: 3.5 },
		];
		const segments: TranscriptionSegment[] = [
			{ text: "今天天气不错。", start: 0, end: 1.0 },
			{ text: "我们出去走走看看风景好不好", start: 1.5, end: 3.5 },
		];

		const paragraphs = splitParagraphs({ tokens, segments });
		const cues = buildCaptionCuesFromTokens({
			tokens,
			segments,
			minDurationSec: 0.2,
		});
		const captionChunks = buildCaptionChunks({
			segments,
			minDuration: 0.2,
		});

		expect(cues.map((cue) => cue.text)).toEqual(
			captionChunks.map((chunk) => chunk.text),
		);
		expect(
			paragraphs.filter((paragraph) =>
				paragraph.tokenIds.some((id) => id.startsWith("w")),
			).length,
		).toBe(captionChunks.length);
	});

	test("breaks after sentence-ending punctuation without ASR segments", () => {
		const tokens: SmartCutToken[] = [
			{ kind: "word", id: "w0", text: "你好", start: 0, end: 0.2 },
			{ kind: "word", id: "w1", text: "世界。", start: 0.2, end: 0.5 },
			{ kind: "word", id: "w2", text: "再见", start: 0.5, end: 0.8 },
		];
		const paragraphs = splitParagraphs({ tokens });
		expect(paragraphs.length).toBeGreaterThanOrEqual(2);
		expect(paragraphs[0]?.tokenIds).toEqual(["w0", "w1"]);
		expect(paragraphs[1]?.tokenIds).toEqual(["w2"]);
	});
});
