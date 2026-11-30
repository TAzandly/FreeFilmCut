import { describe, expect, test } from "bun:test";
import {
	readSmartMatteFromParams,
	DEFAULT_SMART_MATTE_OUTLINE_COLOR,
} from "../settings";

describe("readSmartMatteFromParams", () => {
	test("defaults to disabled idle with solid outline off", () => {
		const s = readSmartMatteFromParams({ params: {} });
		expect(s.enabled).toBe(false);
		expect(s.status).toBe("idle");
		expect(s.matteAssetId).toBeNull();
		expect(s.outline.enabled).toBe(false);
		expect(s.outline.style).toBe("solid");
		expect(s.outline.color).toBe(DEFAULT_SMART_MATTE_OUTLINE_COLOR);
	});

	test("reads ready video matte + dashed outline", () => {
		const s = readSmartMatteFromParams({
			params: {
				"smartMatte.enabled": true,
				"smartMatte.matteAssetId": "asset-1",
				"smartMatte.status": "ready",
				"smartMatte.outline.enabled": true,
				"smartMatte.outline.style": "dashed",
				"smartMatte.outline.color": "#FF0000",
				"smartMatte.outline.size": 40,
				"smartMatte.outline.distance": 55,
			},
		});
		expect(s.enabled).toBe(true);
		expect(s.matteAssetId).toBe("asset-1");
		expect(s.status).toBe("ready");
		expect(s.outline.style).toBe("dashed");
		expect(s.outline.size).toBe(40);
		expect(s.outline.distance).toBe(55);
	});
});