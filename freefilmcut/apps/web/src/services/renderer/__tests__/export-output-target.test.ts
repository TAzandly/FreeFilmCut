import { describe, expect, test } from "bun:test";
import { BufferTarget, StreamTarget } from "mediabunny";
import {
	createBufferExportSession,
	createStreamWritableFromFileWritable,
	type FileWritableLike,
} from "../export-output-target";

describe("createStreamWritableFromFileWritable", () => {
	test("seeks then writes each StreamTarget chunk at its position", async () => {
		const ops: Array<{ op: string; arg?: unknown }> = [];
		const fileWritable: FileWritableLike = {
			seek: async (position) => {
				ops.push({ op: "seek", arg: position });
			},
			write: async (data) => {
				ops.push({
					op: "write",
					arg: data instanceof Uint8Array ? Array.from(data) : data,
				});
			},
			close: async () => {
				ops.push({ op: "close" });
			},
			abort: async () => {
				ops.push({ op: "abort" });
			},
		};

		const writable = createStreamWritableFromFileWritable(fileWritable);
		const writer = writable.getWriter();
		await writer.write({
			type: "write",
			data: new Uint8Array([1, 2, 3]),
			position: 10,
		});
		await writer.write({
			type: "write",
			data: new Uint8Array([9]),
			position: 0,
		});
		await writer.close();

		expect(ops).toEqual([
			{ op: "seek", arg: 10 },
			{ op: "write", arg: [1, 2, 3] },
			{ op: "seek", arg: 0 },
			{ op: "write", arg: [9] },
			{ op: "close" },
		]);
	});
});

describe("createBufferExportSession", () => {
	test("finish returns a blob from BufferTarget after finalize", async () => {
		const session = createBufferExportSession({ mimeType: "video/mp4" });
		expect(session.target).toBeInstanceOf(BufferTarget);

		const buf = new Uint8Array([10, 20, 30]).buffer;
		(session.target as BufferTarget).buffer = buf;

		const result = await session.finish();
		expect(result.alreadySaved).toBe(false);
		expect(result.blob).toBeInstanceOf(Blob);
		expect(result.blob?.type).toBe("video/mp4");
		expect(await result.blob!.arrayBuffer()).toEqual(buf);
	});

	test("abort then finish yields an empty artifact", async () => {
		const session = createBufferExportSession({ mimeType: "video/mp4" });
		(session.target as BufferTarget).buffer = new Uint8Array([1]).buffer;
		await session.abort();
		const result = await session.finish();
		expect(result.blob).toBeNull();
		expect(result.alreadySaved).toBe(false);
	});
});

describe("createStreamWritableFromFileWritable abort", () => {
	test("forwards abort to the file writable", async () => {
		const ops: string[] = [];
		const fileWritable: FileWritableLike = {
			seek: async () => {},
			write: async () => {},
			close: async () => {
				ops.push("close");
			},
			abort: async () => {
				ops.push("abort");
			},
		};
		const writable = createStreamWritableFromFileWritable(fileWritable);
		await writable.abort("cancel");
		expect(ops).toEqual(["abort"]);
	});
});

describe("StreamTarget construction", () => {
	test("can wrap an in-memory sink WritableStream", async () => {
		const chunks: Array<{ position: number; bytes: number[] }> = [];
		const writable = new WritableStream<{
			type: "write";
			data: Uint8Array;
			position: number;
		}>({
			write(chunk) {
				chunks.push({
					position: chunk.position,
					bytes: Array.from(chunk.data),
				});
			},
		});
		const target = new StreamTarget(writable, { chunked: true, chunkSize: 1024 });
		expect(target).toBeInstanceOf(StreamTarget);
	});
});
