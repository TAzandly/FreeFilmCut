import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { applyAnimToRoot, type FreecapcutAnimClip } from "@/vfxpack/freecapcut-anim";
import { coerceExportedUniformValue } from "@/vfxpack/uniform-value";

describe("coerceExportedUniformValue", () => {
	test("promotes length-2 number arrays to Vector2", () => {
		const v = coerceExportedUniformValue("uFoldPosition", [-1.04, -0.02]);
		expect(v).toBeInstanceOf(THREE.Vector2);
		expect((v as THREE.Vector2).x).toBeCloseTo(-1.04);
		expect((v as THREE.Vector2).y).toBeCloseTo(-0.02);
	});

	test("promotes length-4 number arrays to Vector4", () => {
		const v = coerceExportedUniformValue("uScreenParams", [1080, 1920, 1, 1]);
		expect(v).toBeInstanceOf(THREE.Vector4);
	});
});

describe("applyAnimToRoot vec2 uniforms", () => {
	test("writes .x/.y into bare array uniforms by promoting to Vector2", () => {
		const matUuid = "f6a7b8c9-d0e1-4234-f567-89abcdef0123";
		const mat = new THREE.ShaderMaterial({
			uniforms: {
				uFoldPosition: { value: [1.066, -0.034] as unknown as THREE.Vector2 },
			},
		});
		mat.uuid = matUuid;

		const root = new THREE.Scene();
		const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
		mesh.uuid = "mesh-1";
		root.add(mesh);

		const clip: FreecapcutAnimClip = {
			name: "test",
			fps: 30,
			duration: 2,
			loop: "clamp",
			targets: [
				{
					objectUuid: mesh.uuid,
					tracks: [
						{
							path: `material.${matUuid}.uniforms.uFoldPosition.x`,
							interp: "linear",
							keys: [
								{ t: 0, v: -1.0459 },
								{ t: 2, v: 1.0663 },
							],
						},
						{
							path: `material.${matUuid}.uniforms.uFoldPosition.y`,
							interp: "linear",
							keys: [
								{ t: 0, v: -0.0271 },
								{ t: 2, v: -0.0343 },
							],
						},
					],
				},
			],
		};

		const materialsByUuid = new Map<string, THREE.Material>([[matUuid, mat]]);
		const n = applyAnimToRoot(root, clip, 0, { materialsByUuid });
		expect(n).toBeGreaterThan(0);

		const fold = mat.uniforms.uFoldPosition.value as THREE.Vector2;
		expect(fold).toBeInstanceOf(THREE.Vector2);
		expect(fold.x).toBeCloseTo(-1.0459, 3);
		expect(fold.y).toBeCloseTo(-0.0271, 3);
	});
});
