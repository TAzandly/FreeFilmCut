"use client";

import {
	useEffect,
	useRef,
	useCallback,
	useState,
	type ReactNode,
} from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import {
	LazyCatalogThumb,
	VirtualResourceGrid,
} from "@/components/editor/panels/assets/virtual-resource-grid";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { effectsRegistry, EFFECT_TARGET_ELEMENT_TYPES } from "@/effects";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import { useEditor } from "@/editor/use-editor";
import { buildEffectElement } from "@/timeline/element-utils";
import type { EffectDefinition } from "@/effects/types";
import { Button } from "@/components/ui/button";
import { useFileUpload } from "@/media/use-file-upload";
import {
	importVfxPackFiles,
	toVfxPackEffectType,
	getVfxPackPlacement,
	VFX_PACK_TYPE_LABELS,
	normalizeVfxPackType,
	getVfxPackElementDuration,
	ensureHydratedPack,
} from "@/vfxpack";
import type { PrimaryVfxPackType } from "@/vfxpack";
import type { PackCatalogEntry } from "@/vfxpack/catalog-types";
import { useResourceCatalog } from "@/vfxpack/use-resource-catalog";
import { cn } from "@/utils/ui";
import { HugeiconsIcon } from "@hugeicons/react";
import { CloudUploadIcon } from "@hugeicons/core-free-icons";

export function EffectsView() {
	return (
		<VfxPackPanel
			title="Effects"
			filterTypes={["effect"]}
			showBuiltInEffects={false}
			emptyHint="Import a .vfxpack (Pack type = Effect). Same file/id replaces the previous import — no index.json needed."
		/>
	);
}

type AdjustmentView = "filters" | "lut";

function isAdjustmentView(value: string): value is AdjustmentView {
	return value === "filters" || value === "lut";
}

/** Adjustment tab (CapCut 调节): Filters = filter-type packs, LUT = local LUT import. */
export function AdjustmentsVfxView() {
	const [view, setView] = useState<AdjustmentView>("filters");
	const viewTabs = (
		<Tabs
			value={view}
			onValueChange={(value) => {
				if (isAdjustmentView(value)) setView(value);
			}}
		>
			<TabsList>
				<TabsTrigger value="filters">Filters</TabsTrigger>
				<TabsTrigger value="lut">LUT</TabsTrigger>
			</TabsList>
		</Tabs>
	);

	if (view === "lut") {
		return (
			<PanelView actions={viewTabs}>
				<p className="text-muted-foreground mb-3 px-1 text-xs">
					Importing local LUT files is coming soon.
				</p>
			</PanelView>
		);
	}

	return (
		<VfxPackPanel
			headerTabs={viewTabs}
			filterTypes={["filter"]}
			showBuiltInEffects={false}
			emptyHint="Import a .vfxpack (Pack type = Filter). Same file/id replaces the previous import. Optional: also ship under public/vfxpacks/adjustments/filters/."
		/>
	);
}

/** Transitions tab: only transition-type packs + import. */
export function TransitionsVfxView() {
	return (
		<VfxPackPanel
			title="Transitions"
			filterTypes={["transition"]}
			showBuiltInEffects={false}
			emptyHint="Import a .vfxpack (Pack type = Transition). Same file/id replaces the previous import."
		/>
	);
}

/** Stickers tab section: sticker-type packs plus import. */
export function StickerVfxPackSection({
	searchQuery = "",
}: {
	searchQuery?: string;
}) {
	const { items, hasMore, loadMore } = useResourceCatalog({
		types: "sticker",
		query: searchQuery,
	});

	const processVfxPacks = useCallback(async ({ files }: { files: File[] }) => {
		await importVfxPackFiles({ files, expectTypes: ["sticker"] });
	}, []);

	const { openFilePicker, fileInputProps, isDragOver, dragProps } =
		useFileUpload({
			accept: ".vfxpack,application/zip",
			multiple: true,
			onFilesSelected: (files) => {
				void processVfxPacks({ files });
			},
		});

	const renderItem = useCallback(
		(entry: PackCatalogEntry) => <CatalogVfxPackItem entry={entry} />,
		[],
	);

	return (
		<div
			className={cn(
				"relative mb-3 flex min-h-0 flex-1 flex-col gap-2 px-2",
				isDragOver && "ring-2 ring-primary/60 ring-inset",
			)}
			{...dragProps}
		>
			<input {...fileInputProps} accept=".vfxpack,application/zip" />
			<div className="flex items-center justify-between gap-2 px-1">
				<div className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
					VfxPack stickers
					<span className="ml-1 opacity-60">({items.length}{hasMore ? "+" : ""})</span>
				</div>
				<Button variant="secondary" size="sm" onClick={openFilePicker}>
					<HugeiconsIcon icon={CloudUploadIcon} className="size-4" />
					Import VfxPack
				</Button>
			</div>
			<div className="min-h-[220px] flex-1">
				<VirtualResourceGrid
					items={items}
					hasMore={hasMore}
					onLoadMore={() => {
						void loadMore();
					}}
					renderItem={renderItem}
					empty={
						<p className="text-muted-foreground px-1 text-xs">
							{searchQuery.trim()
								? `No stickers match "${searchQuery}".`
								: "Import a .vfxpack (Pack type = Sticker). Same file/id replaces the previous import."}
						</p>
					}
				/>
			</div>
		</div>
	);
}

