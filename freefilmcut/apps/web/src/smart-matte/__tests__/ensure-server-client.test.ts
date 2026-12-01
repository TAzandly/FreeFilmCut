import { describe, expect, test } from "bun:test";

/**
 * Lightweight parse check for NDJSON ensure events (mirrors client loop).
 */
function parseEnsureNdjson(text: string) {
	const events = [];
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		events.push(JSON.parse(trimmed));
	}
	return events;
}

describe("smart-matte ensure NDJSON", () => {
	test("parses download then ready", () => {
		const events = parseEnsureNdjson(
			[
				'{"phase":"download","percent":10}',
				'{"phase":"download","percent":100}',
				'{"phase":"starting"}',
				'{"phase":"ready","ok":true,"started":true}',
				"",
			].join("\n"),
		);
		expect(events).toHaveLength(4);
		expect(events[0].percent).toBe(10);
		expect(events[3].ok).toBe(true);
	});
});
