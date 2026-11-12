# Electron Windows Portable (v0.01) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce a Windows x64 portable unzip-and-run package (`FreeFilmCut-0.01-win-x64`) with one Electron binary and two launchers for NLE + asset editor, offline-first, version **v0.01**.

**Architecture:** `freefilmcut/apps/desktop-electron` owns Electron main. On `--app=nle` it spawns Next standalone (`node server.js`) and opens a window; on `--app=editor` it serves packaged `three.js` static files (correct `.mjs` MIME) and opens `/editor/`. `electron-builder` portable output + `.cmd` launchers (zip-safe substitute for `.lnk`).

**Tech Stack:** Electron, electron-builder, Node (Next standalone), Node `http` static server, Bun for web build, PowerShell/Node for icon + packaging scripts.

**Spec:** `docs/superpowers/specs/2026-11-12-electron-windows-portable-design.md`

---

## File map

| File | Responsibility |
|------|----------------|
| `freefilmcut/apps/desktop-electron/package.json` | Electron app metadata `0.0.1`, scripts, electron-builder config |
| `freefilmcut/apps/desktop-electron/main/parse-app-arg.js` | Parse `--app=nle\|editor` (default `nle`) |
| `freefilmcut/apps/desktop-electron/main/ports.js` | Prefer port + fallback to free port |
| `freefilmcut/apps/desktop-electron/main/static-server.js` | Threaded-ish static server; force JS MIME for `.mjs`/`.js` |
| `freefilmcut/apps/desktop-electron/main/nle-server.js` | Spawn Next standalone with desktop env |
| `freefilmcut/apps/desktop-electron/main/paths.js` | Resolve packaged `nle/` / `editor/` roots (dev vs asar/resources) |
| `freefilmcut/apps/desktop-electron/main/index.js` | App lifecycle: start service → window → quit cleanup |
| `freefilmcut/apps/desktop-electron/main/__tests__/*.test.js` | Pure-unit tests for parse/ports/paths MIME |
| `freefilmcut/apps/desktop-electron/resources/icon.png` | Copied FreeFilmCut logo |
| `freefilmcut/apps/desktop-electron/resources/icon.ico` | Generated multi-size ICO |
| `freefilmcut/apps/desktop-electron/scripts/build-portable.mjs` | Build web → stage → electron-builder |
| `freefilmcut/apps/desktop-electron/scripts/stage-resources.mjs` | Copy standalone + editor tree + write `.cmd` launchers |
| `freefilmcut/apps/desktop-electron/scripts/make-icon.mjs` | PNG → ICO (or document `png-to-ico`) |
| `freefilmcut/apps/desktop-electron/README.md` | Build + run + SmartScreen note |
| `freefilmcut/package.json` | Optional script alias `build:desktop-portable` |
| `freefilmcut/apps/web` | Only if needed: `DESKTOP_OFFLINE=1` / placeholder env so standalone boots without real DB |

**Workspace note:** `freefilmcut/package.json` workspaces are `apps/*`. Adding `desktop-electron/package.json` pulls it into Bun workspaces. Prefer installing Electron deps with **npm inside `desktop-electron`** and keep that package `"private": true`. If Bun hoist fights Electron, set workspaces explicitly to `["apps/web", "packages/*"]` (GPUI `apps/desktop` has no `package.json` today).

**Launcher note:** Spec mentioned `.lnk`. Portable zips often break shortcuts. Ship:

- `FreeFilmCut.cmd` → `FreeFilmCut.exe --app=nle`
- `FreeFilmCut 特效编辑器.cmd` → `FreeFilmCut.exe --app=editor`

Same dual-entry UX; document as the portable form of “two shortcuts”.

---

### Task 1: Scaffold `desktop-electron` package

