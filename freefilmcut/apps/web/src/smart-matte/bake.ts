import type { ParamValues } from "@/params";
import type { MediaAsset } from "@/media/types";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import type { RetimeConfig } from "@/timeline";
import {
	mediaTimeToSeconds,
	roundMediaTime,
	type MediaTime,
} from "@/wasm";
import { clampPercent } from "./settings";
import {
	downloadSmartMatteJobResult,
	getSmartMatteJob,
	matteImage,
	startVideoMatteJob,
} from "./client";

const VIDEO_POLL_MS = 400;

/** Source-media window to bake (timeline clip trim / retime span). */
export type SmartMatteClipWindow = {
	startSec: number;
	durationSec: number;
};

export type BakeSmartMatteDeps = {
	baseUrl: string;
	projectId: string;
	trackId: string;
	elementId: string;
	sourceFile: File;
	mediaType: "image" | "video";
	/** Required for video: only this source range is matted. */
	clipWindow?: SmartMatteClipWindow;
	getParams: () => ParamValues;
	updateParams: (patch: ParamValues) => void;
	addMediaAsset: (
		asset: Omit<MediaAsset, "id">,
	) => Promise<MediaAsset | null>;
	onProgress?: (n: number) => void;
	signal?: AbortSignal;
};

export type BakeSmartMatteResult =
	| { ok: true; matteAssetId: string }
	| { ok: false; error: string };

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw signal.reason ?? new DOMException("Aborted", "AbortError");
	}
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
	throwIfAborted(signal);
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** Re-bake: do not patch `smartMatte.matteAssetId` so the previous matte stays on screen. */
function setRunning(updateParams: (patch: ParamValues) => void): void {
	updateParams({
		"smartMatte.enabled": true,
		"chromaKey.enabled": false,
		"smartMatte.status": "running",
		"smartMatte.progress": 0,
		"smartMatte.error": "",
	});
}

function reportProgress({
	updateParams,
	onProgress,
	progress,
}: {
	updateParams: (patch: ParamValues) => void;
	onProgress?: (n: number) => void;
	progress: number;
}): void {
	const value = clampPercent({ value: progress });
	updateParams({ "smartMatte.progress": value });
	onProgress?.(value);
}

function setError(
	updateParams: (patch: ParamValues) => void,
	message: string,
): void {
	updateParams({
		"smartMatte.status": "error",
		"smartMatte.error": message,
	});
}

async function probeImageDims(
	file: File,
): Promise<{ width?: number; height?: number }> {
	if (typeof createImageBitmap !== "function") return {};
	try {
		const bitmap = await createImageBitmap(file);
		const width = bitmap.width;
		const height = bitmap.height;
		bitmap.close();
		return { width, height };
	} catch {
		return {};
	}
}

function videoJobProgress(job: {
	current: number;
	total: number;
}): number {
	if (job.total > 0) {
		return clampPercent({
			value: Math.round((100 * job.current) / job.total),
		});
	}
	return 0;
}

/**
 * Source window covered by a timeline video clip: `[trimStart, trimStart+span)`.
 * `span` follows retime (2× speed → half the timeline duration in source).
 */
export function clipSourceWindow({
	trimStart,
	duration,
	retime,
	mediaDurationSec,
}: {
	trimStart: MediaTime;
	duration: MediaTime;
	retime?: RetimeConfig;
	mediaDurationSec?: number;
}): SmartMatteClipWindow {
	const startSec = Math.max(
		0,
		mediaTimeToSeconds({ time: trimStart }),
	);
	const sourceSpanTicks = getSourceTimeAtClipTime({
		clipTime: duration,
		retime,
		clipDuration: duration,
	});
	let durationSec = Math.max(
		1 / 60,
		mediaTimeToSeconds({
			time: roundMediaTime({ time: Math.max(0, sourceSpanTicks) }),
		}),
	);
	if (
		typeof mediaDurationSec === "number" &&
		Number.isFinite(mediaDurationSec) &&
		mediaDurationSec > 0
	) {
		const maxDur = Math.max(0, mediaDurationSec - startSec);
		durationSec = Math.min(durationSec, Math.max(1 / 60, maxDur));
	}
	return { startSec, durationSec };
}

