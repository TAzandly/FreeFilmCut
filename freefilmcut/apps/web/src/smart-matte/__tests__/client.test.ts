import { afterEach, describe, expect, test } from "bun:test";
import {
	getSmartMatteHealth,
	matteImage,
	startVideoMatteJob,
} from "../client";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("smart-matte client", () => {
	test("getSmartMatteHealth parses ok payload", async () => {
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					ok: true,
					device: "DmlExecutionProvider",
					model: "BiRefNet_lite-512-fp16",
					version: "0.1.0",
				}),
				{
					status: 200,
					headers: { "content-type": "application/json" },
				},
			);

		const h = await getSmartMatteHealth({
			baseUrl: "http://127.0.0.1:39201",
		});
		expect(h.ok).toBe(true);
		expect(h.device).toBe("DmlExecutionProvider");
		expect(h.model).toBe("BiRefNet_lite-512-fp16");
	});

	test("matteImage posts file and returns PNG blob", async () => {
		let capturedUrl = "";
		let capturedMethod = "";
		globalThis.fetch = async (input, init) => {
			capturedUrl = String(input);
			capturedMethod = init?.method ?? "GET";
			return new Response(new Uint8Array([137, 80, 78, 71]), {
				status: 200,
				headers: { "content-type": "image/png" },
			});
		};

		const file = new File([new Uint8Array([1, 2, 3])], "portrait.png", {
			type: "image/png",
		});
		const blob = await matteImage({
			baseUrl: "http://127.0.0.1:39201/",
			file,
		});

		expect(capturedUrl).toBe("http://127.0.0.1:39201/v1/matte/image");
		expect(capturedMethod).toBe("POST");
		expect(blob.type).toBe("image/png");
		expect(blob.size).toBe(4);
	});

	test("startVideoMatteJob returns jobId", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ jobId: "abc123" }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});

		const { jobId } = await startVideoMatteJob({
			baseUrl: "http://127.0.0.1:39201",
			file: new File([new Uint8Array(10)], "clip.mp4", {
				type: "video/mp4",
			}),
		});
		expect(jobId).toBe("abc123");
	});
});