**Files:**
- Create: `freefilmcut/apps/desktop-electron/package.json`
- Create: `freefilmcut/apps/desktop-electron/main/index.js` (stub)
- Create: `freefilmcut/apps/desktop-electron/README.md`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "@freefilmcut/desktop-electron",
  "version": "0.0.1",
  "private": true,
  "description": "FreeFilmCut Windows portable shell (Electron) v0.01",
  "main": "main/index.js",
  "scripts": {
    "start": "electron . --app=nle",
    "start:editor": "electron . --app=editor",
    "test": "node --test main/__tests__",
    "make-icon": "node scripts/make-icon.mjs",
    "stage": "node scripts/stage-resources.mjs",
    "dist:portable": "node scripts/build-portable.mjs"
  },
  "build": {
    "appId": "com.freefilmcut.app",
    "productName": "FreeFilmCut",
    "copyright": "FreeFilmCut",
    "directories": {
      "output": "dist",
      "buildResources": "resources"
    },
    "files": [
      "main/**/*",
      "package.json"
    ],
    "extraResources": [
      { "from": "staged/nle", "to": "nle" },
      { "from": "staged/editor", "to": "editor" }
    ],
    "win": {
      "icon": "resources/icon.ico",
      "target": [{ "target": "portable", "arch": ["x64"] }]
    },
    "portable": {
      "artifactName": "FreeFilmCut-0.01-win-x64.exe"
    }
  },
  "devDependencies": {
    "electron": "^35.0.0",
    "electron-builder": "^26.0.0",
    "png-to-ico": "^2.1.8"
  }
}
```

- [ ] **Step 2: Stub main that only logs argv and quits after 1s (sanity)**

```js
// main/index.js
const { app } = require("electron");
console.log("[FreeFilmCut]", process.argv.join(" "));
app.whenReady().then(() => {
  console.log("v0.01 stub ready");
  setTimeout(() => app.quit(), 500);
});
```

- [ ] **Step 3: Install deps**

Run (from `freefilmcut/apps/desktop-electron`):

```bash
npm install
```

Expected: `node_modules/electron` present; no Bun workspace errors. If Bun at repo root tries to link this package and fails, narrow `freefilmcut/package.json` workspaces to `["apps/web","packages/*"]` and re-run `bun install` at `freefilmcut/`.

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/desktop-electron/package.json freefilmcut/apps/desktop-electron/main/index.js freefilmcut/apps/desktop-electron/README.md freefilmcut/package.json
git commit -m "Scaffold Electron portable shell package for FreeFilmCut v0.01."
```

---

### Task 2: Parse `--app` + path helpers (TDD)

**Files:**
- Create: `freefilmcut/apps/desktop-electron/main/parse-app-arg.js`
- Create: `freefilmcut/apps/desktop-electron/main/paths.js`
- Create: `freefilmcut/apps/desktop-electron/main/__tests__/parse-app-arg.test.js`
- Create: `freefilmcut/apps/desktop-electron/main/__tests__/paths.test.js`

- [ ] **Step 1: Write failing tests**

```js
// main/__tests__/parse-app-arg.test.js
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parseAppArg } = require("../parse-app-arg");

describe("parseAppArg", () => {
  it("defaults to nle", () => {
    assert.equal(parseAppArg(["electron", "."]), "nle");
  });
  it("reads --app=editor", () => {
    assert.equal(parseAppArg(["electron", ".", "--app=editor"]), "editor");
  });
  it("reads --app nle", () => {
    assert.equal(parseAppArg(["electron", ".", "--app", "nle"]), "nle");
  });
  it("rejects unknown as nle with note via return shape", () => {
    assert.equal(parseAppArg(["electron", ".", "--app=nope"]), "nle");
  });
});
```

