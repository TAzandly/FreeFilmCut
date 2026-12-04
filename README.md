# FreeFilmCut

**[English](README.md)** | **[中文](README.zh-CN.md)**

Free CapCut-style **video editor** in the browser — multi-track timeline, preview, export.  
Also ships a Three.js **asset editor** to build `.vfxpack` effects for the NLE.

**Online demo:** [free-film-cut.vercel.app](https://free-film-cut.vercel.app)

---

## Demo

NLE walkthrough (timeline / preview / packs):

![FreeFilmCut NLE Demo](docs/media/nle-demo.gif)

### 100+ sticker library

![100+ stickers](docs/media/stickers-100plus.gif)

### Auto captions

![Auto captions](docs/media/auto-captions.gif)

### AI clipper

![AI clipper](docs/media/ai-clipper.gif)

---

## What’s inside

| | Path | What it does |
|---|------|----------------|
| **NLE** | `freefilmcut/` | Cut, preview, export |
| **Asset editor** | `three.js/editor/` | Author effects / art text → `.vfxpack` |
| **Sample packs** | `freefilmcut/apps/web/public/vfxpacks/`, `flower/` | Stickers, transitions, effects, art text… |

### Quick start (Windows)

- NLE: `start-filmcut.bat` → http://localhost:3000  
- Asset editor: `start-asset-editor.bat` → http://localhost:5174/editor/  

`start-filmcut.bat` installs Bun if needed and runs `bun install` on first launch.  
Asset editor needs Python 3 (script can install via winget).

---

## NLE highlights

Web multi-track editor with Three.js compositing and pack-driven looks:

Art text · text anim · effects · filters · color grade · chroma key · masks · transitions · stickers · **face beauty** (smooth / whiten / eye enlarge / face slim / V-face / nose slim) · **auto captions** · **AI clipper** (smart spoken-word cut) & more

Beauty runs in the browser (MediaPipe landmarks + DLMV skin segmentation, GPU warp/smooth/whiten). Models download on first use when missing — see [`freefilmcut/apps/web/public/models/beauty/README.md`](freefilmcut/apps/web/public/models/beauty/README.md).

### Auto captions & AI clipper (local ASR required)

**Captions** (auto subtitles) and **AI clipper** (口播 / smart cut) need a **local ASR service** — they do **not** run in the browser alone.

1. Install **Python 3.12+**
2. From the repo root, start / ensure the server:

```bash
cd freefilmcut && bun run asr:ensure
```

Or see [`tools/asr-server/README.md`](tools/asr-server/README.md). Health check: `http://127.0.0.1:39202/health`

The first run creates a venv, installs Faster Whisper deps, and downloads the model under `%LOCALAPPDATA%\FreeFilmCut\` (or `$HOME/...`). Keep the ASR server running while using those features.

---

## Asset editor

Build reusable VFX (not for final cuts): scenes, post-process stacks, MediaPlayer inputs → export `.vfxpack` into the NLE.

Docs: [vfxpack-editor](docs/vfxpack-editor.md) · [postprocess](docs/postprocess-stack.md)

---

## Roadmap

More `.vfxpack`s · body reshape · stronger particles · keep the make-pack → cut loop free and smooth

---

## Community

- **Discord:** [Join](https://discord.gg/QmNQBrtXrU)  
- **QQ:** [FreeFilmCut 交流群](https://qm.qq.com/q/MywTcYMNci)

---

## Thanks

- [OpenCut](https://github.com/OpenCut-app/OpenCut) — NLE foundation  
- [three.js](https://github.com/mrdoob/three.js) — WebGL + Editor we extend for `.vfxpack`

---

## License & disclaimer

This repository includes and depends on third-party software, models, and assets under **their own licenses** (for example OpenCut / three.js MIT terms, MediaPipe Apache-2.0, Faster Whisper / related model terms, and the DLMV skin model under **GPL-3.0**). See the corresponding LICENSE files and model READMEs.

**Commercial use:** If you use this project (or any bundled / auto-downloaded dependency) for commercial purposes, you **must** review and comply with all applicable licenses, attribution, and redistribution requirements yourself.

**No liability:** This software is provided as-is for learning and experimentation. The author accepts **no responsibility** for any legal claims, damages, or other liability arising from your use, redistribution, or commercial deployment of this project or its dependencies. Any legal risk is yours alone.
