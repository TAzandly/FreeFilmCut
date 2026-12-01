import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync } from "node:fs";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEALTH_URL = "http://127.0.0.1:39201/health";

async function isHealthy(): Promise<boolean> {
	try {
		const res = await fetch(HEALTH_URL, {
			signal: AbortSignal.timeout(2000),
			cache: "no-store",
		});
		return res.ok;
	} catch {
		return false;
	}
}

function resolveEnsureScript(): string | null {
	const candidates = [
		path.resolve(process.cwd(), "../../tools/smart-matte-server/ensure-server.mjs"),
		path.resolve(process.cwd(), "../../../tools/smart-matte-server/ensure-server.mjs"),
		path.resolve(process.cwd(), "tools/smart-matte-server/ensure-server.mjs"),
		path.resolve(
			process.cwd(),
			"../tools/smart-matte-server/ensure-server.mjs",
		),
	];
	for (const candidate of candidates) {
		if (existsSync(candidate)) return candidate;
	}
	return null;
}

type EnsureEvent = {
	phase?: string;
	ok?: boolean;
	started?: boolean;
	percent?: number;
	error?: string;
	modelPath?: string;
	bytesReceived?: number;
	bytesTotal?: number;
};

/**
 * Ensures the local smart-matte-server is running on 127.0.0.1:39201.
 * Streams NDJSON progress while the model downloads / server starts.
 */
export async function POST(request: Request) {
	const wantStream =
		request.headers.get("accept")?.includes("application/x-ndjson") ||
		new URL(request.url).searchParams.get("stream") === "1";

	if (await isHealthy()) {
		const body = { phase: "ready", ok: true, started: false };
		if (wantStream) {
			return new Response(`${JSON.stringify(body)}\n`, {
				headers: {
					"Content-Type": "application/x-ndjson; charset=utf-8",
					"Cache-Control": "no-store",
				},
			});
		}
		return Response.json(body);
	}

	const scriptPath = resolveEnsureScript();
	if (!scriptPath) {
		const err = {
			phase: "error",
			ok: false,
			started: false,
			error: "ensure-server.mjs not found relative to Next cwd",
		};
		if (wantStream) {
			return new Response(`${JSON.stringify(err)}\n`, {
				status: 500,
				headers: {
					"Content-Type": "application/x-ndjson; charset=utf-8",
					"Cache-Control": "no-store",
				},
			});
		}
		return Response.json(err, { status: 500 });
	}

	if (!wantStream) {
		// Legacy non-streaming callers: run to completion, return final JSON.
		const events: EnsureEvent[] = [];
		const final = await runEnsureStreaming(scriptPath, (ev) => {
			events.push(ev);
		});
		const healthy = await isHealthy();
		if (healthy || final.ok) {
			return Response.json({
				ok: true,
				started: true,
				phase: "ready",
				events,
			});
		}
		return Response.json(
			{
				ok: false,
				started: false,
				phase: "error",
				error: final.error || "ensure-server failed",
				events,
			},
			{ status: 503 },
		);
	}

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			const enc = new TextEncoder();
			const push = (ev: EnsureEvent) => {
				controller.enqueue(enc.encode(`${JSON.stringify(ev)}\n`));
			};
			void runEnsureStreaming(scriptPath, push)
				.then(async (final) => {
					const healthy = await isHealthy();
					if (!final.ok && !healthy) {
						push({
							phase: "error",
							ok: false,
							error: final.error || "ensure-server failed",
						});
					} else if (final.phase !== "ready") {
						push({ phase: "ready", ok: true, started: true });
					}
					controller.close();
				})
				.catch((error) => {
					push({
						phase: "error",
						ok: false,
						error: error instanceof Error ? error.message : String(error),
					});
					controller.close();
				});
		},
	});

	return new Response(stream, {
		headers: {
			"Content-Type": "application/x-ndjson; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
}

function runEnsureStreaming(
	scriptPath: string,
	onEvent: (ev: EnsureEvent) => void,
): Promise<EnsureEvent> {
	return new Promise((resolve) => {
		const bunCmd = process.platform === "win32" ? "bun.exe" : "bun";
		const child = spawn(bunCmd, [scriptPath], {
			cwd: path.dirname(scriptPath),
			env: {
				...process.env,
				SMART_MATTE_ENSURE_NDJSON: "1",
			},
			windowsHide: true,
		});

		let last: EnsureEvent = { phase: "starting" };
		const rl = createInterface({ input: child.stdout! });
		rl.on("line", (line) => {
			const trimmed = line.trim();
			if (!trimmed) return;
			try {
				const ev = JSON.parse(trimmed) as EnsureEvent;
				last = ev;
				onEvent(ev);
			} catch {
				/* ignore non-json */
			}
		});

		let stderr = "";
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr += chunk.toString("utf8");
		});

		child.on("error", (error) => {
			const ev: EnsureEvent = {
				phase: "error",
				ok: false,
				error: error.message,
			};
			onEvent(ev);
			resolve(ev);
		});

		child.on("close", (code) => {
			if (last.phase === "ready" && last.ok) {
				resolve(last);
				return;
			}
			if (code === 0) {
				const ev: EnsureEvent = { phase: "ready", ok: true, started: true };
				onEvent(ev);
				resolve(ev);
				return;
			}
			const ev: EnsureEvent = {
				phase: "error",
				ok: false,
				error:
					last.error ||
					stderr.trim() ||
					`ensure-server exited with code ${code}`,
			};
			if (last.phase !== "error") onEvent(ev);
			resolve(ev);
		});
	});
}

export async function GET(request: Request) {
	return POST(request);
}
