import { describe, expect, test } from "bun:test";
import { filterRemovedStorageKeys } from "@/vfxpack/persisted-user-packs";

describe("persist re-import keep keys", () => {
	test("does not delete the poster/hover keys being rewritten", () => {
		const storageKey = "freecapcut.3dcubetrans.vfxpack";
		const posterKey = "freecapcut.3dcubetrans.poster.bin";
		const hoverKey = "freecapcut.3dcubetrans.hover.bin";
		const removed = [
			storageKey,
			posterKey,
			hoverKey,
			"old-other-pack.vfxpack",
			"old-other-pack.poster.bin",
		];
		const keep = new Set([storageKey, posterKey, hoverKey]);
		expect(filterRemovedStorageKeys(removed, keep)).toEqual([
			"old-other-pack.vfxpack",
			"old-other-pack.poster.bin",
		]);
	});
});
