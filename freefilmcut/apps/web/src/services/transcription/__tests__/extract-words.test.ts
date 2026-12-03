import { describe, expect, test } from "bun:test";
import { extractWordsFromAsrChunks } from "@/services/transcription/extract-words";

describe("extractWordsFromAsrChunks", () => {
	test("maps word chunks to TranscriptionWord", () => {
		const words = extractWordsFromAsrChunks({
			chunks: [
				{ text: " 你好 ", timestamp: [0.1, 0.4] },
				{ text: "世界", timestamp: [0.45, 0.8] },
			],
			audioDurationSec: 1,
		});
		expect(words).toEqual([
			{ text: "你好", start: 0.1, end: 0.4 },
			{ text: "世界", start: 0.45, end: 0.8 },
		]);
	});

	test("fills null end with audio duration", () => {
		const words = extractWordsFromAsrChunks({
			chunks: [{ text: "尾", timestamp: [0.9, null] }],
			audioDurationSec: 1.2,
		});
		expect(words[0]?.end).toBe(1.2);
	});
});