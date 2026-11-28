/**
 * Mediabunny output targets for SceneExporter.
 *
 * Prefer streaming to disk (File System Access / OPFS) so multi-minute 4K
 * exports do not grow a single ArrayBuffer in RAM. Fall back to BufferTarget
 * when neither API is available (tests / restricted browsers).
 */
import {
	BufferTarget,
	StreamTarget,
	type StreamTargetChunk,
	type Target,
} from "mediabunny";

export type ExportArtifact = {
	/** Present when the caller still needs to trigger a download. */
	blob: Blob | null;
	/** True when bytes were written directly to a user-picked file. */
	alreadySaved: boolean;
	/** Drop temp storage (OPFS) after the caller finishes using `blob`. */
	release?: () => Promise<void>;
};

export type ExportOutputSession = {
	target: Target;
	finish: () => Promise<ExportArtifact>;
	abort: () => Promise<void>;
};

/** Minimal surface of FileSystemWritableFileStream used by the adapter. */
export type FileWritableLike = {
	seek: (position: number) => Promise<void> | void;
	write: (data: BufferSource | Blob | string) => Promise<void> | void;
	close: () => Promise<void> | void;
	abort?: (reason?: unknown) => Promise<void> | void;
};

const STREAM_CHUNK_OPTS = { chunked: true as const, chunkSize: 16 * 1024 * 1024 };

/**
 * Adapt a FileSystemWritableFileStream-like sink to mediabunny's StreamTarget
 * chunk protocol (seek to `position`, then write `data`).
 */
export function createStreamWritableFromFileWritable(
	fileWritable: FileWritableLike,
): WritableStream<StreamTargetChunk> {
	return new WritableStream<StreamTargetChunk>({
		async write(chunk) {
			await fileWritable.seek(chunk.position);
			await fileWritable.write(chunk.data);
		},
		async close() {
			await fileWritable.close();
		},
		async abort(reason) {
			if (typeof fileWritable.abort === "function") {
				await fileWritable.abort(reason);
			} else {
				try {
					await fileWritable.close();
				} catch {
					/* ignore */
				}
			}
		},
	});
}

export function createBufferExportSession({
	mimeType,
}: {
	mimeType: string;
}): ExportOutputSession {
	const target = new BufferTarget();
	let aborted = false;
	return {
		target,
		async finish() {
			if (aborted) return { blob: null, alreadySaved: false };
			const buffer = target.buffer;
			if (!buffer) return { blob: null, alreadySaved: false };
			return {
				blob: new Blob([buffer], { type: mimeType }),
				alreadySaved: false,
			};
		},
		async abort() {
			aborted = true;
		},
	};
}

function createSessionFromFileWritable({
	fileWritable,
	getBlob,
	alreadySaved,
	cleanup,
}: {
	fileWritable: FileWritableLike;
	getBlob: () => Promise<Blob | null>;
	alreadySaved: boolean;
	cleanup?: () => Promise<void>;
}): ExportOutputSession {
	const writable = createStreamWritableFromFileWritable(fileWritable);
	const target = new StreamTarget(writable, STREAM_CHUNK_OPTS);
	let settled = false;
	return {
		target,
	async finish() {
				if (settled) return { blob: null, alreadySaved };
				settled = true;
				const blob = alreadySaved ? null : await getBlob();
				return {
					blob,
					alreadySaved,
					release: cleanup
						? async () => {
								try {
									await cleanup();
								} catch {
									/* ignore */
								}
							}
						: undefined,
				};
			},
			async abort() {
				if (settled) return;
				settled = true;
				try {
					await fileWritable.abort?.();
				} catch {
					try {
						await fileWritable.close();
					} catch {
						/* ignore */
					}
				}
				if (cleanup) {
					try {
						await cleanup();
					} catch {
						/* ignore */
					}
				}
			},
		};
	}

type SavePickerOpts = {
	suggestedName: string;
	mimeType: string;
};

async function tryCreateSavePickerSession({
	suggestedName,
	mimeType,
}: SavePickerOpts): Promise<ExportOutputSession | null> {
	const w = globalThis as typeof globalThis & {
		showSaveFilePicker?: (options?: {
			suggestedName?: string;
			types?: Array<{
				description?: string;
				accept: Record<string, string[]>;
			}>;
		}) => Promise<{
			createWritable: () => Promise<FileWritableLike>;
		}>;
	};
	if (typeof w.showSaveFilePicker !== "function") return null;

	const ext = suggestedName.includes(".")
		? `.${suggestedName.split(".").pop()}`
		: "";
	try {
		const handle = await w.showSaveFilePicker({
			suggestedName,
			types: [
				{
					description: "Video",
					accept: { [mimeType]: ext ? [ext] : [".mp4", ".webm"] },
				},
			],
		});
		const fileWritable = await handle.createWritable();
		return createSessionFromFileWritable({
			fileWritable,
			getBlob: async () => null,
			alreadySaved: true,
		});
	} catch (error) {
		// User cancelled the picker — propagate so export can abort cleanly.
		if (error instanceof DOMException && error.name === "AbortError") {
			throw error;
		}
		return null;
	}
}

async function tryCreateOpfsSession({
	suggestedName,
	mimeType,
}: SavePickerOpts): Promise<ExportOutputSession | null> {
	const storage = globalThis.navigator?.storage;
	if (!storage || typeof storage.getDirectory !== "function") return null;

	try {
		const root = await storage.getDirectory();
		const dir = await root.getDirectoryHandle("freefilmcut-exports", {
			create: true,
		});
		const safeName = suggestedName.replace(/[^\w.\-]+/g, "_") || "export.bin";
		const fileName = `${Date.now()}-${safeName}`;
		const handle = await dir.getFileHandle(fileName, { create: true });
		const fileWritable = (await handle.createWritable()) as FileWritableLike;

		return createSessionFromFileWritable({
			fileWritable,
			alreadySaved: false,
			getBlob: async () => {
				const file = await handle.getFile();
				// Preserve mime for download; OPFS File may be application/octet-stream.
				return file.type === mimeType
					? file
					: new Blob([file], { type: mimeType });
			},
			cleanup: async () => {
				try {
					await dir.removeEntry(fileName);
				} catch {
					/* ignore */
				}
			},
		});
	} catch {
		return null;
	}
}

/**
 * Create the best available export sink.
 * Prefer user-picked file → OPFS temp → in-memory BufferTarget.
 */
export async function createExportOutputSession({
	suggestedName,
	mimeType,
	preferBuffer = false,
	skipSavePicker = false,
}: {
	suggestedName: string;
	mimeType: string;
	/** Force BufferTarget (unit tests / tiny exports). */
	preferBuffer?: boolean;
	/** Skip showSaveFilePicker (e.g. software-encode retry) but still use OPFS. */
	skipSavePicker?: boolean;
}): Promise<ExportOutputSession> {
	if (preferBuffer) {
		return createBufferExportSession({ mimeType });
	}

	if (!skipSavePicker) {
		const picked = await tryCreateSavePickerSession({
			suggestedName,
			mimeType,
		});
		if (picked) return picked;
	}

	const opfs = await tryCreateOpfsSession({ suggestedName, mimeType });
	if (opfs) return opfs;

	return createBufferExportSession({ mimeType });
}
