import { describe, expect, test } from "bun:test";
import {
	frameDescriptorIsStatic,
	staticFrameContentKey,
} from "../export-static-frame";
import type { FrameItemDescriptor } from "../compositor/types";

const stillLayer = {
	type: "layer",
	textureId: "img1",
	transform: {
		centerX: 0,
		centerY: 0,
		width: 100,
		height: 100,
		rotationDegrees: 0,
		flipX: false,
		flipY: false,
	},
	opacity: 1,
	blendMode: "normal",
	effectPassGroups: [],
	mask: null,
	sourceIsStatic: true,
} as FrameItemDescriptor;

const videoLayer = {
	...stillLayer,
	sourceIsStatic: false,
} as FrameItemDescriptor;

const staticFlower = {
	type: "flowerText",
	elementId: "t1",
	contentHash: "hash-a",
	props: { content: "hi" },
	opacity: 1,
	blendMode: "normal",
	effectPassGroups: [],
} as unknown as FrameItemDescriptor;

const animatedFlower = {
	...staticFlower,
	textAnims: { in: { packId: "anim1" } },
} as unknown as FrameItemDescriptor;

describe("frameDescriptorIsStatic", () => {
	test("video layer → false", () => {
		expect(frameDescriptorIsStatic({ items: [videoLayer] })).toBe(false);
	});

	test("still image + static text → true", () => {
		expect(
			frameDescriptorIsStatic({ items: [stillLayer, staticFlower] }),
		).toBe(true);
	});

	test("transition → false", () => {
		expect(
			frameDescriptorIsStatic({
				items: [
					{
						type: "transition",
						packId: "p",
						packTimelineTimeSec: 0,
						from: { opaqueBase: true, layers: [] },
						to: { opaqueBase: true, layers: [] },
					} as FrameItemDescriptor,
				],
			}),
		).toBe(false);
	});

	test("flower with textAnims → false", () => {
		expect(frameDescriptorIsStatic({ items: [animatedFlower] })).toBe(false);
	});

	test("sceneEffect → false", () => {
		expect(
			frameDescriptorIsStatic({
				items: [
					{
						type: "sceneEffect",
						effectType: "blur",
						effectPassGroups: [],
					} as FrameItemDescriptor,
				],
			}),
		).toBe(false);
	});
});

describe("staticFrameContentKey", () => {
	test("same static content yields same key", () => {
		const a = staticFrameContentKey({ items: [stillLayer, staticFlower] });
		const b = staticFrameContentKey({ items: [stillLayer, staticFlower] });
		expect(a).toBe(b);
		expect(a).not.toBeNull();
	});

	test("non-static returns null", () => {
		expect(staticFrameContentKey({ items: [videoLayer] })).toBeNull();
	});
});
