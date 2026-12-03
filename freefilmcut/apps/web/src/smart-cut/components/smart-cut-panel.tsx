"use client";

import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEditor } from "@/editor/use-editor";
import {
	analysisCacheKey,
	analyzeSelectedClip,
	getCachedAnalysis,
	setCachedAnalysis,
} from "@/smart-cut/analyze";
import { TranscriptView } from "@/smart-cut/components/transcript-view";
import { useSmartCutStore } from "@/smart-cut/store";
import { transcriptionService } from "@/services/transcription/service";
import type { TranscriptionProgress } from "@/transcription/types";
import { useCallback, useEffect, useRef, useState } from "react";

function progressLabel(progress: TranscriptionProgress): string {
	if (progress.status === "loading-model") {
		return (
			progress.message ??
			`正在加载模型 ${Math.round(progress.progress)}%`
		);
	}
	if (progress.status === "transcribing") {
		return progress.message ?? "正在转写…";
	}
	return progress.message ?? "正在分析口播…";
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
				<span>{progressMessage ?? "正在分析口播…"}</span>
			</div>
		);
	}

	if (status === "error") {
		return (
			<div className="flex flex-col items-center gap-3 px-2 py-8 text-center text-sm">
				<p className="text-destructive">{error ?? "分析失败，请重试。"}</p>
				<Button type="button" variant="secondary" size="sm" onClick={onRetry}>
					重试
				</Button>
			</div>
		);
	}

	if (status === "ready" && tokens.length === 0) {
		return (
			<div className="text-muted-foreground px-2 py-16 text-center text-sm">
				未识别到语音内容。
			</div>
		);
	}

	if (status === "ready" && tokens.length > 0) {
		return <TranscriptView />;
	}

	return (
		<div className="text-muted-foreground px-2 py-16 text-center text-sm">
			选择视频或音频片段后打开智能剪口播。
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

	const runGenerationRef = useRef(0);
	const forceRefreshRef = useRef(false);
	const [progressMessage, setProgressMessage] = useState<string | null>(null);
	const [runNonce, setRunNonce] = useState(0);

	const retryAnalyze = useCallback(() => {
		forceRefreshRef.current = true;
		setStatus("loading");
		setProgressMessage(null);
		setRunNonce((nonce) => nonce + 1);
	}, [setStatus]);

	useEffect(() => {
		if (!isOpen || !target) {
			return;
		}

		const generation = ++runGenerationRef.current;
		const cacheKey = analysisCacheKey({
			mediaId: target.mediaId,
			trimKey: target.trimKey,
		});
		const skipCache = forceRefreshRef.current;
		forceRefreshRef.current = false;

		if (!skipCache) {
			const cached = getCachedAnalysis(cacheKey);
			if (cached) {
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
				if (generation !== runGenerationRef.current) return;
				const message =
					err instanceof Error ? err.message : "分析失败，请重试。";
				setStatus("error", message);
				setProgressMessage(null);
			}
		})();

		return () => {
			runGenerationRef.current += 1;
			transcriptionService.cancel();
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
			title="智能剪口播"
			actions={
				<Button
					type="button"
					variant="ghost"
					size="icon"
					aria-label="关闭"
					onClick={() => close()}
				>
					<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
				</Button>
			}
		>
			<div className="flex min-h-0 flex-1 flex-col gap-2 pb-4">
				<Input
					size="sm"
					variant="default"
					placeholder="搜索文稿…"
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					showClearIcon
					onClear={() => setSearchQuery("")}
					className="w-full"
					containerClassName="w-full"
					disabled={status === "loading"}
				/>
				<TranscriptBody
					progressMessage={progressMessage}
					onRetry={retryAnalyze}
				/>
			</div>
		</PanelView>
	);
}