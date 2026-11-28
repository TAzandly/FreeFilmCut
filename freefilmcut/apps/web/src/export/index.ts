import type { FrameRate } from "opencut-wasm";
import { EXPORT_MIME_TYPES } from "./mime-types";
import type { ExportResolution } from "./resolution";

export {
	EXPORT_RESOLUTION_VALUES,
	EXPORT_RESOLUTION_SHORT_SIDE,
	EXPORT_RESOLUTION_LABELS,
	resolveExportSize,
	type ExportResolution,
} from "./resolution";

export const EXPORT_QUALITY_VALUES = [
	"low",
	"medium",
	"high",
	"very_high",
] as const;

export const EXPORT_FORMAT_VALUES = ["mp4", "webm"] as const;

export type ExportFormat = (typeof EXPORT_FORMAT_VALUES)[number];
export type ExportQuality = (typeof EXPORT_QUALITY_VALUES)[number];

export interface ExportOptions {
	format: ExportFormat;
	quality: ExportQuality;
	/** CapCut-style short-side preset; keeps project aspect ratio. Default 1080p. */
	resolution?: ExportResolution;
	fps?: FrameRate;
	includeAudio?: boolean;
}

export interface ExportResult {
	success: boolean;
	/** Present when the app still needs to trigger a browser download. */
	blob?: Blob;
	/** True when bytes were written directly via the File System Access API. */
	alreadySaved?: boolean;
	/** Drop temp storage (OPFS) after download. */
	release?: () => Promise<void>;
	/** @deprecated Prefer `blob`. Kept for older call sites. */
	buffer?: ArrayBuffer;
	error?: string;
	cancelled?: boolean;
}

export interface ExportState {
	isExporting: boolean;
	progress: number;
	result: ExportResult | null;
}

export function getExportMimeType({
	format,
}: {
	format: ExportFormat;
}): string {
	return EXPORT_MIME_TYPES[format];
}

export function getExportFileExtension({
	format,
}: {
	format: ExportFormat;
}): string {
	return `.${format}`;
}

export function downloadBlob({
	blob,
	filename,
}: {
	blob: Blob;
	filename: string;
}): void {
	const url = URL.createObjectURL(blob);
	const downloadLink = document.createElement("a");
	downloadLink.href = url;
	downloadLink.download = filename;
	document.body.appendChild(downloadLink);
	downloadLink.click();
	document.body.removeChild(downloadLink);
	URL.revokeObjectURL(url);
}

/** @deprecated Use {@link downloadBlob}. */
export function downloadBuffer({
	buffer,
	filename,
	mimeType,
}: {
	buffer: ArrayBuffer;
	filename: string;
	mimeType: string;
}): void {
	downloadBlob({
		blob: new Blob([buffer], { type: mimeType }),
		filename,
	});
}
