import { splitParagraphs } from "@/smart-cut/captions-from-tokens";
import { detectFillers } from "@/smart-cut/detect-fillers";
import { detectPauses } from "@/smart-cut/detect-pauses";
import { detectRepeats } from "@/smart-cut/detect-repeats";
import type { SmartCutParagraph, SmartCutToken, SmartCutWord } from "@/smart-cut/types";
import type { TranscriptionSegment } from "@/transcription/types";

/** Pause markers for cut suggestions (independent of caption paragraph breaks). */
const PAUSE_MIN_SEC = 0.35;

export type TranscriptWordInput = {
	text: string;
	start: number;
	end: number;
};

export { splitParagraphs };

export function buildTranscript({
	words,
	segments,
}: {
	words: TranscriptWordInput[];
	segments?: TranscriptionSegment[] | null;
}): {
	tokens: SmartCutToken[];
	paragraphs: SmartCutParagraph[];
	segments: TranscriptionSegment[];
} {
	const withIds: SmartCutWord[] = words.map((word, index) => ({
		id: `w${index}`,
		...word,
	}));

	const marked = detectFillers({ words: withIds });
	const pauses = detectPauses({
		words: marked,
		pauseMinSec: PAUSE_MIN_SEC,
		suggestPauseSec: 0.5,
	});

	const tokens: SmartCutToken[] = [];
	let pauseIdx = 0;
	for (let i = 0; i < marked.length; i++) {
		const word = marked[i]!;
		tokens.push({ kind: "word", ...word });
		const pause = pauses[pauseIdx];
		if (pause && pause.start === word.end) {
			tokens.push(pause);
			pauseIdx++;
		}
	}

	const repeats = detectRepeats({ words: marked, minWords: 2 });
	const repeatWordIds = new Set(repeats.flatMap((r) => r.wordIds));

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]!;
		if (token.kind === "word" && repeatWordIds.has(token.id)) {
			tokens[i] = { ...token, suggested: true };
		}
	}

	for (const repeat of repeats) {
		const insertAt = tokens.findIndex(
			(t) => t.kind === "word" && t.id === repeat.wordIds[repeat.wordIds.length - 1],
		);
		const at = insertAt >= 0 ? insertAt + 1 : tokens.length;
		tokens.splice(at, 0, repeat);
	}

	const asrSegments = segments?.filter((segment) => segment.text.trim()) ?? [];
	const paragraphs = splitParagraphs({
		tokens,
		segments: asrSegments.length > 0 ? asrSegments : null,
	});

	return {
		tokens,
		paragraphs,
		segments: asrSegments,
	};
}
