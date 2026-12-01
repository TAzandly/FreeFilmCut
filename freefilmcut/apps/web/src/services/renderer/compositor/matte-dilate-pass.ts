import * as THREE from "three";

/**
 * Morphological dilate of a gray matte (max of neighborhood).
 * Used for CapCut-style Hard outline: stroke = dilated − original.
 */

const MAX_RADIUS_PX = 12;

const DILATE_FRAGMENT = /* glsl */ `
uniform sampler2D tMatte;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
	float m = texture2D(tMatte, vUv).r;
	float maxV = m;
	maxV = max(maxV, texture2D(tMatte, vUv + vec2( uTexel.x, 0.0)).r);
	maxV = max(maxV, texture2D(tMatte, vUv + vec2(-uTexel.x, 0.0)).r);
	maxV = max(maxV, texture2D(tMatte, vUv + vec2(0.0,  uTexel.y)).r);
	maxV = max(maxV, texture2D(tMatte, vUv + vec2(0.0, -uTexel.y)).r);
	maxV = max(maxV, texture2D(tMatte, vUv + vec2( uTexel.x,  uTexel.y)).r);
	maxV = max(maxV, texture2D(tMatte, vUv + vec2( uTexel.x, -uTexel.y)).r);
	maxV = max(maxV, texture2D(tMatte, vUv + vec2(-uTexel.x,  uTexel.y)).r);
	maxV = max(maxV, texture2D(tMatte, vUv + vec2(-uTexel.x, -uTexel.y)).r);
	gl_FragColor = vec4(maxV, maxV, maxV, 1.0);
}
`;

function makeMatteRT(width: number, height: number): THREE.WebGLRenderTarget {
	const rt = new THREE.WebGLRenderTarget(width, height, {
		minFilter: THREE.LinearFilter,
		magFilter: THREE.LinearFilter,
		format: THREE.RGBAFormat,
		type: THREE.UnsignedByteType,
		depthBuffer: false,
		stencilBuffer: false,
	});
	rt.texture.colorSpace = THREE.NoColorSpace;
	rt.texture.flipY = false;
	rt.texture.generateMipmaps = false;
	return rt;
}

export class MatteDilatePass {
	private scene = new THREE.Scene();
	private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
	private material: THREE.ShaderMaterial;
	private mesh: THREE.Mesh;
	private rtA: THREE.WebGLRenderTarget | null = null;
	private rtB: THREE.WebGLRenderTarget | null = null;
	private size = { width: 0, height: 0 };
	private viewportScratch = new THREE.Vector4();
	private clearScratch = new THREE.Color();

	constructor() {
		this.material = new THREE.ShaderMaterial({
			uniforms: {
				tMatte: { value: null as THREE.Texture | null },
				uTexel: { value: new THREE.Vector2(1, 1) },
			},
			vertexShader: /* glsl */ `
				varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = vec4(position.xy, 0.0, 1.0);
				}
			`,
			fragmentShader: DILATE_FRAGMENT,
			depthTest: false,
			depthWrite: false,
			transparent: false,
			toneMapped: false,
		});
		this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
		this.scene.add(this.mesh);
	}

	/**
	 * Dilate `source` by `radiusPx` texels (ceil, capped). Returns a texture
	 * owned by this pass — valid until the next `dilate` / `dispose`.
	 */
	dilate({
		renderer,
		source,
		radiusPx,
		width,
		height,
	}: {
		renderer: THREE.WebGLRenderer;
		source: THREE.Texture;
		radiusPx: number;
		width: number;
		height: number;
	}): THREE.Texture {
		const w = Math.max(1, Math.floor(width));
		const h = Math.max(1, Math.floor(height));
		const radius = Math.max(
			0,
			Math.min(MAX_RADIUS_PX, Math.ceil(radiusPx)),
		);
		if (radius < 1) {
			return source;
		}

		this.ensureTargets(w, h);
		const rtA = this.rtA!;
		const rtB = this.rtB!;
		this.material.uniforms.uTexel.value.set(1 / w, 1 / h);

		const prevTarget = renderer.getRenderTarget();
		const prevAutoClear = renderer.autoClear;
		renderer.getViewport(this.viewportScratch);
		const prevClearColor = renderer.getClearColor(this.clearScratch);
		const prevClearAlpha = renderer.getClearAlpha();

		renderer.autoClear = true;
		renderer.setClearColor(0x000000, 1);
		renderer.setViewport(0, 0, w, h);

		let read: THREE.Texture = source;
		let write: THREE.WebGLRenderTarget = rtA;
		for (let i = 0; i < radius; i++) {
			this.material.uniforms.tMatte.value = read;
			renderer.setRenderTarget(write);
			renderer.clear(true, true, true);
			renderer.render(this.scene, this.camera);
			read = write.texture;
			write = write === rtA ? rtB : rtA;
		}

		renderer.setRenderTarget(prevTarget);
		renderer.setViewport(this.viewportScratch);
		renderer.setClearColor(prevClearColor, prevClearAlpha);
		renderer.autoClear = prevAutoClear;

		return read;
	}

	dispose(): void {
		this.rtA?.dispose();
		this.rtB?.dispose();
		this.rtA = null;
		this.rtB = null;
		this.size = { width: 0, height: 0 };
		this.mesh.geometry.dispose();
		this.material.dispose();
	}

	private ensureTargets(width: number, height: number): void {
		if (
			this.rtA &&
			this.rtB &&
			this.size.width === width &&
			this.size.height === height
		) {
			return;
		}
		this.rtA?.dispose();
		this.rtB?.dispose();
		this.rtA = makeMatteRT(width, height);
		this.rtB = makeMatteRT(width, height);
		this.size = { width, height };
	}
}

export { MAX_RADIUS_PX as MATTE_DILATE_MAX_RADIUS_PX };
