import type { SmartCutRange, SmartCutToken } from "@/smart-cut/types";

const MS_SCALE = 1000;

function roundSec(value: number): number {
	return Math.round(value * MS_SCALE) / MS_SCALE;
}

function isFullyInsideToken(range: SmartCutRange, token: SmartCutToken): boolean {
	return token.start >= range.start && token.end <= range.end;
}

function deletedLengthBefore(time: number, deletedRanges: SmartCutRange[]): number {
	let total = 0;
	for (const range of deletedRanges) {
		if (range.end <= time) {
			total += roundSec(range.end - range.start);
		}
	}
	return total;
}

function isDeleted(token: SmartCutToken, deletedRanges: SmartCutRange[]): boolean {
	return deletedRanges.some((range) => isFullyInsideToken(range, token));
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
		if (isDeleted(token, deletedRanges)) continue;
		const shift = deletedLengthBefore(token.start, deletedRanges);
		if (shift === 0) {
			next.push(token);
			continue;
		}
		next.push({
			...token,
			start: roundSec(token.start - shift),
			end: roundSec(token.end - shift),
		});
	}
	return next;
}