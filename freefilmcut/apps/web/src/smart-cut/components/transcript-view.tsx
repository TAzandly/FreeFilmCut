"use client";

import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { applySmartCutDeletes } from "@/smart-cut/apply-deletes";
import {
	getContiguousMediaChain,
	getMediaChainDurationSec,
	virtualLocalSecToTimelineTicks,
} from "@/smart-cut/media-chain";
import {
	analysisCacheKey,
	setCachedAnalysis,
} from "@/smart-cut/analyze";
import {
	remapSegmentsAfterDeletes,
	remapTokensAfterDeletes,
} from "@/smart-cut/remap-tokens";
import { selectionToPaddedRanges } from "@/smart-cut/selection";
import { syncSmartCutCaptions } from "@/smart-cut/sync-captions";
import { useSmartCutStore } from "@/smart-cut/store";
import type { SmartCutToken } from "@/smart-cut/types";
import { cn } from "@/utils/ui";
import {
	ArrowDown01Icon,
	ArrowUp01Icon,
	Delete02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type MouseEvent,
} from "react";
import { toast } from "sonner";
import { TICKS_PER_SECOND } from "@/wasm";

	const SMART_CUT_PADDING_SEC = 0.04;

function formatPauseSec(start: number, end: number): string {
	const sec = end - start;
	if (sec >= 1) {
		return `${sec.toFixed(1)}s`;
	}
	return `${sec.toFixed(2)}s`;
}

function getSelectionEndSec(
	tokens: SmartCutToken[],
	selectedIds: Set<string>,
): number | null {
	let end: number | null = null;
	for (const token of tokens) {
		if (selectedIds.has(token.id)) {
			end = end === null ? token.end : Math.max(end, token.end);
		}
	}
	return end;
}

