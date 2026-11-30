"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChromaKeyTab } from "@/chroma-key/components/chroma-key-tab";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { webEnv } from "@/env/web";
import type { ParamValues } from "@/params";
import type { ImageElement, VideoElement } from "@/timeline";
import { bakeSmartMatteForElement } from "../bake";
import { getSmartMatteHealth, type SmartMatteHealth } from "../client";
import {
	keyingModeFromParams,
	paramsForChromaEnable,
	paramsForSmartMatteEnable,
	type KeyingMode,
} from "../mode";
import { readSmartMatteFromParams } from "../settings";

const SMART_MATTE_BASE_URL = webEnv.NEXT_PUBLIC_SMART_MATTE_URL;
const HEALTH_POLL_MS = 5_000;

type MediaHost = ImageElement | VideoElement;

type HealthState =
	| { kind: "idle" }
	| { kind: "ok"; health: SmartMatteHealth }
	| { kind: "error"; message: string };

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
				className="w-full"
			>
				<ToggleGroupItem value="chroma" className="flex-1">
					Chroma Key
				</ToggleGroupItem>
				<ToggleGroupItem value="smart" className="flex-1">
					Smart Matte
				</ToggleGroupItem>
			</ToggleGroup>
		</div>
	);
}

function SmartMattePanel({
	element,
	trackId,
}: {
	element: MediaHost;
	trackId: string;
}) {
	const editor = useEditor();
	const smart = readSmartMatteFromParams({ params: element.params });
	const [health, setHealth] = useState<HealthState>({ kind: "idle" });
	const bakeAbortRef = useRef<AbortController | null>(null);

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
		let cancelled = false;

		const poll = async () => {
			try {
				const result = await getSmartMatteHealth({
					baseUrl: SMART_MATTE_BASE_URL,
				});
				if (!cancelled) {
					setHealth({ kind: "ok", health: result });
				}
			} catch (error) {
				if (!cancelled) {
					const message =
						error instanceof Error ? error.message : "Service unreachable";
					setHealth({ kind: "error", message });
				}
			}
		};

		void poll();
		const timer = setInterval(() => {
			void poll();
		}, HEALTH_POLL_MS);
		return () => {
			cancelled = true;
			clearInterval(timer);
		};
	}, []);

	useEffect(() => {
		return () => {
			bakeAbortRef.current?.abort();
		};
	}, []);

	const handleBake = async () => {
		if (smart.status === "running") return;

		const project = editor.project.getActiveOrNull();
		if (!project) return;

		const asset =
			editor.media
				.getAssets()
				.find((item) => item.id === element.mediaId) ?? null;
		if (!asset?.file) {
			patchParams({
				"smartMatte.status": "error",
				"smartMatte.error": "Source media file is unavailable",
			});
			return;
		}

		bakeAbortRef.current?.abort();
		const controller = new AbortController();
		bakeAbortRef.current = controller;

		await bakeSmartMatteForElement({
			baseUrl: SMART_MATTE_BASE_URL,
			projectId: project.metadata.id,
			trackId,
			elementId: element.id,
			sourceFile: asset.file,
			mediaType: element.type === "video" ? "video" : "image",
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
			signal: controller.signal,
		});
	};

	const serviceReady = health.kind === "ok" && health.health.ok;
	const bakeLabel =
		smart.status === "ready" && smart.matteAssetId ? "Re-bake" : "Start matting";

	return (
		<>
			<Section
				sectionKey={`${element.id}:smartMatte`}
				collapsible
				defaultOpen
				showBottomBorder
			>
				<SectionHeader>
					<SectionTitle>Smart Matte</SectionTitle>
				</SectionHeader>
				<SectionContent className="pt-1">
					<SectionFields>
						<div className="flex items-center justify-between gap-2">
							<span className="text-muted-foreground text-xs">Local service</span>
							<SmartMatteHealthPill health={health} />
						</div>

						<Button
							type="button"
							size="sm"
							className="w-full"
							disabled={!serviceReady || smart.status === "running"}
							onClick={() => void handleBake()}
						>
							{bakeLabel}
						</Button>

						{smart.status === "running" ? (
							<div className="flex flex-col gap-1.5">
								<div className="flex items-center justify-between text-xs">
									<span className="text-muted-foreground">Baking matte</span>
									<span className="tabular-nums">{Math.round(smart.progress)}%</span>
								</div>
								<Progress value={smart.progress} className="h-1.5" />
							</div>
						) : null}

						{smart.status === "error" && smart.error ? (
							<p className="text-destructive text-xs leading-relaxed">
								{smart.error}
							</p>
						) : null}
					</SectionFields>
				</SectionContent>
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

function SmartMatteHealthPill({ health }: { health: HealthState }) {
	if (health.kind === "idle") {
		return (
			<Badge variant="secondary" className="font-normal">
				Checking…
			</Badge>
		);
	}
	if (health.kind === "error") {
		return (
			<Badge variant="destructive" className="max-w-[60%] truncate font-normal">
				Offline
			</Badge>
		);
	}
	return (
		<Badge variant="secondary" className="max-w-[60%] truncate font-normal">
			{health.health.device}
		</Badge>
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
								if (value === "solid" || value === "dashed") {
									onPatch({ "smartMatte.outline.style": value });
								}
							}}
						>
							<SelectTrigger className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="solid">Solid</SelectItem>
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

					{outline.style === "solid" ? (
						<OutlineSliderField
							label="Opacity"
							value={outline.opacity}
							paramKey="smartMatte.outline.opacity"
							onPatch={onPatch}
						/>
					) : (
						<OutlineSliderField
							label="Distance"
							value={outline.distance}
							paramKey="smartMatte.outline.distance"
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