"use client";

import { memo } from "react";
import { Separator } from "@/components/ui/separator";
import { type Tab, useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { TabBar } from "./tabbar";
import { Captions } from "@/subtitles/components/assets-view";
import { MediaView } from "./views/assets";
import { SettingsView } from "./views/settings";
import { SoundsView } from "@/sounds/components/assets-view";
import { StickersView } from "@/stickers/components/assets-view";
import { TextView } from "@/text/components/assets-view";
import {
	AdjustmentsVfxView,
	EffectsView,
	TransitionsVfxView,
} from "@/effects/components/assets-view";
import { SmartCutPanel } from "@/smart-cut/components/smart-cut-panel";
import { useSmartCutStore } from "@/smart-cut/store";

// fcc-tl-flower-65: memo so EditorLayout parent churn cannot rebuild TabBar/icons
export const AssetsPanel = memo(function AssetsPanel() {
	const smartCutOpen = useSmartCutStore((s) => s.isOpen);
	const { activeTab } = useAssetsPanelStore();

	if (smartCutOpen) {
		return (
			<div className="panel bg-background flex h-full rounded-sm border overflow-hidden">
				<SmartCutPanel />
			</div>
		);
	}

	const viewMap: Record<Tab, React.ReactNode> = {
		media: <MediaView />,
		sounds: <SoundsView />,
		text: <TextView />,
		stickers: <StickersView />,
		effects: <EffectsView />,
		transitions: <TransitionsVfxView />,
		captions: <Captions />,
		adjustment: <AdjustmentsVfxView />,
		settings: <SettingsView />,
	};

	return (
		<div className="panel bg-background flex h-full rounded-sm border overflow-hidden">
			<TabBar />
			<Separator orientation="vertical" />
			<div className="flex-1 overflow-hidden">{viewMap[activeTab]}</div>
		</div>
	);
});
