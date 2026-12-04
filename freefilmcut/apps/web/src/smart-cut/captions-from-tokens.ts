import type { SmartCutParagraph, SmartCutToken } from "@/smart-cut/types";
import { buildCaptionChunks } from "@/transcription/caption";
import {
	MIN_CAPTION_DURATION_SECONDS,
	WORD_SEGMENT_GAP_SEC,
} from "@/transcription/caption-defaults";
import type {
	CaptionChunk,
	TranscriptionSegment,
	TranscriptionWord,
} from "@/transcription/types";

export type SmartCutCaptionCue = {
	text: string;
	/** Virtual clip-local seconds (concatenated media chain). */
	localStartSec: number;
	localEndSec: number;
};

type WordToken = Extract<SmartCutToken, { kind: "word" }>;

/**
 * Fallback when ASR segments are missing: rebuild runs at WORD_SEGMENT_GAP_SEC
 * (same constant as Captions panel word→segment rebuild).
 */
export function tokensToTranscriptionSegments({
	tokens,
	gapSec = WORD_SEGMENT_GAP_SEC,
}: {
	tokens: SmartCutToken[];
	gapSec?: number;
}): TranscriptionSegment[] {
	const segments: TranscriptionSegment[] = [];
	let words: TranscriptionWord[] = [];

	const flush = () => {
		if (words.length === 0) return;
		segments.push({
			text: words.map((word) => word.text).join(""),
			start: words[0]!.start,
			end: words[words.length - 1]!.end,
			words: [...words],
		});
		words = [];
	};

	for (const token of tokens) {
		if (token.kind === "pause" || token.kind === "repeat") {
			continue;
		}
		if (words.length > 0) {
			const prev = words[words.length - 1]!;
			if (token.start - prev.end >= gapSec) {
				flush();
			}
		}
		words.push({
			text: token.text,
			start: token.start,
			end: token.end,
		});
	}
	flush();
	return segments;
}

function captionChunksForSmartCut({
	tokens,
	segments,
	minDurationSec = MIN_CAPTION_DURATION_SECONDS,
}: {
	tokens: SmartCutToken[];
	segments?: TranscriptionSegment[] | null;
	minDurationSec?: number;
}): CaptionChunk[] {
	const source =
		segments && segments.length > 0
			? segments
			: tokensToTranscriptionSegments({ tokens });
	if (source.length === 0) return [];
	return buildCaptionChunks({
		segments: source,
		minDuration: minDurationSec,
	});
}

function findChunkIndex({
	chunks,
	time,
}: {
	chunks: CaptionChunk[];
	time: number;
}): number {
	for (let i = 0; i < chunks.length; i++) {
		const chunk = chunks[i]!;
		const end = chunk.startTime + chunk.duration;
		if (time >= chunk.startTime - 1e-3 && time < end + 1e-3) {
			return i;
		}
	}

	let best = 0;
	let bestDist = Infinity;
	for (let i = 0; i < chunks.length; i++) {
		const chunk = chunks[i]!;
		const mid = chunk.startTime + chunk.duration / 2;
		const dist = Math.abs(mid - time);
		if (dist < bestDist) {
			bestDist = dist;
			best = i;
		}
	}
	return best;
}

/**
 * Auto captions / AI clipper lines — prefer ASR `segments` (Captions panel path).
 * Falls back to word-gap rebuild when segments are unavailable.
 */
export function buildCaptionCuesFromTokens({
	tokens,
	segments,
	minDurationSec = MIN_CAPTION_DURATION_SECONDS,
}: {
	tokens: SmartCutToken[];
	segments?: TranscriptionSegment[] | null;
	minDurationSec?: number;
}): SmartCutCaptionCue[] {
	const chunks = captionChunksForSmartCut({
		tokens,
		segments,
		minDurationSec,
	});
	return chunks.map((chunk) => ({
		text: chunk.text,
		localStartSec: chunk.startTime,
		localEndSec: chunk.startTime + chunk.duration,
	}));
}

/**
 * AI clipper paragraphs — same `buildCaptionChunks` grouping as Captions panel
 * when ASR segments are provided.
 */
export function splitParagraphs({
	tokens,
	segments,
}: {
	tokens: SmartCutToken[];
	segments?: TranscriptionSegment[] | null;
}): SmartCutParagraph[] {
	if (tokens.length === 0) return [];

	const chunks = captionChunksForSmartCut({ tokens, segments });
	if (chunks.length === 0) {
		return [
			{
				id: "p0",
				tokenIds: tokens.map((token) => token.id),
			},
		];
	}

	const buckets: string[][] = chunks.map(() => []);
	let lastIndex = 0;

	for (const token of tokens) {
		const time =
			token.kind === "word"
				? (token.start + token.end) / 2
				: token.start;
		lastIndex = findChunkIndex({ chunks, time });
		buckets[lastIndex]!.push(token.id);
	}

	return buckets
		.filter((tokenIds) => tokenIds.length > 0)
		.map((tokenIds, index) => ({
			id: `p${index}`,
			tokenIds,
		}));
}
