import { describe, expect, test } from "bun:test";
import {
	isPackHydratePinned,
	pinPackId,
	setPinnedPackIds,
	unpinPackId,
} from "@/vfxpack/pack-hydrate";

describe("pack-hydrate sticky pins", () => {
	test("setPinnedPackIds does not wipe pinPackId", () => {
		setPinnedPackIds([]);
		pinPackId("cube");
		setPinnedPackIds(["other"]);
		expect(isPackHydratePinned("cube")).toBe(true);
		expect(isPackHydratePinned("other")).toBe(true);
		unpinPackId("cube");
		expect(isPackHydratePinned("cube")).toBe(false);
		expect(isPackHydratePinned("other")).toBe(true);
		setPinnedPackIds([]);
		expect(isPackHydratePinned("other")).toBe(false);
	});

	test("pin refcount: hydrate then build", () => {
		setPinnedPackIds([]);
		pinPackId("cube"); // hydrate
		pinPackId("cube"); // build
		setPinnedPackIds([]); // frame clear must not drop sticky
		expect(isPackHydratePinned("cube")).toBe(true);
		unpinPackId("cube"); // hydrate done
		expect(isPackHydratePinned("cube")).toBe(true);
		unpinPackId("cube"); // build done
		expect(isPackHydratePinned("cube")).toBe(false);
	});
});
