import * as THREE from "three";
import {
	isSmartMatteCompositorReady,
	type SmartMatteOutlineSettings,
	type SmartMatteSettings,
} from "@/smart-matte/settings";

/**
 * Baked smart matte as a dedicated `uSmartMatteMap` sampler — never reuses the
 * geometric mask's `alphaMap`, so feathered masks and matte alpha multiply
 * independently.
 *
 * Outline styles:
 * - Soft: screen-space fwidth edge tint (does not expand coverage)
 * - Hard: stroke = dilatedMatte − matte (dilate run offscreen); expands alpha
 * - Dashed: offscreen JFA SDF ring × contour arc-length dash (`uSmartMatteStrokeMap`)
 */

export const SMART_MATTE_OUTLINE_RANGES = {
	/** Stroke width in screen / matte texels from author size slider. */
	widthPx: { min: 0, max: 12 },
	/** Dash repeat period in pixels from author distance slider (dashed only). */
	dashPeriodPx: { min: 4, max: 48 },
} as const;

export type SmartMatteOutlineUniformValues = {
	widthPx: number;
	dashPeriodPx: number;
	opacity: number;
	dashed: number;
	hard: number;
	color: THREE.Vector3;
};

export type SmartMatteUniforms = {
	uSmartMatteEnabled: { value: number };
	uSmartMatteMap: { value: THREE.Texture };
	uSmartMatteDilatedMap: { value: THREE.Texture };
	uSmartMatteStrokeMap: { value: THREE.Texture };
	uOutlineEnabled: { value: number };
	uOutlineWidth: { value: number };
	uDashPeriod: { value: number };
	uOutlineOpacity: { value: number };
	uOutlineDashed: { value: number };
	uOutlineHard: { value: number };
	uOutlineColor: { value: THREE.Vector3 };
};

const FALLBACK_MATTE_TEXTURE = new THREE.DataTexture(
	new Uint8Array([255, 255, 255, 255]),
	1,
	1,
);
FALLBACK_MATTE_TEXTURE.colorSpace = THREE.NoColorSpace;
FALLBACK_MATTE_TEXTURE.needsUpdate = true;

function percentToRange({
	percent,
	range,
}: {
	percent: number;
	range: { min: number; max: number };
}): number {
	const unit = Math.min(100, Math.max(0, percent)) / 100;
	return range.min + unit * (range.max - range.min);
}

