import * as THREE from "three";
import {
	isSmartMatteCompositorReady,
	type SmartMatteSettings,
} from "@/smart-matte/settings";

/**
 * Baked smart matte as a dedicated `uSmartMatteMap` sampler — never reuses the
 * geometric mask's `alphaMap`, so feathered masks and matte alpha multiply
 * independently.
 */

export type SmartMatteUniforms = {
	uSmartMatteEnabled: { value: number };
	uSmartMatteMap: { value: THREE.Texture };
};

const FALLBACK_MATTE_TEXTURE = new THREE.DataTexture(
	new Uint8Array([255, 255, 255, 255]),
	1,
	1,
);
FALLBACK_MATTE_TEXTURE.colorSpace = THREE.NoColorSpace;
FALLBACK_MATTE_TEXTURE.needsUpdate = true;

const UNIFORM_DECLARATIONS = /* glsl */ `
uniform float uSmartMatteEnabled;
uniform sampler2D uSmartMatteMap;
`;

const MATTING_BODY = /* glsl */ `
	if (uSmartMatteEnabled > 0.5) {
		float smartMatteA = texture2D(uSmartMatteMap, vMapUv).r;
		diffuseColor.a *= smartMatteA;
	}
	/* fcc-smart-matte-end */
`;

const PROGRAM_CACHE_KEY = "fcc-layer-smart-matte-v1";

const uniformsByMaterial = new WeakMap<THREE.Material, SmartMatteUniforms>();

export function createSmartMatteUniforms(): SmartMatteUniforms {
	return {
		uSmartMatteEnabled: { value: 0 },
		uSmartMatteMap: { value: FALLBACK_MATTE_TEXTURE },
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
}: {
	material: THREE.Material;
	smartMatte: SmartMatteSettings | null | undefined;
	matteMap?: THREE.Texture | null;
}): void {
	const uniforms = readSmartMatteUniforms({ material });
	if (!uniforms) return;

	const active = isSmartMatteCompositorReady(smartMatte) && matteMap != null;
	uniforms.uSmartMatteEnabled.value = active ? 1 : 0;
	uniforms.uSmartMatteMap.value = active
		? matteMap
		: FALLBACK_MATTE_TEXTURE;
}