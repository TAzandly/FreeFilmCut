import * as THREE from "three";
import { buildMatteContourArcField } from "./matte-contour-arc";

/** Long-edge cap for JFA + readback (keeps dashed interactive). */
export const MATTE_DASHED_MAX_EDGE = 512;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BLIT_FRAG = /* glsl */ `
uniform sampler2D tMatte;
varying vec2 vUv;
void main() {
	float m = texture2D(tMatte, vUv).r;
	gl_FragColor = vec4(m, m, m, 1.0);
}
`;

const JFA_INIT_FRAG = /* glsl */ `
uniform sampler2D tMatte;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
	float m = texture2D(tMatte, vUv).r;
	bool inside = m > 0.5;
	bool edge = false;
	if (inside) {
		float n0 = texture2D(tMatte, vUv + vec2( uTexel.x, 0.0)).r;
		float n1 = texture2D(tMatte, vUv + vec2(-uTexel.x, 0.0)).r;
		float n2 = texture2D(tMatte, vUv + vec2(0.0,  uTexel.y)).r;
		float n3 = texture2D(tMatte, vUv + vec2(0.0, -uTexel.y)).r;
		edge = n0 <= 0.5 || n1 <= 0.5 || n2 <= 0.5 || n3 <= 0.5;
	}
	if (edge) {
		gl_FragColor = vec4(vUv, 0.0, 1.0);
	} else {
		gl_FragColor = vec4(0.0);
	}
}
`;

const JFA_STEP_FRAG = /* glsl */ `
uniform sampler2D tSdf;
uniform vec2 uTexel;
uniform float uJump;
uniform float uMaxDim;
varying vec2 vUv;

void consider(inout vec2 bestUv, inout float bestDist, inout float bestA, vec2 sampleUv) {
	vec4 s = texture2D(tSdf, sampleUv);
	if (s.a < 0.5) return;
	float d = distance(vUv * uMaxDim, s.xy * uMaxDim);
	if (bestA < 0.5 || d < bestDist) {
		bestUv = s.xy;
		bestDist = d;
		bestA = 1.0;
	}
}

void main() {
	vec4 cur = texture2D(tSdf, vUv);
	vec2 bestUv = cur.xy;
	float bestDist = cur.a > 0.5 ? distance(vUv * uMaxDim, cur.xy * uMaxDim) : 1e20;
	float bestA = cur.a;

	vec2 j = uTexel * uJump;
	consider(bestUv, bestDist, bestA, vUv + vec2( j.x, 0.0));
	consider(bestUv, bestDist, bestA, vUv + vec2(-j.x, 0.0));
	consider(bestUv, bestDist, bestA, vUv + vec2(0.0,  j.y));
	consider(bestUv, bestDist, bestA, vUv + vec2(0.0, -j.y));
	consider(bestUv, bestDist, bestA, vUv + vec2( j.x,  j.y));
	consider(bestUv, bestDist, bestA, vUv + vec2( j.x, -j.y));
	consider(bestUv, bestDist, bestA, vUv + vec2(-j.x,  j.y));
	consider(bestUv, bestDist, bestA, vUv + vec2(-j.x, -j.y));

	if (bestA < 0.5) {
		gl_FragColor = vec4(0.0);
		return;
	}
	gl_FragColor = vec4(bestUv, bestDist / max(uMaxDim, 1.0), 1.0);
}
`;

const STROKE_FRAG = /* glsl */ `
uniform sampler2D tMatte;
uniform sampler2D tSdf;
uniform sampler2D tArcLen;
uniform float uOffset;
uniform float uHalfWidth;
uniform float uPeriod;
uniform float uDuty;
uniform float uMaxDim;
varying vec2 vUv;
void main() {
	float m = texture2D(tMatte, vUv).r;
	vec4 sdf = texture2D(tSdf, vUv);
	float stroke = 0.0;
	if (m < 0.5 && sdf.a > 0.5) {
		float distPx = sdf.b * uMaxDim;
		float ring = 1.0 - smoothstep(0.0, 1.25, abs(distPx - uOffset) - uHalfWidth);
		float arc = texture2D(tArcLen, sdf.xy).r;
		float period = max(uPeriod, 1.0);
		float dash = step(1.0 - clamp(uDuty, 0.05, 0.95), fract(arc / period));
		stroke = ring * dash;
	}
	gl_FragColor = vec4(stroke, stroke, stroke, 1.0);
}
`;

