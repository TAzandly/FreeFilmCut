import type { SmartCutToken, SmartCutWord } from "@/smart-cut/types";

export function detectPauses({
	words,
	pauseMinSec,
	suggestPauseSec,
}: {
	words: SmartCutWord[];
	pauseMinSec: number;
	suggestPauseSec: number;
}): SmartCutToken[] {
	const pauses: SmartCutToken[] = [];
	for (let i = 0; i < words.length - 1; i++) {
		const prev = words[i]!;
		const next = words[i + 1]!;
		const gap = next.start - prev.end;
		if (gap >= pauseMinSec) {
			pauses.push({
				kind: "pause",
				id: `pause-${i}`,
				start: prev.end,
				end: next.start,
				suggested: gap >= suggestPauseSec,
			});
		}
	}
	return pauses;
}