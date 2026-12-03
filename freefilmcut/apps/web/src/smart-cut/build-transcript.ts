import { detectFillers } from "@/smart-cut/detect-fillers";
import { detectPauses } from "@/smart-cut/detect-pauses";
import { detectRepeats } from "@/smart-cut/detect-repeats";
import type { SmartCutParagraph, SmartCutToken, SmartCutWord } from "@/smart-cut/types";

const PARAGRAPH_PAUSE_SEC = 0.6;
const SENTENCE_END = /[。！？.!?…]+$/u;

export type TranscriptWordInput = {
	text: string;
	start: number;
	end: number;
};

export function buildTranscript({ words }: { words: TranscriptWordInput[] }): {
	tokens: SmartCutToken[];
	paragraphs: SmartCutParagraph[];
} {
	const withIds: SmartCutWord[] = words.map((word, index) => ({
		id: `w${index}`,
		...word,
	}));

	const marked = detectFillers({ words: withIds });
	const pauses = detectPauses({
		words: marked,
		pauseMinSec: 0.35,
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

	const paragraphs = splitParagraphs(tokens);

	return { tokens, paragraphs };
}

function splitParagraphs(tokens: SmartCutToken[]): SmartCutParagraph[] {
	const paragraphs: SmartCutParagraph[] = [];
	let currentIds: string[] = [];

	const flush = () => {
		if (currentIds.length === 0) return;
		paragraphs.push({ id: `p${paragraphs.length}`, tokenIds: currentIds });
		currentIds = [];
	};

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]!;
		currentIds.push(token.id);

		if (token.kind === "pause") {
			const duration = token.end - token.start;
			if (duration >= PARAGRAPH_PAUSE_SEC) {
				flush();
				continue;
			}
		}

		if (token.kind === "word" && SENTENCE_END.test(token.text)) {
			flush();
		}
	}

	flush();
	return paragraphs;
}