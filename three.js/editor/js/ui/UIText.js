/**
 * FreeFilmCut UGUI Text — Troika dynamic SDF helpers.
 * Group holds fccUI (type=text). 花字 = multilayer Effect stack of ephemeral Troika children (__fccFlower_*); not a separate component.
 */

import * as THREE from 'three';
import { Text, configureTextBuilder } from 'troika-three-text';
import { createDerivedMaterial } from 'troika-three-utils';
// Troika default sdfMargin is 1/16. We used 0.5 before to grow UI strokes, but that
// inflated CJK glyph quads into heavy overlap; opaque alphaTest then killed SDF AA.
// 0.125 ≈ 2× default: enough headroom for modest outlines without dark junction scars.
// sdfGlyphSize 256: sharper CJK stems/corners (Troika issue #167); cost = atlas memory.
configureTextBuilder( { sdfMargin: 0.25, sdfGlyphSize: 256 } );

import {
	DEFAULT_TEXT_FONT_URL,
	getFccUI,
	isUIText,
	getOwningCanvasRenderMode,
	RENDER_MODE_CAMERA,
	readLocalEulerDegrees,
	readLocalScale,
} from './UIConstants.js?v=fcc-ui-210';
import {
	getEffectiveFlowerStyle,
	contentPrimaryColor,
	normalizeFillContent,
	hexToRgb01,
	uvModeToPerCharUniform,
	collectFlowerTexturePaths,
} from './FlowerStyle.js?v=fcc-ui-210';
import { textureForRenderTextureUuid } from '../media/FccVideo.js?v=fcc-ui-210';
import { layoutVerticalText } from './vertical-layout.js?v=fcc-ui-210';


export const FCC_TEXT_MESH = '__fccText';
export const FCC_VERTICAL_COLUMN_SUFFIX = '__vcol';
export const FCC_TEXT_SHADOW = '__fccTextShadow';
export const FCC_FLOWER_PREFIX = '__fccFlower_';
export const FCC_FLOWER_FACE = '__fccFlower_face';

/**
 * URLs Troika can fetch directly. Project-relative paths (assets/fonts/…)
 * and absolute FS paths are NOT usable — reopen must rebuild blob: via ProjectFolder.
 * Session blob: is OK only after restoreUITextFontsFromProject / the font picker.
 */
function isUsableFontUrl( url ) {

	if ( ! url || typeof url !== 'string' ) return false;
	const u = url.trim();
	if ( ! u ) return false;
	if ( u.startsWith( 'blob:' ) || u.startsWith( 'data:' ) ) return true;
	if ( u.startsWith( 'http://' ) || u.startsWith( 'https://' ) ) return true;
	return false;

}

function disposeTroikaChild( group, name ) {

	const child = group.getObjectByName( name );
	if ( ! child ) return;
	group.remove( child );
	try {

		if ( typeof child.dispose === 'function' ) child.dispose();

	} catch ( e ) { /* ignore */ }

}

function resolveFontUrl( ui ) {

	// Fake bold = SDF expand (uFccStrokeExpand), not a separate bold font file.
	if ( isUsableFontUrl( ui.font ) ) return ui.font;
	if ( ui.font && ! isUsableFontUrl( ui.font ) ) {

		console.warn( '[FreeFilmCut] ignoring non-fetchable font URL (use file picker):', ui.font );

	}

	return DEFAULT_TEXT_FONT_URL;

}

/** ~2.8% of fontSize (was 0.045 — too thick). */
const FCC_FAKE_BOLD_EXPAND_EM = 0.028;
const FCC_FAKE_ITALIC_SHEAR_XY = 0.22;
const _fccItalicShearMat = new THREE.Matrix4();
const _fccItalicT1 = new THREE.Matrix4();
const _fccItalicT2 = new THREE.Matrix4();
const _fccItalicLocal = new THREE.Matrix4();

function fakeBoldExpandPx( fontSize ) {

	const fs = Number( fontSize ) > 0 ? Number( fontSize ) : 48;
	return fs * FCC_FAKE_BOLD_EXPAND_EM;

}

function boldExpandForUi( ui ) {

	return ui && ui.bold ? fakeBoldExpandPx( ui.fontSize ) : 0;

}

function isFccItalic( ui ) {

	if ( ! ui ) return false;
	if ( ui.italic === true ) return true;
	return String( ui.fontStyle || '' ) === 'italic';

}

function troikaLocalYBottom( troika ) {

	const info = troika && troika.textRenderInfo;
	const bb = info && info.blockBounds;
	if ( bb && bb.length >= 4 && Number.isFinite( bb[ 1 ] ) ) return Number( bb[ 1 ] );
	const g = troika && troika.geometry;
	if ( g ) {

		if ( ! g.boundingBox ) g.computeBoundingBox();
		if ( g.boundingBox && Number.isFinite( g.boundingBox.min.y ) ) return g.boundingBox.min.y;

	}
	const fs = Number( troika && troika.fontSize ) > 0 ? Number( troika.fontSize ) : 48;
	const ay = troika && troika.anchorY;
	if ( ay === 'bottom' || ay === 0 ) return 0;
	if ( ay === 'top' || ay === 'top-baseline' ) return -fs;
	return -fs * 0.5;

}

/** Baseline-anchored italic: x' = x + k*(y - yBottom); bottom edge stays put. */
function applyTroikaItalicShear( troika, italic ) {

	const k = italic ? FCC_FAKE_ITALIC_SHEAR_XY : 0;
	troika.userData = troika.userData || {};
	const prev = troika.userData.__fccItalicK;
	if ( ! italic && ! prev ) {

		if ( troika.matrixAutoUpdate === false ) {

			troika.matrixAutoUpdate = true;
			troika.updateMatrix();

		}
		return;

	}
	troika.userData.__fccItalicK = k;
	troika.updateMatrix();
	if ( k === 0 ) {

		troika.matrixAutoUpdate = true;
		return;

	}
	const yBottom = troikaLocalYBottom( troika );
	_fccItalicT1.makeTranslation( 0, -yBottom, 0 );
	// Three.js: makeShear(xy,...) first arg = Y-by-X (stair). Use yx (3rd) for X-by-Y italic.
	_fccItalicShearMat.makeShear( 0, 0, k, 0, 0, 0 );
	_fccItalicT2.makeTranslation( 0, yBottom, 0 );
	_fccItalicLocal.multiplyMatrices( _fccItalicT2, _fccItalicShearMat );
	_fccItalicLocal.multiply( _fccItalicT1 );
	troika.matrix.multiply( _fccItalicLocal );
	troika.matrixAutoUpdate = false;
	troika.matrixWorldNeedsUpdate = true;

}


function revokeBlobUrlQuiet( url ) {

	if ( url && typeof url === 'string' && url.startsWith( 'blob:' ) ) {

		try {

			URL.revokeObjectURL( url );

		} catch ( e ) { /* ignore */ }

	}

}

function candidateFontRelPaths( ui ) {

	const paths = [];
	const push = ( p ) => {

		if ( ! p || typeof p !== 'string' ) return;
		const t = p.replace( /\\/g, '/' ).replace( /^\.?\/+/, '' );
		if ( ! t || paths.includes( t ) ) return;
		paths.push( t );

	};

	push( ui.fontProjectPath );
	if ( ui.font && typeof ui.font === 'string' ) {

		const f = ui.font.replace( /\\/g, '/' );
		if ( f.startsWith( 'assets/fonts/' ) || f.startsWith( 'fonts/' ) ) push( f );

	}

	if ( ui.fontFileName ) {

		const name = String( ui.fontFileName ).replace( /^.*[\\/]/, '' );
		if ( name ) {

			push( 'assets/fonts/' + name );
			push( 'fonts/' + name );

		}

	}

	return paths;

}

/**
 * Strip session-only blob: font URLs from a Three.js scene JSON (before save).
 * Keeps fontProjectPath / fontFileName so reopen can rebuild live blobs.
 *
 * IMPORTANT: Object3D.toJSON() assigns `object.userData = this.userData` by
 * reference. We MUST clone userData before mutating, or autosave/toJSON would
 * wipe live Troika blob: URLs and the next select/sync falls back to CDN.
 */
export function sanitizeUITextFontsInSceneJSON( sceneJSON ) {

	if ( ! sceneJSON || ! sceneJSON.object ) return sceneJSON;

	( function walk( node ) {

		if ( ! node || typeof node !== 'object' ) return;
		const ud = node.userData;
		const ui = ud && ud.fccUI;
		if ( ui && ui.type === 'text' ) {

			let cloned;
			try {

				cloned = JSON.parse( JSON.stringify( ud ) );

			} catch ( e ) {

				cloned = { ...ud, fccUI: { ...ui } };

			}

			node.userData = cloned;
			const ui2 = cloned.fccUI;
			if ( ui2.font && String( ui2.font ).startsWith( 'blob:' ) ) ui2.font = '';
			if ( ui2.fontBold && String( ui2.fontBold ).startsWith( 'blob:' ) ) ui2.fontBold = '';

		}

		if ( Array.isArray( node.children ) ) {

			for ( let i = 0; i < node.children.length; i ++ ) walk( node.children[ i ] );

		}

	} )( sceneJSON.object );

	return sceneJSON;

}

function applyRestoredFontToGroup( editor, group, ui, loaded ) {

	revokeBlobUrlQuiet( ui.font );
	revokeBlobUrlQuiet( ui.fontBold );
	const blob = new Blob( [ loaded.buffer ], { type: loaded.mime || 'font/ttf' } );
	const url = URL.createObjectURL( blob );
	ui.font = url;
	if ( ! ui.fontFileName ) ui.fontFileName = loaded.name;
	if ( loaded.relPath ) ui.fontProjectPath = loaded.relPath;
	editor._fccFontBytes.set( group.uuid, {
		name: loaded.name,
		buffer: loaded.buffer,
		mime: loaded.mime || 'font/ttf',
		blobUrl: url,
	} );
	// Drop any Troika children serialized by ObjectLoader / prior failed sync.
	disposeFlowerChildren( group );
	if ( group.userData ) {

		delete group.userData.__fccTextSig;
		delete group.userData.__fccTextFontUrl;

	}

	group.userData = { ...group.userData, fccUI: { ...ui } };
	delete group.userData.__fccTextSig;
	delete group.userData.__fccTextFontUrl;

}

/** True when flower children are missing or are ObjectLoader plain Meshes (no .sync). */
function groupNeedsTroikaRebuild( group ) {

	let sawFlower = false;
	for ( let i = 0; i < group.children.length; i ++ ) {

		const c = group.children[ i ];
		if ( ! c || ! c.name || c.name.indexOf( FCC_FLOWER_PREFIX ) !== 0 ) continue;
		sawFlower = true;
		if ( typeof c.sync !== 'function' ) return true;

	}
	// No flower children yet (or stripped) — still need a first Troika build.
	return ! sawFlower;

}

/**
 * After fromJSON / open project: rebuild live blob: URLs for UI Text fonts
 * from the bound project folder (fontProjectPath / assets/fonts / fontFileName).
 * @param {object} editor
 * @param {THREE.Object3D} [root] defaults to editor.scene; pass parsed scene before setScene
 * @returns {Promise<{ restored: number, cleared: number, skipped: number }>}
 */
export async function restoreUITextFontsFromProject( editor, root = null ) {

	const result = { restored: 0, cleared: 0, skipped: 0 };
	const scene = root || ( editor && editor.scene );
	if ( ! editor || ! scene ) return result;

	if ( ! editor._fccFontBytes ) editor._fccFontBytes = new Map();

	const pf = editor.projectFolder;
	const canRead = !!(
		pf && typeof pf.hasFolder === 'function' && pf.hasFolder()
		&& typeof pf.readBinaryFile === 'function'
	);

	const texts = [];
	scene.traverse( ( o ) => {

		if ( isUIText( o ) ) texts.push( o );

	} );

	for ( const group of texts ) {

		const ui = getFccUI( group );
		if ( ! ui || ui.type !== 'text' ) continue;

		const font = ui.font != null ? String( ui.font ) : '';
		const isHttp = font.startsWith( 'http://' ) || font.startsWith( 'https://' );
		const isData = font.startsWith( 'data:' );
		const isBlob = font.startsWith( 'blob:' );
		const hasProjectHint = !!( ui.fontProjectPath || ui.fontFileName
			|| ( font.startsWith( 'assets/fonts/' ) || font.startsWith( 'fonts/' ) ) );

		// Live CDN / data with no project font — keep URL, but ObjectLoader may
		// have left plain Meshes; rebuild Troika once so glyphs show without a
		// sidebar nudge.
		if ( ( isHttp || isData ) && ! hasProjectHint ) {

			if ( groupNeedsTroikaRebuild( group ) ) {

				if ( group.userData ) delete group.userData.__fccTextSig;
				const w = ( ui.sizeDelta && ui.sizeDelta[ 0 ] ) || 400;
				const h = ( ui.sizeDelta && ui.sizeDelta[ 1 ] ) || 100;
				syncUITextContent( group, { x: 0, y: 0, w, h } );

			}

			result.skipped ++;
			continue;

		}

		// Same-session blob already rebuilt into _fccFontBytes — keep URL, but
		// still rebuild Troika if ObjectLoader left plain Meshes.
		if ( isBlob && editor._fccFontBytes.has( group.uuid ) ) {

			const entry = editor._fccFontBytes.get( group.uuid );
			if ( entry && entry.blobUrl && entry.blobUrl === font ) {

				if ( groupNeedsTroikaRebuild( group ) ) {

					if ( group.userData ) delete group.userData.__fccTextSig;
					const w = ( ui.sizeDelta && ui.sizeDelta[ 0 ] ) || 400;
					const h = ( ui.sizeDelta && ui.sizeDelta[ 1 ] ) || 100;
					syncUITextContent( group, { x: 0, y: 0, w, h } );

				}

				result.skipped ++;
				continue;

			}

		}

		// Always rebuild from disk when we have a project hint (never trust stale blob: from JSON).
		let loaded = null;
		if ( canRead && hasProjectHint ) {

			for ( const rel of candidateFontRelPaths( ui ) ) {

				const file = await pf.readBinaryFile( rel );
				if ( file && file.buffer && file.buffer.byteLength >= 100 ) {

					loaded = {
						...file,
						relPath: rel.startsWith( 'assets/' ) ? rel : ( 'assets/fonts/' + file.name ),
					};
					break;

				}

			}

		}

		if ( loaded ) {

			applyRestoredFontToGroup( editor, group, ui, loaded );
			const w = ( ui.sizeDelta && ui.sizeDelta[ 0 ] ) || 400;
			const h = ( ui.sizeDelta && ui.sizeDelta[ 1 ] ) || 100;
			syncUITextContent( group, { x: 0, y: 0, w, h } );
			result.restored ++;
			console.info(
				'[FreeFilmCut] restored UI font',
				group.name || group.uuid,
				'←',
				loaded.relPath,
				'bytes=',
				loaded.buffer.byteLength,
			);
			continue;

		}

		// Dead blob from project.json with no readable project file — CDN fallback
		if ( isBlob || ( hasProjectHint && canRead ) ) {

			if ( isBlob ) revokeBlobUrlQuiet( ui.font );
			if ( ui.fontBold && String( ui.fontBold ).startsWith( 'blob:' ) ) revokeBlobUrlQuiet( ui.fontBold );
			ui.font = '';
			if ( ui.fontBold && String( ui.fontBold ).startsWith( 'blob:' ) ) ui.fontBold = '';
			disposeFlowerChildren( group );
			if ( group.userData ) {

				delete group.userData.__fccTextSig;
				delete group.userData.__fccTextFontUrl;

			}

			group.userData = { ...group.userData, fccUI: { ...ui } };
			delete group.userData.__fccTextSig;
			const w = ( ui.sizeDelta && ui.sizeDelta[ 0 ] ) || 400;
			const h = ( ui.sizeDelta && ui.sizeDelta[ 1 ] ) || 100;
			syncUITextContent( group, { x: 0, y: 0, w, h } );
			result.cleared ++;
			console.warn(
				'[FreeFilmCut] UI Text font could not be restored (re-pick via「文件」+ Save with project folder):',
				group.name || group.uuid,
				ui.fontFileName || ui.fontProjectPath || font.slice( 0, 48 ),
			);
			continue;

		}

		result.skipped ++;

	}

	if ( result.restored || result.cleared ) {

		console.info( '[FreeFilmCut] restoreUITextFontsFromProject', result );

	}

	return result;

}

