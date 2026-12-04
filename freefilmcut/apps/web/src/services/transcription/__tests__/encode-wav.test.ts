import { describe, expect, test } from "bun:test";
import { encodePcmFloat32ToWavBlob } from "@/services/transcription/encode-wav";

describe("encodePcmFloat32ToWavBlob", () => {
	test("16000 samples produce a valid PCM WAV larger than the header", async () => {
		const samples = new Float32Array(16_000);
		for (let i = 0; i < samples.length; i++) {
			samples[i] = Math.sin((2 * Math.PI * 440 * i) / 16_000);
		}

		const blob = encodePcmFloat32ToWavBlob({
			samples,
			sampleRate: 16_000,
		});

		expect(blob.type).toBe("audio/wav");
		const buffer = await blob.arrayBuffer();
		expect(buffer.byteLength).toBeGreaterThan(44);
	});
});