function parseHexColorToVec3(hex: string): THREE.Vector3 {
	const normalized = hex.replace(/^#/, "");
	const r = Number.parseInt(normalized.slice(0, 2), 16);
	const g = Number.parseInt(normalized.slice(2, 4), 16);
	const b = Number.parseInt(normalized.slice(4, 6), 16);
	const color = new THREE.Vector3(1, 1, 1);
	if (
		Number.isFinite(r) &&
		Number.isFinite(g) &&
		Number.isFinite(b) &&
		normalized.length >= 6
	) {
		color.set(r / 255, g / 255, b / 255);
	}
	return color;
}

export function resolveSmartMatteOutlineUniforms({
	outline,
}: {
	outline: SmartMatteOutlineSettings;
}): SmartMatteOutlineUniformValues {
	const widthPx = percentToRange({
		percent: outline.size,
		range: SMART_MATTE_OUTLINE_RANGES.widthPx,
	});
	const dashPeriodPx = percentToRange({
		percent: outline.distance,
		range: SMART_MATTE_OUTLINE_RANGES.dashPeriodPx,
	});
	const dashed = outline.style === "dashed" ? 1 : 0;
	const hard = outline.style === "hard" ? 1 : 0;
	const opacity =
		outline.style === "dashed"
			? 1
			: Math.min(1, Math.max(0, outline.opacity / 100));
	return {
		widthPx,
		dashPeriodPx,
		opacity,
		dashed,
		hard,
		color: parseHexColorToVec3(outline.color),
	};
}

const UNIFORM_DECLARATIONS = /* glsl */ `
uniform float uSmartMatteEnabled;
uniform sampler2D uSmartMatteMap;
uniform sampler2D uSmartMatteDilatedMap;
uniform sampler2D uSmartMatteStrokeMap;
uniform float uOutlineEnabled;
uniform float uOutlineWidth;
uniform float uDashPeriod;
uniform float uOutlineOpacity;
uniform float uOutlineDashed;
uniform float uOutlineHard;
uniform vec3 uOutlineColor;
`;

const MATTING_BODY = /* glsl */ `
	if (uSmartMatteEnabled > 0.5) {
		float smartMatteA = texture2D(uSmartMatteMap, vMapUv).r;
		float baseA = diffuseColor.a;
		if (uOutlineEnabled > 0.5 && uOutlineDashed > 0.5) {
			float m = smartMatteA;
			float stroke = texture2D(uSmartMatteStrokeMap, vMapUv).r;
			diffuseColor.rgb = mix(uOutlineColor, diffuseColor.rgb, m);
			diffuseColor.a = baseA * max(m, stroke);
		} else if (uOutlineEnabled > 0.5 && uOutlineHard > 0.5) {
			float m = smartMatteA;
			float dilated = texture2D(uSmartMatteDilatedMap, vMapUv).r;
			float stroke = max(dilated - m, 0.0);
			float strokeA = stroke * uOutlineOpacity;
			diffuseColor.rgb = mix(uOutlineColor, diffuseColor.rgb, m);
			diffuseColor.a = baseA * max(m, strokeA);
		} else {
			diffuseColor.a *= smartMatteA;
			if (uOutlineEnabled > 0.5) {
				float m = smartMatteA;
				float edge = smoothstep(0.0, 1.0, fwidth(m) * 8.0);
				float stroke = edge * (1.0 - m);
				stroke = smoothstep(0.0, 1.0, stroke * uOutlineWidth);
				diffuseColor.rgb = mix(diffuseColor.rgb, uOutlineColor, stroke * uOutlineOpacity);
			}
		}
	}
	/* fcc-smart-matte-end */
`;

const PROGRAM_CACHE_KEY = "fcc-layer-smart-matte-v4";

const uniformsByMaterial = new WeakMap<THREE.Material, SmartMatteUniforms>();

export function createSmartMatteUniforms(): SmartMatteUniforms {
	return {
		uSmartMatteEnabled: { value: 0 },
		uSmartMatteMap: { value: FALLBACK_MATTE_TEXTURE },
		uSmartMatteDilatedMap: { value: FALLBACK_MATTE_TEXTURE },
		uSmartMatteStrokeMap: { value: FALLBACK_MATTE_TEXTURE },
		uOutlineEnabled: { value: 0 },
		uOutlineWidth: { value: 0 },
		uDashPeriod: { value: SMART_MATTE_OUTLINE_RANGES.dashPeriodPx.min },
		uOutlineOpacity: { value: 1 },
		uOutlineDashed: { value: 0 },
		uOutlineHard: { value: 0 },
		uOutlineColor: { value: new THREE.Vector3(1, 1, 1) },
	};
}

export function injectSmartMatteShader({
	fragmentShader,
}: {
	fragmentShader: string;
}): string {
	const hasUniformAnchor = fragmentShader.includes("#include <common>");
	const alphaAnchor = fragmentShader.includes("#include <alphamap_fragment>")
		? "#include <alphamap_fragment>"
		: fragmentShader.includes("#include <map_fragment>")
			? "#include <map_fragment>"
			: null;
	if (!hasUniformAnchor || alphaAnchor === null) {
		warnMissingAnchorOnce();
		return fragmentShader;
	}

	return fragmentShader
		.replace(
			"#include <common>",
			`#include <common>\n${UNIFORM_DECLARATIONS}`,
		)
		.replace(alphaAnchor, `${alphaAnchor}\n${MATTING_BODY}`);
}

let didWarnMissingAnchor = false;

function warnMissingAnchorOnce(): void {
	if (didWarnMissingAnchor) return;
	didWarnMissingAnchor = true;
	console.error(
		"[smart-matte] three's MeshBasicMaterial shader layout changed; matte sampling was not injected. Expected '#include <common>' and '#include <alphamap_fragment>' in meshbasic_frag.",
	);
}

export function installSmartMattePatch({
	material,
}: {
	material: THREE.MeshBasicMaterial;
}): void {
	const uniforms = createSmartMatteUniforms();
	uniformsByMaterial.set(material, uniforms);

	const previousBeforeCompile = material.onBeforeCompile;
	const previousCacheKey = material.customProgramCacheKey;

	// eslint-disable-next-line opencut/prefer-object-params -- three's onBeforeCompile signature
	material.onBeforeCompile = (shader, ...rest) => {
		previousBeforeCompile.call(material, shader, ...rest);

		shader.uniforms["uSmartMatteEnabled"] = uniforms.uSmartMatteEnabled;
		shader.uniforms["uSmartMatteMap"] = uniforms.uSmartMatteMap;
		shader.uniforms["uSmartMatteDilatedMap"] = uniforms.uSmartMatteDilatedMap;
		shader.uniforms["uSmartMatteStrokeMap"] = uniforms.uSmartMatteStrokeMap;
		shader.uniforms["uOutlineEnabled"] = uniforms.uOutlineEnabled;
		shader.uniforms["uOutlineWidth"] = uniforms.uOutlineWidth;
		shader.uniforms["uDashPeriod"] = uniforms.uDashPeriod;
		shader.uniforms["uOutlineOpacity"] = uniforms.uOutlineOpacity;
		shader.uniforms["uOutlineDashed"] = uniforms.uOutlineDashed;
		shader.uniforms["uOutlineHard"] = uniforms.uOutlineHard;
		shader.uniforms["uOutlineColor"] = uniforms.uOutlineColor;

		shader.fragmentShader = injectSmartMatteShader({
			fragmentShader: shader.fragmentShader,
		});
	};

	material.customProgramCacheKey = () =>
		`${previousCacheKey?.call(material) ?? ""}+${PROGRAM_CACHE_KEY}`;
}

function readSmartMatteUniforms({
	material,
}: {
	material: THREE.Material;
}): SmartMatteUniforms | null {
	return uniformsByMaterial.get(material) ?? null;
}

export function applySmartMatteToMaterial({
	material,
	smartMatte,
	matteMap,
	dilatedMatteMap,
	strokeMatteMap,
}: {
	material: THREE.Material;
	smartMatte: SmartMatteSettings | null | undefined;
	matteMap?: THREE.Texture | null;
	/** Pre-dilated matte for Hard outline. */
	dilatedMatteMap?: THREE.Texture | null;
	/** Precomputed dashed path stroke coverage. */
	strokeMatteMap?: THREE.Texture | null;
}): void {
	const uniforms = readSmartMatteUniforms({ material });
	if (!uniforms) return;

	const active = isSmartMatteCompositorReady(smartMatte) && matteMap != null;
	uniforms.uSmartMatteEnabled.value = active ? 1 : 0;
	uniforms.uSmartMatteMap.value = active
		? matteMap
		: FALLBACK_MATTE_TEXTURE;

	const outline = smartMatte?.outline;
	const outlineValues = resolveSmartMatteOutlineUniforms({
		outline: outline ?? {
			enabled: false,
			style: "soft",
			color: "#FFFFFF",
			size: 0,
			opacity: 100,
			distance: 0,
		},
	});
	const outlineActive =
		active && Boolean(outline?.enabled) && outlineValues.widthPx > 0;
	const dashedActive =
		outlineActive &&
		outlineValues.dashed > 0.5 &&
		strokeMatteMap != null;
	const hardActive =
		outlineActive &&
		!dashedActive &&
		outlineValues.hard > 0.5 &&
		dilatedMatteMap != null;
	uniforms.uOutlineEnabled.value = outlineActive ? 1 : 0;
	uniforms.uOutlineWidth.value = outlineValues.widthPx;
	uniforms.uDashPeriod.value = outlineValues.dashPeriodPx;
	uniforms.uOutlineOpacity.value = outlineValues.opacity;
	uniforms.uOutlineDashed.value = dashedActive ? 1 : 0;
	uniforms.uOutlineHard.value = hardActive ? 1 : 0;
	uniforms.uOutlineColor.value.copy(outlineValues.color);
	uniforms.uSmartMatteDilatedMap.value = hardActive
		? dilatedMatteMap
		: FALLBACK_MATTE_TEXTURE;
	uniforms.uSmartMatteStrokeMap.value = dashedActive
		? strokeMatteMap
		: FALLBACK_MATTE_TEXTURE;
}
