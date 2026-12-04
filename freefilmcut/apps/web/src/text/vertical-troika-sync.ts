/**
 * Vertical Troika column layout for web preview/export (keep in sync with
 * three.js/editor/js/ui/UIText.js: applyVerticalColumnToTroika,
 * removeVerticalColumnChildren, layoutUiVertical).
 */
import { isVerticalTextAlign, verticalBlockHorizontalAlign } from "@/text/align";
import { layoutVerticalText, type VerticalTextLayout } from "@/text/vertical-layout";

export const VERTICAL_COLUMN_SUFFIX = "__vcol";

export function verticalColumnMeshName(passName: string, colIndex: number): string {
	return colIndex === 0 ? passName : `${passName}${VERTICAL_COLUMN_SUFFIX}${colIndex}`;
}

export function layoutUiVerticalText(
	ui: {
		text?: unknown;
		fontSize?: number;
		letterSpacing?: number;
		lineHeight?: number;
		align?: string;
		sizeDelta?: [number, number];
	},
	rect: { w?: number; h?: number } | null | undefined,
): VerticalTextLayout | null {
	const align = String(ui.align ?? "center");
	if (!isVerticalTextAlign(align)) return null;
	const fontSize = Number(ui.fontSize) > 0 ? Number(ui.fontSize) : 48;
	const letterSpacing = Number(ui.letterSpacing) || 0;
	const lineHeight = Number(ui.lineHeight) > 0 ? Number(ui.lineHeight) : 1.2;
	const columnGap = Math.max(0, (lineHeight - 1) * fontSize);
	const maxColumnHeight =
		rect && rect.h != null && rect.h > 0
			? rect.h
			: Number(ui.sizeDelta?.[1]) > 0
				? Number(ui.sizeDelta![1])
				: fontSize * 3;
	return layoutVerticalText({
		text: String(ui.text ?? ""),
		fontSize,
		letterSpacing,
		columnGap,
		maxColumnHeight,
		blockAlign: align,
	});
}

type TroikaLike = {
	text: string;
	textAlign: string;
	letterSpacing: number;
	lineHeight: number;
	anchorX: string;
	anchorY: string;
	maxWidth: number;
	position: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => void };
};

export function applyTroikaVerticalColumnLayout(
	troika: TroikaLike,
	ui: { fontSize?: number; letterSpacing?: number; align?: string },
	columnChars: string[],
	colX: number,
	layoutHeight: number,
) {
	const fontSize = Number(ui.fontSize) > 0 ? Number(ui.fontSize) : 48;
	const letterSpacing = Number(ui.letterSpacing) || 0;
	const align = String(ui.align ?? "center");
	const hAlign = isVerticalTextAlign(align)
		? verticalBlockHorizontalAlign(align)
		: "center";
	troika.text = columnChars.join("\n");
	troika.textAlign = "center";
	troika.letterSpacing = 0;
	troika.lineHeight = (fontSize + letterSpacing) / fontSize;
	troika.anchorX =
		hAlign === "left" ? "left" : hAlign === "right" ? "right" : "center";
	troika.anchorY = "top";
	troika.maxWidth = 1e6;
	const blockTopY = layoutHeight / 2;
	const ox = troika.position.x;
	const oy = troika.position.y;
	const oz = troika.position.z;
	troika.position.set(colX + ox, blockTopY + oy, oz);
}
