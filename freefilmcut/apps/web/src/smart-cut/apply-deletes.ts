import {
	BatchCommand,
	DeleteElementsCommand,
	SplitElementsCommand,
	type Command,
} from "@/commands";
import type { EditorCore } from "@/core";
import {
	getContiguousMediaChain,
	getMediaChainDurationSec,
	splitVirtualRangeAcrossChain,
} from "@/smart-cut/media-chain";
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

/** Runs one timeline command with ripple, without adding a history entry. */
function runSmartCutCommand({
	editor,
	command,
}: {
	editor: EditorCore;
	command: Command;
}): void {
	const beforeTracks = editor.command.isRippleEnabled
		? (editor.scenes.getActiveSceneOrNull()?.tracks ?? null)
		: null;
	command.execute();
	if (!editor.command.isRippleEnabled || !beforeTracks) {
		return;
	}
	const afterTracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!afterTracks) {
		return;
	}
	const adjustments = computeRippleAdjustments({
		beforeTracks,
		afterTracks,
	});
	if (adjustments.length === 0) {
		return;
	}
	const tracksWithRipple = applyRippleAdjustments({
		tracks: afterTracks,
		adjustments,
	});
	editor.timeline.updateTracks(tracksWithRipple);
}

const RANGE_EPSILON_SEC = 1e-3;
const TIMELINE_EPSILON_TICKS = 1;

