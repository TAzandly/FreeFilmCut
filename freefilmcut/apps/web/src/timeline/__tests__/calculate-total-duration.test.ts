import { describe, expect, test } from "bun:test";
import {
	calculateTotalDuration,
	type AudioElement,
	type SceneTracks,
	type VideoElement,
	type VideoTrack,
} from "@/timeline";
import { mediaTimeFromSeconds, mediaTimeToSeconds, ZERO_MEDIA_TIME } from "@/wasm";

function sec(seconds: number) {
	return mediaTimeFromSeconds({ seconds });
}

function videoElement(
	overrides: Partial<VideoElement> & Pick<VideoElement, "id" | "startTime" | "duration">,
): VideoElement {
	return {
		type: "video",
		name: overrides.id,
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		mediaId: `media-${overrides.id}`,
		params: {},
		hidden: false,
		...overrides,
	};
}

function audioElement(
	overrides: Partial<AudioElement> & Pick<AudioElement, "id" | "startTime" | "duration">,
): AudioElement {
	return {
		type: "audio",
		name: overrides.id,
		sourceType: "upload",
		mediaId: `media-${overrides.id}`,
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		...overrides,
	};
}

function videoTrack(
	overrides: Partial<VideoTrack> & Pick<VideoTrack, "id" | "elements">,
): VideoTrack {
	return {
		type: "video",
		name: overrides.id,
		transitions: [],
		muted: false,
		hidden: false,
		...overrides,
	};
}

function emptyTracks(): SceneTracks {
	return {
		overlay: [],
		main: videoTrack({ id: "main", elements: [] }),
		audio: [],
	};
}

describe("calculateTotalDuration", () => {
	test("visible clip ending at 55s sets duration to 55s", () => {
		const tracks: SceneTracks = {
			...emptyTracks(),
			main: videoTrack({
				id: "main",
				elements: [
					videoElement({
						id: "v1",
						startTime: ZERO_MEDIA_TIME,
						duration: sec(55),
					}),
				],
			}),
		};
		expect(mediaTimeToSeconds({ time: calculateTotalDuration({ tracks }) })).toBeCloseTo(
			55,
			5,
		);
	});

	test("hidden clip beyond visible content does not extend duration", () => {
		const tracks: SceneTracks = {
			overlay: [
				videoTrack({
					id: "overlay-video",
					elements: [
						videoElement({
							id: "hidden-long",
							startTime: ZERO_MEDIA_TIME,
							duration: sec(7 * 60 + 15),
							hidden: true,
						}),
					],
				}),
			],
			main: videoTrack({
				id: "main",
				elements: [
					videoElement({
						id: "visible",
						startTime: ZERO_MEDIA_TIME,
						duration: sec(55),
					}),
				],
			}),
			audio: [],
		};
		expect(mediaTimeToSeconds({ time: calculateTotalDuration({ tracks }) })).toBeCloseTo(
			55,
			5,
		);
	});

	test("hidden track elements are ignored", () => {
		const tracks: SceneTracks = {
			overlay: [
				videoTrack({
					id: "hidden-track",
					hidden: true,
					elements: [
						videoElement({
							id: "on-hidden-track",
							startTime: ZERO_MEDIA_TIME,
							duration: sec(120),
						}),
					],
				}),
			],
			main: videoTrack({
				id: "main",
				elements: [
					videoElement({
						id: "visible",
						startTime: ZERO_MEDIA_TIME,
						duration: sec(10),
					}),
				],
			}),
			audio: [],
		};
		expect(mediaTimeToSeconds({ time: calculateTotalDuration({ tracks }) })).toBeCloseTo(
			10,
			5,
		);
	});

	test("unmuted audio longer than video still extends duration", () => {
		const tracks: SceneTracks = {
			...emptyTracks(),
			main: videoTrack({
				id: "main",
				elements: [
					videoElement({
						id: "v1",
						startTime: ZERO_MEDIA_TIME,
						duration: sec(20),
					}),
				],
			}),
			audio: [
				{
					id: "audio-track",
					type: "audio",
					name: "Audio",
					muted: false,
					elements: [
						audioElement({
							id: "a1",
							startTime: ZERO_MEDIA_TIME,
							duration: sec(90),
						}),
					],
				},
			],
		};
		expect(mediaTimeToSeconds({ time: calculateTotalDuration({ tracks }) })).toBeCloseTo(
			90,
			5,
		);
	});
});