```js
// main/__tests__/paths.test.js
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { resolveResourceRoots } = require("../paths");

describe("resolveResourceRoots", () => {
  it("uses staged dirs in unpackaged mode", () => {
    const roots = resolveResourceRoots({
      isPackaged: false,
      appPath: path.join("C:/repo/apps/desktop-electron"),
      resourcesPath: path.join("C:/repo/apps/desktop-electron"),
    });
    assert.match(roots.nle.replace(/\\/g, "/"), /staged\/nle$/);
    assert.match(roots.editor.replace(/\\/g, "/"), /staged\/editor$/);
  });
  it("uses process.resourcesPath when packaged", () => {
    const roots = resolveResourceRoots({
      isPackaged: true,
      appPath: "C:/app/resources/app.asar",
      resourcesPath: "C:/app/resources",
    });
    assert.equal(roots.nle.replace(/\\/g, "/"), "C:/app/resources/nle");
    assert.equal(roots.editor.replace(/\\/g, "/"), "C:/app/resources/editor");
  });
});
```

- [ ] **Step 2: Run tests — expect FAIL**

```bash
cd freefilmcut/apps/desktop-electron && npm test
```

Expected: cannot find module / FAIL

- [ ] **Step 3: Implement**

```js
// main/parse-app-arg.js
function parseAppArg(argv) {
  const args = argv.slice(1);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--app=")) {
      const v = a.slice("--app=".length);
      return v === "editor" ? "editor" : "nle";
    }
    if (a === "--app") {
      const v = args[i + 1];
      return v === "editor" ? "editor" : "nle";
    }
  }
  return "nle";
}
module.exports = { parseAppArg };
```

```js
// main/paths.js
const path = require("node:path");

function resolveResourceRoots({ isPackaged, appPath, resourcesPath }) {
  if (isPackaged) {
    return {
      nle: path.join(resourcesPath, "nle"),
      editor: path.join(resourcesPath, "editor"),
    };
  }
  const base = appPath; // desktop-electron root
  return {
    nle: path.join(base, "staged", "nle"),
    editor: path.join(base, "staged", "editor"),
  };
}

module.exports = { resolveResourceRoots };
```

- [ ] **Step 4: Run tests — expect PASS**

```bash
npm test
```

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/desktop-electron/main
git commit -m "Add Electron app-arg and resource path helpers with tests."
```

---

### Task 3: Port picker + static editor server (TDD)

**Files:**
- Create: `freefilmcut/apps/desktop-electron/main/ports.js`
- Create: `freefilmcut/apps/desktop-electron/main/static-server.js`
- Create: `freefilmcut/apps/desktop-electron/main/__tests__/ports.test.js`
- Create: `freefilmcut/apps/desktop-electron/main/__tests__/static-server-mime.test.js`

- [ ] **Step 1: Failing tests for preferred port + MIME map**

```js
// main/__tests__/ports.test.js
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { findFreePort } = require("../ports");

describe("findFreePort", () => {
  it("returns preferred when free", async () => {
    const p = await findFreePort(39111);
    assert.equal(p, 39111);
  });
  it("falls back when preferred is taken", async () => {
    const blocker = net.createServer();
    await new Promise((r) => blocker.listen(39112, "127.0.0.1", r));
    try {
      const p = await findFreePort(39112);
      assert.notEqual(p, 39112);
      assert.ok(p > 0);
    } finally {
      await new Promise((r) => blocker.close(r));
    }
  });
});
```

```js
// main/__tests__/static-server-mime.test.js
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { contentTypeForPath } = require("../static-server");

describe("contentTypeForPath", () => {
  it("maps .mjs to application/javascript", () => {
    assert.equal(contentTypeForPath("/x/foo.mjs"), "application/javascript");
  });
  it("maps .js to application/javascript", () => {
    assert.equal(contentTypeForPath("/x/foo.js"), "application/javascript");
  });
  it("maps .wasm", () => {
    assert.equal(contentTypeForPath("/x/a.wasm"), "application/wasm");
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
npm test
```

- [ ] **Step 3: Implement ports + static server**

```js
// main/ports.js
const net = require("node:net");

function canListen(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.once("listening", () => s.close(() => resolve(true)));
    s.listen(port, host);
  });
}

async function findFreePort(preferred, host = "127.0.0.1") {
  if (await canListen(preferred, host)) return preferred;
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, host, () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.once("error", reject);
  });
}

