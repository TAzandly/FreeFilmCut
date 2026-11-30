import { describe, expect, test } from "bun:test";
import {
	keyingModeFromParams,
	paramsForChromaEnable,
	paramsForSmartMatteEnable,
} from "../mode";

describe("smart-matte mode", () => {
	test("paramsForSmartMatteEnable enables smart and disables chroma", () => {
		const params = {
			"chromaKey.enabled": true,
			"smartMatte.enabled": false,
		};
		const next = paramsForSmartMatteEnable(params);
		expect(next["smartMatte.enabled"]).toBe(true);
		expect(next["chromaKey.enabled"]).toBe(false);
	});

	test("paramsForChromaEnable enables chroma and disables smart", () => {
		const params = {
			"chromaKey.enabled": false,
			"smartMatte.enabled": true,
			"smartMatte.matteAssetId": "matte-1",
		};
		const next = paramsForChromaEnable(params);
		expect(next["chromaKey.enabled"]).toBe(true);
		expect(next["smartMatte.enabled"]).toBe(false);
		expect(next["smartMatte.matteAssetId"]).toBe("matte-1");
	});

	test("keyingModeFromParams prefers smart when enabled", () => {
		expect(
			keyingModeFromParams({
				params: {
					"smartMatte.enabled": true,
					"chromaKey.enabled": false,
				},
			}),
		).toBe("smart");
		expect(
			keyingModeFromParams({
				params: { "chromaKey.enabled": true },
			}),
		).toBe("chroma");
	});
});