export function planClipDeletes({
	clipDurationSec,
	ranges,
}: {
	clipDurationSec: number;
	ranges: Array<{ start: number; end: number }>;
}): Array<{ localStart: number; localEnd: number }> {
	const clamped = ranges
		.map((range) => ({
			localStart: Math.max(0, range.start),
			localEnd: Math.min(clipDurationSec, range.end),
		}))
		.filter((range) => range.localEnd - range.localStart > RANGE_EPSILON_SEC)
		.sort((a, b) => a.localStart - b.localStart);

	const merged: Array<{ localStart: number; localEnd: number }> = [];
	for (const range of clamped) {
		const last = merged[merged.length - 1];
		if (
			last &&
			range.localStart <= last.localEnd + RANGE_EPSILON_SEC
		) {
			last.localEnd = Math.max(last.localEnd, range.localEnd);
		} else {
			merged.push({ ...range });
		}
	}

	return merged.sort((a, b) => b.localStart - a.localStart);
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

	const initialChain = getContiguousMediaChain({
		track,
		mediaId,
		elementId,
	});
	const clipDurationSec =
		initialChain.length > 0
			? getMediaChainDurationSec({ chain: initialChain })
			: initialElement.duration / TICKS_PER_SECOND;
	const plan = planClipDeletes({
		clipDurationSec,
		ranges: rangesLocalSec,
	});
	if (plan.length === 0) {
		return { survivingElementId: initialElement.id };
	}

	const prevRipple = editor.command.isRippleEnabled;
	editor.command.isRippleEnabled = true;
	const appliedCommands: Command[] = [];
	try {
		for (const { localStart, localEnd } of plan) {
			const currentTrack = editor.timeline.getTrackById({ trackId });
			if (!currentTrack) {
				throw new Error(
					`Smart cut delete failed: track "${trackId}" not found after prior cuts`,
				);
			}

			const chain = getContiguousMediaChain({
				track: currentTrack,
				mediaId,
				elementId:
					findLeftmostSurvivor({ track: currentTrack, mediaId })?.id ??
					elementId,
			});
			if (chain.length === 0) {
				throw new Error(
					`Smart cut delete failed: no media chain for "${mediaId}" on track "${trackId}"`,
				);
			}

			const segmentCuts = splitVirtualRangeAcrossChain({
				chain,
				localStart,
				localEnd,
			});
			if (segmentCuts.length === 0) {
				throw new Error(
					`Smart cut delete failed: no clip segment covers ${localStart.toFixed(3)}s–${localEnd.toFixed(3)}s on track "${trackId}"`,
				);
			}

			// Delete back-to-front within this virtual range so later segments stay valid.
			for (const cut of [...segmentCuts].reverse()) {
				const covering =
					findElementCoveringTimelineRange({
						track: editor.timeline.getTrackById({ trackId }) ?? currentTrack,
						mediaId,
						cutStartTicks: cut.cutStartTicks,
						cutEndTicks: cut.cutEndTicks,
					}) ??
					(editor.timeline.getTrackById({ trackId }) ?? currentTrack).elements.find(
						(el) => el.id === cut.elementId,
					);
				if (!covering) {
					throw new Error(
						`Smart cut delete failed: segment ${cut.elementId} missing for ${localStart.toFixed(3)}s–${localEnd.toFixed(3)}s`,
					);
				}

				const isHead = cut.localStartOnElement <= RANGE_EPSILON_SEC;
				const isTail =
					cut.localEndOnElement >= cut.elementDurationSec - RANGE_EPSILON_SEC;

				if (isHead && isTail) {
					const deleteCommand = new DeleteElementsCommand({
						elements: [{ trackId, elementId: covering.id }],
					});
					runSmartCutCommand({ editor, command: deleteCommand });
					appliedCommands.push(deleteCommand);
				} else if (isHead) {
					const splitCommand = new SplitElementsCommand({
						elements: [{ trackId, elementId: covering.id }],
						splitTime: cut.cutEndTicks,
					});
					runSmartCutCommand({ editor, command: splitCommand });
					appliedCommands.push(splitCommand);

					const deleteCommand = new DeleteElementsCommand({
						elements: [{ trackId, elementId: covering.id }],
					});
					runSmartCutCommand({ editor, command: deleteCommand });
					appliedCommands.push(deleteCommand);
				} else if (isTail) {
					const splitCommand = new SplitElementsCommand({
						elements: [{ trackId, elementId: covering.id }],
						splitTime: cut.cutStartTicks,
					});
					runSmartCutCommand({ editor, command: splitCommand });
					appliedCommands.push(splitCommand);

					const rightId = splitCommand.getRightSideElements()[0]?.elementId;
					if (!rightId) {
						throw new Error(
							`Smart cut delete failed: tail split at ${localStart.toFixed(3)}s did not produce a right segment`,
						);
					}
					const deleteCommand = new DeleteElementsCommand({
						elements: [{ trackId, elementId: rightId }],
					});
					runSmartCutCommand({ editor, command: deleteCommand });
					appliedCommands.push(deleteCommand);
				} else {
					const endSplitCommand = new SplitElementsCommand({
						elements: [{ trackId, elementId: covering.id }],
						splitTime: cut.cutEndTicks,
					});
					runSmartCutCommand({ editor, command: endSplitCommand });
					appliedCommands.push(endSplitCommand);

					const startSplitCommand = new SplitElementsCommand({
						elements: [{ trackId, elementId: covering.id }],
						splitTime: cut.cutStartTicks,
					});
					runSmartCutCommand({ editor, command: startSplitCommand });
					appliedCommands.push(startSplitCommand);

					const middleId =
						startSplitCommand.getRightSideElements()[0]?.elementId;
					if (!middleId) {
						throw new Error(
							`Smart cut delete failed: middle cut ${localStart.toFixed(3)}s–${localEnd.toFixed(3)}s did not produce a segment to delete`,
						);
					}
					const deleteCommand = new DeleteElementsCommand({
						elements: [{ trackId, elementId: middleId }],
					});
					runSmartCutCommand({ editor, command: deleteCommand });
					appliedCommands.push(deleteCommand);
				}
			}
		}

		if (appliedCommands.length > 0) {
			const batch =
				appliedCommands.length === 1
					? appliedCommands[0]!
					: new BatchCommand(appliedCommands);
			editor.command.push({ command: batch });
		}
	} catch (error) {
		for (const command of [...appliedCommands].reverse()) {
			command.undo();
		}
		throw error;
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