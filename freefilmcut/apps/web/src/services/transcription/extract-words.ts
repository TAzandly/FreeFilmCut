export type AsrChunk = {
	text?: string;
	timestamp?: [number | null, number | null] | number[];
};

export function extractWordsFromAsrChunks({
	chunks,
	audioDurationSec,
}: {
	chunks: AsrChunk[];
	audioDurationSec: number;
}): Array<{ text: string; start: number; end: number }> {
	const words: Array<{ text: string; start: number; end: number }> = [];
	for (const chunk of chunks) {
		const text = chunk.text?.trim() ?? "";
		if (!text) continue;
		const ts = chunk.timestamp;
		if (!Array.isArray(ts)) continue;
		const start = ts[0] ?? 0;
		const endRaw = ts[1];
		const end =
			endRaw == null
				? Math.max(start, audioDurationSec)
				: endRaw > start
					? endRaw
					: Math.max(start, audioDurationSec);
		words.push({ text, start, end });
	}
	return words;
}