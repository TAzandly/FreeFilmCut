import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { rootHasHtmlVideo } from "../pack-video";

describe("rootHasHtmlVideo", () => {
	test("false when no __fccVideo under root", () => {
		const root = new THREE.Group();
		root.add(new THREE.Mesh());
		expect(rootHasHtmlVideo(root)).toBe(false);
	});

	test("true when a descendant has __fccVideo", () => {
		const root = new THREE.Group();
		const child = new THREE.Object3D();
		child.userData.__fccVideo = {} as HTMLVideoElement;
		root.add(child);
		expect(rootHasHtmlVideo(root)).toBe(true);
	});
});
