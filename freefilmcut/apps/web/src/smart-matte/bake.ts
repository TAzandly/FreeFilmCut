import type { ParamValues } from "@/params";
import type { MediaAsset } from "@/media/types";
import { clampPercent } from "./settings";
import {
	downloadSmartMatteJobResult,
	getSmartMatteJob,
	matteImage,
	startVideoMatteJob,
} from "./client";

const VIDEO_POLL_MS = 400;

export type BakeSmartMatteDeps = {
	baseUrl: string;
	projectId: string;
	trackId: string;
	elementId: string;
	sourceFile: File;
	mediaType: "image" | "video";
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

async function bakeImageMatte(deps: BakeSmartMatteDeps): Promise<MediaAsset> {
	const { baseUrl, elementId, sourceFile, addMediaAsset, signal } = deps;
	throwIfAborted(signal);
	const matteBlob = await matteImage({ baseUrl, file: sourceFile });
	throwIfAborted(signal);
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
		ephemeral: true,
		role: "smartMatte",
		...dims,
	});
	if (!asset) {
		throw new Error("Failed to save smart matte image to media library");
	}
	return asset;
}

async function bakeVideoMatte(deps: BakeSmartMatteDeps): Promise<MediaAsset> {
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
	const { jobId } = await startVideoMatteJob({ baseUrl, file: sourceFile });

	for (;;) {
		throwIfAborted(signal);
		const job = await getSmartMatteJob({ baseUrl, jobId });

		if (job.status === "failed") {
			throw new Error(job.error ?? "Smart matte video job failed");
		}

		if (job.status === "completed") {
			break;
		}

		const progress = videoJobProgress(job);
		if (job.total > 0) {
			reportProgress({ updateParams, onProgress, progress });
		}

		await delay(VIDEO_POLL_MS, signal);
	}

	const resultBlob = await downloadSmartMatteJobResult({ baseUrl, jobId });
	throwIfAborted(signal);
	const matteFile = new File(
		[resultBlob],
		`smart-matte:${elementId}.mp4`,
		{ type: "video/mp4" },
	);
	const asset = await addMediaAsset({
		name: `smart-matte:${elementId}.mp4`,
		type: "video",
		file: matteFile,
		ephemeral: true,
		role: "smartMatte",
	});
	if (!asset) {
		throw new Error("Failed to save smart matte video to media library");
	}
	return asset;
}

export async function bakeSmartMatteForElement(
	deps: BakeSmartMatteDeps,
): Promise<BakeSmartMatteResult> {
	const { mediaType, updateParams, onProgress, signal } = deps;
	setRunning(updateParams);
	onProgress?.(0);

	try {
		const asset =
			mediaType === "image"
				? await bakeImageMatte(deps)
				: await bakeVideoMatte(deps);

		updateParams({
			"smartMatte.matteAssetId": asset.id,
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