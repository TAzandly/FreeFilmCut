import { describe, expect, test } from "bun:test";
import {
	buildCaptionCuesFromTokens,
	tokensToTranscriptionSegments,
} from "@/smart-cut/captions-from-tokens";
import { buildCaptionChunks } from "@/transcription/caption";
import type { TranscriptionSegment } from "@/transcription/types";

describe("tokensToTranscriptionSegments", () => {
	test("breaks segments at 0.6s word gaps as fallback", () => {
		const segments = tokensToTranscriptionSegments({
			tokens: [
				{ kind: "word", id: "w0", text: "今天", start: 0, end: 0.4 },
				{ kind: "word", id: "w1", text: "天气不错", start: 0.4, end: 1.0 },
				{ kind: "pause", id: "p0", start: 1.0, end: 1.6 },
				{ kind: "word", id: "w2", text: "我们出去", start: 1.6, end: 2.2 },
			],
		});
		expect(segments).toHaveLength(2);
		expect(segments[0]?.text).toBe("今天天气不错");
		expect(segments[1]?.text).toBe("我们出去");
	});
});

describe("buildCaptionCuesFromTokens", () => {
	test("matches Captions panel when ASR segments are provided", () => {
		const segments: TranscriptionSegment[] = [
			{ text: "今天天气不错。", start: 0, end: 1.0 },
			{ text: "我们出去走走看看风景好不好", start: 1.5, end: 3.5 },
		];
		const tokens = [
			{ kind: "word" as const, id: "w0", text: "今天", start: 0, end: 0.3 },
			{ kind: "word" as const, id: "w1", text: "天气", start: 0.3, end: 0.6 },
			{ kind: "word" as const, id: "w2", text: "不错。", start: 0.6, end: 1.0 },
			{ kind: "pause" as const, id: "p0", start: 1.0, end: 1.5 },
			{ kind: "word" as const, id: "w3", text: "我们", start: 1.5, end: 1.8 },
			{ kind: "word" as const, id: "w4", text: "出去", start: 1.8, end: 2.1 },
			{
				kind: "word" as const,
				id: "w5",
				text: "走走看看风景好不好",
				start: 2.1,
				end: 3.5,
			},
		];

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
	});

	test("ignores pause and repeat tokens for caption text", () => {
		const cues = buildCaptionCuesFromTokens({
			tokens: [
				{ kind: "pause", id: "p0", start: 0, end: 0.5 },
				{ kind: "word", id: "w0", text: " hello", start: 0.5, end: 0.9 },
				{ kind: "word", id: "w1", text: " world", start: 0.9, end: 1.3 },
				{
					kind: "repeat",
					id: "r0",
					start: 1.3,
					end: 1.6,
					wordIds: ["w0"],
				},
			],
			minDurationSec: 0.2,
		});
		expect(cues.length).toBe(1);
		expect(cues[0]?.text).toBe("hello world");
		expect(cues[0]?.localStartSec).toBe(0.5);
	});
});
