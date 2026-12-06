# TextAnim Sidebar Auto-Key Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let already-keyable text-anim numeric fields be edited from the sidebar at the animation playhead (upsert key / ◆ create / ◆ clear), without adding `selector.seed` as a keyable path.

**Architecture:** Add write/clear helpers on `TextAnimKeys.js` that bind the active `.anim` clip (same `withObjectClip` path as default progress keys). Sidebar stops disabling keyed inputs; `onChange` upserts at `editor.getAnimPreviewTime()` when a track exists; clickable ◆ toggles first key vs clear. Animation panel already exposes playhead time and `refreshAnimPanel`.

**Tech Stack:** three.js editor JS modules, Node `node:test`, existing `freecapcut.anim` tracks / `TextAnimOverrides`.

**Spec:** `docs/superpowers/specs/2026-12-06-textanim-all-numeric-keys-design.md`

---

## File map

| File | Responsibility |
|---|---|
| `three.js/editor/js/ui/TextAnimKeys.js` | `setTextAnimKeyAtPlayhead`, `clearTextAnimFieldKeys`, playhead snap helper; **do not** add `seed` to `SELECTOR_FIELDS` |
| `three.js/editor/js/Sidebar.Object.TextAnim.js` | Editable keyed rows, ◆ toggle, write-on-change, sample display value |
| `three.js/editor/js/Animation.js` | Already has `getAnimPreviewTime` / `refreshAnimPanel` — only copy/hint tweaks if needed |
| `three.js/editor/test/textanim-keys.test.mjs` | Unit tests for write/clear and seed exclusion |

---

### Task 1: Failing tests for write / clear / no-seed

**Files:**
- Modify: `three.js/editor/test/textanim-keys.test.mjs`
- (Implementation in Task 2)

- [ ] **Step 1: Append failing tests**

Add imports (adjust `?v=` to match what `TextAnimKeys.js` currently uses once implemented; for the test file import the module under test):

```javascript
import {
	listTextAnimKeyPaths,
	setTextAnimKeyAtPlayhead,
	clearTextAnimFieldKeys,
	findTextAnimTrack,
	textAnimPath,
} from '../js/ui/TextAnimKeys.js';
import { createEmptyAnim, ensureTarget, ensureTrack, upsertKey } from '../js/anim/FreeCapCutAnimCore.js';
```

If `createEmptyAnim` is not exported from Core, use:

```javascript
import { normalizeAnim } from '../js/anim/FreeCapCutAnimCore.js';
```

and build a minimal editor stub + clip as below.

Append:

```javascript
function fakeEditorWithClip( object ) {

	const clip = normalizeAnim( {
		name: 'TestAnim',
		fps: 30,
		duration: 2,
		loop: 'clamp',
		targets: [ { objectUuid: object.uuid, tracks: [] } ],
	} );
	return {
		activeFreecapcutAnim: clip,
		freecapcutAnims: [ clip ],
		getAnimPreviewTime: () => 0.5,
		scene: { getObjectByProperty: ( k, v ) => ( v === object.uuid ? object : null ) },
	};

}

test( 'listTextAnimKeyPaths omits selector.seed', () => {

	const anim = createDefaultTextAnim();
	anim.enabled = true;
	const c = createDefaultComponent( anim, 'charIn' );
	anim.components.push( c );
	const object = { uuid: 't1', userData: { fccUI: { type: 'text', textAnim: anim } } };
	const paths = listTextAnimKeyPaths( object ).map( ( p ) => p.path );
	assert.ok( paths.some( ( p ) => p.endsWith( '.selector.delay' ) ) );
	assert.ok( ! paths.some( ( p ) => p.endsWith( '.selector.seed' ) ) );

} );

test( 'setTextAnimKeyAtPlayhead upserts and updates same frame', () => {

	const anim = createDefaultTextAnim();
	anim.enabled = true;
	const c = createDefaultComponent( anim, 'wave' );
	anim.components.push( c );
	const object = {
		uuid: 't2',
		userData: {
			fccUI: { type: 'text', textAnim: anim },
			freecapcutAnimController: { enabled: true, clipId: 'TestAnim' },
		},
	};
	const editor = fakeEditorWithClip( object );
	const path = textAnimPath( c.id, 'freq' );
	setTextAnimKeyAtPlayhead( editor, object, path, 2 );
	let tr = findTextAnimTrack( editor, object.uuid, path );
	assert.ok( tr && tr.keys.length >= 1 );
	const t0 = tr.keys[ 0 ].t;
	assert.equal( tr.keys[ 0 ].v, 2 );
	setTextAnimKeyAtPlayhead( editor, object, path, 3.5, t0 );
	tr = findTextAnimTrack( editor, object.uuid, path );
	assert.equal( tr.keys.length, 1 );
	assert.equal( tr.keys[ 0 ].v, 3.5 );

} );

test( 'clearTextAnimFieldKeys removes the track', () => {

	const anim = createDefaultTextAnim();
	anim.enabled = true;
	const c = createDefaultComponent( anim, 'wave' );
	anim.components.push( c );
	const object = {
		uuid: 't3',
		userData: {
			fccUI: { type: 'text', textAnim: anim },
			freecapcutAnimController: { enabled: true, clipId: 'TestAnim' },
		},
	};
	const editor = fakeEditorWithClip( object );
	const path = textAnimPath( c.id, 'speed' );
	setTextAnimKeyAtPlayhead( editor, object, path, 1.25, 0.2 );
	assert.ok( findTextAnimTrack( editor, object.uuid, path ) );
	clearTextAnimFieldKeys( editor, object.uuid, path );
	assert.equal( findTextAnimTrack( editor, object.uuid, path ), null );

} );
```