function VfxPackPanel({
	title,
	headerTabs,
	filterTypes,
	showBuiltInEffects,
	emptyHint,
}: {
	title?: string;
	headerTabs?: ReactNode;
	filterTypes: PrimaryVfxPackType[] | null;
	showBuiltInEffects: boolean;
	emptyHint?: string;
}) {
	const effects = effectsRegistry.getAll();
	const { items, hasMore, loadMore } = useResourceCatalog({
		types: filterTypes,
	});

	const processVfxPacks = useCallback(
		async ({ files }: { files: File[] }) => {
			await importVfxPackFiles({
				files,
				expectTypes: filterTypes,
			});
		},
		[filterTypes],
	);

	const { openFilePicker, fileInputProps, isDragOver, dragProps } =
		useFileUpload({
			accept: ".vfxpack,application/zip",
			multiple: true,
			onFilesSelected: (files) => {
				void processVfxPacks({ files });
			},
		});

	const importButton = (
		<Button variant="secondary" size="sm" onClick={openFilePicker}>
			<HugeiconsIcon icon={CloudUploadIcon} className="size-4" />
			Import VfxPack
		</Button>
	);

	const label =
		filterTypes?.length === 1
			? VFX_PACK_TYPE_LABELS[filterTypes[0]]
			: "VfxPack";

	const renderItem = useCallback(
		(entry: PackCatalogEntry) => <CatalogVfxPackItem entry={entry} />,
		[],
	);

	return (
		<PanelView
			title={headerTabs ? undefined : title}
			actions={
				headerTabs ? (
					<div className="flex w-full items-center justify-between gap-2">
						{headerTabs}
						{importButton}
					</div>
				) : (
					importButton
				)
			}
			{...dragProps}
			className={cn(isDragOver && "ring-2 ring-primary/60 ring-inset")}
			contentClassName="flex min-h-0 flex-col"
		>
			<input {...fileInputProps} accept=".vfxpack,application/zip" />
			<div className="text-muted-foreground mb-2 px-1 text-xs font-medium uppercase tracking-wide">
				{label}
				<span className="ml-1 opacity-60">
					({items.length}
					{hasMore ? "+" : ""})
				</span>
			</div>
			<div className="min-h-[280px] flex-1">
				<VirtualResourceGrid
					items={items}
					hasMore={hasMore}
					onLoadMore={() => {
						void loadMore();
					}}
					renderItem={renderItem}
					empty={
						emptyHint ? (
							<p className="text-muted-foreground mb-3 px-1 text-xs">
								{emptyHint}
							</p>
						) : null
					}
				/>
			</div>
			{showBuiltInEffects && <EffectsGrid effects={effects} />}
			{isDragOver && (
				<div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-background/70 text-sm font-medium">
					Drop .vfxpack to import
				</div>
			)}
		</PanelView>
	);
}

function CatalogVfxPackItem({ entry }: { entry: PackCatalogEntry }) {
	const editor = useEditor();
	const effectType = toVfxPackEffectType({ packId: entry.id });
	const placement = getVfxPackPlacement({ type: entry.type });
	const handleAddToTimeline = useCallback(async () => {
		const trackType = placement.insertTrackType;
		if (!trackType) return;
		const pack = await ensureHydratedPack(entry.id);
		if (!pack) return;

		const currentTime = editor.playback.getCurrentTime();
		const element = buildEffectElement({
			effectType,
			startTime: currentTime,
			name: entry.displayName,
			duration: getVfxPackElementDuration({ pack }),
		});

		editor.timeline.insertElement({
			placement: { mode: "auto", trackType },
			element,
		});
	}, [editor, effectType, entry, placement.insertTrackType]);

	const isTransition = normalizeVfxPackType(entry.type) === "transition";

	return (
		<div className="flex flex-col gap-1">
			<DraggableItem
				name={entry.displayName}
				preview={<LazyCatalogThumb entry={entry} />}
				dragData={{
					id: effectType,
					name: entry.displayName,
					type: "effect",
					effectType,
					targetElementTypes: [...placement.targetElementTypes],
				}}
				onAddToTimeline={() => {
					void handleAddToTimeline();
				}}
				aspectRatio={1}
				isRounded
				variant="card"
				containerClassName="w-full"
				dragPreviewOpacity={isTransition ? 0.5 : 1}
				shouldShowPlusOnDrag={!isTransition}
			/>
			<div className="text-muted-foreground truncate px-0.5 text-[10px] leading-tight">
				{placement.label}
			</div>
		</div>
	);
}

function EffectsGrid({ effects }: { effects: EffectDefinition[] }) {
	return (
		<div
			className="grid gap-2"
			style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}
		>
			{effects.map((effect) => (
				<EffectItem key={effect.type} effect={effect} />
			))}
		</div>
	);
}

function EffectPreviewCanvas({ effectType }: { effectType: string }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const render = () => {
			if (canvasRef.current) {
				effectPreviewService.renderPreview({
					effectType,
					params: {},
					targetCanvas: canvasRef.current,
				});
			}
		};

		render();
		return effectPreviewService.onPreviewImageReady({ callback: render });
	}, [effectType]);

	return <canvas ref={canvasRef} className="size-full" />;
}

function EffectItem({ effect }: { effect: EffectDefinition }) {
	const editor = useEditor();

	const handleAddToTimeline = useCallback(() => {
		const currentTime = editor.playback.getCurrentTime();
		const element = buildEffectElement({
			effectType: effect.type,
			startTime: currentTime,
		});

		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect" },
			element,
		});
	}, [editor, effect.type]);

	const preview = <EffectPreviewCanvas effectType={effect.type} />;

	return (
		<DraggableItem
			name={effect.name}
			preview={preview}
			dragData={{
				id: effect.type,
				name: effect.name,
				type: "effect",
				effectType: effect.type,
				targetElementTypes: EFFECT_TARGET_ELEMENT_TYPES,
			}}
			onAddToTimeline={handleAddToTimeline}
			aspectRatio={1}
			isRounded
			variant="card"
			containerClassName="w-full"
		/>
	);
}
