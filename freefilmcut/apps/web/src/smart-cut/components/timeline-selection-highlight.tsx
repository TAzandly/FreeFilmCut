"use client";

import { useEffect, useMemo } from "react";
import { useEditor } from "@/editor/use-editor";
import {
	getContiguousMediaChain,
	getMediaChainDurationSec,
	virtualLocalSecToTimelineTicks,
} from "@/smart-cut/media-chain";
import { selectionToPaddedRanges } from "@/smart-cut/selection";
import { useSmartCutStore } from "@/smart-cut/store";
import { computeTrackExpansionHeight } from "@/timeline/components/expanded-layout";
import { TIMELINE_CONTENT_TOP_PADDING_PX } from "@/timeline/components/layout";
import { TIMELINE_LAYERS } from "@/timeline/components/layers";
import {
	getCumulativeHeightBefore,
	getTrackHeight,
} from "@/timeline/components/track-layout";
import { timelineTimeToPixels } from "@/timeline/pixel-utils";
import type { TimelineTrack } from "@/timeline";
import { useTimelineStore } from "@/timeline/timeline-store";
import type { RefObject } from "react";

const SMART_CUT_PADDING_SEC = 0.04;
const SCROLL_EDGE_PADDING_PX = 48;

interface SmartCutTimelineSelectionHighlightProps {
	zoomLevel: number;
	tracksScrollRef: RefObject<HTMLDivElement | null>;
}

function scrollSelectionIntoView({
	scrollEl,
	leftPx,
	rightPx,
	topPx,
	bottomPx,
}: {
	scrollEl: HTMLElement;
	leftPx: number;
	rightPx: number;
	topPx: number;
	bottomPx: number;
}): void {
	const {
		scrollLeft,
		scrollTop,
		clientWidth,
		clientHeight,
		scrollWidth,
		scrollHeight,
	} = scrollEl;

	let nextLeft = scrollLeft;
	let nextTop = scrollTop;

	const viewRight = scrollLeft + clientWidth;
	const fullyOutsideX = rightPx < scrollLeft || leftPx > viewRight;
	const clippedLeft = leftPx < scrollLeft + SCROLL_EDGE_PADDING_PX;
	const clippedRight = rightPx > viewRight - SCROLL_EDGE_PADDING_PX;

	if (fullyOutsideX) {
		const rangeWidth = Math.max(0, rightPx - leftPx);
		if (rangeWidth < clientWidth * 0.8) {
			nextLeft = leftPx - (clientWidth - rangeWidth) / 2;
		} else {
			nextLeft = leftPx - SCROLL_EDGE_PADDING_PX;
		}
	} else if (clippedLeft) {
		nextLeft = leftPx - SCROLL_EDGE_PADDING_PX;
	} else if (clippedRight) {
		nextLeft = rightPx - clientWidth + SCROLL_EDGE_PADDING_PX;
	}

	const viewBottom = scrollTop + clientHeight;
	const fullyOutsideY = bottomPx < scrollTop || topPx > viewBottom;
	if (fullyOutsideY || topPx < scrollTop || bottomPx > viewBottom) {
		if (bottomPx - topPx < clientHeight) {
			nextTop = topPx - Math.max(0, (clientHeight - (bottomPx - topPx)) / 2);
		} else {
			nextTop = topPx - SCROLL_EDGE_PADDING_PX;
		}
	}

	const maxLeft = Math.max(0, scrollWidth - clientWidth);
	const maxTop = Math.max(0, scrollHeight - clientHeight);
	nextLeft = Math.max(0, Math.min(maxLeft, nextLeft));
	nextTop = Math.max(0, Math.min(maxTop, nextTop));

	if (nextLeft !== scrollLeft) {
		scrollEl.scrollLeft = nextLeft;
	}
	if (nextTop !== scrollTop) {
		scrollEl.scrollTop = nextTop;
	}
}

