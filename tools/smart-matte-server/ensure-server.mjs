/**
 * Probe localhost:39201; if down, ensure ONNX model (download if needed),
 * spawn uvicorn (detached), wait until healthy.
 *
 * Progress is emitted as NDJSON on stdout when SMART_MATTE_ENSURE_NDJSON=1
 * (used by the Next.js ensure API). Usage: bun ensure-server.mjs
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { chmod, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

const HOST = "127.0.0.1";
const PORT = 39201;
const HEALTH_URL = `http://${HOST}:${PORT}/health`;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Same URL used when the model was first fetched for bench. */
export const SMART_MATTE_MODEL_URLS = [
	"https://hf-mirror.com/studioludens/birefnet-lite-512/resolve/main/onnx/model_fp16.onnx",
	"https://huggingface.co/studioludens/birefnet-lite-512/resolve/main/onnx/model_fp16.onnx",
];

const ndjson = process.env.SMART_MATTE_ENSURE_NDJSON === "1";

function emit(event) {
	if (!ndjson) {
		if (event.phase === "download" && typeof event.percent === "number") {
			process.stderr.write(`[smart-matte] download ${event.percent}%\n`);
		} else if (event.phase === "error") {
			process.stderr.write(`[smart-matte] ${event.error}\n`);
		} else if (event.phase === "ready") {
			process.stderr.write(
				event.started
					? `[smart-matte] started → ${HOST}:${PORT}\n`
					: `[smart-matte] already running → ${HOST}:${PORT}\n`,
			);
		}
		return;
	}
	process.stdout.write(`${JSON.stringify(event)}\n`);
}

async function isHealthy() {
	try {
		const res = await fetch(HEALTH_URL, {
			signal: AbortSignal.timeout(2000),
		});
		return res.ok;
	} catch {
		return false;
	}
}

export function defaultInstallModelPath() {
	return path.join(
		process.env.LOCALAPPDATA || process.env.HOME || "",
		"FreeFilmCut",
		"models",
		"birefnet-lite-512",
		"onnx",
		"model_fp16.onnx",
	);
}

export function resolveModelPath() {
	const fromEnv = process.env.SMART_MATTE_MODEL;
	if (fromEnv && existsSync(fromEnv)) return fromEnv;

	const candidates = [
		defaultInstallModelPath(),
		// Dev machine fallback used during initial bake tests
		"C:/Users/pc/.cursor/projects/d-GrokbotWork-FreeFilmCut/assets/birefnet-lite-512/onnx/model_fp16.onnx",
	];
	for (const candidate of candidates) {
		if (candidate && existsSync(candidate)) return candidate;
	}
	return null;
}

export function modelDownloadUrls() {
	const override = String(process.env.SMART_MATTE_MODEL_URL || "").trim();
	if (override) return [override, ...SMART_MATTE_MODEL_URLS];
	return [...SMART_MATTE_MODEL_URLS];
}

/**
 * Download ONNX to destPath (atomic via .partial). Calls onProgress(0..100).
 */
