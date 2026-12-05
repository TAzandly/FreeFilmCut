import { describe, expect, it, beforeEach } from "bun:test";
import {
	invalidateFlowerPackCatalog,
	upsertFlowerPackPreset,
	getFlowerPackPreset,
	getFlowerPackPresetsSnapshot,
	subscribeFlowerPackCatalog,
	getFlowerPackCatalogEpoch,
	presetFromLoadedArtTextPack,
} from "@/vfxpack/flower-pack-catalog";
import { createDefaultFlowerStyle } from "@/vfxpack/flower-style";
import type { LoadedVfxPack } from "@/vfxpack/types";

function fakePreset(id: string, name = id) {
	return {
		id,
		name,
		cover: "",
		preview: null,
		dir: id,
		vfxpack: null,
		designFontSize: 48,
		designCanvasHeight: 1080,
		create: () => createDefaultFlowerStyle(),
		mediaPlayers: null,
	};
}

describe("flower user merge", () => {
	beforeEach(() => {
		invalidateFlowerPackCatalog();
		upsertFlowerPackPreset(fakePreset("builtin-a"));
	});

	it("upserts by id and replaces existing", () => {
		upsertFlowerPackPreset(fakePreset("user-1", "One"));
		expect(getFlowerPackPreset("user-1")?.name).toBe("One");
		upsertFlowerPackPreset(fakePreset("user-1", "One-b"));
		expect(getFlowerPackPreset("user-1")?.name).toBe("One-b");
		const list = getFlowerPackPresetsSnapshot();
		expect(list.filter((p) => p.id === "user-1")).toHaveLength(1);
	});

	it("bumps epoch and notifies subscribers", () => {
		const e0 = getFlowerPackCatalogEpoch();
		let hits = 0;
		const unsub = subscribeFlowerPackCatalog(() => {
			hits++;
		});
		upsertFlowerPackPreset(fakePreset("user-2"));
		expect(getFlowerPackCatalogEpoch()).toBeGreaterThan(e0);
		expect(hits).toBeGreaterThan(0);
		unsub();
	});

	it("presetFromLoadedArtTextPack reads flowerStyle from scene", () => {
		const style = createDefaultFlowerStyle();
		const pack = {
			id: "pack-x",
			displayName: "Pack X",
			type: "art-text",
			scope: "stack",
			manifest: {
				schema: "x",
				id: "pack-x",
				version: "1",
				displayName: "Pack X",
				type: "art-text",
			},
			scene: {
				objects: [
					{
						flowerStyle: style,
						fontSize: 48,
						flowerBaseFontSize: 64,
					},
				],
				resolution: { height: 1080 },
			},
			files: new Map(),
			objectUrls: new Map(),
		} as unknown as LoadedVfxPack;

		const preset = presetFromLoadedArtTextPack(pack);
		expect(preset?.id).toBe("pack-x");
		expect(preset?.name).toBe("Pack X");
		expect(preset?.designFontSize).toBe(64);
		expect(preset?.designCanvasHeight).toBe(1080);
		expect(typeof preset?.create).toBe("function");
	});
});