Note: `setTextAnimKeyAtPlayhead(editor, object, path, value, tOptional)` — 5th arg optional absolute time (seconds) so tests do not depend on Animation snap internals.

- [ ] **Step 2: Run tests — expect FAIL**

Run:

```bash
node --test three.js/editor/test/textanim-keys.test.mjs
```

Expected: FAIL — `setTextAnimKeyAtPlayhead` / `clearTextAnimFieldKeys` not exported (or not defined).

- [ ] **Step 3: Commit failing tests only**

```bash
git add three.js/editor/test/textanim-keys.test.mjs
git commit -m "test(textanim): cover playhead upsert and exclude selector.seed"
```

---

### Task 2: Implement TextAnimKeys write / clear APIs

**Files:**
- Modify: `three.js/editor/js/ui/TextAnimKeys.js`
- Test: `three.js/editor/test/textanim-keys.test.mjs`

- [ ] **Step 1: Add imports needed for mapping time**

At top of `TextAnimKeys.js`, extend the FreeCapCutAnimCore import:

```javascript
import {
	ensureObjectAnimClip,
	ensureTarget,
	ensureTrack,
	upsertKey,
	recomputeDuration,
	listEditorAnimClips,
	mapAnimTime,
	TEXTANIM_PATH_PREFIX,
} from '../anim/FreeCapCutAnimCore.js?v=fcc-anim-20';
```

Bump `?v=` on this file’s consumers later if the editor uses cache-busting (Sidebar import `?v=fcc-ui-146` → bump when wiring).

- [ ] **Step 2: Implement helpers (do not add seed to SELECTOR_FIELDS)**

Keep `SELECTOR_FIELDS` as start/end/amount/delay only.

Add after `withObjectClip`:

```javascript
function resolvePlayheadTime( editor, tOpt ) {

	if ( Number.isFinite( tOpt ) ) return Math.max( 0, Number( tOpt ) );
	const clip = editor && editor.activeFreecapcutAnim;
	const raw = ( editor && typeof editor.getAnimPreviewTime === 'function' )
		? Number( editor.getAnimPreviewTime() ) || 0
		: 0;
	if ( ! clip ) return Math.max( 0, raw );
	const fps = Number( clip.fps ) > 0 ? Number( clip.fps ) : 30;
	const mapped = mapAnimTime( raw, clip.duration, clip.loop );
	return Math.round( mapped * fps ) / fps;

}

/**
 * Upsert a textAnim.* key on the active clip at the animation playhead.
 * @param {number} [tOpt] absolute seconds; defaults to snapped getAnimPreviewTime()
 */
export function setTextAnimKeyAtPlayhead( editor, object, path, value, tOpt ) {

	if ( ! editor || ! object || ! path || ! Number.isFinite( Number( value ) ) ) return null;
	const t = resolvePlayheadTime( editor, tOpt );
	const v = Number( value );
	return withObjectClip( editor, object, ( clip, target ) => {

		const tr = ensureTrack( target, path );
		upsertKey( tr, t, v );

	} );

}

/** Remove this path's track from every in-memory editor clip. @returns {number} removed tracks */
export function clearTextAnimFieldKeys( editor, objectUuid, path ) {

	if ( ! editor || ! objectUuid || ! path ) return 0;
	let removed = 0;
	for ( const clip of listEditorAnimClips( editor ) ) {

		for ( const tg of ( clip && clip.targets ) || [] ) {

			if ( ! tg || tg.objectUuid !== objectUuid || ! Array.isArray( tg.tracks ) ) continue;
			const before = tg.tracks.length;
			tg.tracks = tg.tracks.filter( ( tr ) => ! ( tr && tr.path === path ) );
			removed += before - tg.tracks.length;

		}

	}
	return removed;

}
```

- [ ] **Step 3: Run tests — expect PASS**

```bash
node --test three.js/editor/test/textanim-keys.test.mjs
```

Expected: all pass (including the three new ones).

