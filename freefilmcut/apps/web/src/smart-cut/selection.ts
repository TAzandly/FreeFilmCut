import type { SmartCutRange, SmartCutToken } from "@/smart-cut/types";

export function selectionToPaddedRanges({
	tokens,
	selectedIds,
	paddingSec,
	clipDurationSec,
}: {
	tokens: SmartCutToken[];
	selectedIds: Set<string>;
	paddingSec: number;
	clipDurationSec: number;
}): SmartCutRange[] {
	const padded: SmartCutRange[] = [];
	for (const token of tokens) {
		if (!selectedIds.has(token.id)) continue;
		padded.push({
			start: Math.max(0, token.start - paddingSec),
			end: Math.min(clipDurationSec, token.end + paddingSec),
		});
	}
	if (padded.length === 0) return [];

	padded.sort((a, b) => a.start - b.start || a.end - b.end);

	const merged: SmartCutRange[] = [{ ...padded[0]! }];
	for (let i = 1; i < padded.length; i++) {
		const current = padded[i]!;
		const last = merged[merged.length - 1]!;
		if (current.start <= last.end) {
			last.end = Math.max(last.end, current.end);
		} else {
			merged.push({ ...current });
		}
	}
	return merged;
}