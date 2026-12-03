"use client";

import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useSmartCutStore } from "@/smart-cut/store";

function TranscriptBody() {
	const status = useSmartCutStore((s) => s.status);
	const error = useSmartCutStore((s) => s.error);
	const tokens = useSmartCutStore((s) => s.tokens);

	if (status === "loading") {
		return (
			<div className="text-muted-foreground flex flex-col items-center justify-center gap-3 py-16 text-sm">
				<Spinner className="size-6" />
				<span>正在分析口播…</span>
			</div>
		);
	}

	if (status === "error") {
		return (
			<div className="text-destructive px-2 py-8 text-center text-sm">
				{error ?? "分析失败，请重试。"}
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
		return (
			<div className="text-muted-foreground px-2 py-8 text-center text-sm">
				文稿视图将在后续步骤接入。
			</div>
		);
	}

	return (
		<div className="text-muted-foreground px-2 py-16 text-center text-sm">
			选择视频或音频片段后打开智能剪口播。
		</div>
	);
}

export function SmartCutPanel() {
	const close = useSmartCutStore((s) => s.close);
	const searchQuery = useSmartCutStore((s) => s.searchQuery);
	const setSearchQuery = useSmartCutStore((s) => s.setSearchQuery);
	const status = useSmartCutStore((s) => s.status);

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
			<div className="flex flex-col gap-2 pb-4">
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
				<TranscriptBody />
			</div>
		</PanelView>
	);
}