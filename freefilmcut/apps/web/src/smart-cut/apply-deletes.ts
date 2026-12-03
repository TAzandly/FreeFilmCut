import type { EditorCore } from "@/core";
import { localSecToTimelineTicks } from "@/smart-cut/time";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

const RANGE_EPSILON_SEC = 1e-3;
const TIMELINE_EPSILON_TICKS = 1;

export function planClipDeletes({
	clipDurationSec,
	ranges,
}: {
	clipDurationSec: number;
	ranges: Array<{ start: number; end: number }>;
}): Array<{ localStart: number; localEnd: number }> {
	return ranges
		.map((range) => ({
			localStart: Math.max(0, range.start),
			localEnd: Math.min(clipDurationSec, range.end),
		}))
		.filter((range) => range.localEnd - range.localStart > RANGE_EPSILON_SEC)
		.sort((a, b) => b.localStart - a.localStart);
}

function getElementMediaId(element: TimelineElement): string | undefined {
	return "mediaId" in element ? element.mediaId : undefined;
}

function findElementCoveringTimelineRange({
	track,
	mediaId,
	cutStartTicks,
	cutEndTicks,
}: {
	track: TimelineTrack;
	mediaId: string;
	cutStartTicks: number;
	cutEndTicks: number;
}): TimelineElement | null {
	const matches = track.elements.filter(
		(element) => getElementMediaId(element) === mediaId,
	);

	let best: TimelineElement | null = null;
	for (const element of matches) {
		const elementEnd = element.startTime + element.duration;
		if (
			cutStartTicks >= element.startTime - TIMELINE_EPSILON_TICKS &&
			cutEndTicks <= elementEnd + TIMELINE_EPSILON_TICKS
		) {
			if (!best || element.startTime < best.startTime) {
				best = element;
			}
		}
	}
	return best;
}

function findLeftmostSurvivor({
	track,
	mediaId,
}: {
	track: TimelineTrack;
	mediaId: string;
}): TimelineElement | null {
	const matches = track.elements
		.filter((element) => getElementMediaId(element) === mediaId)
		.sort((a, b) => a.startTime - b.startTime);
	return matches[0] ?? null;
}

export function applySmartCutDeletes({
	editor,
	trackId,
	elementId,
	rangesLocalSec,
}: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	rangesLocalSec: Array<{ start: number; end: number }>;
}): { survivingElementId: string | null } {
	const track = editor.timeline.getTrackById({ trackId });
	const initialElement = track?.elements.find((element) => element.id === elementId);
	if (!track || !initialElement) {
		return { survivingElementId: null };
	}

	const mediaId = getElementMediaId(initialElement);
	if (!mediaId) {
		return { survivingElementId: null };
	}

	const anchorStartTime = initialElement.startTime;
	const clipDurationSec = initialElement.duration / TICKS_PER_SECOND;
	const plan = planClipDeletes({
		clipDurationSec,
		ranges: rangesLocalSec,
	});
	if (plan.length === 0) {
		return { survivingElementId: initialElement.id };
	}

	const prevRipple = editor.command.isRippleEnabled;
	editor.command.isRippleEnabled = true;
	try {
		for (const { localStart, localEnd } of plan) {
			const cutStartTicks = localSecToTimelineTicks({
				localSec: localStart,
				elementStartTime: anchorStartTime,
			});
			const cutEndTicks = localSecToTimelineTicks({
				localSec: localEnd,
				elementStartTime: anchorStartTime,
			});

			const currentTrack = editor.timeline.getTrackById({ trackId });
			if (!currentTrack) {
				break;
			}

			const element = findElementCoveringTimelineRange({
				track: currentTrack,
				mediaId,
				cutStartTicks,
				cutEndTicks,
			});
			if (!element) {
				break;
			}

			const isHead = localStart <= RANGE_EPSILON_SEC;
			const isTail = localEnd >= clipDurationSec - RANGE_EPSILON_SEC;

			if (isHead) {
				editor.timeline.splitElements({
					elements: [{ trackId, elementId: element.id }],
					splitTime: cutEndTicks,
				});
				editor.timeline.deleteElements({
					elements: [{ trackId, elementId: element.id }],
				});
			} else if (isTail) {
				const rightPieces = editor.timeline.splitElements({
					elements: [{ trackId, elementId: element.id }],
					splitTime: cutStartTicks,
				});
				const rightId = rightPieces[0]?.elementId;
				if (rightId) {
					editor.timeline.deleteElements({
						elements: [{ trackId, elementId: rightId }],
					});
				}
			} else {
				editor.timeline.splitElements({
					elements: [{ trackId, elementId: element.id }],
					splitTime: cutEndTicks,
				});
				const middlePieces = editor.timeline.splitElements({
					elements: [{ trackId, elementId: element.id }],
					splitTime: cutStartTicks,
				});
				const middleId = middlePieces[0]?.elementId;
				if (middleId) {
					editor.timeline.deleteElements({
						elements: [{ trackId, elementId: middleId }],
					});
				}
			}
		}
	} finally {
		editor.command.isRippleEnabled = prevRipple;
	}

	const finalTrack = editor.timeline.getTrackById({ trackId });
	if (!finalTrack) {
		return { survivingElementId: null };
	}
	const survivor = findLeftmostSurvivor({ track: finalTrack, mediaId });
	return { survivingElementId: survivor?.id ?? null };
}