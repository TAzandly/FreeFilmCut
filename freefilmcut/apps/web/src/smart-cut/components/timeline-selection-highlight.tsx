"use client";

import { useMemo } from "react";
import { useEditor } from "@/editor/use-editor";
import { selectionToPaddedRanges } from "@/smart-cut/selection";
import { localSecToTimelineTicks } from "@/smart-cut/time";
import { useSmartCutStore } from "@/smart-cut/store";
import { computeTrackExpansionHeight } from "@/timeline/components/expanded-layout";
import { TIMELINE_CONTENT_TOP_PADDING_PX } from "@/timeline/components/layout";
import { TIMELINE_LAYERS } from "@/timeline/components/layers";
import {
	getCumulativeHeightBefore,
	getTrackHeight,
} from "@/timeline/components/track-layout";
import { useScrollPosition } from "@/timeline/hooks/use-scroll-position";
import { timelineTimeToPixels } from "@/timeline/pixel-utils";
import type { TimelineTrack } from "@/timeline";
import { useTimelineStore } from "@/timeline/timeline-store";
import { TICKS_PER_SECOND } from "@/wasm";
import type { RefObject } from "react";

const SMART_CUT_PADDING_SEC = 0.04;

interface SmartCutTimelineSelectionHighlightProps {
	zoomLevel: number;
	tracksScrollRef: RefObject<HTMLDivElement | null>;
}

export function SmartCutTimelineSelectionHighlight({
	zoomLevel,
	tracksScrollRef,
}: SmartCutTimelineSelectionHighlightProps) {
	const editor = useEditor();
	const isOpen = useSmartCutStore((s) => s.isOpen);
	const target = useSmartCutStore((s) => s.target);
	const tokens = useSmartCutStore((s) => s.tokens);
	const selectedIds = useSmartCutStore((s) => s.selectedIds);
	const expandedElementIds = useTimelineStore((s) => s.expandedElementIds);
	const { scrollLeft } = useScrollPosition({ scrollRef: tracksScrollRef });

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
		const element = track.elements.find((el) => el.id === target.elementId);
		if (!element) {
			return null;
		}

		const clipDurationSec = element.duration / TICKS_PER_SECOND;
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

		const rects = ranges.map((range) => {
			const startTicks = localSecToTimelineTicks({
				localSec: range.start,
				elementStartTime: element.startTime,
			});
			const endTicks = localSecToTimelineTicks({
				localSec: range.end,
				elementStartTime: element.startTime,
			});
			const left =
				timelineTimeToPixels({ time: startTicks, zoomLevel }) - scrollLeft;
			const width = Math.max(
				2,
				timelineTimeToPixels({ time: endTicks, zoomLevel }) -
					timelineTimeToPixels({ time: startTicks, zoomLevel }),
			);
			return { left, width };
		});

		return { top, height, rects };
	}, [
		isOpen,
		target,
		selectedIds,
		selectedKey,
		tokens,
		tracks,
		expandedElementIds,
		zoomLevel,
		scrollLeft,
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