/**
 * Ensure in-memory custom fonts are copied into assets/fonts/ and fontProjectPath is set
 * before project.json save (so reopen can rebuild blob: URLs).
 * @returns {Promise<{ saved: number }>}
 */
export async function flushUITextFontsToProject( editor ) {

	const result = { saved: 0 };
	const pf = editor && editor.projectFolder;
	if ( ! pf || typeof pf.hasFolder !== 'function' || ! pf.hasFolder() ) return result;
	if ( typeof pf.saveBlob !== 'function' ) return result;
	if ( ! editor.scene ) return result;
	if ( ! editor._fccFontBytes ) editor._fccFontBytes = new Map();

	const texts = [];
	editor.scene.traverse( ( o ) => {

		if ( isUIText( o ) ) texts.push( o );

	} );

	for ( const group of texts ) {

		const ui = getFccUI( group );
		if ( ! ui || ui.type !== 'text' ) continue;

		let entry = editor._fccFontBytes.get( group.uuid );
		if ( ( ! entry || ! entry.buffer ) && ui.font && String( ui.font ).startsWith( 'blob:' ) ) {

			// Try fetch live blob into memory
			try {

				const res = await fetch( ui.font );
				const buffer = await res.arrayBuffer();
				if ( buffer && buffer.byteLength >= 100 ) {

					entry = {
						name: ui.fontFileName || ( 'font_' + group.uuid.slice( 0, 8 ) + '.ttf' ),
						buffer,
						mime: 'font/ttf',
						blobUrl: ui.font,
					};
					editor._fccFontBytes.set( group.uuid, entry );

				}

			} catch ( e ) {

				/* ignore */

			}

		}

		if ( ! entry || ! entry.buffer ) continue;
		if ( ui.fontProjectPath ) continue;

		const safe = String( entry.name || 'font.ttf' ).replace( /[<>:"/\\|?*]+/g, '_' );
		try {

			const ok = await pf.saveBlob( 'assets/fonts', safe, entry.buffer );
			if ( ok ) {

				ui.fontProjectPath = 'assets/fonts/' + safe;
				ui.fontFileName = ui.fontFileName || safe;
				group.userData = { ...group.userData, fccUI: { ...ui } };
				result.saved ++;

			}

		} catch ( e ) {

			console.warn( '[FreeFilmCut] flush font failed', safe, e );

		}

	}

	if ( result.saved ) console.info( '[FreeFilmCut] flushUITextFontsToProject', result );
	return result;

}

function isVerticalAlign( align ) {

	return align === 'vertical-left' || align === 'vertical-center' || align === 'vertical-right';

}

function verticalBlockHorizontalAlignJs( align ) {

	if ( align === 'vertical-left' ) return 'left';
	if ( align === 'vertical-right' ) return 'right';
	return 'center';

}

function mapAnchorX( align ) {

	if ( isVerticalAlign( align ) ) align = verticalBlockHorizontalAlignJs( align );
	if ( align === 'left' ) return 'left';
	if ( align === 'right' ) return 'right';
	return 'center';

}

function layoutUiVertical( ui, rect ) {

	if ( ! isVerticalAlign( ui.align ) ) return null;
	const fontSize = Number( ui.fontSize ) > 0 ? Number( ui.fontSize ) : 48;
	const letterSpacing = Number( ui.letterSpacing ) || 0;
	const lineHeight = Number( ui.lineHeight ) > 0 ? Number( ui.lineHeight ) : 1.2;
	const columnGap = Math.max( 0, ( lineHeight - 1 ) * fontSize );
	const text = ui.text != null ? String( ui.text ) : '';
	void rect;
	// Same no-wrap policy as NLE (vertical-troika-sync / measure): single tall
	// column unless an explicit wrap feature is added later. RectTransform height
	// must not force multi-column (that desynced editor vs NLE preview).
	return layoutVerticalText( {
		text,
		fontSize,
		letterSpacing,
		columnGap,
		maxColumnHeight: Number.POSITIVE_INFINITY,
		blockAlign: ui.align,
	} );

}

function verticalColumnChildName( passName, colIndex ) {

	return colIndex === 0 ? passName : passName + FCC_VERTICAL_COLUMN_SUFFIX + colIndex;

}

function applyVerticalColumnToTroika( troika, ui, col, layout ) {

	const fontSize = Number( ui.fontSize ) > 0 ? Number( ui.fontSize ) : 48;
	const letterSpacing = Number( ui.letterSpacing ) || 0;
	troika.text = col.chars.join( '\n' );
	troika.textAlign = 'center';
	troika.letterSpacing = 0;
	troika.lineHeight = ( fontSize + letterSpacing ) / fontSize;
	// col.x is column center from layoutVerticalText.
	troika.anchorX = 'center';
	troika.anchorY = 'top';
	troika.maxWidth = 1e6;
	const blockTopY = layout.height / 2;
	troika.position.set( col.x, blockTopY, troika.position.z );

}

function removeVerticalColumnChildren( group, passName ) {

	const prefix = passName + FCC_VERTICAL_COLUMN_SUFFIX;
	for ( let i = group.children.length - 1; i >= 0; i -- ) {

		const c = group.children[ i ];
		if ( ! c || ! c.name || c.name.indexOf( prefix ) !== 0 ) continue;
		group.remove( c );
		try {

			if ( typeof c.dispose === 'function' ) c.dispose();

		} catch ( e ) { /* ignore */ }

	}

}

function mapAnchorY( verticalAlign ) {

	if ( verticalAlign === 'top' ) return 'top';
	if ( verticalAlign === 'bottom' ) return 'bottom';
	return 'middle';

}

function colorToTroika( hex, opacity = 1 ) {

	// Troika accepts CSS color string or number; opacity separate on outline.
	return hex || '#ffffff';

}

/**
 * Apply fccUI text fields + layout rect onto a Troika Text instance.
 * @param {import('troika-three-text').Text} troika
 * @param {object} ui
 * @param {{w:number,h:number}|null} rect
 * @param {'fill'|'shadow'} role
 */

function baseLayoutOnTroika( troika, ui, rect ) {

	const fontSize = Number( ui.fontSize ) > 0 ? Number( ui.fontSize ) : 48;
	const align = ui.align || 'center';
	const vAlign = ui.verticalAlign || 'middle';
	const vertical = isVerticalAlign( align );

	troika.font = resolveFontUrl( ui );
	troika.fontSize = fontSize;
	if ( troika.sdfGlyphSize == null || troika.sdfGlyphSize < 256 ) troika.sdfGlyphSize = 256;
	troika.gpuAccelerateSDF = false; // Troika default true is experimental; CJK stems were gappy so force JS SDF.
	if ( vertical ) {

		troika.anchorX = 'center';
		troika.anchorY = 'top';
		troika.textAlign = 'center';
		troika.letterSpacing = 0;
		troika.lineHeight = ( fontSize + ( Number( ui.letterSpacing ) || 0 ) ) / fontSize;
		troika.maxWidth = 1e6;
		troika.overflowWrap = 'normal';
		troika.text = '';

	} else {

		troika.anchorX = mapAnchorX( align );
		troika.anchorY = mapAnchorY( vAlign );
		troika.textAlign = align === 'left' || align === 'right' || align === 'justify'
			? align
			: 'center';
		troika.letterSpacing = Number( ui.letterSpacing ) || 0;
		troika.lineHeight = Number( ui.lineHeight ) > 0 ? Number( ui.lineHeight ) : 1.2;
		troika.maxWidth = rect && rect.w > 0 ? rect.w : ( ui.sizeDelta && ui.sizeDelta[ 0 ] ) || 400;
		troika.overflowWrap = 'break-word';
		troika.text = ui.text != null ? String( ui.text ) : '';

	}
	troika.frustumCulled = false;

}

/**
 * Apply fccUI text fields + layout rect onto a Troika Text instance.
 * Legacy fill/shadow roles kept for callers; flower path uses applyFlowerPass.
 * @param {import('troika-three-text').Text} troika
 * @param {object} ui
 * @param {{w:number,h:number}|null} rect
 * @param {'fill'|'shadow'} role
 */
export function applyTroikaFromUI( troika, ui, rect, role = 'fill' ) {

	baseLayoutOnTroika( troika, ui, rect );
	troika.depthOffset = role === 'shadow' ? 0.1 : 0;

	if ( role === 'shadow' ) {

		const sh = ui.shadow || {};
		troika.color = colorToTroika( sh.color || '#000000' );
		troika.fillOpacity = sh.opacity != null ? Number( sh.opacity ) : 0.75;
		troika.outlineWidth = 0;
		troika.outlineOpacity = 0;
		troika.outlineBlur = Math.max( 0, Number( sh.blur ) || 0 );
		troika.outlineOffsetX = 0;
		troika.outlineOffsetY = 0;
		const ox = Number( sh.offsetX ) || 0;
		const oy = Number( sh.offsetY ) || 0;
		troika.position.set( ox, oy, - 0.01 );

	} else {

		troika.color = colorToTroika( ui.color || '#ffffff' );
		troika.fillOpacity = 1;
		troika.position.set( 0, 0, 0 );

		const ol = ui.outline || {};
		if ( ol.enabled ) {

			const px = Math.max( 0, Number( ol.width ) || 0 );
			troika.outlineWidth = px;
			troika.outlineColor = colorToTroika( ol.color || '#000000' );
			troika.outlineOpacity = ol.opacity != null ? Number( ol.opacity ) : 1;
			troika.outlineBlur = 0;
			troika.outlineOffsetX = 0;
			troika.outlineOffsetY = 0;

		} else {

			troika.outlineWidth = 0;
			troika.outlineOpacity = 0;
			troika.outlineBlur = 0;

		}

	}

}

function tuneMaterial( troika, mode ) {

	const mats = troika.material
		? ( Array.isArray( troika.material ) ? troika.material : [ troika.material ] )
		: [];
	// Keep Troika's soft SDF fringe (alphaTest=0). Overlap scars are mitigated by
	// smaller sdfMargin (see configureTextBuilder), not by hard-discarding AA.
	for ( const m of mats ) {

		if ( ! m ) continue;
		m.depthTest = mode === RENDER_MODE_CAMERA;
		m.depthWrite = false;
		m.toneMapped = false;
		m.transparent = true;
		m.alphaTest = 0;

	}

}

function makeTroika( name ) {

	const t = new Text();
	t.name = name;
	t.frustumCulled = false;
	t.castShadow = false;
	t.receiveShadow = false;
	// Match configureTextBuilder; explicit so preload / sync paths stay sharp.
	t.sdfGlyphSize = 256;
	// Troika default gpuAccelerateSDF=true is experimental; CJK stems were gappy so force JS SDF.
	t.gpuAccelerateSDF = false;
	return t;

}

function disposeFlowerChildren( group ) {

	disposeFaceMaskRT( group );

	const toRemove = [];
	for ( let i = 0; i < group.children.length; i ++ ) {

		const c = group.children[ i ];
		if ( ! c || ! c.name ) continue;
		if ( c.name === FCC_TEXT_MESH || c.name === FCC_TEXT_SHADOW
			|| c.name.indexOf( FCC_FLOWER_PREFIX ) === 0 ) {

			toRemove.push( c );

		}

	}

	for ( const child of toRemove ) {

		group.remove( child );
		try {

			if ( typeof child.dispose === 'function' ) child.dispose();

		} catch ( e ) { /* ignore */ }

	}

}

/**
 * Face material when Troika returns [outline, face] multi-material.
 */
function resolveTroikaFaceMaterial( troika ) {

	const m = troika.material;
	if ( Array.isArray( m ) ) return m.length ? m[ m.length - 1 ] : null;
	return m || null;

}

/**
 * Leave gradient mode (or recover from a broken double-wrap) so solid/texture stay visible.
 */
function clearDerivedFillMaterial( troika, mode ) {

	// Unwrap gradient/texture derived materials so solid stays visible.
	// Do NOT wipe solely for fccInnerMask — that wrap is re-applied after sync; wiping
	// would replace Troika text materials with MeshBasic and break the next mask pass.
	const face = resolveTroikaFaceMaterial( troika );
	const hadGrad = !!( face && face.userData && ( face.userData.fccGradientMat || face.userData.fccTextureMat || face.userData.fccSolidExpandMat ) );
	const had = !!( troika.userData && ( troika.userData.fccHadGradient || troika.userData.fccHadTexture || troika.userData.fccHadSolidExpand ) );
	const base = troika._baseMaterial;
	const baseIsDerived = !!( base && base.userData && ( base.userData.fccGradientMat || base.userData.fccTextureMat || base.userData.fccSolidExpandMat ) );
	if ( hadGrad || had || baseIsDerived ) {

		troika.material = new THREE.MeshBasicMaterial( {
			color: 0xffffff,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		} );
		if ( troika.userData ) {
			troika.userData.fccHadGradient = false;
			troika.userData.fccHadTexture = false;
			troika.userData.fccHadSolidExpand = false;
			troika.userData.fccHadInnerMask = false;
			troika.userData.fccHollowFill = false;
			delete troika.userData.fccInnerShadow;
		}

	}

	tuneMaterial( troika, mode );

}

/** @deprecated alias */
function clearGradientMaterial( troika, mode ) {

	clearDerivedFillMaterial( troika, mode );

}

const _fccTexLoader = new THREE.TextureLoader();
const _fccTexCache = new Map(); // path -> THREE.Texture

/** Project-relative flower paths (bound folder), not editor/CDN URLs. */
function isProjectRelativeFlowerPath( path ) {

	if ( ! path || typeof path !== 'string' ) return false;
	const p = path.replace( /\\/g, '/' );
	if ( /^(?:https?:|blob:|data:|rt:|file:)/i.test( p ) ) return false;
	if ( p.startsWith( '/' ) ) return false;
	return p.startsWith( 'assets/' );

}

function flowerTexMime( name ) {

	const lower = String( name || '' ).toLowerCase();
	if ( lower.endsWith( '.png' ) ) return 'image/png';
	if ( lower.endsWith( '.jpg' ) || lower.endsWith( '.jpeg' ) ) return 'image/jpeg';
	if ( lower.endsWith( '.webp' ) ) return 'image/webp';
	if ( lower.endsWith( '.gif' ) ) return 'image/gif';
	return 'image/png';

}

function cacheFlowerTexture( path, tex, bytesMeta ) {

	tex.colorSpace = THREE.SRGBColorSpace;
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.needsUpdate = true;
	_fccTexCache.set( path, tex );
	const ed = typeof window !== 'undefined' ? window.editor : null;
	if ( ed && bytesMeta && bytesMeta.buffer ) {

		if ( ! ed._fccFlowerTexBytes ) ed._fccFlowerTexBytes = new Map();
		if ( ! ed._fccFlowerTexBytes.has( path ) ) {

			ed._fccFlowerTexBytes.set( path, bytesMeta );

		}

	}

}

function loadFlowerTextureViaHttp( path, onReady ) {

	_fccTexLoader.load(
		path,
		( tex ) => {

			cacheFlowerTexture( path, tex, null );
			onReady( tex );

		},
		undefined,
		( err ) => {

			console.warn( '[FreeFilmCut] flower texture load failed', path, err );
			onReady( null );

		},
	);

}

/**
 * Read `assets/...` from the bound project folder into a THREE.Texture.
 * Falls back to HTTP (editor static `assets/flower/7645` etc.) when missing.
 */
function loadFlowerTextureFromProjectOrHttp( path, onReady ) {

	const ed = typeof window !== 'undefined' ? window.editor : null;
	const pf = ed && ed.projectFolder;
	const canRead = !!(
		pf && typeof pf.hasFolder === 'function' && pf.hasFolder()
		&& typeof pf.readBinaryFile === 'function'
	);

	if ( ! canRead || ! isProjectRelativeFlowerPath( path ) ) {

		loadFlowerTextureViaHttp( path, onReady );
		return;

	}

	pf.readBinaryFile( path ).then( ( file ) => {

		if ( ! file || ! file.buffer || file.buffer.byteLength < 8 ) {

			loadFlowerTextureViaHttp( path, onReady );
			return;

		}

		const mime = flowerTexMime( file.name || path );
		const blob = new Blob( [ file.buffer ], { type: mime } );
		const url = URL.createObjectURL( blob );
		_fccTexLoader.load(
			url,
			( tex ) => {

				cacheFlowerTexture( path, tex, {
					name: file.name || path.split( '/' ).pop(),
					buffer: file.buffer,
					type: mime,
				} );
				URL.revokeObjectURL( url );
				onReady( tex );

			},
			undefined,
			( err ) => {

				URL.revokeObjectURL( url );
				console.warn( '[FreeFilmCut] flower texture blob decode failed', path, err );
				loadFlowerTextureViaHttp( path, onReady );

			},
		);

	} ).catch( ( e ) => {

		console.warn( '[FreeFilmCut] flower texture project read failed', path, e );
		loadFlowerTextureViaHttp( path, onReady );

	} );

}

/** Coalesce Troika/texture async completions into one viewport redraw. */
let _flowerRefreshRaf = 0;
function requestFlowerViewportRefresh() {

	if ( _flowerRefreshRaf ) return;
	_flowerRefreshRaf = ( typeof requestAnimationFrame === 'function'
		? requestAnimationFrame
		: ( fn ) => setTimeout( fn, 16 ) )( () => {

		_flowerRefreshRaf = 0;
		try {

			const ed = typeof window !== 'undefined' ? window.editor : null;
			// Light redraw only. Never sceneGraphChanged (rebuilds Outliner / races selection).
			if ( ed && ed.signals && ed.signals.windowResize ) {

				ed.signals.windowResize.dispatch();

			}

		} catch ( e ) { /* ignore */ }

	} );

}
function isFlowerRtPath( path ) {

	return typeof path === 'string' && path.startsWith( 'rt:' );

}

function resolveFlowerRtTexture( path ) {

	if ( ! isFlowerRtPath( path ) ) return null;
	const uuid = path.slice( 3 );
	if ( ! uuid ) return null;
	const ed = typeof window !== 'undefined' ? window.editor : null;
	if ( ! ed ) return null;
	return textureForRenderTextureUuid( ed, uuid );

}

function stampFlowerTexRtSlot( material, path ) {

	if ( ! material ) return;
	material.userData = material.userData || {};
	if ( isFlowerRtPath( path ) ) {

		material.userData.fccRtSlots = [ { key: 'uFccTex', uuid: path.slice( 3 ) } ];

	} else if ( material.userData.fccRtSlots ) {

		delete material.userData.fccRtSlots;

	}

}

function loadFlowerTextureFromBytesMeta( pathKey, bytesMeta, onReady ) {

	if ( ! bytesMeta || ! bytesMeta.buffer ) {

		onReady( null );
		return;

	}

	const mime = bytesMeta.type || flowerTexMime( bytesMeta.name || pathKey );
	const blob = new Blob( [ bytesMeta.buffer ], { type: mime } );
	const url = URL.createObjectURL( blob );
	_fccTexLoader.load(
		url,
		( tex ) => {

			cacheFlowerTexture( pathKey, tex, bytesMeta );
			URL.revokeObjectURL( url );
			onReady( tex );

		},
		undefined,
		( err ) => {

			URL.revokeObjectURL( url );
			console.warn( '[FreeFilmCut] flower texture bytes decode failed', pathKey, err );
			onReady( null );

		},
	);

}

function loadFlowerTexture( path, onReady ) {

	if ( ! path ) {
		onReady( null );
		return;
	}
	// Live MediaFrame RT — always resolve (do not TextureLoader / static-cache).
	if ( isFlowerRtPath( path ) ) {
		const live = resolveFlowerRtTexture( path );
		// RT wrap comes from RenderTexture.wrapMode (ensureRenderTarget); do not overwrite.
		onReady( live || null );
		return;
	}
	if ( _fccTexCache.has( path ) ) {
		onReady( _fccTexCache.get( path ) );
		return;
	}
	// Session blob: must never be the durable flowerStyle path. If an old style
	// still points at a blob, prefer the bytes map (same key) before HTTP.
	if ( String( path ).startsWith( 'blob:' ) ) {

		const ed = typeof window !== 'undefined' ? window.editor : null;
		const entry = ed && ed._fccFlowerTexBytes && ed._fccFlowerTexBytes.get( path );
		if ( entry && entry.buffer ) {

			loadFlowerTextureFromBytesMeta( path, entry, onReady );
			return;

		}

		console.warn( '[FreeFilmCut] flower texture blob path is dead (use assets/flower/… relative path)', path );
		onReady( null );
		return;

	}
	// Project-relative assets/… → File System Access; else HTTP (editor static / CDN).
	loadFlowerTextureFromProjectOrHttp( path, onReady );

}

/**
 * Write a picked flower texture into the bound project as
 * `assets/flower/<packId>/<file>` and return that relative path.
 * flowerStyle must store this path — never a session blob: URL.
 */
export async function persistFlowerTextureToProject( editor, opts ) {

	const buffer = opts && opts.buffer;
	const name = String( ( opts && opts.name ) || 'texture.png' ).replace( /[<>:"/\\|?*]/g, '_' );
	const type = ( opts && opts.type ) || flowerTexMime( name );
	if ( ! editor || ! buffer ) return null;

	const pf = editor.projectFolder;
	if ( ! pf || typeof pf.hasFolder !== 'function' || ! pf.hasFolder() || typeof pf.saveBlob !== 'function' ) {

		return null;

	}

	let packId = String( ( opts && opts.packId ) || '' ).trim();
	if ( ! packId && opts && opts.style ) {

		const paths = collectFlowerTexturePaths( opts.style );
		for ( let i = 0; i < paths.length; i ++ ) {

			const m = String( paths[ i ] ).replace( /\\/g, '/' ).match( /assets\/flower\/([^/]+)\//i );
			if ( m ) {

				packId = m[ 1 ];
				break;

			}

		}

	}

	if ( ! packId ) {

		packId = String( ( pf.getName && pf.getName() ) || 'custom' ).replace( /[^\w.\-]+/g, '_' ) || 'custom';

	}

	const subdir = 'assets/flower/' + packId;
	const ok = await pf.saveBlob( subdir, name, new Blob( [ buffer ], { type: type } ) );
	if ( ! ok ) return null;
	const rel = subdir + '/' + name;
	if ( ! editor._fccFlowerTexBytes ) editor._fccFlowerTexBytes = new Map();
	editor._fccFlowerTexBytes.set( rel, { name: name, buffer: buffer, type: type } );
	return rel;

}

/**
 * Map fileName → assets/flower/<dir>/<file> for healing dead blob: paths.
 */
async function buildFlowerAssetPathIndex( editor ) {

	const out = new Map();
	const pf = editor && editor.projectFolder;
	if ( ! pf || typeof pf.listAssetDirs !== 'function' || typeof pf.listAssetFiles !== 'function' ) {

		return out;

	}

	try {

		const dirs = await pf.listAssetDirs( 'assets/flower' );
		for ( let i = 0; i < dirs.length; i ++ ) {

			const dir = dirs[ i ];
			const files = await pf.listAssetFiles( 'assets/flower/' + dir );
			for ( let j = 0; j < files.length; j ++ ) {

				const file = files[ j ];
				const rel = 'assets/flower/' + dir + '/' + file;
				out.set( file, rel );
				const stem = file.replace( /\.[^.]+$/, '' );
				if ( stem && ! out.has( stem ) ) out.set( stem, rel );

			}

		}

	} catch ( e ) {

		/* ignore */

	}

	return out;

}

function rewriteTextureContentPath( content, pathIndex ) {

	if ( ! content || typeof content !== 'object' ) return false;
	const c = content;
	const rt = c.renderType || c.render_type;
	if ( rt !== 'texture' || ! c.texture || typeof c.texture !== 'object' ) return false;
	const path = String( c.texture.path || '' );
	if ( ! path.startsWith( 'blob:' ) && ! path.startsWith( 'data:' ) ) return false;
	const fileName = String( c.texture.fileName || c.texture.name || '' ).trim();
	const leaf = fileName.split( '/' ).pop() || '';
	const stem = leaf.replace( /\.[^.]+$/, '' );
	const hit = ( leaf && pathIndex.get( leaf ) ) || ( stem && pathIndex.get( stem ) ) || '';
	if ( hit ) {

		c.texture.path = hit;
		if ( ! c.texture.fileName ) c.texture.fileName = leaf || hit.split( '/' ).pop();
		return true;

	}

	// Unrecoverable session URL — clear so reopen does not spam ERR_FILE_NOT_FOUND.
	c.texture.path = '';
	return true;

}

function walkFlowerStyleTextureRewrite( style, pathIndex ) {

	if ( ! style || typeof style !== 'object' ) return 0;
	let n = 0;
	const touch = ( content ) => {

		if ( rewriteTextureContentPath( content, pathIndex ) ) n ++;

	};
	const walkLayer = ( layer ) => {

		if ( ! layer || typeof layer !== 'object' ) return;
		if ( layer.content ) touch( layer.content );
		if ( Array.isArray( layer.strokes ) ) {

			for ( let i = 0; i < layer.strokes.length; i ++ ) {

				if ( layer.strokes[ i ] && layer.strokes[ i ].content ) touch( layer.strokes[ i ].content );

			}

		}

	};
	if ( style.fill && style.fill.content ) touch( style.fill.content );
	( style.strokes || [] ).forEach( walkLayer );
	( style.shadows || [] ).forEach( walkLayer );
	( style.innerShadows || [] ).forEach( walkLayer );
	( style.stack || [] ).forEach( ( e ) => {

		if ( ! e || e.kind === 'face' ) return;
		walkLayer( e );

	} );
	return n;

}

/**
 * Replace dead blob:/data: flowerStyle.texture.path with assets/flower/… when
 * fileName matches a file in the bound project. Clears unrecoverable blobs.
 */
export async function healFlowerTextureBlobPaths( editor, root = null ) {

	const scene = root || ( editor && editor.scene );
	if ( ! editor || ! scene ) return 0;
	const pathIndex = await buildFlowerAssetPathIndex( editor );
	let healed = 0;
	scene.traverse( ( o ) => {

		if ( ! isUIText( o ) ) return;
		const ui = getFccUI( o );
		if ( ! ui || ! ui.flowerStyle ) return;
		healed += walkFlowerStyleTextureRewrite( ui.flowerStyle, pathIndex );

	} );
	return healed;

}

/**
 * Clone sceneJSON userData flowerStyle paths: strip session blob:/data: before save.
 * Prefers assets/flower remap via fileName when editor is provided.
 */
export function sanitizeFlowerTexturesInSceneJSON( sceneJSON, editor = null ) {

	if ( ! sceneJSON || ! sceneJSON.object ) return sceneJSON;

	const pathIndex = new Map();
	if ( editor && editor._fccFlowerTexBytes ) {

		for ( const [ key, entry ] of editor._fccFlowerTexBytes ) {

			if ( ! key || String( key ).startsWith( 'blob:' ) ) continue;
			if ( ! isProjectRelativeFlowerPath( key ) ) continue;
			const leaf = key.split( '/' ).pop() || '';
			if ( leaf ) pathIndex.set( leaf, key );
			if ( entry && entry.name ) pathIndex.set( String( entry.name ), key );

		}

	}

	( function walk( node ) {

		if ( ! node || typeof node !== 'object' ) return;
		const ud = node.userData;
		const ui = ud && ud.fccUI;
		if ( ui && ui.type === 'text' && ui.flowerStyle ) {

			let cloned;
			try {

				cloned = JSON.parse( JSON.stringify( ud ) );

			} catch ( e ) {

				cloned = { ...ud, fccUI: { ...ui, flowerStyle: ui.flowerStyle } };

			}

			node.userData = cloned;
			walkFlowerStyleTextureRewrite( cloned.fccUI.flowerStyle, pathIndex );

		}

		if ( Array.isArray( node.children ) ) {

			for ( let i = 0; i < node.children.length; i ++ ) walk( node.children[ i ] );

		}

	} )( sceneJSON.object );

	return sceneJSON;

}

/**
 * After fromJSON / open project: preload flowerStyle texture paths from the bound
 * project folder into `_fccTexCache`, then rebuild Troika flower passes.
 * Mirrors restoreUITextFontsFromProject — TextureLoader cannot see FS Access files.
 *
 * @param {object} editor
 * @param {THREE.Object3D} [root]
 * @returns {Promise<{ restored: number, missing: number, skipped: number }>}
 */
export async function restoreFlowerTexturesFromProject( editor, root = null ) {

	const result = { restored: 0, missing: 0, skipped: 0 };
	const scene = root || ( editor && editor.scene );
	if ( ! editor || ! scene ) return result;

	const pf = editor.projectFolder;
	const canRead = !!(
		pf && typeof pf.hasFolder === 'function' && pf.hasFolder()
		&& typeof pf.readBinaryFile === 'function'
	);
	if ( ! canRead ) return result;

	if ( ! editor._fccFlowerTexBytes ) editor._fccFlowerTexBytes = new Map();

	// Heal legacy flowerStyle.texture.path = blob:… → assets/flower/… before cache.
	try {

		const healed = await healFlowerTextureBlobPaths( editor, scene );
		if ( healed > 0 ) {

			console.info( '[FreeFilmCut] healed flower texture blob paths', healed );

		}

	} catch ( e ) {

		console.warn( '[FreeFilmCut] healFlowerTextureBlobPaths failed', e );

	}

	const pathSet = new Set();
	const texts = [];
	scene.traverse( ( o ) => {

		if ( ! isUIText( o ) ) return;
		texts.push( o );
		const ui = getFccUI( o );
		if ( ! ui || ! ui.flowerStyle ) return;
		const paths = collectFlowerTexturePaths( ui.flowerStyle );
		for ( let i = 0; i < paths.length; i ++ ) {

			const p = paths[ i ];
			if ( isProjectRelativeFlowerPath( p ) ) pathSet.add( p );

		}

	} );

	for ( const path of pathSet ) {

		if ( _fccTexCache.has( path ) ) {

			result.skipped ++;
			continue;

		}

		try {

			const file = await pf.readBinaryFile( path );
			if ( ! file || ! file.buffer || file.buffer.byteLength < 8 ) {

				result.missing ++;
				continue;

			}

			const mime = flowerTexMime( file.name || path );
			const blob = new Blob( [ file.buffer ], { type: mime } );
			const url = URL.createObjectURL( blob );
			const tex = await new Promise( ( resolve ) => {

				_fccTexLoader.load(
					url,
					( t ) => resolve( t ),
					undefined,
					() => resolve( null ),
				);

			} );
			URL.revokeObjectURL( url );
			if ( ! tex ) {

				result.missing ++;
				continue;

			}

			cacheFlowerTexture( path, tex, {
				name: file.name || path.split( '/' ).pop(),
				buffer: file.buffer,
				type: mime,
			} );
			result.restored ++;

		} catch ( e ) {

			console.warn( '[FreeFilmCut] restore flower texture failed', path, e );
			result.missing ++;

		}

	}

	if ( result.restored ) {

		for ( const group of texts ) {

			const ui = getFccUI( group );
			if ( ! ui || ! ui.flowerStyle ) continue;
			if ( group.userData ) delete group.userData.__fccTextSig;
			const w = ( ui.sizeDelta && ui.sizeDelta[ 0 ] ) || 400;
			const h = ( ui.sizeDelta && ui.sizeDelta[ 1 ] ) || 100;
			syncUITextContent( group, { x: 0, y: 0, w, h } );

		}

		console.info( '[FreeFilmCut] restoreFlowerTexturesFromProject', result );
		requestFlowerViewportRefresh();

	}

	return result;

}


/**
 * Outer-stroke rewrite (fcc-ui-108): do NOT use Troika outlineWidth dual-pass.
 *
 * Single face material:
 *   uFccStrokeExpand — inflate glyph quads (vertex) + SDF edge (fragment)
 *   uFccContentExpand — plane UV over the expanded AABB (same value for outer stroke)
 * Gradient/texture sample the whole underlay; flower face covers the center.
 */
const __fccTroikaHookWarned = Object.create( null );
function warnTroikaHookOnce( key ) {

	if ( __fccTroikaHookWarned[ key ] ) return;
	__fccTroikaHookWarned[ key ] = true;
	console.warn( '[FreeFilmCut] Troika ' + key + ' hook missed (once)' );

}

/**
 * Pad outline quads by blur radius (falloff ends at width+blur).
 * Width dilate is uFccStrokeExpand; blur is uTroikaBlurRadius.
 */
const FCC_SHADOW_BLUR_BOUNDS_SCALE = 1.0;

function hookFccStrokeExpandVertex( vertexShader ) {

	const re = /vec4\s+outlineBounds\s*=\s*vec4\(\s*bounds\.xy\s*-\s*uTroikaEdgeOffset\s*-\s*uTroikaBlurRadius\s*,\s*bounds\.zw\s*\+\s*uTroikaEdgeOffset\s*\+\s*uTroikaBlurRadius\s*\)\s*;/;
	if ( re.test( vertexShader ) ) {

		return vertexShader.replace( re, `vec4 outlineBounds = vec4(
  bounds.xy - uTroikaEdgeOffset - uTroikaBlurRadius * ${ FCC_SHADOW_BLUR_BOUNDS_SCALE.toFixed( 1 ) } - uFccStrokeExpand,
  bounds.zw + uTroikaEdgeOffset + uTroikaBlurRadius * ${ FCC_SHADOW_BLUR_BOUNDS_SCALE.toFixed( 1 ) } + uFccStrokeExpand
);` );

	}
	warnTroikaHookOnce( 'outlineBounds' );
	return vertexShader;

}

function hookFccStrokeExpandFragment( fragmentShader ) {

	const re = /troikaGetEdgeAlpha\(\s*fragDistance\s*,\s*uTroikaEdgeOffset\s*,/;
	if ( re.test( fragmentShader ) ) {

		return fragmentShader.replace( re,
			'troikaGetEdgeAlpha(fragDistance, uTroikaEdgeOffset + uFccStrokeExpand,' );

	}
	warnTroikaHookOnce( 'edgeAlpha' );
	return fragmentShader;

}

/**
 * Shadow soft edge: opaque through width (uFccStrokeExpand), then 1→0 over
 * diffuse (uTroikaBlurRadius). Troika's default centers smoothstep on the edge
 * (half the fade eats into the solid core) — replace so alpha=1 ends at width.
 */
function hookFccGaussianBlurEdgeAlpha( fragmentShader ) {

	const re = /float\s+edgeAlpha\s*=\s*uTroikaSDFDebug\s*\?\s*troikaGlyphUvToSdfValue\(\s*vTroikaGlyphUV\s*\)\s*:\s*troikaGetEdgeAlpha\(\s*fragDistance\s*,\s*uTroikaEdgeOffset(?:\s*\+\s*uFccStrokeExpand)?\s*,\s*max\(\s*aaDist\s*,\s*uTroikaBlurRadius\s*\)\s*\)\s*;/;
	if ( ! re.test( fragmentShader ) ) {

		warnTroikaHookOnce( 'gaussianBlurEdge' );
		return fragmentShader;

	}
	return fragmentShader.replace( re, `float edgeAlpha = uTroikaSDFDebug ? troikaGlyphUvToSdfValue(vTroikaGlyphUV) : (
  uTroikaBlurRadius > 1e-5
    ? (1.0 - smoothstep(0.0, uTroikaBlurRadius, max(0.0, fragDistance - (uTroikaEdgeOffset + uFccStrokeExpand))))
    : troikaGetEdgeAlpha(fragDistance, uTroikaEdgeOffset + uFccStrokeExpand, aaDist)
);` );

}

/** Plane UV: whole-text = totalBounds±expand; per-char = glyphBounds±expand. Mix via uFccUvPerChar (1=per-char). */
function hookFccLayerPlaneUv( vertexShader ) {

	const injectPos = `
{
  vec4 fccTotal = uTroikaTotalBounds;
  fccTotal.xy -= uFccContentExpand;
  fccTotal.zw += uFccContentExpand;
  vec2 spanTotal = max( fccTotal.zw - fccTotal.xy, vec2( 1e-5 ) );
  vec2 uvWhole = ( position.xy - fccTotal.xy ) / spanTotal;
  vec4 fccB = aTroikaGlyphBounds;
  fccB.xz += uTroikaPositionOffset.x;
  fccB.yw -= uTroikaPositionOffset.y;
  fccB.xy -= uFccContentExpand;
  fccB.zw += uFccContentExpand;
  vec2 spanChar = max( fccB.zw - fccB.xy, vec2( 1e-5 ) );
  vec2 uvChar = ( position.xy - fccB.xy ) / spanChar;
  vFccGradUv = mix( uvWhole, uvChar, uFccUvPerChar );
  vFccInstanceId = float(gl_InstanceID) + uFccCharIndex;
}
`;

	const re = /uv\s*=\s*\(\s*position\.xy\s*-\s*uTroikaTotalBounds\.xy\s*\)\s*\/\s*\(\s*uTroikaTotalBounds\.zw\s*-\s*uTroikaTotalBounds\.xy\s*\)\s*;/;
	if ( re.test( vertexShader ) ) {

		return vertexShader.replace( re, ( m ) => m + injectPos );

	}
	const re2 = /troika_uv_(\d+)\s*=\s*\(\s*troika_position_\1\.xy\s*-\s*uTroikaTotalBounds\.xy\s*\)\s*\/\s*\(\s*uTroikaTotalBounds\.zw\s*-\s*uTroikaTotalBounds\.xy\s*\)\s*;/;
	if ( re2.test( vertexShader ) ) {

		return vertexShader.replace( re2, ( m, id ) => m + `
{
  vec4 fccTotal = uTroikaTotalBounds;
  fccTotal.xy -= uFccContentExpand;
  fccTotal.zw += uFccContentExpand;
  vec2 spanTotal = max( fccTotal.zw - fccTotal.xy, vec2( 1e-5 ) );
  vec2 uvWhole = ( troika_position_${ id }.xy - fccTotal.xy ) / spanTotal;
  vec4 fccB = aTroikaGlyphBounds;
  fccB.xz += uTroikaPositionOffset.x;
  fccB.yw -= uTroikaPositionOffset.y;
  fccB.xy -= uFccContentExpand;
  fccB.zw += uFccContentExpand;
  vec2 spanChar = max( fccB.zw - fccB.xy, vec2( 1e-5 ) );
  vec2 uvChar = ( troika_position_${ id }.xy - fccB.xy ) / spanChar;
  vFccGradUv = mix( uvWhole, uvChar, uFccUvPerChar );
  vFccInstanceId = float(gl_InstanceID) + uFccCharIndex;
}
` );

	}
	const reGlyph = /vTroikaGlyphUV\s*=\s*clippedXY\.xy\s*;/;
	if ( reGlyph.test( vertexShader ) ) {

		return vertexShader.replace( reGlyph, ( m ) => m + `
{
  vec4 fccB = aTroikaGlyphBounds;
  fccB.xz += uTroikaPositionOffset.x;
  fccB.yw -= uTroikaPositionOffset.y;
  vec2 fccLocal = mix( fccB.xy, fccB.zw, clippedXY );
  vec4 fccTotal = uTroikaTotalBounds;
  fccTotal.xy -= uFccContentExpand;
  fccTotal.zw += uFccContentExpand;
  vec2 spanTotal = max( fccTotal.zw - fccTotal.xy, vec2( 1e-5 ) );
  vec2 uvWhole = ( fccLocal - fccTotal.xy ) / spanTotal;
  vec4 fccChar = fccB;
  fccChar.xy -= uFccContentExpand;
  fccChar.zw += uFccContentExpand;
  vec2 spanChar = max( fccChar.zw - fccChar.xy, vec2( 1e-5 ) );
  vec2 uvChar = ( fccLocal - fccChar.xy ) / spanChar;
  vFccGradUv = mix( uvWhole, uvChar, uFccUvPerChar );
  vFccInstanceId = float(gl_InstanceID) + uFccCharIndex;
}
` );

	}
	warnTroikaHookOnce( 'layerPlaneUv' );
	return vertexShader;

}


/**
 * Paint plane content into Troika fillRGBA (outline + face share Troika's transform).
 *
 * Inner stroke (strokeWidth>0 + fillOpacity=0): Troika then does
 *   if (fillRGBA.a==0) fillRGBA.rgb = strokeRGBA.rgb;
 * which would wipe gradient/texture and force solid strokeColor. Rewrite that
 * to copy painted rgb into strokeRGBA instead so the rim keeps plane content.
 */
function hookFccContentIntoTroikaFillRGBA( fragmentShader, contentGLSL ) {

	const re = /vec4\s+fillRGBA\s*=\s*gl_FragColor\s*;\s*fillRGBA\.a\s*\*=\s*uTroikaFillOpacity\s*;/;
	if ( ! re.test( fragmentShader ) ) {

		warnTroikaHookOnce( 'fillRGBA' );
		return fragmentShader;

	}

	let out = fragmentShader.replace( re,
		'vec4 fillRGBA = gl_FragColor;\nfillRGBA.a *= uTroikaFillOpacity;\n' + contentGLSL );

	const reWipe = /if\s*\(\s*fillRGBA\.a\s*==\s*0\.0\s*\)\s*fillRGBA\.rgb\s*=\s*strokeRGBA\.rgb\s*;/;
	if ( reWipe.test( out ) ) {

		out = out.replace( reWipe,
			'if (fillRGBA.a == 0.0) strokeRGBA.rgb = fillRGBA.rgb;' );

	} else {

		warnTroikaHookOnce( 'fillRGBAWipe' );

	}

	return out;

}

/** Outer/inner stroke with gradient|texture: keep face hollow (ring only). */
function setTroikaFillOpacity( troika, opacity ) {

	if ( troika.userData && troika.userData.fccHollowFill ) {

		troika.fillOpacity = 0;
		return;

	}

	troika.fillOpacity = Number.isFinite( opacity ) ? opacity : 1;

}

function markTroikaHollowFill( troika, hollow ) {

	troika.userData = troika.userData || {};
	troika.userData.fccHollowFill = !! hollow;
	if ( hollow ) troika.fillOpacity = 0;

}

/**
 * Troika builds outline as Object.create(face). Drop stale outline so the next
 * material get() recreates it from the current gradient/texture derived face.
 */
function rebakeTroikaOutlineFromFace( troika ) {

	const face = resolveTroikaFaceMaterial( troika );
	if ( face && face._outlineMtl ) delete face._outlineMtl;
	// Touch getter so [outline, face] rebuilds from derived face when hasOutline().
	void troika.material;

}

const FCC_GLSL_PLANE_GRAD = `
#if !defined(IS_DEPTH_MATERIAL) && !defined(IS_DISTANCE_MATERIAL)
if (uFccGUse > 0.5) {
  float rad = radians(uFccGAngle);
  vec2 dir = vec2(cos(rad), sin(rad));
  float t = dot(vFccGradUv - vec2(0.5), dir) + 0.5;
  t = (t - uFccGStop0) / max(uFccGStop1 - uFccGStop0, 1e-5);
  t = clamp(t, 0.0, 1.0);
  fillRGBA.rgb = mix(uFccGA, uFccGB, t);
}
#endif
`;

/** CapCut texture.range: horizontal strips; glyph i -> strip (gl_InstanceID+uFccCharIndex)%range. */
const FCC_GLSL_PLANE_TEX = `
#if !defined(IS_DEPTH_MATERIAL) && !defined(IS_DISTANCE_MATERIAL)
if (uFccTexUse > 0.5) {
  float rad = radians(uFccTexAngle);
  vec2 uv = vFccGradUv - vec2(0.5);
  float cs = cos(rad); float sn = sin(rad);
  uv = mat2(cs, -sn, sn, cs) * uv;
  uv = uv / max(uFccTexScale, 1e-5) + vec2(0.5);
  float n = max(uFccTexRange, 1.0);
  if (n > 1.5) {
    // Integer-style mod: GPU mod(k*n, n) can return n (not 0); with ClampToEdge RT
    // that sticks the next glyph on the last strip. File textures used RepeatWrapping
    // so the same bad UV wrapped back to strip 0 and hid the bug.
    float slot = vFccInstanceId - n * floor(vFccInstanceId / n + 1e-6);
    if (slot >= n - 1e-4) slot = 0.0;
    slot = floor(slot + 1e-4);
    float uLocal = clamp(uv.x, 0.0, 1.0);
    float eps = 5e-4;
    uv.x = (slot + mix(eps, 1.0 - eps, uLocal)) / n;
  }
  vec4 tc = texture2D(uFccTex, uv);
  fillRGBA.rgb = tc.rgb;
  fillRGBA.a *= tc.a;
}
#endif
`;

/**
 * Derived material: plane UV + optional fillRGBA paint + SDF/geometry stroke expand.
 */
function createFccPlaneContentMaterial( baseMat, opts ) {

	const contentGLSL = opts.contentGLSL || '';
	const uniforms = Object.assign( {
		uFccContentExpand: { value: 0 },
		uFccStrokeExpand: { value: 0 },
		uFccUvPerChar: { value: 1 },
		uFccCharIndex: { value: 0 },
	}, opts.uniforms || {} );
	const fragDefs = `
varying vec2 vFccGradUv;
varying float vFccInstanceId;
uniform float uFccContentExpand;
uniform float uFccStrokeExpand;
uniform float uFccUvPerChar;
` + ( opts.fragmentDefs || '' );
	// fragmentDefs inject before void main(), which sits AFTER Troika's wrapped
	// troikaOrigMain. Rewriter hooks uFcc* into that earlier body → use-before-declare
	// (breaks when char-anim builds per-glyph flower stacks). Prepend at file top;
	// leave fragmentDefs empty so createDerivedMaterial does not redefine them.
	return createDerivedMaterial( baseMat, {
		chained: true,
		uniforms,
		fragmentDefs: '',
		fragmentColorTransform: opts.fragmentColorTransform || '',
		customRewriter( { vertexShader, fragmentShader } ) {

			if ( vertexShader.indexOf( 'varying vec2 vFccGradUv' ) < 0 ) {

				vertexShader = 'varying vec2 vFccGradUv;\n' + vertexShader;

			}
			if ( vertexShader.indexOf( 'uniform float uFccContentExpand' ) < 0 ) {

				vertexShader = 'uniform float uFccContentExpand;\n' + vertexShader;

			}
			if ( vertexShader.indexOf( 'uniform float uFccStrokeExpand' ) < 0 ) {

				vertexShader = 'uniform float uFccStrokeExpand;\n' + vertexShader;

			}
			if ( vertexShader.indexOf( 'uniform float uFccUvPerChar' ) < 0 ) {

				vertexShader = 'uniform float uFccUvPerChar;\n' + vertexShader;

			}
			if ( vertexShader.indexOf( 'varying float vFccInstanceId' ) < 0 ) {

				vertexShader = 'varying float vFccInstanceId;\n' + vertexShader;

			}
			if ( vertexShader.indexOf( 'uniform float uFccCharIndex' ) < 0 ) {

				vertexShader = 'uniform float uFccCharIndex;\n' + vertexShader;

			}
			if ( fragmentShader.indexOf( 'uniform float uFccStrokeExpand' ) < 0 ) {

				fragmentShader = fragDefs + fragmentShader;

			}
			vertexShader = hookFccStrokeExpandVertex( vertexShader );
			vertexShader = hookFccLayerPlaneUv( vertexShader );
			fragmentShader = hookFccStrokeExpandFragment( fragmentShader );
			fragmentShader = hookFccGaussianBlurEdgeAlpha( fragmentShader );
			if ( contentGLSL ) {

				fragmentShader = hookFccContentIntoTroikaFillRGBA( fragmentShader, contentGLSL );

			}
			return { vertexShader, fragmentShader };

		},
	} );

}

/** Solid outer stroke: inflate glyph via uFccStrokeExpand (no Troika outlineWidth). */
function applySolidExpandMaterial( troika, colorHex, opacity, mode, expand ) {

	const expandVal = Math.max( 0, Number( expand ) || 0 );
	troika.color = colorToTroika( colorHex || '#ffffff' );
	setTroikaFillOpacity( troika, opacity > 0 ? opacity : 1 );
	troika.userData = troika.userData || {};
	troika.userData.fccHadSolidExpand = true;
	troika.userData.fccHadGradient = false;
	troika.userData.fccHadTexture = false;
	troika.userData.fccContentExpand = expandVal;

	let baseMat = resolveTroikaFaceMaterial( troika );
	if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {

		troika.material = new THREE.MeshBasicMaterial( {
			color: 0xffffff,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		} );
		baseMat = resolveTroikaFaceMaterial( troika );

	}
	if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {

		tuneMaterial( troika, mode );
		return;

	}

	if ( baseMat.userData && ( baseMat.userData.fccGradientMat || baseMat.userData.fccTextureMat ) ) {

		troika.material = new THREE.MeshBasicMaterial( {
			color: 0xffffff,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		} );
		baseMat = resolveTroikaFaceMaterial( troika );
		if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {

			tuneMaterial( troika, mode );
			return;

		}

	}

	if ( baseMat.userData && baseMat.userData.fccSolidExpandMat && baseMat.userData.fccSolidExpandUniforms ) {

		const u = baseMat.userData.fccSolidExpandUniforms;
		if ( u.uFccStrokeExpand && u.uFccContentExpand ) {

			u.uFccStrokeExpand.value = expandVal;
			u.uFccContentExpand.value = expandVal;
			setTroikaFillOpacity( troika, opacity > 0 ? opacity : 1 );
			tuneMaterial( troika, mode );
			return;

		}

	}

	const uniforms = {
		uFccContentExpand: { value: expandVal },
		uFccStrokeExpand: { value: expandVal },
	};
	let derived;
	try {

		derived = createFccPlaneContentMaterial( baseMat, { uniforms } );

	} catch ( e ) {

		console.warn( '[FreeFilmCut] solid expand material failed', e );
		clearDerivedFillMaterial( troika, mode );
		troika.color = colorToTroika( colorHex || '#ffffff' );
		return;

	}
	derived.userData = derived.userData || {};
	derived.userData.fccSolidExpandMat = true;
	derived.userData.fccSolidExpandUniforms = uniforms;
	derived.transparent = true;
	derived.depthWrite = false;
	derived.toneMapped = false;
	derived.depthTest = mode === RENDER_MODE_CAMERA;
	Object.defineProperty( derived, 'isTroikaTextMaterial', { value: true } );
	if ( derived._outlineMtl ) delete derived._outlineMtl;
	troika.material = derived;
	tuneMaterial( troika, mode );

}


/** Char-anim preview builds one Troika per glyph named __fccChar_<i>; static mesh uses gl_InstanceID. */
function resolveFccCharIndex( troika ) {

	let o = troika;
	while ( o ) {

		const n = o.name != null ? String( o.name ) : '';
		if ( n.indexOf( '__fccChar_' ) === 0 ) {

			const idx = parseInt( n.slice( 10 ), 10 );
			if ( Number.isFinite( idx ) && idx >= 0 ) return idx;

		}
		o = o.parent;

	}
	return 0;

}

function applyTextureMaterial( troika, content, opacity, mode, contentExpand ) {

	const c = normalizeFillContent( content );
	const texInfo = c.texture || {};
	const path = texInfo.path || '';
	const angleVal = Number.isFinite( Number( texInfo.angle ) ) ? Number( texInfo.angle ) : 0;
	const scaleVal = Number.isFinite( Number( texInfo.scale ) ) && Number( texInfo.scale ) > 0
		? Number( texInfo.scale ) : 1;
	const texAlpha = Number.isFinite( Number( texInfo.alpha ) ) ? Number( texInfo.alpha ) : 1;
	const op = Math.max( 0, Math.min( 1, ( Number.isFinite( opacity ) ? opacity : 1 ) * texAlpha ) );

	troika.color = '#ffffff';
	setTroikaFillOpacity( troika, op > 0 ? op : 1 );
	const expandVal = Math.max( 0, Number( contentExpand ) || 0 );
	const perCharVal = uvModeToPerCharUniform( c.uvMode );
	const rangeVal = Math.max( 1, Math.floor( Number( texInfo.range ) ) || 1 );
	const charIndexVal = resolveFccCharIndex( troika );
	troika.userData = troika.userData || {};
	troika.userData.fccHadTexture = true;
	troika.userData.fccHadGradient = false;
	troika.userData.fccContentExpand = expandVal;

	const applyWithMap = ( map ) => {

		// Async texture load must not revive face fill on stroke rings.
		setTroikaFillOpacity( troika, op > 0 ? op : 1 );
		let baseMat = resolveTroikaFaceMaterial( troika );
		if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {
			troika.material = new THREE.MeshBasicMaterial( {
				color: 0xffffff,
				transparent: true,
				depthWrite: false,
				toneMapped: false,
				side: THREE.DoubleSide,
			} );
			baseMat = resolveTroikaFaceMaterial( troika );
		}
		if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {
			tuneMaterial( troika, mode );
			requestFlowerViewportRefresh();
			return;
		}
		// Drop prior gradient/solid-expand wrap; rebuild texture wrap.
		if ( baseMat.userData && ( baseMat.userData.fccGradientMat || baseMat.userData.fccSolidExpandMat || ( baseMat.userData.fccTextureMat && ! map ) ) ) {
			troika.material = new THREE.MeshBasicMaterial( {
				color: 0xffffff,
				transparent: true,
				depthWrite: false,
				toneMapped: false,
				side: THREE.DoubleSide,
			} );
			baseMat = resolveTroikaFaceMaterial( troika );
			if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {
				tuneMaterial( troika, mode );
				requestFlowerViewportRefresh();
				return;
			}
		}
		if ( baseMat.userData && baseMat.userData.fccTextureMat && baseMat.userData.fccTextureUniforms ) {
			const u = baseMat.userData.fccTextureUniforms;
			const canUpdate = u.uFccUvPerChar && u.uFccTexRange && u.uFccCharIndex && ( ( u.uFccContentExpand && u.uFccStrokeExpand ) || expandVal <= 0 );
			if ( canUpdate ) {
				if ( map ) u.uFccTex.value = map;
				u.uFccTexUse.value = map ? 1 : 0;
				u.uFccTexAngle.value = angleVal;
				u.uFccTexScale.value = scaleVal;
				if ( u.uFccTexRange ) u.uFccTexRange.value = rangeVal;
				if ( u.uFccCharIndex ) u.uFccCharIndex.value = charIndexVal;
				if ( u.uFccContentExpand ) u.uFccContentExpand.value = expandVal;
				if ( u.uFccStrokeExpand ) u.uFccStrokeExpand.value = expandVal;
				u.uFccUvPerChar.value = perCharVal;
				setTroikaFillOpacity( troika, op > 0 ? op : 1 );
				tuneMaterial( troika, mode );
				requestFlowerViewportRefresh();
				return;
			}
			// Need contentExpand uniform for stroke UVs — fall through and rebuild.
			troika.material = new THREE.MeshBasicMaterial( {
				color: 0xffffff,
				transparent: true,
				depthWrite: false,
				toneMapped: false,
				side: THREE.DoubleSide,
			} );
			baseMat = resolveTroikaFaceMaterial( troika );
			if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {
				tuneMaterial( troika, mode );
				requestFlowerViewportRefresh();
				return;
			}
		}
		if ( ! map ) {
			// No map yet — solid fallback tint
			troika.color = colorToTroika( contentPrimaryColor( c ) || '#ffffff' );
			tuneMaterial( troika, mode );
			requestFlowerViewportRefresh();
			return;
		}
		const uniforms = {
			uFccTex: { value: map },
			uFccTexUse: { value: 1 },
			uFccTexAngle: { value: angleVal },
			uFccTexScale: { value: scaleVal },
			uFccTexRange: { value: rangeVal },
			uFccCharIndex: { value: charIndexVal },
			uFccContentExpand: { value: expandVal },
			uFccStrokeExpand: { value: expandVal },
			uFccUvPerChar: { value: perCharVal },
		};
		let derived;
		try {
			derived = createFccPlaneContentMaterial( baseMat, {
				uniforms,
				fragmentDefs: `
uniform sampler2D uFccTex;
uniform float uFccTexUse;
uniform float uFccTexAngle;
uniform float uFccTexScale;
uniform float uFccTexRange;
uniform float uFccCharIndex;
`,
				contentGLSL: FCC_GLSL_PLANE_TEX,
				fragmentColorTransform: `
if (uFccTexUse > 0.5) {
  float rad = radians(uFccTexAngle);
  vec2 uv = vFccGradUv - vec2(0.5);
  float cs = cos(rad); float sn = sin(rad);
  uv = mat2(cs, -sn, sn, cs) * uv;
  uv = uv / max(uFccTexScale, 1e-5) + vec2(0.5);
  float n = max(uFccTexRange, 1.0);
  if (n > 1.5) {
    // Integer-style mod: GPU mod(k*n, n) can return n (not 0); with ClampToEdge RT
    // that sticks the next glyph on the last strip. File textures used RepeatWrapping
    // so the same bad UV wrapped back to strip 0 and hid the bug.
    float slot = vFccInstanceId - n * floor(vFccInstanceId / n + 1e-6);
    if (slot >= n - 1e-4) slot = 0.0;
    slot = floor(slot + 1e-4);
    float uLocal = clamp(uv.x, 0.0, 1.0);
    float eps = 5e-4;
    uv.x = (slot + mix(eps, 1.0 - eps, uLocal)) / n;
  }
  vec4 tc = texture2D(uFccTex, uv);
  gl_FragColor.rgb = tc.rgb;
  gl_FragColor.a *= tc.a;
}
`,
			} );
		} catch ( e ) {
			console.warn( '[FreeFilmCut] texture material failed, solid fallback', e );
			clearDerivedFillMaterial( troika, mode );
			troika.color = colorToTroika( contentPrimaryColor( c ) || '#ffffff' );
			return;
		}
		derived.userData = derived.userData || {};
		derived.userData.fccTextureMat = true;
		// Holds a THREE.Texture: non-enumerable so Material.toJSON / autosave
		// structuredClone never see it (per-char clones are serialized).
		Object.defineProperty( derived.userData, 'fccTextureUniforms', {
			value: uniforms, enumerable: false, writable: true, configurable: true,
		} );
		derived.transparent = true;
		derived.depthWrite = false;
		derived.toneMapped = false;
		derived.depthTest = mode === RENDER_MODE_CAMERA;
		Object.defineProperty( derived, 'isTroikaTextMaterial', { value: true } );
		troika.material = derived;
		// Drop stale Object.create outline so next hasOutline() rebuilds from this derived.
		if ( derived._outlineMtl ) delete derived._outlineMtl;
		tuneMaterial( troika, mode );
		requestFlowerViewportRefresh();

	};

		const finishTex = ( map ) => {

		// RT path: still build texture wrap even if live RT not ready yet (rebind fills uFccTex).
		if ( ! map && isFlowerRtPath( path ) ) {

			const ph = new THREE.DataTexture( new Uint8Array( [ 255, 255, 255, 255 ] ), 1, 1 );
			ph.needsUpdate = true;
			ph.colorSpace = THREE.SRGBColorSpace;
			applyWithMap( ph );
			const face = resolveTroikaFaceMaterial( troika );
			stampFlowerTexRtSlot( face, path );
			if ( face && face.userData && face.userData.fccTextureUniforms ) {
				face.userData.fccTextureUniforms.uFccTexUse.value = 0;
			}
			return;

		}
		applyWithMap( map );
		const face = resolveTroikaFaceMaterial( troika );
		stampFlowerTexRtSlot( face, path );

	};

	if ( ! path ) {
		applyWithMap( null );
		return;
	}
	loadFlowerTexture( path, ( map ) => {
		finishTex( map );
	} );


}

/**
 * Patch Troika material for linear gradient fill.
 * Plane UV via createFccPlaneContentMaterial (hooks Troika totalBounds uv) —
 * shared with outer-stroke outline channel. Troika text has no material.map, so
 * Three does not define vUv. Sampling vUv either fails the program or stays at (0,0) → always color0 (black) → face looks
 * gone on a dark editor background. Instead we emit vFccGradUv from glyph bounds
 * / uTroikaTotalBounds (same space Troika uses for block UV).
 * Must mark derived as isTroikaTextMaterial so Text's setter does not double-wrap.
 */
function applyGradientMaterial( troika, content, opacity, mode, contentExpand ) {

	const c = normalizeFillContent( content );
	const g = c.gradient;
	const rgbA = hexToRgb01( g.colors[ 0 ] );
	const rgbB = hexToRgb01( g.colors[ 1 ] );
	const angle = Number( g.angle );
	const stop0 = Number( g.stops[ 0 ] );
	const stop1 = Number( g.stops[ 1 ] );
	const angleVal = Number.isFinite( angle ) ? angle : 90;
	const stop0Val = Number.isFinite( stop0 ) ? stop0 : 0;
	const stop1Val = Number.isFinite( stop1 ) ? stop1 : 1;

	// White diffuse so a disabled-gradient frame is not stuck on color0 black.
	const expandVal = Math.max( 0, Number( contentExpand ) || 0 );
	const perCharVal = uvModeToPerCharUniform( c.uvMode );
	troika.color = '#ffffff';
	setTroikaFillOpacity( troika, Number.isFinite( opacity ) ? opacity : 1 );
	troika.userData = troika.userData || {};
	troika.userData.fccHadGradient = true;
	troika.userData.fccContentExpand = expandVal;

	let baseMat = resolveTroikaFaceMaterial( troika );
	if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {

		// Force Troika to build a real text material, then retry once.
		troika.material = new THREE.MeshBasicMaterial( {
			color: 0xffffff,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		} );
		baseMat = resolveTroikaFaceMaterial( troika );

	}

	if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {

		tuneMaterial( troika, mode );
		return;

	}

	// Drop stale wraps (broken vUv / solid-expand / texture) before building gradient.
	if ( baseMat.userData && (
		( baseMat.userData.fccGradientMat && ! baseMat.userData.fccGradUv )
		|| baseMat.userData.fccSolidExpandMat
		|| baseMat.userData.fccTextureMat
	) ) {

		troika.material = new THREE.MeshBasicMaterial( {
			color: 0xffffff,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		} );
		baseMat = resolveTroikaFaceMaterial( troika );
		if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {

			tuneMaterial( troika, mode );
			return;

		}

	}

	if ( baseMat.userData && baseMat.userData.fccGradientMat && baseMat.userData.fccGradUv ) {

		const u = baseMat.userData.fccGradientUniforms;
		const canUpdate = u && u.uFccUvPerChar && ( ( u.uFccContentExpand && u.uFccStrokeExpand ) || expandVal <= 0 );
		if ( canUpdate && u ) {

			u.uFccGA.value.setRGB( rgbA[ 0 ], rgbA[ 1 ], rgbA[ 2 ] );
			u.uFccGB.value.setRGB( rgbB[ 0 ], rgbB[ 1 ], rgbB[ 2 ] );
			u.uFccGAngle.value = angleVal;
			u.uFccGStop0.value = stop0Val;
			u.uFccGStop1.value = stop1Val;
			u.uFccGUse.value = 1;
			if ( u.uFccContentExpand ) u.uFccContentExpand.value = expandVal;
			if ( u.uFccStrokeExpand ) u.uFccStrokeExpand.value = expandVal;
			u.uFccUvPerChar.value = perCharVal;
			setTroikaFillOpacity( troika, Number.isFinite( opacity ) ? opacity : 1 );
			tuneMaterial( troika, mode );
			return;

		}

		// Stroke needs contentExpand uniform — rebuild derived material.
		troika.material = new THREE.MeshBasicMaterial( {
			color: 0xffffff,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		} );
		baseMat = resolveTroikaFaceMaterial( troika );
		if ( ! baseMat || ! baseMat.isTroikaTextMaterial ) {

			tuneMaterial( troika, mode );
			return;

		}

	}

	const uniforms = {
		uFccGA: { value: new THREE.Color().setRGB( rgbA[ 0 ], rgbA[ 1 ], rgbA[ 2 ] ) },
		uFccGB: { value: new THREE.Color().setRGB( rgbB[ 0 ], rgbB[ 1 ], rgbB[ 2 ] ) },
		uFccGAngle: { value: angleVal },
		uFccGStop0: { value: stop0Val },
		uFccGStop1: { value: stop1Val },
		uFccGUse: { value: 1 },
		uFccContentExpand: { value: expandVal },
		uFccStrokeExpand: { value: expandVal },
		uFccUvPerChar: { value: perCharVal },
	};

	let derived;
	try {

		derived = createFccPlaneContentMaterial( baseMat, {
			uniforms,
			fragmentDefs: `
uniform vec3 uFccGA;
uniform vec3 uFccGB;
uniform float uFccGAngle;
uniform float uFccGStop0;
uniform float uFccGStop1;
uniform float uFccGUse;
`,
			contentGLSL: FCC_GLSL_PLANE_GRAD,
			fragmentColorTransform: `
if (uFccGUse > 0.5) {
  float rad = radians(uFccGAngle);
  vec2 dir = vec2(cos(rad), sin(rad));
  float t = dot(vFccGradUv - vec2(0.5), dir) + 0.5;
  t = (t - uFccGStop0) / max(uFccGStop1 - uFccGStop0, 1e-5);
  t = clamp(t, 0.0, 1.0);
  gl_FragColor.rgb = mix(uFccGA, uFccGB, t);
}
`,
		} );

	} catch ( e ) {

		console.warn( '[FreeFilmCut] gradient material failed, solid fallback', e );
		clearGradientMaterial( troika, mode );
		return;

	}

	derived.userData = derived.userData || {};
	derived.userData.fccGradientMat = true;
	derived.userData.fccGradUv = true;
	derived.userData.fccGradientUniforms = uniforms;
	derived.transparent = true;
	derived.depthWrite = false;
	derived.toneMapped = false;
	derived.depthTest = mode === RENDER_MODE_CAMERA;
	// Critical: Text.material setter only keeps a custom mat if isTroikaTextMaterial.
	// Otherwise it treats our derived as a new base and Troika wraps again → invisible glyphs.
	Object.defineProperty( derived, 'isTroikaTextMaterial', { value: true } );
	troika.material = derived;
	if ( derived._outlineMtl ) delete derived._outlineMtl;
	tuneMaterial( troika, mode );

}

/**
 * Inner-shadow clip via STENCIL (fcc-ui-108), not Face RT + gl_FragCoord.
 *
 * Why RT failed on Overlay: letterbox viewport + DPR + nested renderer.render()
 * inside onBeforeRender left the mask empty (or UV-misaligned), so alpha*=0 and
 * the shadow vanished. Troika already discard()s outside the glyph (edgeAlpha==0),
 * so Face can write stencil=1 only inside the fill; inner shadow tests Equal 1.
 * Requires WebGLRenderer({ stencil: true }).
 */
const FCC_STENCIL_REF = 1;

/**
 * Per-object beforeRender extras live in a WeakMap, NOT in userData:
 * scenes are auto-saved with structuredClone → IndexedDB, and any function
 * alive inside userData throws `DataCloneError: function could not be cloned`,
 * which silently kills autosave for the whole project.
 */
const extraBeforeRenderByObject = new WeakMap();

/**
 * Troika.Text defines onBeforeRender on the prototype (sync + _prepareForRender).
 * Assigning troika.onBeforeRender = fn replaces that and breaks SDF uniforms —
 * inner shadow then draws empty / wrong. Always chain through Text.prototype.
 */
function chainTroikaBeforeRender( troika, extraFn ) {

	if ( ! troika ) return;
	extraBeforeRenderByObject.set( troika, extraFn );
	troika.userData = troika.userData || {};
	if ( troika.userData.fccChainedBeforeRender ) return;

	troika.userData.fccChainedBeforeRender = true;
	troika.onBeforeRender = function fccChainedBeforeRender( renderer, scene, camera, geometry, material, group ) {

		Text.prototype.onBeforeRender.call( this, renderer, scene, camera, geometry, material, group );
		const extra = extraBeforeRenderByObject.get( this );
		if ( typeof extra === 'function' ) {

			try {

				extra( this, renderer, material );

			} catch ( e ) {

				console.warn( '[FreeFilmCut] troika beforeRender hook', e );

			}

		}

	};

}

function eachTroikaMaterial( troika, fn ) {

	if ( ! troika ) return;
	const mats = troika.material
		? ( Array.isArray( troika.material ) ? troika.material : [ troika.material ] )
		: [];
	for ( let i = 0; i < mats.length; i ++ ) {

		if ( mats[ i ] ) fn( mats[ i ] );

	}

}

function applyStencilWriteToMaterial( m ) {

	if ( ! m ) return;
	m.stencilWrite = true;
	m.stencilWriteMask = 0xff;
	m.stencilRef = FCC_STENCIL_REF;
	m.stencilFunc = THREE.AlwaysStencilFunc;
	m.stencilFuncMask = 0xff;
	m.stencilFail = THREE.KeepStencilOp;
	m.stencilZFail = THREE.KeepStencilOp;
	m.stencilZPass = THREE.ReplaceStencilOp;

}

function applyStencilTestToMaterial( m ) {

	if ( ! m ) return;
	m.stencilWrite = false;
	m.stencilWriteMask = 0x00;
	m.stencilRef = FCC_STENCIL_REF;
	m.stencilFunc = THREE.EqualStencilFunc;
	m.stencilFuncMask = 0xff;
	m.stencilFail = THREE.KeepStencilOp;
	m.stencilZFail = THREE.KeepStencilOp;
	m.stencilZPass = THREE.KeepStencilOp;

}

/** Face pass: write stencil ref where fragments survive Troika discard. */
export function ensureFaceStencilWrite( faceMesh ) {

	if ( ! faceMesh ) return;
	eachTroikaMaterial( faceMesh, applyStencilWriteToMaterial );
	// Re-apply every draw to the *material argument* (outline multi-pass safe),
	// without clobbering Troika's prototype onBeforeRender.
	chainTroikaBeforeRender( faceMesh, function ( _troika, _renderer, material ) {

		applyStencilWriteToMaterial( material );

	} );

}

/** Other flower layers: do not touch stencil. */
function clearStencilState( troika ) {

	eachTroikaMaterial( troika, ( m ) => {

		m.stencilWrite = false;
		m.stencilFunc = THREE.AlwaysStencilFunc;
		m.stencilFail = THREE.KeepStencilOp;
		m.stencilZFail = THREE.KeepStencilOp;
		m.stencilZPass = THREE.KeepStencilOp;

	} );
	if ( troika ) {

		extraBeforeRenderByObject.delete( troika );

	}

}

/**
 * Clip inner-shadow pass to Face via stencil (no RT / no gl_FragCoord UV).
 * @param {import('troika-three-text').Text} troika
 * @param {THREE.Object3D} group text root
 * @param {'overlay'|'camera'} mode
 */
function applyInnerShadowFaceMask( troika, group, mode ) {

	if ( ! troika || ! group ) return;

	troika.userData = troika.userData || {};
	troika.userData.fccHadInnerMask = true;
	troika.userData.fccInnerStencil = true;

	// Drop any legacy RT-mask derived material from fcc-ui-108..69.
	let baseMat = troika.material;
	if ( Array.isArray( baseMat ) ) {

		baseMat = baseMat.length ? baseMat[ baseMat.length - 1 ] : null;

	}

	if ( baseMat && baseMat.userData && baseMat.userData.fccFaceMaskRT ) {

		troika.material = new THREE.MeshBasicMaterial( {
			color: 0xffffff,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		} );

	}

	const faceMesh = group.getObjectByName( FCC_FLOWER_FACE );
	if ( faceMesh ) ensureFaceStencilWrite( faceMesh );

	eachTroikaMaterial( troika, applyStencilTestToMaterial );

	// CRITICAL: chain Troika prototype — do NOT replace onBeforeRender outright.
	chainTroikaBeforeRender( troika, function ( _t, _renderer, material ) {

		applyStencilTestToMaterial( material );
		const face = group.getObjectByName( FCC_FLOWER_FACE );
		if ( face ) ensureFaceStencilWrite( face );

	} );

	tuneMaterial( troika, mode );
	eachTroikaMaterial( troika, applyStencilTestToMaterial );

}

/** Legacy RT helpers kept as no-ops so dispose paths stay safe. */
function disposeFaceMaskRT( group ) {

	if ( ! group || ! group.userData ) return;
	if ( group.userData.__fccFaceMaskRT ) {

		try {

			group.userData.__fccFaceMaskRT.dispose();

		} catch ( e ) { /* ignore */ }

		delete group.userData.__fccFaceMaskRT;

	}
	delete group.userData.__fccFaceMaskFrameId;

}

function applyContentToTroika( troika, content, layerAlpha, mode, contentExpand ) {

	const c = normalizeFillContent( content );
	const solidA = c.solid && c.solid.alpha != null ? Number( c.solid.alpha ) : 1;
	const layerA = layerAlpha != null ? Number( layerAlpha ) : 1;
	const opacity = Math.max( 0, Math.min( 1,
		( Number.isFinite( layerA ) ? layerA : 1 ) * ( Number.isFinite( solidA ) ? solidA : 1 ) ) );
	const expand = Math.max( 0, Number( contentExpand ) || 0 );

	if ( c.renderType === 'gradient' ) {

		applyGradientMaterial( troika, c, opacity, mode, expand );
		return;

	}

	if ( c.renderType === 'texture' ) {

		applyTextureMaterial( troika, c, opacity, mode, expand );
		return;

	}

	markTroikaHollowFill( troika, false );
	if ( expand > 0 ) {

		applySolidExpandMaterial( troika, contentPrimaryColor( c ) || '#ffffff', opacity, mode, expand );
		return;

	}

	clearDerivedFillMaterial( troika, mode );
	troika.color = colorToTroika( contentPrimaryColor( c ) || '#ffffff' );
	setTroikaFillOpacity( troika, opacity > 0 ? opacity : 1 );
	tuneMaterial( troika, mode );

}

function applyFlowerPass( troika, ui, rect, pass, z, mode ) {

		baseLayoutOnTroika( troika, ui, rect );
		troika.depthOffset = 0;
		troika.outlineWidth = 0;
		troika.outlineOpacity = 0;
		troika.outlineBlur = 0;
		troika.outlineOffsetX = 0;
		troika.outlineOffsetY = 0;
		// Reset Troika inner-stroke (strokeWidth) so outer/face/shadow passes do not leak it.
		troika.strokeWidth = 0;
		troika.strokeOpacity = 0;
		markTroikaHollowFill( troika, false );
		troika.position.set( 0, 0, z );

		if ( pass.kind === 'shadow' ) {

			const sh = pass.layer;
			const w = Math.max( 0, Number( sh.width ) || 0 ) + boldExpandForUi( ui );
			const shAlpha = sh.alpha != null ? Number( sh.alpha ) : 1;
			const shContent = normalizeFillContent( sh.content );
			const shDerived = shContent.renderType === 'gradient' || shContent.renderType === 'texture';
			troika.position.set( Number( sh.offsetX ) || 0, Number( sh.offsetY ) || 0, z );
			const blur = Math.max( 0, Number( sh.diffuse ) || 0 );
			troika.outlineBlur = blur;
			// Soft silhouette: width on outline dilate; fill hollow so no hard seam.
			troika.outlineWidth = blur > 1e-5 ? w : 0;
			// Soft edge is Troika's outline channel — must match fill (was unset → default white).
			troika.outlineColor = shDerived
				? '#ffffff'
				: colorToTroika( contentPrimaryColor( sh.content ) );
			// Soft edge via outline pass — outlineOpacity must be > 0 when diffuse > 0.
			troika.outlineOpacity = shAlpha;
			if ( blur > 1e-5 ) {

				if ( shDerived ) {

					// Texture/gradient on face mat (outline inherits uFccTex uniforms).
					applyContentToTroika( troika, sh.content, shAlpha, mode, 0 );

				} else {

					markTroikaHollowFill( troika, false );
					applySolidExpandMaterial(
						troika,
						contentPrimaryColor( sh.content ) || '#ffffff',
						shAlpha,
						mode,
						0
					);

				}
				// Only outline pass draws the silhouette — a hard fill edge would seam.
				markTroikaHollowFill( troika, true );

			} else {

				applyContentToTroika( troika, sh.content, shAlpha, mode, w );

			}
			applyTroikaItalicShear( troika, isFccItalic( ui ) );
			// CapCut often uses alpha=0 shadow fill with only nested strokes visible.
			troika.visible = shAlpha > 1e-4;
			return;

		}

		// Inner shadow: AFTER face. Offset + blur, then Face-SDF mask (no halo outside).
		if ( pass.kind === 'inner' ) {

			const sh = pass.layer;
			const w = Math.max( 0, Number( sh.width ) || 0 ) + boldExpandForUi( ui );
			const ox = Number( sh.offsetX ) || 0;
			const oy = Number( sh.offsetY ) || 0;
			const blur = Math.max( 0, Number( sh.diffuse ) || 0 );
			const innerContent = normalizeFillContent( sh.content );
			const innerDerived = innerContent.renderType === 'gradient' || innerContent.renderType === 'texture';
			troika.position.set( ox, oy, z );
			troika.outlineBlur = blur;
			troika.outlineWidth = blur > 1e-5 ? w : 0;
			const col = contentPrimaryColor( sh.content );
			troika.outlineColor = colorToTroika( col );
			troika.outlineOpacity = sh.alpha != null ? Number( sh.alpha ) : 1;
			if ( blur > 1e-5 ) {

				if ( innerDerived ) {

					applyContentToTroika( troika, sh.content, sh.alpha, mode, 0 );

				} else {

					markTroikaHollowFill( troika, false );
					applySolidExpandMaterial( troika, col || '#ffffff', troika.outlineOpacity, mode, 0 );

				}
				markTroikaHollowFill( troika, true );

			} else {

				applyContentToTroika( troika, sh.content, sh.alpha, mode, w );

			}
			// Mask applied after sync (Troika rebuilds materials on sync).
			troika.userData = troika.userData || {};
			troika.userData.fccInnerShadow = { ox, oy };
			applyTroikaItalicShear( troika, isFccItalic( ui ) );
			return;

		}

		if ( pass.kind === 'stroke' ) {

			const st = pass.layer;
			const w = Math.max( 0, Number( st.width ) || 0 );
			const col = contentPrimaryColor( st.content );
			const side = st.side === 'inner' ? 'inner' : 'outer';
			const stContent = normalizeFillContent( st.content );
			const stDerived = stContent.renderType === 'gradient' || stContent.renderType === 'texture';
			// Path1: stroke nested on shadow — same offset as parent shadow silhouette.
			if ( pass.shadowParent ) {

				troika.position.set(
					Number( pass.shadowParent.offsetX ) || 0,
					Number( pass.shadowParent.offsetY ) || 0,
					z
				);

			}
			if ( side === 'inner' ) {
				// True inset ring: Troika strokeWidth (inner stroke API), NOT negative outlineWidth.
				troika.outlineWidth = 0;
				troika.outlineOpacity = 0;
				troika.outlineBlur = 0;
				// Soft clamp ~8% of fontSize (CJK thin stems).
				const fontSize = Number( ui.fontSize ) > 0 ? Number( ui.fontSize ) : 48;
				const maxInner = fontSize * 0.08;
				const wi = Math.min( w, maxInner );
				if ( w > maxInner + 0.01 ) {
					warnTroikaHookOnce( 'innerStrokeClamp' );
				}
				troika.strokeWidth = wi;
				troika.strokeColor = stDerived ? '#ffffff' : colorToTroika( col );
				troika.strokeOpacity = st.alpha != null ? Number( st.alpha ) : 1;
				if ( stDerived ) markTroikaHollowFill( troika, true );
				applyContentToTroika( troika, st.content, st.alpha, mode );
				markTroikaHollowFill( troika, true ); // hollow fill — only the inward stroke band
				applyTroikaItalicShear( troika, isFccItalic( ui ) );
				return;
			}
			// Outer stroke = single face mat, SDF+geometry expand (no Troika outlineWidth).
			troika.outlineWidth = 0;
			troika.outlineOpacity = 0;
			troika.outlineBlur = 0;
			applyContentToTroika( troika, st.content, st.alpha, mode, w + boldExpandForUi( ui ) );
			if ( stDerived ) troika.color = '#ffffff';
			applyTroikaItalicShear( troika, isFccItalic( ui ) );
			return;

		}

		// face — fake bold via SDF expand (same path as outer stroke)
		const fill = pass.layer;
		applyContentToTroika( troika, fill.content, fill.alpha, mode, boldExpandForUi( ui ) );
		applyTroikaItalicShear( troika, isFccItalic( ui ) );

	}



/**
 * CapCut Path1: expand a shadow into nested stroke passes (share shadow offset)
 * then the shadow face. Nested strokes draw wide→narrow (reverse of CapCut array
 * when it stores narrow→wide). Stroke UV = that stroke's own expanded bounds.
 * Blur stays on the shadow face only (outline-before-blur); stroke-after-blur needs RT.
 */
function pushShadowPasses( passes, sh, nameBase ) {

	const nested = ( sh && Array.isArray( sh.strokes ) ) ? sh.strokes : [];
	const enabled = nested.filter( ( st ) => st && st.enable !== false );
	const parent = {
		offsetX: Number( sh.offsetX ) || 0,
		offsetY: Number( sh.offsetY ) || 0,
	};
	for ( let i = enabled.length - 1; i >= 0; i -- ) {

		const st = enabled[ i ];
		passes.push( {
			kind: 'stroke',
			name: nameBase + '_nst_' + i,
			layer: st,
			shadowParent: parent,
		} );

	}
	passes.push( { kind: 'shadow', name: nameBase, layer: sh } );

}

function buildFlowerPasses( style ) {

	const passes = [];
	// Master authoring switch (flowerStyle.effectsEnabled): off = fill only, keep stack data.
	if ( style && style.effectsEnabled === false ) {

		passes.push( {
			kind: 'face',
			name: FCC_FLOWER_FACE,
			layer: style.fill || { alpha: 1, content: { renderType: 'solid', solid: { color: '#ffffff', alpha: 1 } } },
		} );
		return passes;

	}
	const stack = ( style && Array.isArray( style.stack ) && style.stack.length )
		? style.stack
		: null;
	if ( ! stack ) {

		// Defensive: normalizeFlowerStyle always supplies stack; keep legacy path.
		const shadows = ( style.shadows || [] ).filter( ( s ) => s && s.enable );
		const strokes = ( style.strokes || [] ).filter( ( s ) => s && s.enable );
		const outerStrokes = strokes.filter( ( s ) => s.side !== 'inner' );
		const innerStrokes = strokes.filter( ( s ) => s.side === 'inner' );
		const inners = ( style.innerShadows || [] ).filter( ( s ) => s && s.enable );
		for ( let i = 0; i < shadows.length; i ++ ) {

			pushShadowPasses( passes, shadows[ i ], FCC_FLOWER_PREFIX + 'shadow_' + i );

		}
		for ( let i = 0; i < outerStrokes.length; i ++ ) {

			passes.push( { kind: 'stroke', name: FCC_FLOWER_PREFIX + 'stroke_o_' + i, layer: outerStrokes[ i ] } );

		}
		passes.push( {
			kind: 'face',
			name: FCC_FLOWER_FACE,
			layer: style.fill || { alpha: 1, content: { renderType: 'solid', solid: { color: '#ffffff', alpha: 1 } } },
		} );
		for ( let i = 0; i < innerStrokes.length; i ++ ) {

			passes.push( { kind: 'stroke', name: FCC_FLOWER_PREFIX + 'stroke_i_' + i, layer: innerStrokes[ i ] } );

		}
		for ( let i = 0; i < inners.length; i ++ ) {

			passes.push( { kind: 'inner', name: FCC_FLOWER_PREFIX + 'inner_' + i, layer: inners[ i ] } );

		}
		return passes;

	}

	// Canonical: style.stack order is back → front (any interleaving).
	for ( let i = 0; i < stack.length; i ++ ) {

		const e = stack[ i ];
		if ( ! e || ! e.kind ) continue;
		if ( e.kind === 'face' ) {

			passes.push( {
				kind: 'face',
				name: FCC_FLOWER_FACE,
				layer: style.fill || { alpha: 1, content: { renderType: 'solid', solid: { color: '#ffffff', alpha: 1 } } },
			} );
			continue;

		}
		if ( e.enable === false ) continue;
		const id = ( typeof e.id === 'string' && e.id ) ? e.id : ( 'i' + i );
		if ( e.kind === 'stroke' ) {

			passes.push( { kind: 'stroke', name: FCC_FLOWER_PREFIX + 'fx_' + id, layer: e } );

		} else if ( e.kind === 'shadow' ) {

			pushShadowPasses( passes, e, FCC_FLOWER_PREFIX + 'fx_' + id );

		} else if ( e.kind === 'inner' ) {

			passes.push( { kind: 'inner', name: FCC_FLOWER_PREFIX + 'fx_' + id, layer: e } );

		}

	}

	return passes;

}

function flowerSyncSignature( ui, rect, mode, style ) {

	const w = rect && rect.w != null ? rect.w : '';
	const h = rect && rect.h != null ? rect.h : '';
	return JSON.stringify( {
		text: ui.text, font: ui.font, fontBold: ui.fontBold, fontSize: ui.fontSize, bold: ui.bold,
		italic: isFccItalic( ui ),
		color: ui.color, letterSpacing: ui.letterSpacing, lineHeight: ui.lineHeight,
		align: ui.align, verticalAlign: ui.verticalAlign,
		outline: ui.outline, shadow: ui.shadow,
		flowerStyle: ui.flowerStyle || null,
		sdfGlyphSize: 256, // bump forces Troika rebuild when atlas res changes
		sdfMargin: 0.25, // fcc-ui-212 silence Config/Storage/Troika console spam
		fakeBoldItalic: 3,
		defaultFont: 'msyh', // fcc-ui-108 try Microsoft YaHei
		gpuAccelerateSDF: 0, // fcc-ui-108 force JS SDF; bump rebuilds CJK atlases
		innerFaceMask: 5, // fcc-ui-108 chain Troika onBeforeRender + material-arg stencil
		strokeContentPaint: 6,
		effectStack: 2, // fcc-ui-164 master effectsEnabled gate
		shadowWidth: 1, // fcc-ui-108 shadow dilate/width
		cjkOpaqueAlphaTest: 0, // fcc-ui-108 drop hard alphaTest; restore SDF AA
		shadowNestedStrokes: 1, // fcc-ui-108 Path1: strokes on shadow pass
		verticalTroikaColumns: 1, // sig rev bump (cache bust); not live column count
		style, w, h, mode,
	} );

}

/**
 * Ensure Troika flower Effect-stack children match fccUI.
 * Order: outer shadows → outer strokes → face → inner strokes → inner shadows.
 * Does NOT rely on Troika single outline/shadow for flowerStyle.
 * @param {THREE.Object3D} group text root (fccUI.type === 'text')
 * @param {{w:number,h:number}|null} [rect]
 */
/**
 * True when every __fccFlower_* child is a live troika Text. A scene loaded from
 * disk restores them as plain Mesh + MeshBasicMaterial (ObjectLoader has no troika
 * type), so they must be re-created instead of reused.
 */
function flowerChildrenAreTroika( group ) {

	let found = false;
	for ( let i = 0; i < group.children.length; i ++ ) {

		const c = group.children[ i ];
		if ( ! c || ! c.name || c.name.indexOf( FCC_FLOWER_PREFIX ) !== 0 ) continue;
		found = true;
		if ( typeof c.text !== 'string' ) return false;

	}
	return found;

}

export function syncUITextContent( group, rect = null ) {

	// Char-anim preview Groups stash flower UI on __fccCharFlowerUI (not fccUI),
	// so they are not mistaken for selectable UI Text by isUIText / sidebar.
	const ui = getFccUI( group ) || ( group && group.userData && group.userData.__fccCharFlowerUI ) || null;
	if ( ! ui || ui.type !== 'text' ) return;

	// While char-anim preview is on, keep this group's original flower meshes hidden
	// even if Troika sync callbacks try to restore mesh.visible.
	const hideOrig = !!( group.userData && group.userData.__fccTextAnimHideOriginals );

	const mode = getOwningCanvasRenderMode( group );
	const fontUrl = resolveFontUrl( ui );
	const prevFontUrl = group.userData && group.userData.__fccTextFontUrl;
	const fontChanged = prevFontUrl !== fontUrl;
	const style = getEffectiveFlowerStyle( ui );

	const sig = flowerSyncSignature( ui, rect, mode, style );
	// A saved scene reloads flower children as plain Meshes: three's ObjectLoader
	// does not know troika Text, so it rebuilds them as Mesh + MeshBasicMaterial and
	// the glyphs vanish. The userData signature survives the round-trip, so trusting
	// it alone made loaded projects render an empty quad (and made any text-anim pass
	// see an empty RT). Only short-circuit when the children are real troika Texts.
	const flowerIsTroika = flowerChildrenAreTroika( group );
	if ( ! fontChanged && group.userData.__fccTextSig === sig && flowerIsTroika ) return;

	group.userData.__fccTextSig = sig;
	group.userData.__fccTextFontUrl = fontUrl;

	// Force a full rebuild when the existing meshes are load-time stubs.
	let wipeFlower = fontChanged || ! flowerIsTroika;
	if ( ! wipeFlower ) {

		for ( let i = 0; i < group.children.length; i ++ ) {

			const c = group.children[ i ];
			if ( ! c || ! c.name || c.name.indexOf( FCC_FLOWER_PREFIX ) !== 0 ) continue;
			const mats = c.material
				? ( Array.isArray( c.material ) ? c.material : [ c.material ] )
				: [];
			for ( let j = 0; j < mats.length; j ++ ) {

				const m = mats[ j ];
				if ( m && m.userData && m.userData.fccFaceMaskRT ) {

					wipeFlower = true;
					break;

				}

			}
			if ( wipeFlower ) break;
			if ( c.userData && c.userData.fccHadInnerMask && ! c.userData.fccInnerStencil ) {

				wipeFlower = true;
				break;

			}

		}

	}

	if ( wipeFlower ) {

		disposeFlowerChildren( group );

	}


	const passes = buildFlowerPasses( style );
	const vLayout = layoutUiVertical( ui, rect );
	const existing = {};
	for ( let i = 0; i < group.children.length; i ++ ) {

		const c = group.children[ i ];
		if ( c && c.name ) existing[ c.name ] = c;

	}

	const keep = new Set( passes.map( ( p ) => p.name ) );
	if ( vLayout ) {

		for ( let pi = 0; pi < passes.length; pi ++ ) {

			for ( let ci = 1; ci < vLayout.columns.length; ci ++ ) {

				keep.add( verticalColumnChildName( passes[ pi ].name, ci ) );

			}

		}

	}
	for ( const name of Object.keys( existing ) ) {

		if ( name === FCC_TEXT_MESH || name === FCC_TEXT_SHADOW
			|| ( name.indexOf( FCC_FLOWER_PREFIX ) === 0 && ! keep.has( name ) ) ) {

			const child = existing[ name ];
			group.remove( child );
			try {

				if ( typeof child.dispose === 'function' ) child.dispose();

			} catch ( e ) { /* ignore */ }

			delete existing[ name ];

		}

	}

	// Re-add in order (back → front)
	const zStep = 0.001;
	for ( let i = 0; i < passes.length; i ++ ) {

		const pass = passes[ i ];
		let mesh = existing[ pass.name ];
		if ( ! mesh || ! mesh.sync ) {

			if ( mesh ) {

				group.remove( mesh );
				try {

					if ( typeof mesh.dispose === 'function' ) mesh.dispose();

				} catch ( e ) { /* ignore */ }

			}

			mesh = makeTroika( pass.name );
			existing[ pass.name ] = mesh;

		}

		if ( mesh.parent === group ) group.remove( mesh );
		group.add( mesh );

		const z = ( i - passes.length ) * zStep;
		applyFlowerPass( mesh, ui, rect, pass, z, mode );
		mesh.layers.mask = group.layers.mask;
		// Non-face Effect passes: skip picking. Troika outline/shadow bounds are larger
		// than glyphs and were covering sibling Image/Box under the same Canvas.
		if ( pass.kind !== 'face' ) mesh.raycast = function () {};
		else mesh.raycast = THREE.Mesh.prototype.raycast;
		// Face fill can be hidden to inspect outer stroke / shadow underlays.
		// CapCut Path1: shadow with alpha=0 is a nested-stroke carrier only — keep invisible.
		const faceHidden = pass.kind === 'face' && pass.layer && pass.layer.visible === false;
		const shadowCarrierHidden = pass.kind === 'shadow' && pass.layer
			&& ( pass.layer.alpha != null ? Number( pass.layer.alpha ) : 1 ) <= 1e-4;
		const passVisible = ! hideOrig && ! faceHidden && ! shadowCarrierHidden;
		mesh.visible = passVisible;

		const columnMeshes = [ mesh ];
		if ( vLayout && vLayout.columns.length > 0 ) {

			applyVerticalColumnToTroika( mesh, ui, vLayout.columns[ 0 ], vLayout );
			for ( let ci = 1; ci < vLayout.columns.length; ci ++ ) {

				const colName = verticalColumnChildName( pass.name, ci );
				let colMesh = existing[ colName ];
				if ( ! colMesh || ! colMesh.sync ) {

					if ( colMesh ) {

						group.remove( colMesh );
						try {

							if ( typeof colMesh.dispose === 'function' ) colMesh.dispose();

						} catch ( e ) { /* ignore */ }

					}

					colMesh = makeTroika( colName );
					existing[ colName ] = colMesh;

				}
				if ( colMesh.parent === group ) group.remove( colMesh );
				group.add( colMesh );
				applyFlowerPass( colMesh, ui, rect, pass, z, mode );
				applyVerticalColumnToTroika( colMesh, ui, vLayout.columns[ ci ], vLayout );
				colMesh.layers.mask = group.layers.mask;
				if ( pass.kind !== 'face' ) colMesh.raycast = function () {};
				else colMesh.raycast = THREE.Mesh.prototype.raycast;
				colMesh.visible = passVisible;
				columnMeshes.push( colMesh );

			}
			for ( let ci = vLayout.columns.length; ; ci ++ ) {

				const extraName = verticalColumnChildName( pass.name, ci );
				const extra = existing[ extraName ];
				if ( ! extra ) break;
				group.remove( extra );
				try {

					if ( typeof extra.dispose === 'function' ) extra.dispose();

				} catch ( e ) { /* ignore */ }
				delete existing[ extraName ];

			}

		} else {

			removeVerticalColumnChildren( group, pass.name );

		}

		const passMode = mode;
		for ( let mi = 0; mi < columnMeshes.length; mi ++ ) {

			const syncMesh = columnMeshes[ mi ];
			syncMesh.sync( () => {

				if ( pass.kind === 'face' || pass.kind === 'stroke'
					|| pass.kind === 'shadow' || pass.kind === 'inner' ) {

					const content = pass.layer && pass.layer.content;
					const layerA = pass.layer && pass.layer.alpha;
					if ( content ) {

						const authoredExpand = (
							( pass.kind === 'stroke' && pass.layer && pass.layer.side !== 'inner' )
							|| pass.kind === 'shadow'
							|| pass.kind === 'inner'
						) ? Math.max( 0, Number( pass.layer.width ) || 0 ) : 0;
						const stContentSync = normalizeFillContent( content );
						const stDerivedSync = stContentSync.renderType === 'gradient' || stContentSync.renderType === 'texture';
						const softShadowSync = ( pass.kind === 'shadow' || pass.kind === 'inner' )
							&& Math.max( 0, Number( pass.layer && pass.layer.diffuse ) || 0 ) > 1e-5;
						const syncExpand = softShadowSync ? 0 : authoredExpand + boldExpandForUi( ui );
						if ( pass.kind === 'stroke' && pass.layer && pass.layer.side === 'inner' && stDerivedSync ) {
							markTroikaHollowFill( syncMesh, true );
						}
						if ( pass.kind === 'stroke' && pass.layer && pass.layer.side !== 'inner' ) {
							syncMesh.outlineWidth = 0;
							syncMesh.outlineOpacity = 0;
							syncMesh.outlineBlur = 0;
						}
						applyContentToTroika( syncMesh, content, layerA, passMode, syncExpand );
						applyTroikaItalicShear( syncMesh, isFccItalic( ui ) );
						if ( pass.kind === 'stroke' && pass.layer && pass.layer.side === 'inner' ) {
							const w = Math.max( 0, Number( pass.layer.width ) || 0 );
							syncMesh.outlineWidth = 0;
							syncMesh.outlineOpacity = 0;
							syncMesh.strokeWidth = w;
							syncMesh.strokeColor = stDerivedSync ? '#ffffff' : colorToTroika( contentPrimaryColor( content ) );
							syncMesh.strokeOpacity = layerA != null ? Number( layerA ) : 1;
							markTroikaHollowFill( syncMesh, true );
						} else if ( pass.kind === 'stroke' && pass.layer && pass.layer.side !== 'inner' ) {
							syncMesh.outlineWidth = 0;
							syncMesh.outlineOpacity = 0;
							syncMesh.outlineBlur = 0;
							if ( stDerivedSync ) syncMesh.color = '#ffffff';
							markTroikaHollowFill( syncMesh, false );
							if ( pass.shadowParent ) {
								const col = vLayout && vLayout.columns[ mi ]
									? vLayout.columns[ mi ]
									: { x: 0 };
								const blockTopY = vLayout ? vLayout.height / 2 : 0;
								syncMesh.position.set(
									col.x + ( Number( pass.shadowParent.offsetX ) || 0 ),
									blockTopY + ( Number( pass.shadowParent.offsetY ) || 0 ),
									syncMesh.position.z
								);
							}
						} else if ( pass.kind === 'shadow' && pass.layer ) {
							const blurSync = Math.max( 0, Number( pass.layer.diffuse ) || 0 );
							syncMesh.outlineWidth = blurSync > 1e-5
								? Math.max( 0, Number( pass.layer.width ) || 0 ) + boldExpandForUi( ui )
								: 0;
							syncMesh.outlineBlur = blurSync;
							syncMesh.outlineOpacity = layerA != null ? Number( layerA ) : 1;
							syncMesh.outlineColor = stDerivedSync
								? '#ffffff'
								: colorToTroika( contentPrimaryColor( content ) );
							markTroikaHollowFill( syncMesh, blurSync > 1e-5 );
							syncMesh.visible = ! hideOrig && ( layerA != null ? Number( layerA ) : 1 ) > 1e-4;
						}
						if ( pass.kind === 'face' ) {
							ensureFaceStencilWrite( syncMesh );
							syncMesh.visible = ! hideOrig && !( pass.layer && pass.layer.visible === false );
						} else if ( pass.kind !== 'inner' ) {
							clearStencilState( syncMesh );
						}
						if ( pass.kind === 'inner' ) {
							const sh = pass.layer || {};
							const ox = Number( sh.offsetX ) || 0;
							const oy = Number( sh.offsetY ) || 0;
							const col = contentPrimaryColor( content );
							const blurSync = Math.max( 0, Number( sh.diffuse ) || 0 );
							syncMesh.outlineColor = colorToTroika( col );
							syncMesh.outlineOpacity = layerA != null ? Number( layerA ) : 1;
							syncMesh.outlineBlur = blurSync;
							syncMesh.outlineWidth = blurSync > 1e-5
								? Math.max( 0, Number( sh.width ) || 0 ) + boldExpandForUi( ui )
								: 0;
							markTroikaHollowFill( syncMesh, blurSync > 1e-5 );
							const colLayout = vLayout && vLayout.columns[ mi ] ? vLayout.columns[ mi ] : { x: 0 };
							const blockTopY = vLayout ? vLayout.height / 2 : 0;
							syncMesh.position.set( colLayout.x + ox, blockTopY + oy, syncMesh.position.z );
							applyInnerShadowFaceMask( syncMesh, group, passMode );
						}

					} else {

						tuneMaterial( syncMesh, passMode );

					}

				} else {

					tuneMaterial( syncMesh, passMode );

				}

				if ( pass.kind === 'face' && ! syncMesh.textRenderInfo ) {

					console.warn( '[FreeFilmCut] Troika text sync finished without textRenderInfo; font may have failed to load:', fontUrl );

				}

				requestFlowerViewportRefresh();

			} );

		}

	}

}


export function applyTextTransform( group, rect ) {

	const ui = getFccUI( group ) || {};
	// Resolved overlay/RT pixel rect (bottom-left origin) for wipe metrics fallback.
	ui.rect = { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
	ui._layoutRect = ui.rect;
	group.position.set( rect.x + rect.w * 0.5, rect.y + rect.h * 0.5, group.position.z || 0 );
	const [ sx, sy, sz ] = readLocalScale( ui );
	const [ ex, ey, ez ] = readLocalEulerDegrees( ui );
	group.scale.set( sx, sy, sz );
	group.rotation.set(
		THREE.MathUtils.degToRad( ex ),
		THREE.MathUtils.degToRad( ey ),
		THREE.MathUtils.degToRad( ez ),
	);
	syncUITextContent( group, rect );

}

/**
 * Nested placement under a pixel-sized parent (Image PlaneGeometry in pixels).
 * Offset in pixels; localScale / localEulerAngles only (no 1/parentSize hack).
 */
export function applyTextTransformNested( group, rect, parentRect ) {

	const ui = getFccUI( group ) || {};
	const offsetX = ( rect.x + rect.w * 0.5 ) - ( parentRect.x + parentRect.w * 0.5 );
	const offsetY = ( rect.y + rect.h * 0.5 ) - ( parentRect.y + parentRect.h * 0.5 );
	group.position.set( offsetX, offsetY, group.position.z || 0 );
	const [ sx, sy, sz ] = readLocalScale( ui );
	const [ ex, ey, ez ] = readLocalEulerDegrees( ui );
	group.scale.set( sx, sy, sz );
	group.rotation.set(
		THREE.MathUtils.degToRad( ex ),
		THREE.MathUtils.degToRad( ey ),
		THREE.MathUtils.degToRad( ez ),
	);
	syncUITextContent( group, rect );

}