export function SmartCutTimelineSelectionHighlight({
	zoomLevel,
	tracksScrollRef,
}: SmartCutTimelineSelectionHighlightProps) {
	const isOpen = useSmartCutStore((s) => s.isOpen);
	const target = useSmartCutStore((s) => s.target);
	const tokens = useSmartCutStore((s) => s.tokens);
	const selectedIds = useSmartCutStore((s) => s.selectedIds);
	const expandedElementIds = useTimelineStore((s) => s.expandedElementIds);

	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const tracks = useMemo<TimelineTrack[]>(
		() =>
			scene
				? [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio]
				: [],
		[scene],
	);

	const selectedKey = useMemo(
		() => [...selectedIds].sort().join("|"),
		[selectedIds],
	);

	const overlay = useMemo(() => {
		if (!isOpen || !target || selectedIds.size === 0) {
			return null;
		}

		const trackIndex = tracks.findIndex((track) => track.id === target.trackId);
		if (trackIndex < 0) {
			return null;
		}

		const track = tracks[trackIndex]!;
		const chain = getContiguousMediaChain({
			track,
			mediaId: target.mediaId,
			elementId: target.elementId,
		});
		if (chain.length === 0) {
			return null;
		}

		const clipDurationSec = getMediaChainDurationSec({ chain });
		const ranges = selectionToPaddedRanges({
			tokens,
			selectedIds,
			paddingSec: SMART_CUT_PADDING_SEC,
			clipDurationSec,
		});
		if (ranges.length === 0) {
			return null;
		}

		const getTrackExpansionHeight = (index: number) => {
			const t = tracks[index];
			if (!t) return 0;
			return computeTrackExpansionHeight({ track: t, expandedElementIds });
		};

		const top =
			TIMELINE_CONTENT_TOP_PADDING_PX +
			getCumulativeHeightBefore({
				tracks,
				trackIndex,
				getExtraHeight: getTrackExpansionHeight,
			});
		const height = getTrackHeight({ type: track.type });

		// Content coordinates (inside ScrollArea) — do NOT subtract scrollLeft.
		const rects = ranges.flatMap((range) => {
			const startTicks = virtualLocalSecToTimelineTicks({
				chain,
				localSec: range.start,
			});
			const endTicks = virtualLocalSecToTimelineTicks({
				chain,
				localSec: range.end,
			});
			if (startTicks === null || endTicks === null) {
				return [];
			}
			const left = timelineTimeToPixels({ time: startTicks, zoomLevel });
			const width = Math.max(
				2,
				timelineTimeToPixels({ time: endTicks, zoomLevel }) -
					timelineTimeToPixels({ time: startTicks, zoomLevel }),
			);
			return [{ left, width }];
		});

		if (rects.length === 0) {
			return null;
		}

		const contentLeft = Math.min(...rects.map((r) => r.left));
		const contentRight = Math.max(...rects.map((r) => r.left + r.width));

		return {
			top,
			height,
			rects,
			contentLeft,
			contentRight,
			contentTop: top,
			contentBottom: top + height,
		};
	}, [
		isOpen,
		target,
		selectedIds,
		selectedKey,
		tokens,
		tracks,
		expandedElementIds,
		zoomLevel,
	]);

	useEffect(() => {
		if (!overlay) return;
		const scrollEl = tracksScrollRef.current;
		if (!scrollEl) return;

		scrollSelectionIntoView({
			scrollEl,
			leftPx: overlay.contentLeft,
			rightPx: overlay.contentRight,
			topPx: overlay.contentTop,
			bottomPx: overlay.contentBottom,
		});
	}, [
		overlay?.contentLeft,
		overlay?.contentRight,
		overlay?.contentTop,
		overlay?.contentBottom,
		selectedKey,
		tracksScrollRef,
	]);

	if (!overlay) {
		return null;
	}

	return (
		<div
			className="pointer-events-none absolute inset-0 overflow-hidden"
			style={{ zIndex: TIMELINE_LAYERS.trackContent + 2 }}
			aria-hidden
		>
			{overlay.rects.map((rect, index) => (
				<div
					key={`${rect.left}-${index}`}
					className="bg-primary/25 border-primary/40 absolute rounded-xs border"
					style={{
						top: `${overlay.top}px`,
						height: `${overlay.height}px`,
						left: `${rect.left}px`,
						width: `${rect.width}px`,
					}}
				/>
			))}
		</div>
	);
}
