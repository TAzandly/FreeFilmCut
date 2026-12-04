export const HORIZONTAL_TEXT_ALIGNS = ["left", "center", "right"] as const;
export const VERTICAL_TEXT_ALIGNS = [
	"vertical-left",
	"vertical-center",
	"vertical-right",
] as const;

export type HorizontalTextAlign = (typeof HORIZONTAL_TEXT_ALIGNS)[number];
export type VerticalTextAlign = (typeof VERTICAL_TEXT_ALIGNS)[number];
export type TextAlign = HorizontalTextAlign | VerticalTextAlign;

export function isVerticalTextAlign(value: string): value is VerticalTextAlign {
	return (VERTICAL_TEXT_ALIGNS as readonly string[]).includes(value);
}

export function parseTextAlign({
	value,
	fallback,
}: {
	value: unknown;
	fallback: TextAlign;
}): TextAlign {
	if (typeof value !== "string") return fallback;
	if ((HORIZONTAL_TEXT_ALIGNS as readonly string[]).includes(value)) {
		return value as HorizontalTextAlign;
	}
	if ((VERTICAL_TEXT_ALIGNS as readonly string[]).includes(value)) {
		return value as VerticalTextAlign;
	}
	return fallback;
}

/** Horizontal placement inside bounds for vertical blocks. */
export function verticalBlockHorizontalAlign(
	align: VerticalTextAlign,
): HorizontalTextAlign {
	if (align === "vertical-left") return "left";
	if (align === "vertical-right") return "right";
	return "center";
}