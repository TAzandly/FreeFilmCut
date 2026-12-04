/**
 * Vertical CJK text column layout (keep in sync with
 * freefilmcut/apps/web/src/text/vertical-layout.ts).
 * Block horizontal alignment: freefilmcut/apps/web/src/text/align.ts.
 */

function verticalBlockHorizontalAlign( align ) {

	if ( align === 'vertical-left' ) return 'left';
	if ( align === 'vertical-right' ) return 'right';
	return 'center';

}

export function layoutVerticalText( {
	text,
	fontSize,
	letterSpacing,
	columnGap,
	maxColumnHeight,
	blockAlign,
} ) {

	const chars = [ ...String( text ).replace( /\r\n?/g, '\n' ) ].filter( ( ch ) => ch !== '\n' );
	const advance = fontSize + letterSpacing;
	const maxPerColumn = Math.max( 1, Math.floor( maxColumnHeight / Math.max( advance, 1e-3 ) ) );

	const rawColumns = [];
	for ( let i = 0; i < chars.length; i += maxPerColumn ) {

		rawColumns.push( chars.slice( i, i + maxPerColumn ) );

	}
	if ( rawColumns.length === 0 ) {

		return { columns: [], glyphs: [], width: 0, height: 0 };

	}

	const colWidth = fontSize;
	const glyphs = [];
	const columns = [];

	for ( let c = 0; c < rawColumns.length; c ++ ) {

		const colChars = rawColumns[ c ];
		const x = - c * ( colWidth + columnGap );
		const colGlyphs = [];
		for ( let r = 0; r < colChars.length; r ++ ) {

			const g = {
				char: colChars[ r ],
				x,
				y: r * advance + fontSize / 2,
				columnIndex: c,
				indexInColumn: r,
			};
			colGlyphs.push( g );
			glyphs.push( g );

		}
		columns.push( { chars: colChars, x, glyphs: colGlyphs } );

	}

	const height = Math.max(
		...columns.map( ( col ) => {

			const n = col.chars.length;
			return n > 0 ? ( n - 1 ) * advance + fontSize : 0;

		} ),
		0,
	) || 0;

	const minX = Math.min( ...columns.map( ( col ) => col.x ) ) - colWidth / 2;
	const maxX = Math.max( ...columns.map( ( col ) => col.x ) ) + colWidth / 2;
	const contentW = maxX - minX;
	const hAlign = verticalBlockHorizontalAlign( blockAlign );
	let shiftX = - minX;
	if ( hAlign === 'center' ) shiftX = - minX - contentW / 2;
	if ( hAlign === 'right' ) shiftX = - minX - contentW;

	for ( const g of glyphs ) g.x += shiftX;
	for ( const col of columns ) col.x += shiftX;

	return { columns, glyphs, width: contentW, height };

}
