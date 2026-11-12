# Electron Windows Portable (v0.01) — Design

**Date:** 2026-11-12  
**Status:** Approved for planning  
**Product version:** v0.01 (package / About string; npm semver `0.0.1`)

## Goal

Ship a **Windows x64 portable** distribution of FreeFilmCut that users can unzip and run without installing Python, Bun, or Docker. One Electron binary powers two shortcuts: the NLE editor and the Three.js asset editor. Login / cloud remain out of scope for v0.01.

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| Shell | Electron (not Tauri / GPUI) |
| Apps in package | NLE + asset editor |
| Auth / cloud | Offline-first; login later |
| Launch UX | Two shortcuts → same `FreeFilmCut.exe` with `--app=nle` / `--app=editor` |
| Distribution | Portable folder / zip only (no NSIS installer) |
| Branding | FreeFilmCut logo (`apps/web/public/logos/freefilmcut/logo.png`) |
| Version label | **v0.01** |

## Architecture

```
Shortcut (--app=nle) ──┐
                       ├─► FreeFilmCut.exe (Electron main)
Shortcut (--app=editor)┘         │
                                 ├─ start local NLE server (Next standalone) when needed
                                 ├─ start local static server for three.js/editor when needed
                                 └─ open BrowserWindow → http://127.0.0.1:<port>/...
```

### Process model

1. User double-clicks a shortcut → Electron main starts with `--app=nle` or `--app=editor`.
2. Main process starts **only the service required for that app** (preferred for v0.01 to keep ports and teardown simple). Optional later: warm both services.
3. Main opens a window loading the local URL (NLE: projects entry; editor: `/editor/`).
4. On window close / app quit, main stops child servers it started and exits (no orphan listeners on the default ports).

### Local services

| App | Runtime in portable build | Notes |
|-----|---------------------------|--------|
| NLE | Next.js `output: "standalone"` already configured in `apps/web` | Spawn Node (bundled or Electron-adjacent) against standalone `server.js`. Desktop env disables mandatory auth / remote DB. |
| Asset editor | Static file server inside Electron main (or tiny Node static server) | Serves packaged `three.js/editor` (+ required sibling assets). **No Python** on the user machine. |

Default ports match current bats where practical (`3000` NLE, `5174` editor). On conflict, pick a free port and open that URL.

## Repository layout

```
freefilmcut/apps/desktop-electron/
  package.json              # electron, electron-builder; version 0.0.1
  main/                     # main process: args, servers, windows, quit cleanup
  resources/                # icon.ico / png from FreeFilmCut logo
  scripts/build-portable.mjs
```

Existing `apps/desktop` (GPUI stub) is **unchanged** for v0.01; Electron lives beside it as `desktop-electron`.

## Portable artifact (user-facing)

```
FreeFilmCut-0.01-win-x64/
  FreeFilmCut.exe
  FreeFilmCut.lnk                    # --app=nle
  FreeFilmCut 特效编辑器.lnk         # --app=editor
  resources/app/
    nle/                             # Next standalone + static assets
    editor/                          # three.js editor static tree
    electron-main/
```

Built with `electron-builder` **portable** (zip and/or unpacked dir). No NSIS.

Developer entry: one script under `desktop-electron` that:

1. Builds `@opencut/web` standalone  
2. Copies asset-editor static files into the package tree  
3. Runs electron-builder for win-x64 portable  

## Offline scope (v0.01)

### In scope

- Unzip-and-run on a clean PC (no Python / Bun / Docker)
- NLE: local projects, timeline, preview, export (existing local project path)
- Asset editor: open, author, export `.vfxpack`
- Two shortcuts / two windows
- Version **v0.01** in package name, window title, and About
- FreeFilmCut logo as app icon

### Out of scope

- Login, accounts, cloud sync
- Bundled PostgreSQL / Redis / Docker
- Auto-update and code signing (SmartScreen “unknown publisher” is acceptable with docs note)
- NSIS / MSI installer
- Shipping large beauty / Whisper model weights inside the zip (optional download when online; offline → skip / message)

### Desktop mode for NLE

Next still contains auth/DB-oriented code. Portable launch must set env (or a `DESKTOP_OFFLINE=1` flag) so:

- `/projects` is reachable without sign-in
- Missing `DATABASE_URL` / Redis does not block core editing

Exact flag name and which routes/middleware branch are implementation details for the plan; the requirement is **no forced login for local edit**.

## Error handling

- Port in use → bind next free port; log chosen ports  
- Child server crash → show a simple dialog with log path / stderr snippet; quit cleanly  
- Missing packaged `nle/` or `editor/` → fail fast with a clear message (corrupt extract)

## Testing / acceptance

1. One documented build command produces `FreeFilmCut-0.01-win-x64` portable output.  
2. On a machine without Python / Bun / Docker:  
   - NLE shortcut opens editor and allows local project workflow  
   - Asset-editor shortcut opens editor and can export a `.vfxpack`  
3. UI shows **v0.01**; icon is FreeFilmCut logo.  
4. Closing the window stops the servers started for that session (ports free afterward).  
5. Core editing works with no cloud DB / login configured.

## Non-goals reminder

Do not migrate the GPUI `apps/desktop` stub in this milestone. Do not change the web product’s online Vercel path except for minimal desktop/offline guards needed by the portable shell.
