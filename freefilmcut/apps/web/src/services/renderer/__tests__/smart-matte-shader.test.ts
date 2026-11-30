import { describe, expect, test } from "bun:test";
import { ShaderLib } from "three";
import { injectSmartMatteShader } from "@/services/renderer/compositor/smart-matte-material";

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

	test("injects into three's real MeshBasicMaterial fragment shader", () => {
		const real = ShaderLib.basic.fragmentShader;
		const result = injectSmartMatteShader({ fragmentShader: real });

		expect(real).toContain("#include <common>");
		expect(real).toContain("#include <alphamap_fragment>");
		expect(result).toContain("uniform sampler2D uSmartMatteMap;");
		expect(result.indexOf("uSmartMatteEnabled > 0.5")).toBeGreaterThan(
			result.indexOf("#include <alphamap_fragment>"),
		);
	});

	test("leaves the shader untouched when three's layout changes", () => {
		const stripped = "void main() { gl_FragColor = vec4( 1.0 ); }";
		expect(injectSmartMatteShader({ fragmentShader: stripped })).toBe(stripped);
	});
});