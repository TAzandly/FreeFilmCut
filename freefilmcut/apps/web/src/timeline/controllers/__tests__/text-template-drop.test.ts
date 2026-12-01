import { afterEach, describe, expect, test } from "bun:test";
import type { DragEvent } from "react";
import {
	DragDropController,
	type DragDropConfig,
} from "@/timeline/controllers/drag-drop-controller";
import { TimelineDragSource } from "@/timeline/drag-source";
import {
	TIMELINE_CONTENT_TOP_PADDING_PX,
	TIMELINE_TRACK_GAP_PX,
} from "@/timeline/components/layout";
import { getTrackHeight } from "@/timeline/components/track-layout";
import type {
	CreateTimelineElement,
	SceneTracks,
	TextElement,
	TimelineTrack,
	VideoElement,
	VideoTrack,
} from "@/timeline";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";
import { usePackRegistry } from "@/vfxpack/pack-registry";
import type { LoadedVfxPack } from "@/vfxpack/types";
import { mediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";

const SECOND = TICKS_PER_SECOND;

afterEach(() => {
	usePackRegistry.setState({ packs: [], activeOverlayIds: [] });
	usePackCatalogStore.setState({ entries: [], ready: false });
});

function videoElement({
	id,
	start,
	duration,
}: {
	id: string;
	start: number;
	duration: number;
}): VideoElement {
	return {
		id,
		type: "video",
		name: id,
		startTime: mediaTime({ ticks: start }),
		duration: mediaTime({ ticks: duration }),
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		mediaId: `media-${id}`,
		params: {},
	};
}

function videoTrack({
	id,
	elements,
}: {
	id: string;
	elements: VideoTrack["elements"];
}): VideoTrack {
	return {
		id,
		name: id,
		type: "video",
		elements,
		transitions: [],
		muted: false,
		hidden: false,
	};
}

function yInside({
	tracks,
	trackIndex,
}: {
	tracks: TimelineTrack[];
	trackIndex: number;
}): number {
	let top = TIMELINE_CONTENT_TOP_PADDING_PX;
	for (let i = 0; i < trackIndex; i++) {
		top += getTrackHeight({ type: tracks[i].type }) + TIMELINE_TRACK_GAP_PX;
	}
	return top + 8;
}

function textTemplatePack(): LoadedVfxPack {
	return {
		id: "freecapcut.text-template.final",
		displayName: "final",
		type: "text-template",
		scope: "builtin",
		sourceFileName: "freecapcut.text-template.final.vfxpack",
		files: new Map(),
		objectUrls: new Map(),
		scene: null,
		manifest: {
			id: "freecapcut.text-template.final",
			name: "final",
			type: "text-template",
			version: "1",
			textTemplate: {
				text: { content: "FINAL", fontSize: 72, color: "#ffcc00" },
				flowerStyle: {
					fill: { alpha: 1, content: { renderType: "solid", solid: { color: "#ffcc00" } } },
				},
				flowerBaseFontSize: 72,
				stickers: [{ id: "flame" }],
			},
		},
	};
}

function pointerEvent({ x, y }: { x: number; y: number }): {
	event: DragEvent;
	dataTransfer: { dropEffect: string };
} {
	const dataTransfer = {
		dropEffect: "copy",
		types: [] as string[],
		files: [] as File[],
	};
	return {
		dataTransfer,
		event: {
			preventDefault() {},
			clientX: x,
			clientY: y,
			dataTransfer,
		} as unknown as DragEvent,
	};
}

describe("text-template drop hydrate", () => {
	test("awaits hydrate and applies flower/stickers (not plain text)", async () => {
		usePackRegistry.getState().registerPack(textTemplatePack());

		const inserts: CreateTimelineElement[] = [];
		const main = videoTrack({
			id: "main",
			elements: [videoElement({ id: "a", start: 0, duration: 2 * SECOND })],
		});
		const scene: SceneTracks = { overlay: [], main, audio: [] };
		const dragSource = new TimelineDragSource();
		dragSource.begin({
			dataTransfer: {
				setData() {},
				effectAllowed: "copy",
			} as unknown as DataTransfer,
			dragData: {
				id: "text-template-freecapcut.text-template.final",
				name: "final",
				type: "text",
				content: "final",
				textTemplatePackId: "freecapcut.text-template.final",
			},
		});

		const config: DragDropConfig = {
			zoomLevel: 1,
			getContainerEl: () => null,
			getHeaderEl: () => null,
			getTracksScrollEl: () =>
				({
					getBoundingClientRect: () => ({
						left: 0,
						top: 0,
						right: 800,
						bottom: 400,
						width: 800,
						height: 400,
						x: 0,
						y: 0,
						toJSON() {
							return {};
						},
					}),
					scrollLeft: 0,
					scrollTop: 0,
				}) as unknown as HTMLDivElement,
			getActiveProjectFps: () => null,
			getActiveProjectId: () => "project",
			getSceneTracks: () => scene,
			getCurrentPlayheadTime: () => ZERO_MEDIA_TIME,
			getMediaAssets: () => [],
			dragSource,
			addMediaAsset: async () => null,
			executeCommand: (cmd) => {
				// New text track path: BatchCommand(AddTrack + InsertElement).
				const batch = cmd as {
					commands?: Array<{ element?: CreateTimelineElement }>;
				};
				for (const sub of batch.commands || []) {
					if (sub.element) inserts.push(sub.element);
				}
			},
			insertElement: ({ element }) => {
				inserts.push(element);
			},
			addClipEffect: () => {},
			upsertTransition: () => {},
		};

		const controller = new DragDropController({
			configRef: { current: config },
		});
		const tracks: TimelineTrack[] = [main];
		const y = yInside({ tracks, trackIndex: 0 });
		controller.onDragOver(pointerEvent({ x: 40, y }).event);
		controller.onDrop(pointerEvent({ x: 40, y }).event);

		// insertTextTemplateAfterHydrate is async — flush microtasks.
		await Promise.resolve();
		await Promise.resolve();

		expect(inserts).toHaveLength(1);
		const el = inserts[0] as TextElement;
		expect(el.type).toBe("text");
		expect(el.textTemplatePackId).toBe("freecapcut.text-template.final");
		expect(el.flowerStyle).toBeTruthy();
		expect(el.textStickers?.length).toBe(1);
		expect(el.params.content).toBe("FINAL");
		controller.destroy();
	});

	test("catalog-only miss does not insert a bare plain-text clip", async () => {
		usePackCatalogStore.getState().upsertEntry({
			id: "freecapcut.text-template.final",
			type: "text-template",
			displayName: "final",
			sourceFileName: "freecapcut.text-template.final.vfxpack",
			origin: "builtin",
			storageKey: "freecapcut.text-template.final.vfxpack",
			posterUrl: null,
			hoverUrl: null,
			posterPath: null,
			hoverPath: null,
			version: "1",
			updatedAt: 0,
		});
		usePackCatalogStore.setState({ ready: true });

		const inserts: CreateTimelineElement[] = [];
		const main = videoTrack({
			id: "main",
			elements: [videoElement({ id: "a", start: 0, duration: 2 * SECOND })],
		});
		const scene: SceneTracks = { overlay: [], main, audio: [] };
		const dragSource = new TimelineDragSource();
		dragSource.begin({
			dataTransfer: {
				setData() {},
				effectAllowed: "copy",
			} as unknown as DataTransfer,
			dragData: {
				id: "text-template-freecapcut.text-template.final",
				name: "final",
				type: "text",
				content: "final",
				textTemplatePackId: "freecapcut.text-template.final",
			},
		});

		const config: DragDropConfig = {
			zoomLevel: 1,
			getContainerEl: () => null,
			getHeaderEl: () => null,
			getTracksScrollEl: () =>
				({
					getBoundingClientRect: () => ({
						left: 0,
						top: 0,
						right: 800,
						bottom: 400,
						width: 800,
						height: 400,
						x: 0,
						y: 0,
						toJSON() {
							return {};
						},
					}),
					scrollLeft: 0,
					scrollTop: 0,
				}) as unknown as HTMLDivElement,
			getActiveProjectFps: () => null,
			getActiveProjectId: () => "project",
			getSceneTracks: () => scene,
			getCurrentPlayheadTime: () => ZERO_MEDIA_TIME,
			getMediaAssets: () => [],
			dragSource,
			addMediaAsset: async () => null,
			executeCommand: () => {},
			insertElement: ({ element }) => {
				inserts.push(element);
			},
			addClipEffect: () => {},
			upsertTransition: () => {},
		};

		const controller = new DragDropController({
			configRef: { current: config },
		});
		const y = yInside({ tracks: [main], trackIndex: 0 });
		controller.onDragOver(pointerEvent({ x: 40, y }).event);
		controller.onDrop(pointerEvent({ x: 40, y }).event);

		// Old bug: sync miss still inserted plain text with no textTemplatePackId.
		// Give hydrate a moment to fail (no openable bytes in this test).
		await new Promise((r) => setTimeout(r, 50));
		expect(inserts).toHaveLength(0);
		controller.destroy();
	});
});
