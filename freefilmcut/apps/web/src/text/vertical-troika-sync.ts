/**
 * Vertical Troika column layout for web preview/export (keep in sync with
 * three.js/editor/js/ui/UIText.js: applyVerticalColumnToTroika,
 * removeVerticalColumnChildren, layoutUiVertical).
 */
import { isVerticalTextAlign } from "@/text/align";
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
		// NLE timeline flower sets sizeDelta[1] = fontSize*3 (horizontal sync heuristic),
		// NOT an authored text box — wrapping on it made Troika multi-column while
		// measureTextElement stayed single-column → selection bbox mismatch.
		// Never wrap from sizeDelta. Only wrap when the caller passes an explicit
		// finite rect.h shorter than the full stack (editor UI boxes).
		const fullStackH =
			Math.max(1, [...String(ui.text ?? "").replace(/\r\n?/g, "\n")].filter((ch) => ch !== "\n").length) *
				(fontSize + letterSpacing) || fontSize;
		const rectH =
			rect && rect.h != null && Number.isFinite(rect.h) && rect.h > 0
				? rect.h
				: 0;
		const wrapH =
			rectH > 0 && rectH < fullStackH * 0.95
				? rectH
				: Number.POSITIVE_INFINITY;
		void ui.sizeDelta; // intentionally ignored for wrap (see comment above)
		return layoutVerticalText({
			text: String(ui.text ?? ""),
			fontSize,
			letterSpacing,
			columnGap,
			maxColumnHeight: wrapH,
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
	void ui.align; // block placement is baked into colX via layoutVerticalText
	troika.text = columnChars.join("\n");
	troika.textAlign = "center";
	troika.letterSpacing = 0;
	troika.lineHeight = (fontSize + letterSpacing) / fontSize;
	// colX is the column center from layoutVerticalText — always center-anchor.
	troika.anchorX = "center";
	troika.anchorY = "top";
	troika.maxWidth = 1e6;
	const blockTopY = layoutHeight / 2;
	// Absolute pose (do not accumulate prior position offsets).
	troika.position.set(colX, blockTopY, troika.position.z);
}
