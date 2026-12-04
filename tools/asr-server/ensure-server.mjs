/**
 * Probe localhost:39202; if down, ensure venv + pip deps + default model,
 * spawn uvicorn (detached), wait until healthy.
 *
 * Progress is emitted as NDJSON on stdout when ASR_ENSURE_NDJSON=1
 * (used by the Next.js ensure API). Usage: bun ensure-server.mjs
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const PORT = 39202;
const HEALTH_URL = `http://${HOST}:${PORT}/health`;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VERSION_CHECK =
	'import sys; raise SystemExit(0 if sys.version_info[:2]>=(3,12) else 1)';

const PYTHON_LAUNCHERS = [
	{ cmd: "py", prefix: ["-3.12"] },
	{ cmd: "py", prefix: ["-3"] },
	{ cmd: "python", prefix: [] },
	{ cmd: "python3", prefix: [] },
];

const DEFAULT_MODEL_REPO = "Rhizkit/faster-whisper-large-v3-turbo-int8";

const ndjson = process.env.ASR_ENSURE_NDJSON === "1";

function emit(event) {
	if (!ndjson) {
		if (event.phase === "download" && typeof event.percent === "number") {
			process.stderr.write(`[asr] download ${event.percent}%\n`);
		} else if (event.phase === "pip") {
			if (typeof event.percent === "number") {
				process.stderr.write(`[asr] pip ${event.percent}%\n`);
			} else if (event.message) {
				process.stderr.write(`[asr] pip: ${event.message}\n`);
			}
		} else if (event.phase === "error") {
			process.stderr.write(`[asr] ${event.error}\n`);
		} else if (event.phase === "ready") {
			process.stderr.write(
				event.started
					? `[asr] started → ${HOST}:${PORT}\n`
					: `[asr] already running → ${HOST}:${PORT}\n`,
			);
		} else if (event.phase === "starting") {
			process.stderr.write(`[asr] starting uvicorn on ${HOST}:${PORT}\n`);
		} else if (event.phase === "venv") {
			process.stderr.write(`[asr] ${event.message}\n`);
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

function runSync(cmd, args, options = {}) {
	return new Promise((resolve) => {
		const child = spawn(cmd, args, {
			windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
			...options,
		});
		let stdout = "";
		let stderr = "";
		child.stdout?.on("data", (chunk) => {
			stdout += chunk;
		});
		child.stderr?.on("data", (chunk) => {
			stderr += chunk;
		});
		child.on("close", (code) => {
			resolve({ code: code ?? 1, stdout, stderr });
		});
		child.on("error", () => {
			resolve({ code: 1, stdout, stderr });
		});
	});
}

/**
 * @returns {Promise<{ cmd: string, prefix: string[] } | null>}
 */
async function resolvePython312() {
	for (const { cmd, prefix } of PYTHON_LAUNCHERS) {
		const { code } = await runSync(cmd, [...prefix, "-c", VERSION_CHECK]);
		if (code === 0) return { cmd, prefix };
	}
	return null;
}

export function defaultVenvDir() {
	const base = process.env.LOCALAPPDATA || process.env.HOME || "";
	return path.join(base, "FreeFilmCut", "venvs", "asr-server");
}

export function venvPythonPath(venvDir) {
	return process.platform === "win32"
		? path.join(venvDir, "Scripts", "python.exe")
		: path.join(venvDir, "bin", "python");
}

export function defaultModelDir() {
	const base = process.env.LOCALAPPDATA || process.env.HOME || "";
	return path.join(
		base,
		"FreeFilmCut",
		"models",
		"faster-whisper",
		"large-v3-turbo-int8",
	);
}

/**
 * @param {string} dir
 * @returns {string | null} path to model.bin if found at dest or one subdir level
 */
export function findModelBin(dir) {
	const direct = path.join(dir, "model.bin");
	if (existsSync(direct)) return direct;
	if (!existsSync(dir)) return null;
	try {
		for (const name of readdirSync(dir, { withFileTypes: true })) {
			if (!name.isDirectory()) continue;
			const nested = path.join(dir, name.name, "model.bin");
			if (existsSync(nested)) return nested;
		}
	} catch {
		/* ignore */
	}
	return null;
}

