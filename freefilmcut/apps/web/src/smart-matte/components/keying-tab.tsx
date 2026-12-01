"use client";

import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { ChromaKeyTab } from "@/chroma-key/components/chroma-key-tab";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { ColorPicker } from "@/components/ui/color-picker";
import { Progress } from "@/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import type { ParamValues } from "@/params";
import type { ImageElement, VideoElement } from "@/timeline";
import { bakeSmartMatteForElement, clipSourceWindow } from "../bake";
import { ensureSmartMatteServerWithProgress } from "../ensure-server";
import {
	keyingModeFromParams,
	paramsForChromaEnable,
	paramsForSmartMatteEnable,
	type KeyingMode,
} from "../mode";
import { readSmartMatteFromParams } from "../settings";

const BAKE_TOAST_ID = "smart-matte-bake";

function bakeProgressLabel({
	progress,
	mediaType,
}: {
	progress: number;
	mediaType: "image" | "video";
}): string {
	if (progress <= 0) return "Smart Matte preparing…";
	if (progress >= 100) return "Smart Matte complete";
	if (mediaType === "video" && progress < 5) return "Smart Matte starting…";
	return `Smart Matte ${Math.round(progress)}%`;
}

/** Client-safe: do not import `@/env/web` here — Zod.parse(process.env) breaks in the browser. */
const SMART_MATTE_BASE_URL =
	process.env.NEXT_PUBLIC_SMART_MATTE_URL ?? "http://127.0.0.1:39201";

type MediaHost = ImageElement | VideoElement;

export function KeyingTab({
	element,
	trackId,
}: {
	element: MediaHost;
	trackId: string;
}) {
	const mode = keyingModeFromParams({ params: element.params });

	return (
		<div className="flex flex-col">
			<KeyingModeSelector element={element} trackId={trackId} mode={mode} />
			{mode === "chroma" ? (
				<ChromaKeyTab element={element} trackId={trackId} />
			) : (
				<SmartMattePanel element={element} trackId={trackId} />
			)}
		</div>
	);
}

function KeyingModeSelector({
	element,
	trackId,
	mode,
}: {
	element: MediaHost;
	trackId: string;
	mode: KeyingMode;
}) {
	const editor = useEditor();

	const handleModeChange = (value: string) => {
		if (value !== "chroma" && value !== "smart") return;
		const nextParams =
			value === "smart"
				? paramsForSmartMatteEnable(element.params)
				: paramsForChromaEnable(element.params);
		editor.timeline.updateElements({
			updates: [
				{
					trackId,
					elementId: element.id,
					patch: { params: nextParams },
				},
			],
		});
	};

	return (
		<div className="border-b px-3.5 py-3">
			<ToggleGroup
				type="single"
				value={mode}
				onValueChange={handleModeChange}
				variant="outline"
				size="sm"
				className="bg-muted/50 w-full gap-0.5 rounded-lg p-0.5"
			>
				<ToggleGroupItem
					value="chroma"
					className="data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary/90 data-[state=on]:hover:text-primary-foreground flex-1 border-0 shadow-none"
				>
					Chroma Key
				</ToggleGroupItem>
				<ToggleGroupItem
					value="smart"
					className="data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary/90 data-[state=on]:hover:text-primary-foreground flex-1 border-0 shadow-none"
				>
					Smart Matte
				</ToggleGroupItem>
			</ToggleGroup>
		</div>
	);
}

function matteAssetMissing({
	matteAssetId,
	assets,
}: {
	matteAssetId: string | null;
	assets: { id: string; file?: File }[];
}): boolean {
	if (!matteAssetId) return true;
	const asset = assets.find((item) => item.id === matteAssetId);
	return !asset?.file;
}

/** Auto-start bake when Smart Matte is on but no usable matte exists yet. */
function shouldAutoBake({
	enabled,
	status,
	matteAssetId,
	assets,
	isExporting,
}: {
	enabled: boolean;
	status: string;
	matteAssetId: string | null;
	assets: { id: string; file?: File }[];
	/** Export samples the baked matte — never kick off a re-infer mid-export. */
	isExporting: boolean;
}): boolean {
	if (!enabled || isExporting) return false;
	if (status === "running" || status === "error") return false;
	// Already baked: keep it. Regenerate / Retry is explicit; export must not re-bake.
	if (matteAssetId && status === "ready") return false;
	if (matteAssetId && !matteAssetMissing({ matteAssetId, assets })) {
		return false;
	}
	return true;
}