module.exports = { findFreePort, canListen };
```

```js
// main/static-server.js
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".glb": "model/gltf-binary",
  ".map": "application/json",
};

function contentTypeForPath(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME[ext] || "application/octet-stream";
}

function startStaticServer({ rootDir, port, host = "127.0.0.1" }) {
  const root = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    try {
      const u = new URL(req.url || "/", `http://${host}`);
      let rel = decodeURIComponent(u.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const filePath = path.normalize(path.join(root, rel));
      if (!filePath.startsWith(root)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        res.writeHead(200, { "Content-Type": contentTypeForPath(filePath) });
        res.end(data);
      });
    } catch {
      res.writeHead(500);
      res.end("Error");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      resolve({
        port,
        close: () =>
          new Promise((r, j) => server.close((e) => (e ? j(e) : r()))),
      });
    });
  });
}

module.exports = { contentTypeForPath, startStaticServer };
```

- [ ] **Step 4: Run tests — PASS**

```bash
npm test
```

- [ ] **Step 5: Commit**

```bash
git add freefilmcut/apps/desktop-electron/main
git commit -m "Add local port picker and asset-editor static server."
```

---

### Task 4: NLE standalone launcher + desktop env

**Files:**
- Create: `freefilmcut/apps/desktop-electron/main/nle-server.js`
- Create: `freefilmcut/apps/desktop-electron/main/desktop-env.js`
- Create: `freefilmcut/apps/desktop-electron/main/__tests__/desktop-env.test.js`
- Modify (only if standalone crashes without DB): minimal guard in web — prefer env-only first

- [ ] **Step 1: Test desktop env shape**

```js
// main/__tests__/desktop-env.test.js
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { buildDesktopEnv } = require("../desktop-env");

describe("buildDesktopEnv", () => {
  it("sets DESKTOP_OFFLINE and placeholder secrets", () => {
    const env = buildDesktopEnv({ port: 3000, base: {} });
    assert.equal(env.DESKTOP_OFFLINE, "1");
    assert.equal(env.PORT, "3000");
    assert.equal(env.HOSTNAME, "127.0.0.1");
    assert.ok(env.BETTER_AUTH_SECRET);
    assert.ok(env.DATABASE_URL);
    assert.equal(env.NEXT_PUBLIC_SITE_URL, "http://127.0.0.1:3000");
  });
});
```

- [ ] **Step 2: Implement**

```js
// main/desktop-env.js
function buildDesktopEnv({ port, base = process.env }) {
  return {
    ...base,
    DESKTOP_OFFLINE: "1",
    NODE_ENV: "production",
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
    NEXT_PUBLIC_SITE_URL: `http://127.0.0.1:${port}`,
    NEXT_PUBLIC_USE_THREE: base.NEXT_PUBLIC_USE_THREE || "1",
    BETTER_AUTH_SECRET:
      base.BETTER_AUTH_SECRET || "freefilmcut-desktop-offline-v001",
    // Placeholder so modules that read env at boot do not throw.
    // Core NLE UI uses local project storage; cloud routes may fail until login ships.
    DATABASE_URL:
      base.DATABASE_URL ||
      "postgresql://opencut:opencut@127.0.0.1:5432/opencut",
    UPSTASH_REDIS_REST_URL: base.UPSTASH_REDIS_REST_URL || "http://127.0.0.1:9",
    UPSTASH_REDIS_REST_TOKEN: base.UPSTASH_REDIS_REST_TOKEN || "desktop-offline",
  };
}
module.exports = { buildDesktopEnv };
```

```js
// main/nle-server.js
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const { buildDesktopEnv } = require("./desktop-env");

function waitForHttp(url, { timeoutMs = 60000, intervalMs = 300 } = {}) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`NLE server did not become ready: ${url}`));
        } else {
          setTimeout(tick, intervalMs);
        }
      });
    };
    tick();
  });
}