async function ensureVenv(systemPython) {
	const venvDir = defaultVenvDir();
	if (!process.env.LOCALAPPDATA && !process.env.HOME) {
		throw new Error(
			"Cannot resolve venv path. Set LOCALAPPDATA or HOME.",
		);
	}
	const venvPython = venvPythonPath(venvDir);
	if (!existsSync(venvPython)) {
		emit({ phase: "venv", message: `creating venv at ${venvDir}` });
		mkdirSync(path.dirname(venvDir), { recursive: true });
		const { code, stderr } = await runSync(systemPython.cmd, [
			...systemPython.prefix,
			"-m",
			"venv",
			venvDir,
		]);
		if (code !== 0) {
			throw new Error(
				`python -m venv failed: ${stderr.trim() || `exit ${code}`}`,
			);
		}
	}
	return venvPython;
}

async function pythonImportOk(venvPython, moduleName) {
	const { code } = await runSync(venvPython, [
		"-c",
		`import ${moduleName}`,
	]);
	return code === 0;
}

async function pipInstall(venvPython, requirementsPath) {
	emit({ phase: "pip", percent: 0 });
	return new Promise((resolve, reject) => {
		const child = spawn(
			venvPython,
			["-m", "pip", "install", "-r", requirementsPath],
			{
				windowsHide: true,
				stdio: ["ignore", "pipe", "pipe"],
				cwd: __dirname,
			},
		);
		const onData = (chunk) => {
			const text = chunk.toString();
			const line = text.trim().split(/\r?\n/).pop();
			if (line) emit({ phase: "pip", message: line });
		};
		child.stdout?.on("data", onData);
		child.stderr?.on("data", onData);
		child.on("close", (code) => {
			if (code === 0) {
				emit({ phase: "pip", percent: 100 });
				resolve();
			} else {
				reject(new Error(`pip install failed (exit ${code})`));
			}
		});
		child.on("error", (err) => reject(err));
	});
}

async function ensureDeps(venvPython) {
	const requirementsPath = path.join(__dirname, "requirements.txt");
	if (await pythonImportOk(venvPython, "faster_whisper")) {
		if (!(await pythonImportOk(venvPython, "huggingface_hub"))) {
			emit({ phase: "pip", message: "installing huggingface_hub" });
			const { code } = await runSync(venvPython, [
				"-m",
				"pip",
				"install",
				"huggingface_hub",
			]);
			if (code !== 0) {
				throw new Error("pip install huggingface_hub failed");
			}
		}
		return;
	}
	await pipInstall(venvPython, requirementsPath);
	if (!(await pythonImportOk(venvPython, "faster_whisper"))) {
		throw new Error("faster_whisper still not importable after pip install");
	}
}

function snapshotDownloadScript(localDir) {
	const destLiteral = JSON.stringify(localDir);
	return `
import os
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
from huggingface_hub import snapshot_download
snapshot_download(repo_id="${DEFAULT_MODEL_REPO}", local_dir=${destLiteral})
`.trim();
}

async function runPythonScript(venvPython, script, extraEnv = {}) {
	const env = { ...process.env, ...extraEnv };
	return new Promise((resolve, reject) => {
		const child = spawn(venvPython, ["-c", script], {
			windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
			env,
			cwd: __dirname,
		});
		let stderr = "";
		child.stderr?.on("data", (chunk) => {
			stderr += chunk.toString();
			const line = stderr.trim().split(/\r?\n/).pop();
			if (line) emit({ phase: "download", message: line });
		});
		child.on("close", (code) => {
			if (code === 0) resolve();
			else
				reject(
					new Error(
						`model download failed: ${stderr.trim() || `exit ${code}`}`,
					),
				);
		});
		child.on("error", reject);
	});
}

