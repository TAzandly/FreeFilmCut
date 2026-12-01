import { describe, expect, test } from "bun:test";
import {
	buildTextTemplateApply,
	refreshTimelineFlowerPropsFromTemplatePack,
} from "@/vfxpack/apply-text-template";
import type { LoadedVfxPack } from "@/vfxpack/types";

function templatePack(): LoadedVfxPack {
	return {
		id: "freecapcut.text-template.final",
		displayName: "final",
		type: "text-template",
		scope: "builtin",
		sourceFileName: "final.vfxpack",
		files: new Map([["media/flame.gif", new Uint8Array([1, 2, 3])]]),
		objectUrls: new Map([["media/flame.gif", "blob:fresh-flame"]]),
		scene: null,
		manifest: {
			id: "freecapcut.text-template.final",
			name: "final",
			type: "text-template",
			version: "1",
			textTemplate: {
				text: { content: "FINAL", fontSize: 72, color: "#ffcc00" },
				flowerStyle: {
					fill: {
						alpha: 1,
						content: { renderType: "solid", solid: { color: "#ffcc00" } },
					},
				},
				flowerBaseFontSize: 72,
				stickers: [
					{
						id: "stk_flame",
						texturePath: "rt:rt-1",
						materialUuid: "mat-1",
					},
				],
				mediaPlayers: [
					{
						uuid: "gif-1",
						kind: "gif",
						path: "media/flame.gif",
						targetUuid: "rt-1",
					},
				],
			},
		},
	};
}

describe("refreshTimelineFlowerPropsFromTemplatePack", () => {
	test("replaces stale blob media/stickers from hydrated pack (F5)", () => {
		const pack = templatePack();
		const applied = buildTextTemplateApply(pack);
		const refreshed = refreshTimelineFlowerPropsFromTemplatePack({
			props: {
				content: "User edit",
				flowerStyle: null,
				flowerBaseFontSize: null,
				textTemplatePackId: pack.id,
				textStickers: null,
				textTemplateMediaPlayers: [
					{
						uuid: "gif-1",
						kind: "gif",
						path: "media/flame.gif",
						packPath: "media/flame.gif",
						objectUrl: "blob:dead-after-f5",
						targetUuid: "rt-1",
					},
				],
			},
			pack,
		});

		expect(refreshed.content).toBe("User edit");
		expect(refreshed.textStickers?.length).toBe(1);
		expect(refreshed.textTemplateMediaPlayers?.length).toBe(1);
		const mp = refreshed.textTemplateMediaPlayers![0];
		expect(mp.packPath || mp.path).toBe("media/flame.gif");
		expect(mp.objectUrl).toBe("blob:fresh-flame");
		expect(refreshed.flowerStyle).toEqual(applied.flowerStyle);
	});
});
