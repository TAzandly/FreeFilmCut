// freefilmcut/apps/web/src/text/vertical-layout.ts
import type { VerticalTextAlign } from "@/text/align";
import { verticalBlockHorizontalAlign } from "@/text/align";

export type VerticalGlyph = {
	char: string;
	/** Center X in local block space */
	x: number;
	/** Center Y in local block space (down positive) */
	y: number;
	columnIndex: number;
	indexInColumn: number;
};

export type VerticalColumn = {
	chars: string[];
	x: number;
	glyphs: VerticalGlyph[];
};

export type VerticalTextLayout = {
	columns: VerticalColumn[];
	glyphs: VerticalGlyph[];
	width: number;
	height: number;
};

export function layoutVerticalText({
	text,
	fontSize,
	letterSpacing,
	columnGap,
	maxColumnHeight,
	blockAlign,
}: {
	text: string;
	fontSize: number;
	letterSpacing: number;
	/** Inter-column gap (from lineHeight mapping). */
	columnGap: number;
	maxColumnHeight: number;
	blockAlign: VerticalTextAlign;
}): VerticalTextLayout {
	const chars = [...text.replace(/\r\n/g, "\n")].filter((ch) => ch !== "\n");
	const advance = fontSize + letterSpacing;
	const maxPerColumn = Math.max(1, Math.floor(maxColumnHeight / Math.max(advance, 1e-3)));

	const rawColumns: string[][] = [];
	for (let i = 0; i < chars.length; i += maxPerColumn) {
		rawColumns.push(chars.slice(i, i + maxPerColumn));
	}
	if (rawColumns.length === 0) {
		return { columns: [], glyphs: [], width: 0, height: 0 };
	}

	const colWidth = fontSize;
	const glyphs: VerticalGlyph[] = [];
	const columns: VerticalColumn[] = [];

	// Place columns right → left: index 0 is rightmost.
	for (let c = 0; c < rawColumns.length; c++) {
		const colChars = rawColumns[c]!;
		const x = -c * (colWidth + columnGap);
		const colGlyphs: VerticalGlyph[] = [];
		for (let r = 0; r < colChars.length; r++) {
			const g: VerticalGlyph = {
				char: colChars[r]!,
				x,
				y: r * advance,
				columnIndex: c,
				indexInColumn: r,
			};
			colGlyphs.push(g);
			glyphs.push(g);
		}
		columns.push({ chars: colChars, x, glyphs: colGlyphs });
	}

	const height =
		Math.max(...columns.map((col) => col.chars.length * advance - letterSpacing), 0) ||
		0;
	const width =
		rawColumns.length * colWidth + Math.max(0, rawColumns.length - 1) * columnGap;

	// Shift so block sits in local space with origin at visual center/top-left as needed.
	const minX = Math.min(...columns.map((c) => c.x)) - colWidth / 2;
	const maxX = Math.max(...columns.map((c) => c.x)) + colWidth / 2;
	const contentW = maxX - minX;
	const hAlign = verticalBlockHorizontalAlign(blockAlign);
	let shiftX = -minX; // left-align content to x=0
	if (hAlign === "center") shiftX = -minX - contentW / 2;
	if (hAlign === "right") shiftX = -minX - contentW;

	for (const g of glyphs) {
		g.x += shiftX;
	}
	for (const col of columns) {
		col.x += shiftX;
	}

	return { columns, glyphs, width: contentW, height };
}