function makeRT({
	width,
	height,
	type,
}: {
	width: number;
	height: number;
	type: THREE.TextureDataType;
}): THREE.WebGLRenderTarget {
	const rt = new THREE.WebGLRenderTarget(width, height, {
		minFilter: THREE.NearestFilter,
		magFilter: THREE.NearestFilter,
		format: THREE.RGBAFormat,
		type,
		depthBuffer: false,
		stencilBuffer: false,
	});
	rt.texture.colorSpace = THREE.NoColorSpace;
	rt.texture.flipY = false;
	rt.texture.generateMipmaps = false;
	return rt;
}

function workSize({
	width,
	height,
	maxEdge,
}: {
	width: number;
	height: number;
	maxEdge: number;
}): { width: number; height: number } {
	const w = Math.max(1, Math.floor(width));
	const h = Math.max(1, Math.floor(height));
	const longEdge = Math.max(w, h);
	if (longEdge <= maxEdge) return { width: w, height: h };
	const scale = maxEdge / longEdge;
	return {
		width: Math.max(1, Math.round(w * scale)),
		height: Math.max(1, Math.round(h * scale)),
	};
}

export type MatteDashedParams = {
	/** Distance from silhouette edge to stroke centerline (px at work res). */
	offsetPx: number;
	/** Half thickness of the dashed stroke (px). */
	halfWidthPx: number;
	/** Dash + gap period along the contour (px). */
	periodPx: number;
	/** Fraction of period that is ink. */
	duty: number;
};

/**
 * CapCut-like dashed outline: JFA SDF ring outside the matte, dashed by
 * contour arc length (Moore trace on a downscaled readback).
 */
export class MatteDashedPass {
	private scene = new THREE.Scene();
	private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
	private mesh: THREE.Mesh;
	private blitMat: THREE.ShaderMaterial;
	private jfaInitMat: THREE.ShaderMaterial;
	private jfaStepMat: THREE.ShaderMaterial;
	private strokeMat: THREE.ShaderMaterial;

	private matteRT: THREE.WebGLRenderTarget | null = null;
	private jfaA: THREE.WebGLRenderTarget | null = null;
	private jfaB: THREE.WebGLRenderTarget | null = null;
	private strokeRT: THREE.WebGLRenderTarget | null = null;
	private size = { width: 0, height: 0 };

	private arcData: Float32Array | null = null;
	private arcTexture: THREE.DataTexture | null = null;
	private pixelBuffer: Uint8Array | null = null;

	private viewportScratch = new THREE.Vector4();
	private clearScratch = new THREE.Color();

