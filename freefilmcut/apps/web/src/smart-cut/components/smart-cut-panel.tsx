"use client";

import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Cancel01Icon, ClosedCaptionIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEditor } from "@/editor/use-editor";
import {
	analysisCacheKey,
	analyzeSelectedClip,
	getCachedAnalysis,
	setCachedAnalysis,
} from "@/smart-cut/analyze";
import { TranscriptView } from "@/smart-cut/components/transcript-view";
import { syncSmartCutCaptions } from "@/smart-cut/sync-captions";
import { useSmartCutStore } from "@/smart-cut/store";
import type { TranscriptionProgress } from "@/transcription/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

function progressLabel(progress: TranscriptionProgress): string {
	if (progress.status === "loading-model") {
		return (
			progress.message ??
			`Loading model ${Math.round(progress.progress)}%`
		);
	}
	if (progress.status === "transcribing") {
		return progress.message ?? "Transcribing…";
	}
	return progress.message ?? "Analyzing clip…";
}

function TranscriptBody({
	progressMessage,
	onRetry,
}: {
	progressMessage: string | null;
	onRetry: () => void;
}) {
	const status = useSmartCutStore((s) => s.status);
	const error = useSmartCutStore((s) => s.error);
	const tokens = useSmartCutStore((s) => s.tokens);

	if (status === "loading") {
		return (
			<div className="text-muted-foreground flex flex-col items-center justify-center gap-3 py-16 text-sm">
				<Spinner className="size-6" />
				<span>{progressMessage ?? "Analyzing clip…"}</span>
			</div>
		);
	}

	if (status === "error") {
		return (
			<div className="flex flex-col items-center gap-3 px-2 py-8 text-center text-sm">
				<p className="text-destructive">
					{error ?? "Analysis failed. Please try again."}
				</p>
				<Button type="button" variant="secondary" size="sm" onClick={onRetry}>
					Retry
				</Button>
			</div>
		);
	}

	if (status === "ready" && tokens.length === 0) {
		return (
			<div className="text-muted-foreground px-2 py-16 text-center text-sm">
				No speech detected.
			</div>
		);
	}

	if (status === "ready" && tokens.length > 0) {
		return <TranscriptView />;
	}

	return (
		<div className="text-muted-foreground px-2 py-16 text-center text-sm">
			Select a video or audio clip, then open AI clipper.
		</div>
	);
}

	export function SmartCutPanel() {
		const editor = useEditor();
		const close = useSmartCutStore((s) => s.close);
		const target = useSmartCutStore((s) => s.target);
		const isOpen = useSmartCutStore((s) => s.isOpen);
		const setAnalysis = useSmartCutStore((s) => s.setAnalysis);
		const setStatus = useSmartCutStore((s) => s.setStatus);
		const searchQuery = useSmartCutStore((s) => s.searchQuery);
		const setSearchQuery = useSmartCutStore((s) => s.setSearchQuery);
		const status = useSmartCutStore((s) => s.status);
		const tokens = useSmartCutStore((s) => s.tokens);
		const segments = useSmartCutStore((s) => s.segments);
		const captionTrackId = useSmartCutStore((s) => s.captionTrackId);
		const setCaptionTrackId = useSmartCutStore((s) => s.setCaptionTrackId);

		const runGenerationRef = useRef(0);
		const forceRefreshRef = useRef(false);
		const [progressMessage, setProgressMessage] = useState<string | null>(null);
		const [runNonce, setRunNonce] = useState(0);

		const hasWordTokens = tokens.some((token) => token.kind === "word");
		const canSyncCaptions =
			status === "ready" && Boolean(target) && hasWordTokens;

		const retryAnalyze = useCallback(() => {
			forceRefreshRef.current = true;
			setStatus("loading");
			setProgressMessage(null);
			setRunNonce((nonce) => nonce + 1);
		}, [setStatus]);

		const handleSyncCaptions = useCallback(() => {
			if (!target || !canSyncCaptions) return;
			try {
				const nextTrackId = syncSmartCutCaptions({
					editor,
					trackId: target.trackId,
					elementId: target.elementId,
					mediaId: target.mediaId,
					tokens,
					segments,
					previousCaptionTrackId: captionTrackId,
				});
				setCaptionTrackId(nextTrackId);
				if (nextTrackId) {
					toast.success("Captions synced");
				} else {
					toast.message("No caption content to sync");
				}
			} catch (err) {
				const message =
					err instanceof Error ? err.message : "Failed to sync captions";
				toast.error(message);
			}
		}, [
			canSyncCaptions,
			captionTrackId,
			editor,
			segments,
			setCaptionTrackId,
			target,
			tokens,
		]);

		useEffect(() => {
			if (!isOpen || !target) {
				return;
			}

			const generation = ++runGenerationRef.current;
			const abort = new AbortController();
			const cacheKey = analysisCacheKey({
				mediaId: target.mediaId,
				trimKey: target.trimKey,
			});
			const skipCache = forceRefreshRef.current;
			forceRefreshRef.current = false;

			if (!skipCache) {
				const cached = getCachedAnalysis(cacheKey);
				// Require ASR segments so paragraphs match Captions panel packing.
				if (cached?.segments?.length) {
					setAnalysis(cached);
					setProgressMessage(null);
					return;
				}
			}

			setStatus("loading");
			setProgressMessage(null);

			void (async () => {
				try {
					const analysis = await analyzeSelectedClip({
						editor,
						trackId: target.trackId,
						elementId: target.elementId,
						signal: abort.signal,
						onProgress: (progress) => {
							if (generation !== runGenerationRef.current) return;
							setProgressMessage(progressLabel(progress));
						},
					});

					if (generation !== runGenerationRef.current) return;
					if (!useSmartCutStore.getState().isOpen) return;

					setCachedAnalysis(cacheKey, analysis);
					setAnalysis(analysis);
					setProgressMessage(null);
				} catch (err) {
					if (abort.signal.aborted) return;
					if (generation !== runGenerationRef.current) return;
					const message =
						err instanceof Error
							? err.message
							: "Analysis failed. Please try again.";
					if (message === "Transcription cancelled") return;
					setStatus("error", message);
					setProgressMessage(null);
				}
			})();

			return () => {
				runGenerationRef.current += 1;
				abort.abort();
			};
		}, [
			editor,
			isOpen,
			runNonce,
			setAnalysis,
			setStatus,
			target,
		]);

	return (
		<PanelView
			className="h-full"
			title="AI clipper"
			actions={
				<Button
					type="button"
					variant="ghost"
					size="icon"
					aria-label="Close"
					onClick={() => close()}
				>
					<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
				</Button>
			}
		>
				<div className="flex min-h-0 flex-1 flex-col gap-2 pb-4">
					<div className="flex items-center gap-2">
						<Input
							size="sm"
							variant="default"
							placeholder="Search transcript…"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							showClearIcon
							onClear={() => setSearchQuery("")}
							className="min-w-0 flex-1"
							containerClassName="min-w-0 flex-1"
							disabled={status === "loading"}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="shrink-0 gap-1.5"
							disabled={!canSyncCaptions}
							onClick={handleSyncCaptions}
						>
							<HugeiconsIcon icon={ClosedCaptionIcon} className="size-3.5" />
							Auto captions
						</Button>
					</div>
					<TranscriptBody
						progressMessage={progressMessage}
						onRetry={retryAnalyze}
					/>
				</div>
		</PanelView>
	);
}