async function downloadModel(venvPython, dest) {
	mkdirSync(dest, { recursive: true });
	emit({ phase: "download", percent: 0 });
	const script = snapshotDownloadScript(dest);
	try {
		await runPythonScript(venvPython, script, {
			HF_ENDPOINT: "https://hf-mirror.com",
		});
	} catch {
		emit({
			phase: "download",
			message: "mirror failed, retrying huggingface.co",
		});
		const scriptHf = `
import os
os.environ["HF_ENDPOINT"] = "https://huggingface.co"
from huggingface_hub import snapshot_download
snapshot_download(repo_id="${DEFAULT_MODEL_REPO}", local_dir=${JSON.stringify(dest)})
`.trim();
		try {
			await runPythonScript(venvPython, scriptHf, {
				HF_ENDPOINT: "https://huggingface.co",
			});
		} catch {
			const scriptNoEndpoint = `
import os
os.environ.pop("HF_ENDPOINT", None)
from huggingface_hub import snapshot_download
snapshot_download(repo_id="${DEFAULT_MODEL_REPO}", local_dir=${JSON.stringify(dest)})
`.trim();
			const env = { ...process.env };
			delete env.HF_ENDPOINT;
			await runPythonScript(venvPython, scriptNoEndpoint, env);
		}
	}
	emit({ phase: "download", percent: 100 });
}

async function ensureModelOnDisk(venvPython) {
	const dest = defaultModelDir();
	if (findModelBin(dest)) return dest;

	if (!process.env.LOCALAPPDATA && !process.env.HOME) {
		throw new Error(
			"Cannot resolve model install path. Set LOCALAPPDATA or HOME.",
		);
	}

	await downloadModel(venvPython, dest);
	if (!findModelBin(dest)) {
		throw new Error(`model.bin not found under ${dest} after download`);
	}
	return dest;
}

function nvidiaCuda12BinDirs(venvDir) {
	const sitePackages = path.join(venvDir, "Lib", "site-packages", "nvidia");
	if (!existsSync(sitePackages)) return [];
	const bins = [];
	for (const name of readdirSync(sitePackages)) {
		const bin = path.join(sitePackages, name, "bin");
		if (existsSync(bin)) bins.push(bin);
	}
	return bins;
}

function spawnServer(venvPython) {
	const venvDir = path.dirname(path.dirname(venvPython));
	const cudaBins = nvidiaCuda12BinDirs(venvDir);
	const env = {
		...process.env,
		PYTHONPATH: __dirname,
		PYTHONUNBUFFERED: "1",
		PATH: [...cudaBins, process.env.PATH || ""].join(path.delimiter),
	};
	const child = spawn(
		venvPython,
		[
			"-m",
			"uvicorn",
			"asr_server.app:app",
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

export async function ensureAsrServer() {
	if (await isHealthy()) {
		emit({ phase: "ready", ok: true, started: false });
		return { ok: true, started: false, url: HEALTH_URL };
	}

	const systemPython = await resolvePython312();
	if (!systemPython) {
		const message = "Python 3.12+ not found. Install Python 3.12 or newer.";
		emit({ phase: "error", ok: false, error: message });
		return { ok: false, started: false, error: message };
	}

	let venvPython;
	let modelPath;
	try {
		venvPython = await ensureVenv(systemPython);
		await ensureDeps(venvPython);
		modelPath = await ensureModelOnDisk(venvPython);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		emit({ phase: "error", ok: false, error: message });
		return { ok: false, started: false, error: message };
	}

	emit({ phase: "starting", modelPath, venvPython });
	try {
		spawnServer(venvPython);
	} catch (error) {
		const message =
			error instanceof Error
				? error.message
				: "Failed to spawn uvicorn";
		emit({ phase: "error", ok: false, error: message, modelPath });
		return { ok: false, started: false, error: message, modelPath };
	}

	for (let i = 0; i < 180; i++) {
		await new Promise((r) => setTimeout(r, 500));
		if (await isHealthy()) {
			emit({ phase: "ready", ok: true, started: true, modelPath });
			return { ok: true, started: true, url: HEALTH_URL, modelPath };
		}
	}

	const error =
		"asr-server started but /health did not become ready in time (python deps / model / GPU?)";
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
	const result = await ensureAsrServer();
	process.exit(result.ok ? 0 : 1);
}