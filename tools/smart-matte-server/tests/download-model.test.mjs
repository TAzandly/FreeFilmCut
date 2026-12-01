import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { downloadModelFile, SMART_MATTE_MODEL_URLS } from "../ensure-server.mjs";

describe("downloadModelFile", () => {
	test("exports pinned upstream URLs", () => {
		expect(SMART_MATTE_MODEL_URLS[0]).toContain("hf-mirror.com");
		expect(SMART_MATTE_MODEL_URLS[0]).toContain("birefnet-lite-512");
		expect(SMART_MATTE_MODEL_URLS[1]).toContain("huggingface.co");
	});

	test("writes file and reports progress from content-length", async () => {
		const dir = mkdtempSync(path.join(tmpdir(), "fcc-matte-dl-"));
		const dest = path.join(dir, "model_fp16.onnx");
		const payload = Buffer.alloc(2_000_000, 7);
		const progress = [];

		const fetchImpl = async () =>
			new Response(payload, {
				status: 200,
				headers: { "content-length": String(payload.length) },
			});

		try {
			const result = await downloadModelFile({
				destPath: dest,
				urls: ["https://example.test/model.onnx"],
				fetchImpl,
				minBytes: 1_000,
				onProgress: (p) => progress.push(p.percent),
			});
			expect(result.bytes).toBe(payload.length);
			expect(readFileSync(dest).length).toBe(payload.length);
			expect(progress.includes(100)).toBe(true);
			expect(progress.some((p) => typeof p === "number" && p > 0 && p < 100)).toBe(
				true,
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("falls through to next URL on HTTP error", async () => {
		const dir = mkdtempSync(path.join(tmpdir(), "fcc-matte-dl-"));
		const dest = path.join(dir, "model_fp16.onnx");
		const payload = Buffer.alloc(1500, 1);
		let hits = 0;
		const fetchImpl = async (url) => {
			hits += 1;
			if (String(url).includes("fail")) {
				return new Response("nope", { status: 404 });
			}
			return new Response(payload, {
				status: 200,
				headers: { "content-length": String(payload.length) },
			});
		};
		try {
			await downloadModelFile({
				destPath: dest,
				urls: [
					"https://example.test/fail.onnx",
					"https://example.test/ok.onnx",
				],
				fetchImpl,
				minBytes: 1000,
			});
			expect(hits).toBe(2);
			expect(readFileSync(dest).length).toBe(payload.length);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
