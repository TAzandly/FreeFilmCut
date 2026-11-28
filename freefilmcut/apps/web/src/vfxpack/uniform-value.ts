/**
 * Coerce Editor / vfxpack-exported uniform JSON values into Three.js objects.
 * Scene export often stores vec2/3/4 as bare number arrays; WebGL upload and
 * anim paths (`.x` / `.y`) require Vector2/3/4 instances.
 */
import * as THREE from "three";

const COLOR_NAME_RE = /color|emissive|specular|diffuse/i;

export function coerceExportedUniformValue(
	name: string,
	value: unknown,
): unknown {
	if (value == null) return value;

	if (Array.isArray(value)) {
		const nums = value.map(Number);
		if (nums.some((n) => !Number.isFinite(n))) return value;

		if (nums.length === 2) {
			return new THREE.Vector2(nums[0], nums[1]);
		}
		if (nums.length === 3) {
			if (COLOR_NAME_RE.test(name)) {
				return new THREE.Color(nums[0], nums[1], nums[2]);
			}
			return new THREE.Vector3(nums[0], nums[1], nums[2]);
		}
		if (nums.length >= 4) {
			return new THREE.Vector4(nums[0], nums[1], nums[2], nums[3]);
		}
	}

	return value;
}