	constructor() {
		this.blitMat = new THREE.ShaderMaterial({
			uniforms: { tMatte: { value: null as THREE.Texture | null } },
			vertexShader: VERT,
			fragmentShader: BLIT_FRAG,
			depthTest: false,
			depthWrite: false,
			toneMapped: false,
		});
		this.jfaInitMat = new THREE.ShaderMaterial({
			uniforms: {
				tMatte: { value: null as THREE.Texture | null },
				uTexel: { value: new THREE.Vector2(1, 1) },
			},
			vertexShader: VERT,
			fragmentShader: JFA_INIT_FRAG,
			depthTest: false,
			depthWrite: false,
			toneMapped: false,
		});
		this.jfaStepMat = new THREE.ShaderMaterial({
			uniforms: {
				tSdf: { value: null as THREE.Texture | null },
				uTexel: { value: new THREE.Vector2(1, 1) },
				uJump: { value: 1 },
				uMaxDim: { value: 1 },
			},
			vertexShader: VERT,
			fragmentShader: JFA_STEP_FRAG,
			depthTest: false,
			depthWrite: false,
			toneMapped: false,
		});
		this.strokeMat = new THREE.ShaderMaterial({
			uniforms: {
				tMatte: { value: null as THREE.Texture | null },
				tSdf: { value: null as THREE.Texture | null },
				tArcLen: { value: null as THREE.Texture | null },
				uOffset: { value: 4 },
				uHalfWidth: { value: 1.5 },
				uPeriod: { value: 16 },
				uDuty: { value: 0.55 },
				uMaxDim: { value: 1 },
			},
			vertexShader: VERT,
			fragmentShader: STROKE_FRAG,
			depthTest: false,
			depthWrite: false,
			toneMapped: false,
		});
		this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blitMat);
		this.scene.add(this.mesh);
	}

	/**
	 * Returns a gray stroke coverage texture (work-res). Valid until next
	 * `build` / `dispose`.
	 */
	build({
		renderer,
		source,
		width,
		height,
		params,
	}: {
		renderer: THREE.WebGLRenderer;
		source: THREE.Texture;
		width: number;
		height: number;
		params: MatteDashedParams;
	}): THREE.Texture {
		const size = workSize({
			width,
			height,
			maxEdge: MATTE_DASHED_MAX_EDGE,
		});
		this.ensureTargets(size.width, size.height);

		const w = size.width;
		const h = size.height;
		const maxDim = Math.max(w, h);
		const texel = new THREE.Vector2(1 / w, 1 / h);

		const prevTarget = renderer.getRenderTarget();
		const prevAutoClear = renderer.autoClear;
		renderer.getViewport(this.viewportScratch);
		const prevClearColor = renderer.getClearColor(this.clearScratch);
		const prevClearAlpha = renderer.getClearAlpha();

		renderer.autoClear = true;
		renderer.setClearColor(0x000000, 1);
		renderer.setViewport(0, 0, w, h);

		// 1) Blit matte → work res
		this.mesh.material = this.blitMat;
		this.blitMat.uniforms.tMatte.value = source;
		renderer.setRenderTarget(this.matteRT);
		renderer.clear(true, true, true);
		renderer.render(this.scene, this.camera);

		// 2) Contour arc length from readback
		this.updateArcLengthField({ renderer, width: w, height: h });

		// 3) JFA init
		this.mesh.material = this.jfaInitMat;
		this.jfaInitMat.uniforms.tMatte.value = this.matteRT!.texture;
		this.jfaInitMat.uniforms.uTexel.value.copy(texel);
		renderer.setRenderTarget(this.jfaA);
		renderer.clear(true, true, true);
		renderer.render(this.scene, this.camera);

		// 4) JFA jumps
		this.mesh.material = this.jfaStepMat;
		this.jfaStepMat.uniforms.uTexel.value.copy(texel);
		this.jfaStepMat.uniforms.uMaxDim.value = maxDim;
		let read = this.jfaA!;
		let write = this.jfaB!;
		let jump = 1;
		while (jump < maxDim) {
			jump *= 2;
		}
		for (; jump >= 1; jump = Math.floor(jump / 2)) {
			this.jfaStepMat.uniforms.tSdf.value = read.texture;
			this.jfaStepMat.uniforms.uJump.value = jump;
			renderer.setRenderTarget(write);
			renderer.clear(true, true, true);
			renderer.render(this.scene, this.camera);
			const tmp = read;
			read = write;
			write = tmp;
		}

		// 5) Dashed ring stroke
		this.mesh.material = this.strokeMat;
		this.strokeMat.uniforms.tMatte.value = this.matteRT!.texture;
		this.strokeMat.uniforms.tSdf.value = read.texture;
		this.strokeMat.uniforms.tArcLen.value = this.arcTexture;
		this.strokeMat.uniforms.uOffset.value = Math.max(0.5, params.offsetPx);
		this.strokeMat.uniforms.uHalfWidth.value = Math.max(
			0.5,
			params.halfWidthPx,
		);
		this.strokeMat.uniforms.uPeriod.value = Math.max(2, params.periodPx);
		this.strokeMat.uniforms.uDuty.value = params.duty;
		this.strokeMat.uniforms.uMaxDim.value = maxDim;
		renderer.setRenderTarget(this.strokeRT);
		renderer.clear(true, true, true);
		renderer.render(this.scene, this.camera);

		renderer.setRenderTarget(prevTarget);
		renderer.setViewport(this.viewportScratch);
		renderer.setClearColor(prevClearColor, prevClearAlpha);
		renderer.autoClear = prevAutoClear;

		return this.strokeRT!.texture;
	}

	dispose(): void {
		this.matteRT?.dispose();
		this.jfaA?.dispose();
		this.jfaB?.dispose();
		this.strokeRT?.dispose();
		this.matteRT = null;
		this.jfaA = null;
		this.jfaB = null;
		this.strokeRT = null;
		this.size = { width: 0, height: 0 };
		this.arcTexture?.dispose();
		this.arcTexture = null;
		this.arcData = null;
		this.pixelBuffer = null;
		this.mesh.geometry.dispose();
		this.blitMat.dispose();
		this.jfaInitMat.dispose();
		this.jfaStepMat.dispose();
		this.strokeMat.dispose();
	}

	private ensureTargets(width: number, height: number): void {
		if (
			this.matteRT &&
			this.size.width === width &&
			this.size.height === height
		) {
			return;
		}
		this.matteRT?.dispose();
		this.jfaA?.dispose();
		this.jfaB?.dispose();
		this.strokeRT?.dispose();
		this.arcTexture?.dispose();
		this.arcTexture = null;
		this.arcData = null;

		this.matteRT = makeRT({
			width,
			height,
			type: THREE.UnsignedByteType,
		});
		this.matteRT.texture.minFilter = THREE.LinearFilter;
		this.matteRT.texture.magFilter = THREE.LinearFilter;

		const jfaType =
			typeof THREE.HalfFloatType !== "undefined"
				? THREE.HalfFloatType
				: THREE.FloatType;
		this.jfaA = makeRT({ width, height, type: jfaType });
		this.jfaB = makeRT({ width, height, type: jfaType });
		this.strokeRT = makeRT({
			width,
			height,
			type: THREE.UnsignedByteType,
		});
		this.strokeRT.texture.minFilter = THREE.LinearFilter;
		this.strokeRT.texture.magFilter = THREE.LinearFilter;
		this.size = { width, height };
		this.pixelBuffer = new Uint8Array(width * height * 4);
	}

	private updateArcLengthField({
		renderer,
		width,
		height,
	}: {
		renderer: THREE.WebGLRenderer;
		width: number;
		height: number;
	}): void {
		const buf = this.pixelBuffer!;
		renderer.readRenderTargetPixels(this.matteRT!, 0, 0, width, height, buf);
		const field = buildMatteContourArcField({
			pixels: buf,
			width,
			height,
		});

		if (!this.arcTexture || this.arcData?.length !== field.data.length) {
			this.arcTexture?.dispose();
			const rgba = new Float32Array(width * height * 4);
			for (let i = 0; i < field.data.length; i++) {
				rgba[i * 4] = field.data[i]!;
				rgba[i * 4 + 3] = 1;
			}
			this.arcData = field.data;
			this.arcTexture = new THREE.DataTexture(
				rgba,
				width,
				height,
				THREE.RGBAFormat,
				THREE.FloatType,
			);
			this.arcTexture.colorSpace = THREE.NoColorSpace;
			this.arcTexture.flipY = false;
			this.arcTexture.magFilter = THREE.NearestFilter;
			this.arcTexture.minFilter = THREE.NearestFilter;
			this.arcTexture.generateMipmaps = false;
			this.arcTexture.needsUpdate = true;
			return;
		}

		const rgba = this.arcTexture.image.data as Float32Array;
		for (let i = 0; i < field.data.length; i++) {
			rgba[i * 4] = field.data[i]!;
			rgba[i * 4 + 1] = 0;
			rgba[i * 4 + 2] = 0;
			rgba[i * 4 + 3] = 1;
		}
		this.arcData = field.data;
		this.arcTexture.needsUpdate = true;
	}
}

/** Map outline size/distance sliders → dashed path stroke params (work-res px). */
export function resolveMatteDashedParams({
	widthPx,
	dashPeriodPx,
}: {
	widthPx: number;
	dashPeriodPx: number;
}): MatteDashedParams {
	const offsetPx = Math.max(2, widthPx);
	const halfWidthPx = Math.min(2.75, Math.max(1, widthPx * 0.22));
	return {
		offsetPx,
		halfWidthPx,
		periodPx: Math.max(4, dashPeriodPx),
		duty: 0.55,
	};
}
