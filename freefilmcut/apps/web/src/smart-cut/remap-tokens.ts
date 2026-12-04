import type { SmartCutRange, SmartCutToken } from "@/smart-cut/types";
import type {
	TranscriptionSegment,
	TranscriptionWord,
} from "@/transcription/types";

const MS_SCALE = 1000;

function roundSec(value: number): number {
	return Math.round(value * MS_SCALE) / MS_SCALE;
}

/**
 * Length of deleted media that falls strictly before `time` on the original
 * timeline — i.e. overlap of [0, time) with every deleted range.
 *
 * Must count partial overlap when `time` sits inside a cut (padding often puts
 * the next word's start inside the padded delete). The old `range.end <= time`
 * check skipped those and left post-cut tokens unshifted → caption drift.
 */
function deletedLengthBefore(time: number, deletedRanges: SmartCutRange[]): number {
	let total = 0;
	for (const range of deletedRanges) {
		if (range.start >= time) continue;
		total += Math.min(range.end, time) - range.start;
	}
	return roundSec(total);
}

function remapInterval({
	start,
	end,
	deletedRanges,
}: {
	start: number;
	end: number;
	deletedRanges: SmartCutRange[];
}): { start: number; end: number } | null {
	const nextStart = roundSec(start - deletedLengthBefore(start, deletedRanges));
	const nextEnd = roundSec(end - deletedLengthBefore(end, deletedRanges));
	if (nextEnd - nextStart < 1e-3) {
		return null;
	}
	return { start: nextStart, end: nextEnd };
}

export function remapTokensAfterDeletes({
	tokens,
	deletedRanges,
}: {
	tokens: SmartCutToken[];
	deletedRanges: SmartCutRange[];
}): SmartCutToken[] {
	const next: SmartCutToken[] = [];
	for (const token of tokens) {
		const remapped = remapInterval({
			start: token.start,
			end: token.end,
			deletedRanges,
		});
		if (!remapped) continue;
		next.push({
			...token,
			start: remapped.start,
			end: remapped.end,
		});
	}
	return next;
}

function remapWord({
	word,
	deletedRanges,
}: {
	word: TranscriptionWord;
	deletedRanges: SmartCutRange[];
}): TranscriptionWord | null {
	const remapped = remapInterval({
		start: word.start,
		end: word.end,
		deletedRanges,
	});
	if (!remapped) return null;
	return {
		...word,
		start: remapped.start,
		end: remapped.end,
	};
}

/**
 * Shift / compress ASR segments onto the post-delete virtual clip timeline so
 * Auto captions stay aligned with the shortened media chain.
 *
 * Neighboring cues that only touch a padded pause cut are trimmed via the
 * [0,t) overlap formula — never dropped wholesale.
 */
export function remapSegmentsAfterDeletes({
	segments,
	deletedRanges,
}: {
	segments: TranscriptionSegment[];
	deletedRanges: SmartCutRange[];
}): TranscriptionSegment[] {
	if (deletedRanges.length === 0) return segments;

	const next: TranscriptionSegment[] = [];
	for (const segment of segments) {
		if (segment.words && segment.words.length > 0) {
			const words = segment.words
				.map((word) => remapWord({ word, deletedRanges }))
				.filter((word): word is TranscriptionWord => word !== null);
			if (words.length === 0) continue;
			next.push({
				text: words.map((word) => word.text).join(""),
				start: words[0]!.start,
				end: words[words.length - 1]!.end,
				words,
			});
			continue;
		}

		const remapped = remapInterval({
			start: segment.start,
			end: segment.end,
			deletedRanges,
		});
		if (!remapped) continue;
		next.push({
			...segment,
			start: remapped.start,
			end: remapped.end,
		});
	}
	return next;
}
