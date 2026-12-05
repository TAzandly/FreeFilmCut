import { describe, expect, it, mock, afterEach, spyOn } from "bun:test";
import {
	graftPackMediaAssets,
	resolvePackMediaUrl,
	stripPackPrefix,
} from "@/vfxpack/pack-media-url";

afterEach(() => {
	mock.restore();
});

describe("stripPackPrefix", () => {
	it("strips pack/ and normalizes slashes", () => {
		expect(stripPackPrefix("pack/textures/a.png")).toBe("textures/a.png");
		expect(stripPackPrefix("textures/a.png")).toBe("textures/a.png");
	});
});

describe("resolvePackMediaUrl", () => {
	it("returns absolute urls unchanged", () => {
		const pack = { files: new Map(), objectUrls: new Map() };
		expect(resolvePackMediaUrl(pack, "blob:abc")).toBe("blob:abc");
		expect(resolvePackMediaUrl(pack, "https://x/a.png")).toBe("https://x/a.png");
		expect(resolvePackMediaUrl(pack, "rt:uuid")).toBe("rt:uuid");
	});

	it("hits objectUrls with pack/ prefix variants", () => {
		const pack = {
			files: new Map(),
			objectUrls: new Map([
				["textures/flower_2.png", "blob:tex-2"],
			]),
		};
		expect(resolvePackMediaUrl(pack, "pack/textures/flower_2.png")).toBe(
			"blob:tex-2",
		);
		expect(resolvePackMediaUrl(pack, "textures/flower_2.png")).toBe("blob:tex-2");
	});

	it("creates blob from files when objectUrls miss", () => {
		const createSpy = spyOn(URL, "createObjectURL").mockReturnValue(
			"blob:fresh",
		);
		const bytes = new Uint8Array([1, 2, 3, 4]);
		const pack = {
			files: new Map([["textures/flower_2.png", bytes]]),
			objectUrls: new Map<string, string>(),
		};
		expect(resolvePackMediaUrl(pack, "textures/flower_2.png")).toBe(
			"blob:fresh",
		);
		expect(pack.objectUrls.get("textures/flower_2.png")).toBe("blob:fresh");
		expect(createSpy).toHaveBeenCalledTimes(1);
	});

	it("resolves by basename when only leaf matches", () => {
		spyOn(URL, "createObjectURL").mockReturnValue("blob:leaf");
		const pack = {
			files: new Map([
				["pack/textures/flower_2_1793175412825.png", new Uint8Array([9])],
			]),
			objectUrls: new Map<string, string>(),
		};
		expect(
			resolvePackMediaUrl(pack, "textures/flower_2_1793175412825.png"),
		).toBe("blob:leaf");
	});
});

describe("graftPackMediaAssets", () => {
	it("copies files and mints dest-owned blob urls", () => {
		spyOn(URL, "createObjectURL").mockImplementation(
			() => `blob:graft-${Math.random()}`,
		);
		const png = new Uint8Array([10, 20]);
		const source = {
			files: new Map([["textures/flower_2.png", png]]),
			objectUrls: new Map([["textures/flower_2.png", "blob:shared-dead"]]),
		};
		const dest = {
			files: new Map<string, Uint8Array>(),
			objectUrls: new Map<string, string>(),
		};
		graftPackMediaAssets({ source, dest });
		expect(dest.files.get("textures/flower_2.png")).toBe(png);
		expect(dest.objectUrls.get("textures/flower_2.png")).toMatch(/^blob:graft-/);
		expect(dest.objectUrls.get("textures/flower_2.png")).not.toBe(
			"blob:shared-dead",
		);
	});
});
