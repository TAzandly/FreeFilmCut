import { normalizeFillerText } from "@/smart-cut/fillers";
import type { SmartCutToken, SmartCutWord } from "@/smart-cut/types";

const MAX_WINDOW = 4;
const PAUSE_GAP_SEC = 0.35;

type RepeatToken = Extract<SmartCutToken, { kind: "repeat" }>;

function normalizedWindowText(words: SmartCutWord[], start: number, size: number): string {
	return words
		.slice(start, start + size)
		.map((w) => normalizeFillerText(w.text))
		.join("");
}

function spansOverlap(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
	return a.start < b.end && b.start < a.end;
}

export function detectRepeats({
	words,
	minWords = 2,
}: {
	words: SmartCutWord[];
	minWords?: number;
}): RepeatToken[] {
	const repeats: RepeatToken[] = [];
	const windowMin = Math.max(2, minWords);

	for (let size = windowMin; size <= Math.min(MAX_WINDOW, words.length); size++) {
		for (let i = 0; i <= words.length - size; i++) {
			const textA = normalizedWindowText(words, i, size);
			if (!textA) continue;

			for (let j = i + 1; j <= words.length - size; j++) {
				if (j <= i) continue;
				const textB = normalizedWindowText(words, j, size);
				if (textA !== textB) continue;

				const continues = j + size < words.length;
				const gap = words[j]!.start - words[i + size - 1]!.end;
				const restartAfterPause = gap >= PAUSE_GAP_SEC;
				if (!continues && !restartAfterPause) continue;

				const start = words[i]!.start;
				const end = words[i + size - 1]!.end;
				const candidate = {
					start,
					end,
					wordIds: words.slice(i, i + size).map((w) => w.id),
				};

				if (repeats.some((r) => spansOverlap(r, candidate))) continue;

				repeats.push({
					kind: "repeat",
					id: `repeat-${repeats.length}`,
					start: candidate.start,
					end: candidate.end,
					wordIds: candidate.wordIds,
					suggested: true,
				});
			}
		}
	}

	return repeats.sort((a, b) => a.start - b.start);
}