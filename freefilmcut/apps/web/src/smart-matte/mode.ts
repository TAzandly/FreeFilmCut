import type { ParamValues } from "@/params";

export type KeyingMode = "chroma" | "smart";

export function keyingModeFromParams({
	params,
}: {
	params: ParamValues;
}): KeyingMode {
	return params["smartMatte.enabled"] === true ? "smart" : "chroma";
}

export function paramsForSmartMatteEnable(params: ParamValues): ParamValues {
	return {
		...params,
		"smartMatte.enabled": true,
		"chromaKey.enabled": false,
	};
}

export function paramsForChromaEnable(params: ParamValues): ParamValues {
	return {
		...params,
		"chromaKey.enabled": true,
		"smartMatte.enabled": false,
	};
}