function SmartMattePanel({
	element,
	trackId,
}: {
	element: MediaHost;
	trackId: string;
}) {
	const editor = useEditor();
	const isExporting = useEditor((e) => e.project.getExportState().isExporting);
	const smart = readSmartMatteFromParams({ params: element.params });
	const bakeAbortRef = useRef<AbortController | null>(null);
	const bakingLockRef = useRef(false);
	const mediaType = element.type === "video" ? "video" : "image";

	const patchParams = useCallback(
		(patch: ParamValues, { pushHistory = true }: { pushHistory?: boolean } = {}) => {
			const fresh = editor.timeline.getElementsWithTracks({
				elements: [{ trackId, elementId: element.id }],
			})[0]?.element;
			if (!fresh) return;
			editor.timeline.updateElements({
				updates: [
					{
						trackId,
						elementId: element.id,
						patch: { params: { ...fresh.params, ...patch } },
					},
				],
				pushHistory,
			});
		},
		[editor, element.id, trackId],
	);

	useEffect(() => {
		return () => {
			bakeAbortRef.current?.abort();
			toast.dismiss(BAKE_TOAST_ID);
			bakingLockRef.current = false;
		};
	}, []);

	const runBake = useCallback(async () => {
		if (bakingLockRef.current) return;

		const project = editor.project.getActiveOrNull();
		if (!project) {
			toast.error("Smart Matte failed: no project open", { id: BAKE_TOAST_ID });
			return;
		}

		const asset =
			editor.media
				.getAssets()
				.find((item) => item.id === element.mediaId) ?? null;
		if (!asset?.file) {
			const message = "Source media file is unavailable";
			patchParams(
				{
					"smartMatte.enabled": true,
					"smartMatte.status": "error",
					"smartMatte.error": message,
				},
				{ pushHistory: false },
			);
			toast.error(`Smart Matte failed: ${message}`, { id: BAKE_TOAST_ID });
			return;
		}

		bakingLockRef.current = true;
		toast.loading(bakeProgressLabel({ progress: 0, mediaType }), {
			id: BAKE_TOAST_ID,
			duration: Number.POSITIVE_INFINITY,
		});
		// Surface panel progress immediately (mode toggle used to skip this).
		patchParams(
			{
				"smartMatte.enabled": true,
				"chromaKey.enabled": false,
				"smartMatte.status": "running",
				"smartMatte.progress": 0,
				"smartMatte.error": "",
			},
			{ pushHistory: false },
		);

		try {
			await ensureSmartMatteServerWithProgress({
				onEvent: (ev) => {
					if (ev.phase === "download") {
						const label =
							typeof ev.percent === "number"
								? `正在下载抠像模型… ${Math.round(ev.percent)}%`
								: "正在下载抠像模型…";
						toast.loading(label, {
							id: BAKE_TOAST_ID,
							duration: Number.POSITIVE_INFINITY,
						});
						return;
					}
					if (ev.phase === "starting") {
						toast.loading("正在启动抠像服务…", {
							id: BAKE_TOAST_ID,
							duration: Number.POSITIVE_INFINITY,
						});
						return;
					}
					if (ev.phase === "ready") {
						toast.loading(
							bakeProgressLabel({ progress: 0, mediaType }),
							{
								id: BAKE_TOAST_ID,
								duration: Number.POSITIVE_INFINITY,
							},
						);
					}
					if (ev.phase === "error" && ev.error) {
						toast.error(`Smart Matte: ${ev.error}`, {
							id: BAKE_TOAST_ID,
						});
					}
				},
			});
		} catch {
			/* bake will surface server errors */
		}

		bakeAbortRef.current?.abort();
		const controller = new AbortController();
		bakeAbortRef.current = controller;

		try {
			const clipWindow =
				mediaType === "video"
					? clipSourceWindow({
							trimStart: element.trimStart,
							duration: element.duration,
							retime: element.type === "video" ? element.retime : undefined,
							mediaDurationSec: asset.duration,
						})
					: undefined;

			const result = await bakeSmartMatteForElement({
				baseUrl: SMART_MATTE_BASE_URL,
				projectId: project.metadata.id,
				trackId,
				elementId: element.id,
				sourceFile: asset.file,
				mediaType,
				clipWindow,
				getParams: () => {
					const fresh = editor.timeline.getElementsWithTracks({
						elements: [{ trackId, elementId: element.id }],
					})[0]?.element;
					return fresh?.params ?? element.params;
				},
				updateParams: (patch) => patchParams(patch, { pushHistory: false }),
				addMediaAsset: (next) =>
					editor.media.addMediaAsset({
						projectId: project.metadata.id,
						asset: next,
					}),
				onProgress: (progress) => {
					toast.loading(bakeProgressLabel({ progress, mediaType }), {
						id: BAKE_TOAST_ID,
						duration: Number.POSITIVE_INFINITY,
					});
				},
				signal: controller.signal,
			});

			if (result.ok) {
				toast.success("Smart Matte complete", { id: BAKE_TOAST_ID });
			} else {
				toast.error(`Smart Matte failed: ${result.error}`, { id: BAKE_TOAST_ID });
			}
		} catch (error) {
			if (error instanceof DOMException && error.name === "AbortError") {
				toast.dismiss(BAKE_TOAST_ID);
				return;
			}
			const message =
				error instanceof Error ? error.message : "Smart matte bake failed";
			toast.error(`Smart Matte failed: ${message}`, { id: BAKE_TOAST_ID });
		} finally {
			bakingLockRef.current = false;
		}
	}, [editor, element.id, element.mediaId, element.params, mediaType, patchParams, trackId]);

	// Mode toggle only flips `smartMatte.enabled` — start bake here so progress appears.
	useEffect(() => {
		if (
			!shouldAutoBake({
				enabled: smart.enabled,
				status: smart.status,
				matteAssetId: smart.matteAssetId,
				assets: editor.media.getAssets(),
				isExporting,
			})
		) {
			return;
		}
		void runBake();
	}, [
		editor,
		isExporting,
		runBake,
		smart.enabled,
		smart.matteAssetId,
		smart.status,
	]);

	const handleEnableChange = (next: boolean) => {
		if (!next) {
			bakeAbortRef.current?.abort();
			toast.dismiss(BAKE_TOAST_ID);
			bakingLockRef.current = false;
			patchParams({
				"smartMatte.enabled": false,
			});
			return;
		}

		patchParams({
			"smartMatte.enabled": true,
			"chromaKey.enabled": false,
		});
		const missing = matteAssetMissing({
			matteAssetId: smart.matteAssetId,
			assets: editor.media.getAssets(),
		});
		if (
			missing ||
			smart.status === "idle" ||
			smart.status === "error"
		) {
			void runBake();
		}
	};

	const showStatus = smart.enabled;

	return (
		<>
			<Section
				sectionKey={`${element.id}:smartMatte`}
				collapsible
				defaultOpen
				showBottomBorder
			>
				<SectionHeader
					leading={
						<Switch
							checked={smart.enabled}
							onCheckedChange={handleEnableChange}
							disabled={smart.status === "running"}
							aria-label="Enable smart matte"
						/>
					}
				>
					<SectionTitle>Smart Matte</SectionTitle>
				</SectionHeader>
				{showStatus ? (
					<SectionContent className="pt-1">
						<SectionFields>
							{smart.status === "running" || smart.status === "idle" ? (
								<div className="bg-muted/40 flex flex-col gap-2 rounded-md border px-2.5 py-2">
									<div className="flex items-center justify-between gap-2 text-xs">
										<span className="text-foreground font-medium">
											{bakeProgressLabel({
												progress: smart.progress,
												mediaType,
											})}
										</span>
										<span className="text-muted-foreground tabular-nums">
											{Math.round(smart.progress)}%
										</span>
									</div>
									<Progress value={smart.progress} className="h-2" />
									<p className="text-muted-foreground text-[11px] leading-snug">
										{mediaType === "video"
											? "Running frame-by-frame inference… progress also shows in the toast"
											: "Generating matte…"}
									</p>
								</div>
							) : null}

							{smart.status === "ready" ? (
								<div className="flex items-center justify-between gap-2 text-xs">
									<span className="text-muted-foreground">Matte ready</span>
									<button
										type="button"
										className="text-primary hover:underline disabled:opacity-50"
										disabled={smart.status === "running"}
										onClick={() => void runBake()}
									>
										Regenerate
									</button>
								</div>
							) : null}

							{smart.status === "error" ? (
								<div className="flex flex-col gap-2">
									{smart.error ? (
										<p className="text-destructive text-xs leading-relaxed">
											{smart.error}
										</p>
									) : null}
									<button
										type="button"
										className="text-primary self-start text-xs hover:underline"
										onClick={() => void runBake()}
									>
										Retry
									</button>
								</div>
							) : null}
						</SectionFields>
					</SectionContent>
				) : null}
			</Section>

			{smart.enabled ? (
				<SmartMatteOutlineSection
					element={element}
					outline={smart.outline}
					onPatch={patchParams}
				/>
			) : null}
		</>
	);
}

