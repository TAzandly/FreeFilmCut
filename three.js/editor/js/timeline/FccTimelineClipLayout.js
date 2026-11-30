/**
 * Same-track non-overlap helpers for timeline animation clips (editor JS mirror).
 * Algorithm must match freefilmcut/apps/web/src/vfxpack/timeline-clip-layout.ts
 */

function snap( t, fps ) {

	const f = Math.max( 1, Number( fps ) || 30 );
	return Math.round( ( Number( t ) || 0 ) * f ) / f;

}

export function clipsOverlap( a, b ) {

	const a0 = Number( a.start ) || 0;
	const a1 = a0 + ( Number( a.duration ) || 0 );
	const b0 = Number( b.start ) || 0;
	const b1 = b0 + ( Number( b.duration ) || 0 );
	return a0 < b1 && b0 < a1;

}

export function findNonOverlappingStart( opts ) {

	const clips = opts.clips;
	const preferStart = opts.preferStart;
	const duration = opts.duration;
	const fps = opts.fps;
	const excludeId = opts.excludeId;

	const dur = Math.max( 0, Number( duration ) || 0 );
	const sorted = ( clips || [] )
		.filter( ( c ) => ! excludeId || c.id !== excludeId )
		.map( ( c ) => ( {
			start: Number( c.start ) || 0,
			duration: Math.max( 0, Number( c.duration ) || 0 ),
		} ) )
		.sort( ( x, y ) => x.start - y.start );

	let start = snap( Math.max( 0, preferStart ), fps );
	const fits = ( s ) =>
		! sorted.some( ( c ) => clipsOverlap( { start: s, duration: dur }, c ) );

	if ( fits( start ) ) return start;

	for ( const c of sorted ) {

		const after = snap( c.start + c.duration, fps );
		if ( after < start ) continue;
		if ( fits( after ) ) return after;

	}
	if ( sorted.length === 0 ) return start;
	const last = sorted[ sorted.length - 1 ];
	return snap( last.start + last.duration, fps );

}

export function clampClipAgainstNeighbors( opts ) {

	const clip = opts.clip;
	const mode = opts.mode;
	const proposedStart = opts.proposedStart;
	const proposedDuration = opts.proposedDuration;
	const others = opts.others;
	const fps = opts.fps;
	const minDuration = opts.minDuration;

	const minD = Math.max( 1e-3, Number( minDuration ) || 0.1 );
	const neighbors = ( others || [] ).filter( ( c ) => c.id !== clip.id );
	let leftEnd = 0;
	let rightStart = Infinity;
	const mid = ( Number( clip.start ) || 0 ) + ( Number( clip.duration ) || 0 ) / 2;
	for ( const n of neighbors ) {

		const n0 = Number( n.start ) || 0;
		const n1 = n0 + ( Number( n.duration ) || 0 );
		if ( n1 <= mid + 1e-9 && n1 > leftEnd ) leftEnd = n1;
		if ( n0 >= mid - 1e-9 && n0 < rightStart ) rightStart = n0;

	}

	let start = snap( Math.max( 0, proposedStart ), fps );
	let duration = Math.max( minD, Number( proposedDuration ) || minD );

	if ( mode === 'move' ) {

		start = Math.max( leftEnd, start );
		if ( Number.isFinite( rightStart ) ) {
			start = Math.min( start, snap( rightStart - duration, fps ) );
		}
		start = Math.max( 0, start );
		return { start, duration };

	}
	if ( mode === 'right' ) {

		start = Number( clip.start ) || 0;
		let end = snap( start + duration, fps );
		if ( Number.isFinite( rightStart ) ) end = Math.min( end, rightStart );
		duration = Math.max( minD, snap( end - start, fps ) );
		return { start, duration };

	}
	// left
	const endFixed =
		( Number( clip.start ) || 0 ) + ( Number( clip.duration ) || minD );
	start = Math.max( leftEnd, start );
	start = Math.min( start, snap( endFixed - minD, fps ) );
	duration = Math.max( minD, snap( endFixed - start, fps ) );
	return { start, duration };

}

export function normalizeTrackClipsNoOverlap( clips, fps ) {

	const sorted = [ ...( clips || [] ) ].sort(
		( a, b ) => ( Number( a.start ) || 0 ) - ( Number( b.start ) || 0 ),
	);
	const out = [];
	for ( const c of sorted ) {

		const duration = Math.max( 0, Number( c.duration ) || 0 );
		let start = snap( Math.max( 0, Number( c.start ) || 0 ), fps );
		if ( out.length > 0 ) {

			const prev = out[ out.length - 1 ];
			const prevEnd =
				( Number( prev.start ) || 0 ) + ( Number( prev.duration ) || 0 );
			if ( start < prevEnd ) start = snap( prevEnd, fps );

		}
		out.push( { ...c, start, duration } );

	}
	return out;

}

export function normalizeAnimationTracksInAsset( asset ) {

	if ( ! asset || ! Array.isArray( asset.tracks ) ) {
		return { asset, changed: false };
	}
	const fps = Number( asset.fps ) || 30;
	let changed = false;
	const tracks = asset.tracks.map( ( tr ) => {

		if ( tr.type !== 'animation' || ! Array.isArray( tr.clips ) ) return tr;
		const nextClips = normalizeTrackClipsNoOverlap( tr.clips, fps );
		for ( let i = 0; i < nextClips.length; i ++ ) {

			if (
				( Number( tr.clips[ i ]?.start ) || 0 ) !==
					( Number( nextClips[ i ]?.start ) || 0 ) ||
				( Number( tr.clips[ i ]?.duration ) || 0 ) !==
					( Number( nextClips[ i ]?.duration ) || 0 )
			) {
				changed = true;
			}

		}
		if ( tr.clips.length !== nextClips.length ) changed = true;
		return { ...tr, clips: nextClips };

	} );
	let contentEnd = 0;
	for ( const tr of tracks ) {

		for ( const c of tr.clips || [] ) {

			contentEnd = Math.max(
				contentEnd,
				( Number( c.start ) || 0 ) + ( Number( c.duration ) || 0 ),
			);

		}

	}
	const duration = Math.max(
		0.01,
		Number( asset.duration ) || 0.01,
		contentEnd || 0.01,
	);
	if ( duration !== Number( asset.duration ) ) changed = true;
	return {
		asset: { ...asset, tracks, duration },
		changed,
	};

}