async function startNleServer({ nleRoot, port, nodeBinary = process.execPath }) {
  const serverJs = path.join(nleRoot, "server.js");
  if (!fs.existsSync(serverJs)) {
    throw new Error(`Missing Next standalone server.js at ${serverJs}`);
  }
  // Prefer system `node` for Next; Electron's execPath is not Node.
  const nodeCmd = process.env.FREEFILMCUT_NODE || "node";
  const child = spawn(nodeCmd, ["server.js"], {
    cwd: nleRoot,
    env: buildDesktopEnv({ port }),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr.on("data", (b) => {
    stderr += b.toString();
  });
  child.stdout.on("data", () => {});
  const url = `http://127.0.0.1:${port}/projects`;
  try {
    await waitForHttp(url);
  } catch (e) {
    child.kill();
    throw new Error(`${e.message}\n${stderr.slice(-2000)}`);
  }
  return {
    port,
    url,
    stop: () =>
      new Promise((resolve) => {
        if (child.killed) return resolve();
        child.once("exit", () => resolve());
        child.kill();
        setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {}
          resolve();
        }, 3000);
      }),
  };
}

module.exports = { startNleServer, waitForHttp };
```

**Important:** Portable builds cannot rely on a system-wide `node`. Task 8 must **bundle a Node win-x64 binary** into `resources/node/` (or use `electron-builder` extraResources) and point `FREEFILMCUT_NODE` at it from main. For local `npm start` during Task 4–5, system Node is fine.

- [ ] **Step 3: `npm test` PASS**

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/desktop-electron/main
git commit -m "Add Next standalone launcher and desktop offline env."
```

---

### Task 5: Electron main window + lifecycle

**Files:**
- Modify: `freefilmcut/apps/desktop-electron/main/index.js`

- [ ] **Step 1: Wire full main**

```js
const { app, BrowserWindow, dialog } = require("electron");
const path = require("node:path");
const { parseAppArg } = require("./parse-app-arg");
const { resolveResourceRoots } = require("./paths");
const { findFreePort } = require("./ports");
const { startStaticServer } = require("./static-server");
const { startNleServer } = require("./nle-server");

const APP_VERSION_LABEL = "v0.01";
const which = parseAppArg(process.argv);
/** @type {{ stop: () => Promise<void> } | null} */
let running = null;

async function createWindow(startUrl, title) {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await win.loadURL(startUrl);
  return win;
}

async function boot() {
  const roots = resolveResourceRoots({
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
  });

  if (which === "editor") {
    const port = await findFreePort(5174);
    const server = await startStaticServer({
      rootDir: roots.editor,
      port,
    });
    running = server;
    const url = `http://127.0.0.1:${port}/editor/`;
    await createWindow(url, `FreeFilmCut 特效编辑器 ${APP_VERSION_LABEL}`);
    return;
  }

  const port = await findFreePort(3000);
  // Packaged: resources/node/node.exe ; unpackaged: system node
  if (app.isPackaged) {
    process.env.FREEFILMCUT_NODE = path.join(
      process.resourcesPath,
      "node",
      "node.exe",
    );
  }
  const nle = await startNleServer({ nleRoot: roots.nle, port });
  running = nle;
  await createWindow(nle.url, `FreeFilmCut ${APP_VERSION_LABEL}`);
}

app.whenReady().then(() =>
  boot().catch(async (err) => {
    dialog.showErrorBox(
      `FreeFilmCut ${APP_VERSION_LABEL}`,
      err && err.stack ? err.stack : String(err),
    );
    app.quit();
  }),
);

app.on("window-all-closed", async () => {
  try {
    if (running) await running.stop();
  } finally {
    app.quit();
  }
});
```

- [ ] **Step 2: Manual smoke (dev)** — after Task 6 stages minimal folders:

```bash
npm start
npm run start:editor
```

Expected: windows open; closing stops servers (`netstat` / re-bind succeeds).

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/desktop-electron/main/index.js
git commit -m "Wire Electron windows for NLE and asset editor launch modes."
```

---

### Task 6: Stage NLE standalone + editor static tree