If `listTextAnimKeyPaths` test fails because `isUIText` rejects the stub, set `userData.fccUI.type = 'text'` and any other fields `isUIText` / `getFccUI` require (inspect `UIConstants.js`). Adjust the fake object until the list test runs; do **not** add seed to keyable fields to make a different assertion pass.

- [ ] **Step 4: Commit**

```bash
git add three.js/editor/js/ui/TextAnimKeys.js three.js/editor/test/textanim-keys.test.mjs
git commit -m "feat(textanim): upsert and clear keys at animation playhead"
```

---

### Task 3: Sidebar — editable keyed values + ◆ toggle

**Files:**
- Modify: `three.js/editor/js/Sidebar.Object.TextAnim.js`
- Modify import `?v=` on TextAnimKeys if cache-bust required

- [ ] **Step 1: Update imports and file header comment**

Replace the “keyed is read-only” header with: keyed fields stay editable; change writes a key at the playhead; ◆ creates/clears tracks.

Extend import from TextAnimKeys:

```javascript
import {
	addDefaultProgressKeys,
	removeTextAnimComponentTracks,
	findTextAnimTrack,
	migrateTextAnimTimesOn,
	textAnimPath,
	setTextAnimKeyAtPlayhead,
	clearTextAnimFieldKeys,
} from './ui/TextAnimKeys.js?v=fcc-ui-147';
```

Also import sample opts if needed for display:

```javascript
import { getTextAnimSampleOpts } from './ui/TextAnimOverrides.js';
```

(If Overrides path/version differs in this tree, match existing editor imports.)

- [ ] **Step 2: Replace markKeyed / add write helper**

```javascript
function playheadSample( comp, field, fallback ) {

	const obj = currentText();
	const values = obj ? getTextAnimSampleOpts( obj ).values : null;
	if ( values ) {

		const v = values.get( comp.id + '.' + field );
		if ( v !== undefined ) return v;

	}
	return fallback;

}

function writeField( comp, field, value, staticApply ) {

	const obj = currentText();
	const path = textAnimPath( comp.id, field );
	if ( obj && isKeyed( comp, field ) ) {

		setTextAnimKeyAtPlayhead( editor, obj, path, value );
		refreshAnimPanel();
		dirty( false );
		return;

	}
	staticApply( value );
	dirty( false );

}

function toggleKey( comp, field, currentValue ) {

	const obj = currentText();
	if ( ! obj ) return;
	const path = textAnimPath( comp.id, field );
	if ( isKeyed( comp, field ) ) {

		clearTextAnimFieldKeys( editor, obj.uuid, path );
		// bake last displayed value into static
		const parts = field.split( '.' );
		if ( parts[ 0 ] === 'selector' && comp.selector ) comp.selector[ parts[ 1 ] ] = currentValue;
		else if ( field === 'enabled' ) { /* component enabled handled elsewhere */ }
		else if ( field === 'progress' ) { /* progress is track-only; no static */ }
		else comp.params[ field ] = currentValue;
		refreshAnimPanel();
		dirty( true );
		return;

	}
	setTextAnimKeyAtPlayhead( editor, obj, path, currentValue );
	refreshAnimPanel();
	dirty( true );

}

function markKeyed( row, inputs, onDiamondClick ) {

	const label = row.dom.firstChild;
	if ( label ) {

		label.textContent = '◆ ' + String( label.textContent || '' ).replace( /^◆\s*/, '' );
		label.style.cursor = 'pointer';
		label.title = t(
			'Click ◆ to clear keys. Edit value to key at playhead.',
			'点击 ◆ 清除关帧；改数值会在播放头写关帧',
		);
		label.onclick = ( e ) => {

			e.preventDefault();
			e.stopPropagation();
			if ( onDiamondClick ) onDiamondClick();

		};

	}
	row.dom.title = label ? label.title : '';
	// Do NOT disable inputs.

}
```

For unkeyed rows that should still offer ◆ to create first key, add a muted ◆ control:

```javascript
function markKeyable( row, onDiamondClick ) {

	const label = row.dom.firstChild;
	if ( ! label || ! onDiamondClick ) return;
	if ( String( label.textContent || '' ).indexOf( '◆' ) === 0 ) return;
	label.textContent = '◇ ' + label.textContent;
	label.style.cursor = 'pointer';
	label.title = t( 'Click to add key at playhead', '点击在播放头添加关帧' );
	label.onclick = ( e ) => {

		e.preventDefault();
		e.stopPropagation();
		onDiamondClick();

	};

}
```

- [ ] **Step 3: Wire addNumber**

