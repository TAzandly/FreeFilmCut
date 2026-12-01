import { describe, expect, test } from "bun:test";
import {
	isSmartMatteCompositorReady,
	readSmartMatteFromParams,
	DEFAULT_SMART_MATTE_OUTLINE_COLOR,
	type SmartMatteSettings,
} from "../settings";

function matteSettings(
	overrides: Partial<SmartMatteSettings>,
): SmartMatteSettings {
	return {
		enabled: true,
		matteAssetId: "asset-1",
		status: "ready",
		progress: 100,
		error: null,
		matteOriginSec: 0,
		outline: {
			enabled: false,
			style: "soft",
			color: DEFAULT_SMART_MATTE_OUTLINE_COLOR,
			size: 25,
			opacity: 100,
			distance: 40,
		},
		...overrides,
	};
}

describe("readSmartMatteFromParams", () => {
	test("defaults to disabled idle with soft outline off", () => {
		const s = readSmartMatteFromParams({ params: {} });
		expect(s.enabled).toBe(false);
		expect(s.status).toBe("idle");
		expect(s.matteAssetId).toBeNull();
		expect(s.outline.enabled).toBe(false);
		expect(s.outline.style).toBe("soft");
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

	test("maps legacy solid to soft and accepts hard", () => {
		expect(
			readSmartMatteFromParams({
				params: { "smartMatte.outline.style": "solid" },
			}).outline.style,
		).toBe("soft");
		expect(
			readSmartMatteFromParams({
				params: { "smartMatte.outline.style": "hard" },
			}).outline.style,
		).toBe("hard");
	});
});

describe("isSmartMatteCompositorReady", () => {
	test("uses baked matte while re-baking or after failed re-bake", () => {
		expect(isSmartMatteCompositorReady(matteSettings({ status: "ready" }))).toBe(
			true,
		);
		expect(isSmartMatteCompositorReady(matteSettings({ status: "running" }))).toBe(
			true,
		);
		expect(
			isSmartMatteCompositorReady(
				matteSettings({ status: "error", error: "job failed" }),
			),
		).toBe(true);
	});

	test("hides when disabled, idle without asset, or first bake in progress", () => {
		expect(
			isSmartMatteCompositorReady(matteSettings({ enabled: false })),
		).toBe(false);
		expect(
			isSmartMatteCompositorReady(
				matteSettings({ status: "idle", matteAssetId: null }),
			),
		).toBe(false);
		expect(
			isSmartMatteCompositorReady(
				matteSettings({ status: "running", matteAssetId: null }),
			),
		).toBe(false);
		expect(
			isSmartMatteCompositorReady(
				matteSettings({ status: "idle", matteAssetId: "asset-1" }),
			),
		).toBe(false);
	});
});