export async function downloadModelFile({
	destPath,
	urls = modelDownloadUrls(),
	onProgress,
	fetchImpl = fetch,
	minBytes = 1_000_000,
}) {
	mkdirSync(path.dirname(destPath), { recursive: true });
	const partial = `${destPath}.partial`;
	if (existsSync(partial)) {
		try {
			unlinkSync(partial);
		} catch {
			/* ignore */
		}
	}

	let lastError = null;
	for (const url of urls) {
		try {
			const res = await fetchImpl(url, {
				redirect: "follow",
				headers: { "User-Agent": "FreeFilmCut-smart-matte/1.0" },
				// Avoid hanging start-filmcut forever on a dead mirror.
				signal: AbortSignal.timeout(5 * 60 * 1000),
			});
			if (!res.ok || !res.body) {
				lastError = new Error(`HTTP ${res.status} for ${url}`);
				continue;
			}
			const totalHeader = Number(res.headers.get("content-length") || 0);
			const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;
			let received = 0;
			let lastPct = -1;

			const nodeReadable = Readable.fromWeb(res.body);
			let lastEmitBytes = 0;
			nodeReadable.on("data", (chunk) => {
				received += chunk.length;
				if (!onProgress) return;
				const pct =
					total != null
						? Math.min(99, Math.floor((received / total) * 100))
						: null;
				if (pct == null) {
					// No Content-Length: emit at most every ~512 KiB.
					if (received - lastEmitBytes < 512 * 1024) return;
					lastEmitBytes = received;
					onProgress({
						percent: null,
						bytesReceived: received,
						bytesTotal: total,
					});
					return;
				}
				if (pct !== lastPct) {
					lastPct = pct;
					onProgress({
						percent: pct,
						bytesReceived: received,
						bytesTotal: total,
					});
				}
			});

			await pipeline(nodeReadable, createWriteStream(partial));
			const st = await stat(partial);
			if (st.size < minBytes) {
				unlinkSync(partial);
				lastError = new Error(`Downloaded file too small (${st.size} bytes) from ${url}`);
				continue;
			}
			renameSync(partial, destPath);
			try {
				await chmod(destPath, 0o644);
			} catch {
				/* windows */
			}
			onProgress?.({
				percent: 100,
				bytesReceived: st.size,
				bytesTotal: st.size,
			});
			return { path: destPath, url, bytes: st.size };
		} catch (error) {
			lastError = error instanceof Error ? error : new Error(String(error));
			if (existsSync(partial)) {
				try {
					unlinkSync(partial);
				} catch {
					/* ignore */
				}
			}
		}
	}
	throw lastError ?? new Error("Model download failed");
}

async function ensureModelOnDisk() {
	const existing = resolveModelPath();
	if (existing) return existing;

	const dest = defaultInstallModelPath();
	if (!process.env.LOCALAPPDATA && !process.env.HOME && !process.env.SMART_MATTE_MODEL) {
		throw new Error(
			"Cannot resolve install path. Set LOCALAPPDATA or SMART_MATTE_MODEL.",
		);
	}

	emit({ phase: "download", percent: 0, bytesReceived: 0 });
	const result = await downloadModelFile({
		destPath: dest,
		onProgress: ({ percent, bytesReceived, bytesTotal }) => {
			emit({
				phase: "download",
				percent,
				bytesReceived,
				bytesTotal: bytesTotal ?? undefined,
			});
		},
	});
	return result.path;
}

function spawnServer({ modelPath }) {
	const env = {
		...process.env,
		SMART_MATTE_MODEL: modelPath,
		PYTHONUNBUFFERED: "1",
	};
	const child = spawn(
		"python",
		[
			"-m",
			"uvicorn",
			"smart_matte_server.app:app",
			"--host",
			HOST,
			"--port",
			String(PORT),
		],
		{
			cwd: __dirname,
			env,
			detached: true,
			stdio: "ignore",
			windowsHide: true,
		},
	);
	child.unref();
	return child.pid ?? null;
}

export async function ensureSmartMatteServer() {
	if (await isHealthy()) {
		emit({ phase: "ready", ok: true, started: false });
		return { ok: true, started: false, url: HEALTH_URL };
	}

	let modelPath;
	try {
		modelPath = await ensureModelOnDisk();
	} catch (error) {
		const message =
			error instanceof Error ? error.message : "Model download failed";
		emit({ phase: "error", ok: false, error: message });
		return { ok: false, started: false, error: message };
	}

	emit({ phase: "starting", modelPath });
	try {
		spawnServer({ modelPath });
	} catch (error) {
		const message =
			error instanceof Error
				? error.message
				: "Failed to spawn python -m uvicorn";
		emit({ phase: "error", ok: false, error: message });
		return { ok: false, started: false, error: message };
	}

	for (let i = 0; i < 90; i++) {
		await new Promise((r) => setTimeout(r, 500));
		if (await isHealthy()) {
			emit({ phase: "ready", ok: true, started: true, modelPath });
			return { ok: true, started: true, url: HEALTH_URL, modelPath };
		}
	}

	const error =
		"smart-matte-server started but /health did not become ready in time (python deps / model / GPU?)";
	emit({ phase: "error", ok: false, error, modelPath });
	return {
		ok: false,
		started: true,
		error,
		modelPath,
	};
}

const isMain =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
	const result = await ensureSmartMatteServer();
	process.exit(result.ok ? 0 : 1);
}