function SmartMatteOutlineSection({
	element,
	outline,
	onPatch,
}: {
	element: MediaHost;
	outline: ReturnType<typeof readSmartMatteFromParams>["outline"];
	onPatch: (patch: ParamValues) => void;
}) {
	return (
		<Section
			sectionKey={`${element.id}:smartMatteOutline`}
			collapsible
			defaultOpen
			showBottomBorder
		>
			<SectionHeader
				leading={
					<Switch
						checked={outline.enabled}
						onCheckedChange={(next) =>
							onPatch({ "smartMatte.outline.enabled": next })
						}
						aria-label="Enable smart matte outline"
					/>
				}
			>
				<SectionTitle>Outline</SectionTitle>
			</SectionHeader>
			<SectionContent className="pt-1">
				<SectionFields>
					<SectionField label="Style">
						<Select
							value={outline.style}
							onValueChange={(value) => {
								if (
									value === "soft" ||
									value === "hard" ||
									value === "dashed"
								) {
									onPatch({ "smartMatte.outline.style": value });
								}
							}}
						>
							<SelectTrigger className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="soft">Soft</SelectItem>
								<SelectItem value="hard">Hard</SelectItem>
								<SelectItem value="dashed">Dashed</SelectItem>
							</SelectContent>
						</Select>
					</SectionField>

					<SectionField label="Color">
						<ColorPicker
							value={outline.color.replace(/^#/, "").toUpperCase()}
							onChange={(color) =>
								onPatch({
									"smartMatte.outline.color": `#${color.replace(/^#/, "")}`,
								})
							}
						/>
					</SectionField>

					<OutlineSliderField
						label="Size"
						value={outline.size}
						paramKey="smartMatte.outline.size"
						onPatch={onPatch}
					/>

					{outline.style === "dashed" ? (
						<OutlineSliderField
							label="Distance"
							value={outline.distance}
							paramKey="smartMatte.outline.distance"
							onPatch={onPatch}
						/>
					) : (
						<OutlineSliderField
							label="Opacity"
							value={outline.opacity}
							paramKey="smartMatte.outline.opacity"
							onPatch={onPatch}
						/>
					)}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

function OutlineSliderField({
	label,
	value,
	paramKey,
	onPatch,
}: {
	label: string;
	value: number;
	paramKey: string;
	onPatch: (patch: ParamValues) => void;
}) {
	return (
		<SectionField label={label}>
			<div className="flex w-full items-center gap-2">
				<Slider
					min={0}
					max={100}
					step={1}
					value={[value]}
					onValueChange={(values) => {
						const next = values[0];
						if (next === undefined) return;
						onPatch({ [paramKey]: next });
					}}
					className="flex-1"
				/>
				<span className="text-muted-foreground w-8 text-right text-xs tabular-nums">
					{Math.round(value)}
				</span>
			</div>
		</SectionField>
	);
}