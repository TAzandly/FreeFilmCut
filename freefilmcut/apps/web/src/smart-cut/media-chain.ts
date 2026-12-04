import type { TimelineElement, TimelineTrack } from "@/timeline";
import { roundMediaTime, TICKS_PER_SECOND } from "@/wasm";

const ABUT_EPSILON_TICKS = 2;

function getElementMediaId(element: TimelineElement): string | undefined {
	return "mediaId" in element ? element.mediaId : undefined;
}

function elementsAbut(left: TimelineElement, right: TimelineElement): boolean {
	const leftEnd = left.startTime + left.duration;
	return Math.abs(right.startTime - leftEnd) <= ABUT_EPSILON_TICKS;
}

/** Contiguous same-media segments containing `elementId`, timeline order. */
export function getContiguousMediaChain({
	track,
	mediaId,
	elementId,
}: {
	track: TimelineTrack;
	mediaId: string;
	elementId: string;
}): TimelineElement[] {
	const sorted = track.elements
		.filter((element) => getElementMediaId(element) === mediaId)
		.sort((a, b) => a.startTime - b.startTime);

	const index = sorted.findIndex((element) => element.id === elementId);
	if (index < 0) {
		return [];
	}

	let start = index;
	let end = index;
	while (start > 0 && elementsAbut(sorted[start - 1]!, sorted[start]!)) {
		start -= 1;
	}
	while (
		end < sorted.length - 1 &&
		elementsAbut(sorted[end]!, sorted[end + 1]!)
	) {
		end += 1;
	}
	return sorted.slice(start, end + 1);
}

export function getMediaChainDurationSec({
	chain,
}: {
	chain: TimelineElement[];
}): number {
	let ticks = 0;
	for (const element of chain) {
		ticks += element.duration;
	}
	return ticks / TICKS_PER_SECOND;
}

/**
 * Map continuous virtual clip-local seconds (concatenated chain) to timeline ticks.
 * After a middle smart-cut, remapped tokens live on this virtual timeline.
 */
export function virtualLocalSecToTimelineTicks({
	chain,
	localSec,
}: {
	chain: TimelineElement[];
	localSec: number;
}): number | null {
	if (chain.length === 0) {
		return null;
	}

	let remainingTicks = localSec * TICKS_PER_SECOND;
	for (const element of chain) {
		if (remainingTicks <= element.duration + ABUT_EPSILON_TICKS) {
			const clamped = Math.max(0, Math.min(remainingTicks, element.duration));
			return roundMediaTime({ time: element.startTime + clamped });
		}
		remainingTicks -= element.duration;
	}

	const last = chain[chain.length - 1]!;
	return roundMediaTime({ time: last.startTime + last.duration });
}

export type ChainSegmentCut = {
	elementId: string;
	cutStartTicks: number;
	cutEndTicks: number;
	localStartOnElement: number;
	localEndOnElement: number;
	elementDurationSec: number;
};

/** Split a virtual-local range into per-segment cuts (each fully inside one element). */
export function splitVirtualRangeAcrossChain({
	chain,
	localStart,
	localEnd,
}: {
	chain: TimelineElement[];
	localStart: number;
	localEnd: number;
}): ChainSegmentCut[] {
	const cuts: ChainSegmentCut[] = [];
	let offsetSec = 0;

	for (const element of chain) {
		const elementDurationSec = element.duration / TICKS_PER_SECOND;
		const virtualStart = offsetSec;
		const virtualEnd = offsetSec + elementDurationSec;
		const overlapStart = Math.max(localStart, virtualStart);
		const overlapEnd = Math.min(localEnd, virtualEnd);

		if (overlapEnd - overlapStart > 1e-3) {
			const localStartOnElement = overlapStart - virtualStart;
			const localEndOnElement = overlapEnd - virtualStart;
			cuts.push({
				elementId: element.id,
				cutStartTicks: roundMediaTime({
					time: element.startTime + localStartOnElement * TICKS_PER_SECOND,
				}),
				cutEndTicks: roundMediaTime({
					time: element.startTime + localEndOnElement * TICKS_PER_SECOND,
				}),
				localStartOnElement,
				localEndOnElement,
				elementDurationSec,
			});
		}

		offsetSec = virtualEnd;
	}

	return cuts;
}
