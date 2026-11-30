import { describe, expect, test } from "bun:test";
import { ShaderLib } from "three";
import {
	injectSmartMatteShader,
	resolveSmartMatteOutlineUniforms,
	SMART_MATTE_OUTLINE_RANGES,
} from "@/services/renderer/compositor/smart-matte-material";

const FRAGMENT = `
#include <common>

uniform float opacity;
varying vec2 vMapUv;

void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	gl_FragColor = vec4( diffuseColor.rgb, diffuseColor.a );
}
`;

describe("resolveSmartMatteOutlineUniforms", () => {
	test("maps size 0..100 to pixel width", () => {
		const u = resolveSmartMatteOutlineUniforms({
			outline: {
				enabled: true,
				style: "solid",
				color: "#FFFFFF",
				size: 50,
				opacity: 100,
				distance: 40,
			},
		});
		expect(u.widthPx).toBe(6);
		expect(u.opacity).toBe(1);
		expect(u.dashed).toBe(0);
	});

	test("maps endpoints of size and distance sliders", () => {
		const narrow = resolveSmartMatteOutlineUniforms({
			outline: {
				enabled: true,
				style: "solid",
				color: "#FFFFFF",
				size: 0,
				opacity: 50,
				distance: 0,
			},
		});
		expect(narrow.widthPx).toBe(SMART_MATTE_OUTLINE_RANGES.widthPx.min);
		expect(narrow.dashPeriodPx).toBe(
			SMART_MATTE_OUTLINE_RANGES.dashPeriodPx.min,
		);
		expect(narrow.opacity).toBe(0.5);

		const wide = resolveSmartMatteOutlineUniforms({
			outline: {
				enabled: true,
				style: "solid",
				color: "#FFFFFF",
				size: 100,
				opacity: 100,
				distance: 100,
			},
		});
		expect(wide.widthPx).toBe(SMART_MATTE_OUTLINE_RANGES.widthPx.max);
		expect(wide.dashPeriodPx).toBe(
			SMART_MATTE_OUTLINE_RANGES.dashPeriodPx.max,
		);
	});

	test("dashed forces full opacity and sets dashed flag", () => {
		const u = resolveSmartMatteOutlineUniforms({
			outline: {
				enabled: true,
				style: "dashed",
				color: "#00FF00",
				size: 25,
				opacity: 30,
				distance: 50,
			},
		});
		expect(u.dashed).toBe(1);
		expect(u.opacity).toBe(1);
	});

	test("parses #RRGGBB outline color to vec3", () => {
		const u = resolveSmartMatteOutlineUniforms({
			outline: {
				enabled: true,
				style: "solid",
				color: "#FF0000",
				size: 10,
				opacity: 100,
				distance: 0,
			},
		});
		expect(u.color.x).toBeCloseTo(1);
		expect(u.color.y).toBeCloseTo(0);
		expect(u.color.z).toBeCloseTo(0);
	});
});

describe("injectSmartMatteShader", () => {
	test("declares uniforms and multiplies alpha by matte R", () => {
		const result = injectSmartMatteShader({ fragmentShader: FRAGMENT });

		expect(result).toContain("uniform float uSmartMatteEnabled;");
		expect(result).toContain("uniform sampler2D uSmartMatteMap;");
		expect(result).toContain("diffuseColor.a *= smartMatteA;");

		const alphaMapIndex = result.indexOf("#include <alphamap_fragment>");
		const matteIndex = result.indexOf("uSmartMatteEnabled > 0.5");
		const alphaTestIndex = result.indexOf("#include <alphatest_fragment>");

		expect(alphaMapIndex).toBeGreaterThan(-1);
		expect(matteIndex).toBeGreaterThan(alphaMapIndex);
		expect(matteIndex).toBeLessThan(alphaTestIndex);
	});

	test("declares outline uniforms and edge stroke branch", () => {
		const result = injectSmartMatteShader({ fragmentShader: FRAGMENT });

		expect(result).toContain("uniform float uOutlineEnabled;");
		expect(result).toContain("uniform float uOutlineWidth;");
		expect(result).toContain("uniform float uDashPeriod;");
		expect(result).toContain("uniform float uOutlineOpacity;");
		expect(result).toContain("uniform float uOutlineDashed;");
		expect(result).toContain("uniform vec3 uOutlineColor;");
		expect(result).toContain("uOutlineEnabled > 0.5");
		expect(result).toContain("fwidth(m)");
		expect(result).toContain("edge * (1.0 - m)");
		expect(result).toContain(
			"fract((gl_FragCoord.x + gl_FragCoord.y) / uDashPeriod)",
		);
		expect(result).toContain(
			"mix(diffuseColor.rgb, uOutlineColor, stroke * uOutlineOpacity)",
		);

		const outlineBranch = result.indexOf("uOutlineEnabled > 0.5");
		const smartMatteBranch = result.indexOf("uSmartMatteEnabled > 0.5");
		expect(outlineBranch).toBeGreaterThan(smartMatteBranch);
	});

	test("injects into three's real MeshBasicMaterial fragment shader", () => {
		const real = ShaderLib.basic.fragmentShader;
		const result = injectSmartMatteShader({ fragmentShader: real });

		expect(real).toContain("#include <common>");
		expect(real).toContain("#include <alphamap_fragment>");
		expect(result).toContain("uniform sampler2D uSmartMatteMap;");
		expect(result.indexOf("uSmartMatteEnabled > 0.5")).toBeGreaterThan(
			result.indexOf("#include <alphamap_fragment>"),
		);
		expect(result).toContain("uOutlineEnabled");
	});

	test("leaves the shader untouched when three's layout changes", () => {
		const stripped = "void main() { gl_FragColor = vec4( 1.0 ); }";
		expect(injectSmartMatteShader({ fragmentShader: stripped })).toBe(stripped);
	});
});