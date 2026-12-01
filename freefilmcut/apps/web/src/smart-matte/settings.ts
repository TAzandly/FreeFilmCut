import type { ParamValue, ParamValues } from "@/params";

export type SmartMatteStatus = "idle" | "running" | "ready" | "error";
/** Soft = fwidth edge tint; Hard = dilate fill; Dashed = SDF ring × contour arc-length. */
export type SmartMatteOutlineStyle = "soft" | "hard" | "dashed";

export type SmartMatteOutlineSettings = {
	enabled: boolean;
	style: SmartMatteOutlineStyle;
	color: string; // #RRGGBB
	size: number; // 0..100
	opacity: number; // 0..100 soft/hard only
	distance: number; // 0..100 dashed only
};

export type SmartMatteSettings = {
	enabled: boolean;
	matteAssetId: string | null;
	status: SmartMatteStatus;
	progress: number;
	error: string | null;
	/**
	 * Source-media seconds corresponding to matte video t=0.
	 * Set at bake time from the clip's `trimStart` (trim-window bake).
	 */
	matteOriginSec: number;
	outline: SmartMatteOutlineSettings;
};

export const DEFAULT_SMART_MATTE_OUTLINE_COLOR = "#FFFFFF";
export const DEFAULT_SMART_MATTE_OUTLINE_SIZE = 25;
export const DEFAULT_SMART_MATTE_OUTLINE_OPACITY = 100;
export const DEFAULT_SMART_MATTE_OUTLINE_DISTANCE = 40;

export const SMART_MATTE_PARAM_KEYS = [
	"smartMatte.enabled",
	"smartMatte.matteAssetId",
	"smartMatte.status",
	"smartMatte.progress",
	"smartMatte.error",
	"smartMatte.matteOriginSec",
	"smartMatte.outline.enabled",
	"smartMatte.outline.style",
	"smartMatte.outline.color",
	"smartMatte.outline.size",
	"smartMatte.outline.opacity",
	"smartMatte.outline.distance",
] as const;

const STATUSES = new Set<SmartMatteStatus>([
	"idle",
	"running",
	"ready",
	"error",
]);

export function readSmartMatteFromParams({
	params,
}: {
	params: ParamValues;
}): SmartMatteSettings {
	const statusRaw = readString({
		value: params["smartMatte.status"],
		fallback: "idle",
	});
	const status: SmartMatteStatus = STATUSES.has(statusRaw as SmartMatteStatus)
		? (statusRaw as SmartMatteStatus)
		: "idle";
	const styleRaw = readString({
		value: params["smartMatte.outline.style"],
		fallback: "soft",
	});
	const style: SmartMatteOutlineStyle =
		styleRaw === "dashed"
			? "dashed"
			: styleRaw === "hard"
				? "hard"
				: // Legacy "solid" was the soft fwidth path.
					"soft";
	return {
		enabled: readBoolean({
			value: params["smartMatte.enabled"],
			fallback: false,
		}),
		matteAssetId: readNullableString({
			value: params["smartMatte.matteAssetId"],
		}),
		status,
		progress: clampPercent({
			value: readNumber({
				value: params["smartMatte.progress"],
				fallback: 0,
			}),
		}),
		error: readNullableString({ value: params["smartMatte.error"] }),
		matteOriginSec: Math.max(
			0,
			readNumber({
				value: params["smartMatte.matteOriginSec"],
				fallback: 0,
			}),
		),
		outline: {
			enabled: readBoolean({
				value: params["smartMatte.outline.enabled"],
				fallback: false,
			}),
			style,
			color: readString({
				value: params["smartMatte.outline.color"],
				fallback: DEFAULT_SMART_MATTE_OUTLINE_COLOR,
			}),
			size: clampPercent({
				value: readNumber({
					value: params["smartMatte.outline.size"],
					fallback: DEFAULT_SMART_MATTE_OUTLINE_SIZE,
				}),
			}),
			opacity: clampPercent({
				value: readNumber({
					value: params["smartMatte.outline.opacity"],
					fallback: DEFAULT_SMART_MATTE_OUTLINE_OPACITY,
				}),
			}),
			distance: clampPercent({
				value: readNumber({
					value: params["smartMatte.outline.distance"],
					fallback: DEFAULT_SMART_MATTE_OUTLINE_DISTANCE,
				}),
			}),
		},
	};
}

export function clampPercent({ value }: { value: number }): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(100, Math.max(0, value));
}

const COMPOSITOR_MATTE_STATUSES: ReadonlySet<SmartMatteStatus> = new Set([
	"ready",
	"running",
	"error",
]);

/** True when the compositor should sample a baked matte into layer alpha. */
export function isSmartMatteCompositorReady(
	settings: SmartMatteSettings | null | undefined,
): boolean {
	if (!settings?.enabled || !settings.matteAssetId) {
		return false;
	}
	if (settings.status === "idle") {
		return false;
	}
	return COMPOSITOR_MATTE_STATUSES.has(settings.status);
}

function readNumber({
	value,
	fallback,
}: {
	value: ParamValue | undefined;
	fallback: number;
}): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Number.parseFloat(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function readBoolean({
	value,
	fallback,
}: {
	value: ParamValue | undefined;
	fallback: boolean;
}): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function readString({
	value,
	fallback,
}: {
	value: ParamValue | undefined;
	fallback: string;
}): string {
	return typeof value === "string" && value.length > 0 ? value : fallback;
}

function readNullableString({
	value,
}: {
	value: ParamValue | undefined;
}): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}