export function TranscriptView() {
	const editor = useEditor();
	const tokens = useSmartCutStore((s) => s.tokens);
	const paragraphs = useSmartCutStore((s) => s.paragraphs);
	const segments = useSmartCutStore((s) => s.segments);
	const selectedIds = useSmartCutStore((s) => s.selectedIds);
	const setSelectedIds = useSmartCutStore((s) => s.setSelectedIds);
	const searchQuery = useSmartCutStore((s) => s.searchQuery);
	const target = useSmartCutStore((s) => s.target);
	const setAnalysis = useSmartCutStore((s) => s.setAnalysis);
	const setStatus = useSmartCutStore((s) => s.setStatus);
	const updateTargetElementId = useSmartCutStore((s) => s.updateTargetElementId);
	const captionTrackId = useSmartCutStore((s) => s.captionTrackId);
	const setCaptionTrackId = useSmartCutStore((s) => s.setCaptionTrackId);

	const tokenById = useMemo(() => {
		const map = new Map<string, SmartCutToken>();
		for (const token of tokens) {
			map.set(token.id, token);
		}
		return map;
	}, [tokens]);

	const orderedIds = useMemo(() => {
		const ids: string[] = [];
		for (const paragraph of paragraphs) {
			for (const id of paragraph.tokenIds) {
				ids.push(id);
			}
		}
		return ids;
	}, [paragraphs]);

	const selectionAnchorRef = useRef<string | null>(null);
	const [activeSearchIndex, setActiveSearchIndex] = useState(0);

	const normalizedQuery = searchQuery.trim().toLowerCase();

	const searchHits = useMemo(() => {
		if (!normalizedQuery) return [];
		return tokens
			.filter(
				(t): t is SmartCutToken & { kind: "word" } =>
					t.kind === "word" &&
					t.text.toLowerCase().includes(normalizedQuery),
			)
			.map((t) => t.id);
	}, [tokens, normalizedQuery]);

	useEffect(() => {
		setActiveSearchIndex(0);
	}, [normalizedQuery]);

	const seekToLocalSec = useCallback(
		(localSec: number) => {
			if (!target) return;
			const track = editor.timeline.getTrackById({ trackId: target.trackId });
			if (!track) return;
			const chain = getContiguousMediaChain({
				track,
				mediaId: target.mediaId,
				elementId: target.elementId,
			});
			const time = virtualLocalSecToTimelineTicks({ chain, localSec });
			if (time === null) return;
			editor.playback.seek({ time });
		},
		[editor, target],
	);

	const applySelection = useCallback(
		(next: Set<string>) => {
			setSelectedIds(next);
			const endSec = getSelectionEndSec(tokens, next);
			if (endSec !== null) {
				seekToLocalSec(endSec);
			}
		},
		[setSelectedIds, tokens, seekToLocalSec],
	);

	const handleTokenClick = useCallback(
		(event: MouseEvent, tokenId: string) => {
			const index = orderedIds.indexOf(tokenId);
			if (index < 0) return;

			if (event.shiftKey) {
				const anchor =
					selectionAnchorRef.current ?? orderedIds[0] ?? tokenId;
				const anchorIndex = orderedIds.indexOf(anchor);
				const start = Math.min(anchorIndex, index);
				const end = Math.max(anchorIndex, index);
				const rangeIds = orderedIds.slice(start, end + 1);
				if (event.metaKey || event.ctrlKey) {
					const merged = new Set(selectedIds);
					for (const id of rangeIds) merged.add(id);
					applySelection(merged);
				} else {
					applySelection(new Set(rangeIds));
				}
				return;
			}

			if (event.metaKey || event.ctrlKey) {
				const next = new Set(selectedIds);
				if (next.has(tokenId)) {
					next.delete(tokenId);
				} else {
					next.add(tokenId);
				}
				selectionAnchorRef.current = tokenId;
				applySelection(next);
				return;
			}

			// Plain click replaces selection; Ctrl/Cmd toggles multi-select above.
			selectionAnchorRef.current = tokenId;
			applySelection(new Set([tokenId]));
		},
		[orderedIds, selectedIds, applySelection],
	);

	const goToSearchHit = useCallback(
		(direction: -1 | 1) => {
			if (searchHits.length === 0) return;
			const nextIndex =
				(activeSearchIndex + direction + searchHits.length) %
				searchHits.length;
			setActiveSearchIndex(nextIndex);
			const hitId = searchHits[nextIndex];
			const token = tokenById.get(hitId!);
			if (token) {
				seekToLocalSec(token.start);
			}
		},
		[searchHits, activeSearchIndex, tokenById, seekToLocalSec],
	);

	const handleDelete = useCallback(() => {
		if (!target || selectedIds.size === 0) return;

		const track = editor.timeline.getTrackById({ trackId: target.trackId });
		const element = track?.elements.find((el) => el.id === target.elementId);
		if (!track || !element) {
			setStatus("error", "Clip is no longer on the timeline");
			return;
		}

		const chain = getContiguousMediaChain({
			track,
			mediaId: target.mediaId,
			elementId: target.elementId,
		});
		const clipDurationSec =
			chain.length > 0
				? getMediaChainDurationSec({ chain })
				: element.duration / TICKS_PER_SECOND;
		const ranges = selectionToPaddedRanges({
			tokens,
			selectedIds,
			paddingSec: SMART_CUT_PADDING_SEC,
			clipDurationSec,
		});
		if (ranges.length === 0) return;

		const joinLocalSec = ranges[0]!.start;

		try {
			const { survivingElementId } = applySmartCutDeletes({
				editor,
				trackId: target.trackId,
				elementId: target.elementId,
				rangesLocalSec: ranges,
			});

			const nextTokens = remapTokensAfterDeletes({
				tokens,
				deletedRanges: ranges,
			});
			const nextSegments = segments
				? remapSegmentsAfterDeletes({
						segments,
						deletedRanges: ranges,
					})
				: [];
			setAnalysis({
				tokens: nextTokens,
				segments: nextSegments,
			});
			// Keep analysis cache on the shortened timeline so reopen / Auto
			// captions cannot resurrect the pre-delete ASR span.
			setCachedAnalysis(
				analysisCacheKey({
					mediaId: target.mediaId,
					trimKey: target.trimKey,
				}),
				{
					tokens: nextTokens,
					segments: nextSegments,
					paragraphs: useSmartCutStore.getState().paragraphs,
				},
			);
			setSelectedIds(new Set());

			const survivorId = survivingElementId ?? target.elementId;
			if (
				survivingElementId &&
				survivingElementId !== target.elementId
			) {
				updateTargetElementId(survivingElementId);
			}

			if (captionTrackId) {
				const nextCaptionTrackId = syncSmartCutCaptions({
					editor,
					trackId: target.trackId,
					elementId: survivorId,
					mediaId: target.mediaId,
					tokens: nextTokens,
					segments: nextSegments,
					previousCaptionTrackId: captionTrackId,
				});
				setCaptionTrackId(nextCaptionTrackId);
			}

			const survivorTrack = editor.timeline.getTrackById({
				trackId: target.trackId,
			});
			const survivorChain = survivorTrack
				? getContiguousMediaChain({
						track: survivorTrack,
						mediaId: target.mediaId,
						elementId: survivorId,
					})
				: [];
			const joinTime = virtualLocalSecToTimelineTicks({
				chain: survivorChain,
				localSec: joinLocalSec,
			});
			if (joinTime !== null) {
				editor.playback.seek({ time: joinTime });
			}
		} catch (err) {
			const message =
				err instanceof Error ? err.message : "Failed to delete selection";
			toast.error(message);
		}
	}, [
		target,
		selectedIds,
		tokens,
		segments,
		editor,
		captionTrackId,
		setAnalysis,
		setSelectedIds,
		setStatus,
		setCaptionTrackId,
		updateTargetElementId,
	]);

	const activeHitId = searchHits[activeSearchIndex] ?? null;

	const renderWordText = (token: SmartCutToken & { kind: "word" }) => {
		const text = token.text;
		if (!normalizedQuery) return text;

		const lower = text.toLowerCase();
		const q = normalizedQuery;
		const matchIndex = lower.indexOf(q);
		if (matchIndex < 0) return text;

		const before = text.slice(0, matchIndex);
		const match = text.slice(matchIndex, matchIndex + q.length);
		const after = text.slice(matchIndex + q.length);
		const isActiveHit = token.id === activeHitId;

		return (
			<>
				{before}
				<mark
					className={cn(
						"rounded-sm bg-transparent",
						isActiveHit
							? "bg-amber-400/40 text-foreground"
							: "bg-amber-300/25",
					)}
				>
					{match}
				</mark>
				{after}
			</>
		);
	};

	const renderToken = (token: SmartCutToken) => {
		const isSelected = selectedIds.has(token.id);
		const suggested =
			token.suggested ||
			(token.kind === "word" && token.isFiller);

		if (token.kind === "pause") {
			return (
				<button
					key={token.id}
					type="button"
					onClick={(event) => handleTokenClick(event, token.id)}
					className={cn(
						"mx-0.5 inline-flex shrink-0 cursor-pointer rounded-sm px-1 py-0.5 text-xs tabular-nums",
						"text-muted-foreground bg-muted/60",
						suggested && "text-muted-foreground/80 line-through",
						isSelected && "bg-primary/15 ring-primary/30 ring-1",
					)}
				>
					[... {formatPauseSec(token.start, token.end)}]
				</button>
			);
		}

		if (token.kind === "repeat") {
			return (
				<button
					key={token.id}
					type="button"
					onClick={(event) => handleTokenClick(event, token.id)}
					className={cn(
						"mx-0.5 inline-flex shrink-0 cursor-pointer rounded-sm px-1 py-0.5 text-xs",
						"text-muted-foreground bg-muted/50 line-through",
						isSelected && "bg-primary/15 ring-primary/30 ring-1",
					)}
				>
					[Repeat]
				</button>
			);
		}

		return (
			<button
				key={token.id}
				type="button"
				onClick={(event) => handleTokenClick(event, token.id)}
				className={cn(
					"cursor-pointer rounded-sm px-0.5 text-left",
					suggested && "text-muted-foreground line-through",
					isSelected && "bg-primary/15 ring-primary/30 ring-1",
				)}
			>
				{renderWordText(token)}
			</button>
		);
	};

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			{normalizedQuery && (
				<div className="mb-2 flex items-center justify-between gap-2 px-1 text-xs">
					<span className="text-muted-foreground tabular-nums">
						{searchHits.length === 0
							? "0 / 0"
							: `${activeSearchIndex + 1} / ${searchHits.length}`}
					</span>
					<div className="flex items-center gap-1">
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="size-7"
							aria-label="Previous match"
							disabled={searchHits.length === 0}
							onClick={() => goToSearchHit(-1)}
						>
							<HugeiconsIcon icon={ArrowUp01Icon} className="size-3.5" />
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="size-7"
							aria-label="Next match"
							disabled={searchHits.length === 0}
							onClick={() => goToSearchHit(1)}
						>
							<HugeiconsIcon icon={ArrowDown01Icon} className="size-3.5" />
						</Button>
					</div>
				</div>
			)}

			<div className="flex-1 space-y-3 overflow-y-auto px-1 pb-16 text-sm leading-relaxed">
				{paragraphs.map((paragraph) => (
					<p key={paragraph.id} className="text-foreground">
						{paragraph.tokenIds.map((tokenId) => {
							const token = tokenById.get(tokenId);
							if (!token) return null;
							return renderToken(token);
						})}
					</p>
				))}
			</div>

			{selectedIds.size > 0 && (
				<div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
					<Button
						type="button"
						variant="destructive"
						size="sm"
						className="pointer-events-auto shadow-md"
						onClick={handleDelete}
					>
						<HugeiconsIcon icon={Delete02Icon} className="size-4" />
						Delete selected ({selectedIds.size})
					</Button>
				</div>
			)}
		</div>
	);
}