**Files:**
- Create: `freefilmcut/apps/desktop-electron/scripts/stage-resources.mjs`
- Create: `freefilmcut/apps/desktop-electron/staged/.gitignore` (`*` + `!.gitignore`)

- [ ] **Step 1: Implement stager**

`stage-resources.mjs` must:

1. Run web build from monorepo: `bun run build:web` in `freefilmcut/` (or `cd apps/web && bun run build`).
2. Copy Next standalone output:
   - From `apps/web/.next/standalone/` → `staged/nle/`
   - Copy `apps/web/.next/static` → `staged/nle/apps/web/.next/static` (match Next standalone layout; verify actual nest after one local build and adjust paths in script comments).
   - Copy `apps/web/public` → `staged/nle/apps/web/public` (or wherever standalone expects `public`).
3. Copy asset editor tree:
   - `three.js/` directory needed for `/editor/` (at minimum `editor/`, plus any `examples/jsm` / `build` paths the editor indexes reference). Mirror what `start-asset-editor.bat` serves: serve root = `three.js` so URL `/editor/` works.
   - Destination: `staged/editor/` = copy of `three.js` (may be large; acceptable for v0.01).
4. Write launcher scripts into `staged/launchers/`:

```bat
@echo off
start "" "%~dp0FreeFilmCut.exe" --app=nle
```

```bat
@echo off
start "" "%~dp0FreeFilmCut.exe" --app=editor
```

(Names: `FreeFilmCut.cmd`, `FreeFilmCut 特效编辑器.cmd` — copied next to portable exe in Task 8.)

5. Print staged sizes.

- [ ] **Step 2: Run once**

```bash
cd freefilmcut/apps/desktop-electron
node scripts/stage-resources.mjs
```

Expected: `staged/nle/server.js` exists; `staged/editor/editor/index.html` exists.

- [ ] **Step 3: Commit script + gitignore (not staged binaries)**

```bash
git add freefilmcut/apps/desktop-electron/scripts/stage-resources.mjs freefilmcut/apps/desktop-electron/staged/.gitignore
git commit -m "Add staging script for Next standalone and asset editor assets."
```

---

### Task 7: Icon from FreeFilmCut logo

**Files:**
- Create: `freefilmcut/apps/desktop-electron/scripts/make-icon.mjs`
- Create: `freefilmcut/apps/desktop-electron/resources/icon.png` (copy)
- Create: `freefilmcut/apps/desktop-electron/resources/icon.ico` (generated; commit if small)

- [ ] **Step 1: make-icon.mjs**

```js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pngToIco from "png-to-ico";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(
  __dirname,
  "../../web/public/logos/freefilmcut/logo.png",
);
const outDir = path.resolve(__dirname, "../resources");
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(src, path.join(outDir, "icon.png"));
const buf = await pngToIco(src);
fs.writeFileSync(path.join(outDir, "icon.ico"), buf);
console.log("wrote resources/icon.png and icon.ico");
```

- [ ] **Step 2: `npm run make-icon`**

- [ ] **Step 3: Commit**

```bash
git add freefilmcut/apps/desktop-electron/scripts/make-icon.mjs freefilmcut/apps/desktop-electron/resources
git commit -m "Add FreeFilmCut branding icons for the Electron portable build."
```

---

### Task 8: Bundle Node + build portable artifact

**Files:**
- Create: `freefilmcut/apps/desktop-electron/scripts/build-portable.mjs`
- Create: `freefilmcut/apps/desktop-electron/scripts/fetch-node-win.mjs`
- Modify: `package.json` `build.extraResources` to include `staged/node` → `node`

- [ ] **Step 1: fetch-node-win.mjs**

Download official Node win-x64 zip (pin a current LTS, e.g. `20.18.1` or whatever matches Next 16 engines), extract `node.exe` into `staged/node/node.exe`. Cache under `staged/node` (gitignored). Do not commit the binary.

- [ ] **Step 2: build-portable.mjs**