```javascript
function addNumber( parent, label, value, onChange, range, step, precision, width, keyed, onDiamondClick ) {

	const row = labelRow( parent, label );
	const n = new UINumber( value )
		.setRange( range[ 0 ], range[ 1 ] )
		.setPrecision( precision != null ? precision : 2 )
		.setStep( step != null ? step : 0.01 )
		.setWidth( width || '56px' )
		.onChange( () => {

			onChange( n.getValue() );

		} );
	row.add( n );
	if ( keyed ) markKeyed( row, [ n ], onDiamondClick );
	else if ( onDiamondClick ) markKeyable( row, onDiamondClick );
	return n;

}
```

- [ ] **Step 4: Wire selector delay/amount/start/end and numeric params**

For each existing `addNumber(..., isKeyed(comp,'selector.delay'))` style call, change to:

```javascript
const field = 'selector.delay';
const keyed = isKeyed( comp, field );
const shown = keyed ? playheadSample( comp, field, comp.selector.delay ) : comp.selector.delay;
addNumber( cardBody, t( 'Stagger', '错开' ), shown,
	( v ) => {

		const clamped = Math.max( 0, Math.min( 1, v ) );
		writeField( comp, field, clamped, ( x ) => { comp.selector.delay = x; } );

	},
	[ 0, 1 ], 0.02, 2, '48px', keyed,
	() => toggleKey( comp, field, /* read current control or */ playheadSample( comp, field, comp.selector.delay ) ),
);
```

Repeat for `selector.amount`, `selector.start`, `selector.end`, and each numeric `comp.params[key]` row.

**Do not** pass `onDiamondClick` / writeField for `selector.seed` — keep static-only:

```javascript
addNumber( cardBody, t( 'Seed', '种子' ), comp.selector.seed,
	( v ) => { comp.selector.seed = Math.floor( v ) || 1; dirty( false ); },
	[ 0, 9999 ], 1, 0, '48px', false );
```

Bool params: keep checkbox enabled when keyed; onChange → `writeField(comp, key, cb.getValue() ? 1 : 0, (x) => { comp.params[key] = !!x; })`; diamond toggles with 0/1.

- [ ] **Step 5: Update tip strings**

Change the stack hint that says “◆ = 已 K 帧，在动画编辑器中修改” to mention sidebar edit + ◆ clear / ◇ add.

- [ ] **Step 6: Smoke-check in browser (manual)**

1. Open editor, select UIText with charIn/wave, open Animation panel, scrub to a mid frame.
2. Click ◇ on Stagger → track appears; change value → key at playhead updates.
3. Scrub elsewhere, change again → second key.
4. Click ◆ → track gone; further edits only change static.
5. Confirm Seed has no ◇/◆ keying.
6. Confirm anim dropdown still lists delay/amount not seed.

- [ ] **Step 7: Commit**

```bash
git add three.js/editor/js/Sidebar.Object.TextAnim.js
git commit -m "feat(editor): sidebar auto-key textanim numerics at playhead"
```

---

### Task 4: Copy polish on Animation panel (optional small)

**Files:**
- Modify: `three.js/editor/js/Animation.js` only if a user-visible string still says text-anim keys must be edited only in the panel.

- [ ] **Step 1: Grep and fix misleading copy**

```bash
rg -n "动画编辑器中修改|edit in the animation|Text anim keys" three.js/editor/js/Animation.js three.js/editor/js/Sidebar.Object.TextAnim.js three.js/editor/js/Strings.js
```

Update any string that contradicts sidebar editability. No logic change required — `getAnimPreviewTime` / `refreshAnimPanel` already exist.

- [ ] **Step 2: Re-run unit tests**

```bash
node --test three.js/editor/test/textanim-keys.test.mjs
```

Expected: PASS.

- [ ] **Step 3: Commit if anything changed**

```bash
git add three.js/editor/js/Animation.js three.js/editor/js/Strings.js three.js/editor/js/Sidebar.Object.TextAnim.js
git commit -m "docs(editor): clarify textanim keys editable in sidebar"
```

If grep finds nothing to change, skip commit.

---

## Spec coverage checklist

| Spec item | Task |
|---|---|
| No `selector.seed` keying | Task 1 test + Task 2 leave SELECTOR_FIELDS unchanged + Task 3 seed static |
| `setTextAnimKeyAtPlayhead` | Task 2 |
| `clearTextAnimFieldKeys` | Task 2 |
| Sidebar editable when keyed | Task 3 |
| ◆ create / clear | Task 3 |
| Playhead sample display | Task 3 `playheadSample` |
| Use existing playhead API | Task 2 `getAnimPreviewTime` |
| No NLE / format bump | — out of scope |
| Anim dropdown unchanged list | covered by listTextAnimKeyPaths (no seed) |

## Placeholder / consistency review

- API name: `setTextAnimKeyAtPlayhead(editor, object, path, value, tOpt?)` — used in Tasks 1–3.
- Playhead: `editor.getAnimPreviewTime` (already on Animation.js), not a new `getAnimPlayheadTime`.
- Seed excluded everywhere.
