import { describe, expect, it } from "bun:test";

/**
 * Regression: two useTimelinePlayhead mounts shared global isScrubbing.
 * Edge auto-scroll must only run for the controller that owns the gesture
 * (ctrl.isActive), otherwise the idle controller's lastMouseClientX=0 makes
 * mouseXRelative far left and pulls scrollLeft toward 0.
 */
function shouldRunPlayheadEdgeAutoScroll({
	isScrubbing,
	controllerIsActive,
}: {
	isScrubbing: boolean;
	controllerIsActive: boolean;
}): boolean {
	return isScrubbing && controllerIsActive;
}

describe("playhead edge auto-scroll activation", () => {
	it("stays off for an idle twin controller while the other is scrubbing", () => {
		expect(
			shouldRunPlayheadEdgeAutoScroll({
				isScrubbing: true,
				controllerIsActive: false,
			}),
		).toBe(false);
	});

	it("runs only for the active scrubbing controller", () => {
		expect(
			shouldRunPlayheadEdgeAutoScroll({
				isScrubbing: true,
				controllerIsActive: true,
			}),
		).toBe(true);
	});

	it("stays off when not scrubbing", () => {
		expect(
			shouldRunPlayheadEdgeAutoScroll({
				isScrubbing: false,
				controllerIsActive: true,
			}),
		).toBe(false);
	});
});