```js
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    ...opts,
  });
  if (r.status !== 0) process.exit(r.status || 1);
}

run("node", ["scripts/fetch-node-win.mjs"]);
run("node", ["scripts/stage-resources.mjs"]);
run("node", ["scripts/make-icon.mjs"]);
run("npx", ["electron-builder", "--win", "portable", "--x64"]);

const dist = path.join(root, "dist");
const launchers = path.join(root, "staged", "launchers");
for (const name of ["FreeFilmCut.cmd", "FreeFilmCut 特效编辑器.cmd"]) {
  const from = path.join(launchers, name);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(dist, name));
  }
}
console.log("Portable build done under", dist);
```

Update `package.json` `build.extraResources` to also include:

```json
{ "from": "staged/node", "to": "node" }
```

- [ ] **Step 3: Run full dist**

```bash
cd freefilmcut/apps/desktop-electron
npm run dist:portable
```

Expected: `dist/FreeFilmCut-0.01-win-x64.exe` (portable) or unpacked dir; launchers present; both apps open on a machine without Python/Bun.

- [ ] **Step 4: Fix path nesting** if Next standalone `server.js` cannot find `.next/static` — adjust `stage-resources.mjs` only.

- [ ] **Step 5: Commit scripts (not dist/)**

```bash
git add freefilmcut/apps/desktop-electron/scripts freefilmcut/apps/desktop-electron/package.json
git commit -m "Add portable Windows build script with bundled Node runtime."
```

---

### Task 9: README + monorepo alias + acceptance checklist

**Files:**
- Modify: `freefilmcut/apps/desktop-electron/README.md`
- Modify: `freefilmcut/package.json` (add script)
- Optional: short note in root `README.zh-CN.md` under 快速启动

- [ ] **Step 1: README contents**

Document:

- Prerequisites for **builders**: Bun, Node, network (to fetch Node zip once)
- `npm install` → `npm run dist:portable`
- Output name / version **v0.01**
- Two `.cmd` launchers
- SmartScreen: unsigned build
- Offline: no login; beauty/Whisper models still optional download
- Dev: `npm start` / `npm run start:editor` after `npm run stage`

- [ ] **Step 2: Add alias**

In `freefilmcut/package.json` scripts:

```json
"dist:desktop-portable": "npm --prefix apps/desktop-electron run dist:portable"
```

- [ ] **Step 3: Run acceptance from spec § Testing**

Checklist (manual):

1. Build command produces portable artifact with `0.01` in the name  
2. Clean-ish machine: NLE `.cmd` → projects UI; editor `.cmd` → editor loads modules (no MIME plain-text on `.mjs`)  
3. Title shows v0.01; icon is FreeFilmCut  
4. Close window → port free  
5. No login required for local edit  

- [ ] **Step 4: Commit**

```bash
git add freefilmcut/apps/desktop-electron/README.md freefilmcut/package.json README.zh-CN.md
git commit -m "Document Electron portable build and add monorepo dist script."
```

---

## Spec coverage check

| Spec requirement | Task |
|------------------|------|
| Electron shell | 1, 5 |
| NLE + asset editor | 5, 6 |
| `--app=nle\|editor` dual entry | 2, 5, 8 launchers |
| Portable only | 8 |
| v0.01 labeling | 1, 5, 8 artifactName |
| FreeFilmCut icon | 7 |
| No Python for editor | 3, 5 |
| Offline / no forced login | 4 desktop env |
| Quit cleans servers | 5 |
| Bundled runtime (no Bun on user PC) | 8 Node + electron |

## Risks locked into plan

- **Next standalone path layout** differs by Next version — Task 6 verifies after first build.  
- **Electron `execPath` ≠ Node** — must ship `node.exe`.  
- **Package size** (full `three.js` + Chromium + Node) will be large; acceptable for v0.01.  
- **Auth/DB routes** may 500 if opened; core `/projects` must work — if not, add a tiny `DESKTOP_OFFLINE` branch in web middleware/layout in a follow-up commit inside Task 4/9, without enabling cloud login.