async function bakeImageMatte(deps: BakeSmartMatteDeps): Promise<MediaAsset> {
	const {
		baseUrl,
		elementId,
		sourceFile,
		addMediaAsset,
		updateParams,
		onProgress,
		signal,
	} = deps;
	throwIfAborted(signal);
	reportProgress({ updateParams, onProgress, progress: 15 });
	const matteBlob = await matteImage({ baseUrl, file: sourceFile });
	throwIfAborted(signal);
	reportProgress({ updateParams, onProgress, progress: 75 });
	const matteFile = new File(
		[matteBlob],
		`smart-matte:${elementId}.png`,
		{ type: "image/png" },
	);
	const dims = await probeImageDims(matteFile);
	const asset = await addMediaAsset({
		name: `smart-matte:${elementId}.png`,
		type: "image",
		file: matteFile,
		url: URL.createObjectURL(matteFile),
		// Persist with the project so export / reload reuse the bake (no re-infer).
		ephemeral: false,
		role: "smartMatte",
		...dims,
	});
	if (!asset) {
		throw new Error("Failed to save smart matte image to media library");
	}
	reportProgress({ updateParams, onProgress, progress: 95 });
	return asset;
}

async function bakeVideoMatte(deps: BakeSmartMatteDeps): Promise<{
	asset: MediaAsset;
	matteOriginSec: number;
}> {
	const {
		baseUrl,
		elementId,
		sourceFile,
		clipWindow,
		addMediaAsset,
		updateParams,
		onProgress,
		signal,
	} = deps;
	throwIfAborted(signal);

	const startSec = clipWindow?.startSec ?? 0;
	const durationSec = clipWindow?.durationSec;

	reportProgress({ updateParams, onProgress, progress: 1 });
	const { jobId } = await startVideoMatteJob({
		baseUrl,
		file: sourceFile,
		startSec,
		durationSec,
		signal,
		onBusy: ({ current, total }) => {
			const waiting =
				total > 0
					? clampPercent({
							value: Math.max(1, Math.round((100 * current) / total)),
						})
					: 1;
			reportProgress({
				updateParams,
				onProgress,
				progress: waiting,
			});
		},
	});
	reportProgress({ updateParams, onProgress, progress: 2 });

	for (;;) {
		throwIfAborted(signal);
		const job = await getSmartMatteJob({ baseUrl, jobId });

		if (job.status === "failed") {
			throw new Error(job.error ?? "Smart matte video job failed");
		}

		if (job.status === "completed") {
			break;
		}

		const progress =
			job.total > 0 ? videoJobProgress(job) : Math.max(2, job.current > 0 ? 3 : 2);
		reportProgress({ updateParams, onProgress, progress });

		await delay(VIDEO_POLL_MS, signal);
	}

	reportProgress({ updateParams, onProgress, progress: 92 });
	const resultBlob = await downloadSmartMatteJobResult({ baseUrl, jobId });
	throwIfAborted(signal);
	if (resultBlob.size < 32) {
		throw new Error("Smart matte video result is empty");
	}
	reportProgress({ updateParams, onProgress, progress: 96 });
	const matteFile = new File(
		[resultBlob],
		`smart-matte:${elementId}.mp4`,
		{ type: "video/mp4" },
	);
	const asset = await addMediaAsset({
		name: `smart-matte:${elementId}.mp4`,
		type: "video",
		file: matteFile,
		url: URL.createObjectURL(matteFile),
		// Persist with the project so export / reload reuse the bake (no re-infer).
		ephemeral: false,
		role: "smartMatte",
		...(typeof durationSec === "number" ? { duration: durationSec } : {}),
	});
	if (!asset) {
		throw new Error("Failed to save smart matte video to media library");
	}
	return { asset, matteOriginSec: startSec };
}

export async function bakeSmartMatteForElement(
	deps: BakeSmartMatteDeps,
): Promise<BakeSmartMatteResult> {
	const { mediaType, updateParams, onProgress, signal } = deps;
	setRunning(updateParams);
	onProgress?.(0);

	try {
		if (mediaType === "image") {
			const asset = await bakeImageMatte(deps);
			updateParams({
				"smartMatte.matteAssetId": asset.id,
				"smartMatte.matteOriginSec": 0,
				"smartMatte.status": "ready",
				"smartMatte.progress": 100,
				"smartMatte.error": "",
			});
			onProgress?.(100);
			return { ok: true, matteAssetId: asset.id };
		}

		const { asset, matteOriginSec } = await bakeVideoMatte(deps);
		updateParams({
			"smartMatte.matteAssetId": asset.id,
			"smartMatte.matteOriginSec": matteOriginSec,
			"smartMatte.status": "ready",
			"smartMatte.progress": 100,
			"smartMatte.error": "",
		});
		onProgress?.(100);
		return { ok: true, matteAssetId: asset.id };
	} catch (error) {
		if (error instanceof DOMException && error.name === "AbortError") {
			throw error;
		}
		const message =
			error instanceof Error ? error.message : "Smart matte bake failed";
		setError(updateParams, message);
		return { ok: false, error: message };
	}
}
