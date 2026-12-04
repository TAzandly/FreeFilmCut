# FreeFilmCut

**[English](README.md)** | **[中文](README.zh-CN.md)**

免费的浏览器端 **剪映式多轨剪辑** —— 时间线、预览、导出。  
另附 Three.js **特效编辑器**，制作 `.vfxpack` 资源包供剪辑端使用。

**在线体验：** [free-film-cut.vercel.app](https://free-film-cut.vercel.app)

---

## 演示

剪辑端演示（时间线 / 预览 / 资源包）：

![FreeFilmCut 剪辑端 Demo](docs/media/nle-demo.gif)

### 100+贴纸库

![100+贴纸库](docs/media/stickers-100plus.gif)

### 自动字幕

![自动字幕](docs/media/auto-captions.gif)

### 智能剪口播

![智能剪口播](docs/media/ai-clipper.gif)

---

## 仓库内容

| | 路径 | 作用 |
|---|------|------|
| **剪辑端** | `freefilmcut/` | 剪辑、预览、导出 |
| **特效编辑器** | `three.js/editor/` | 做特效 / 艺术字 → `.vfxpack` |
| **示例资源** | `freefilmcut/apps/web/public/vfxpacks/`、`flower/` | 贴纸、转场、特效、艺术字等 |

### 快速启动（Windows）

- 剪辑端：`start-filmcut.bat` → http://localhost:3000  
- 特效编辑器：`start-asset-editor.bat` → http://localhost:5174/editor/  

剪辑端脚本可自动装 Bun，首次会跑 `bun install`。  
特效编辑器需要 Python 3（缺失时可用 winget 安装）。

---

## 剪辑端能力

Web 多轨剪辑，Three.js 合成，观感主要靠资源包：

艺术字 · 文字动画 · 特效 · 滤镜 · 调色 · 抠像 · 遮罩 · 转场 · 贴纸 · **人脸美颜**（磨皮 / 美白 / 大眼 / 瘦脸 / V脸 / 瘦鼻） · **自动字幕** · **智能剪口播**（AI clipper）等

美颜在浏览器端完成（MediaPipe 关键点 + DLMV 皮肤分割，GPU warp / 磨皮 / 美白）。本地没有模型时会在首次开启美颜时自动下载，见 [`freefilmcut/apps/web/public/models/beauty/README.md`](freefilmcut/apps/web/public/models/beauty/README.md)。

### 自动字幕与智能剪口播（需本地 ASR 服务）

**自动字幕（Captions）** 和 **智能剪口播（AI clipper）** 依赖本机部署的 **ASR 转写服务**，不能只靠浏览器内置识别。

1. 安装 **Python 3.12+**
2. 在仓库根目录启动 / 确保服务就绪：

```bash
cd freefilmcut && bun run asr:ensure
```

详细说明见 [`tools/asr-server/README.md`](tools/asr-server/README.md)。健康检查：`http://127.0.0.1:39202/health`

首次运行会创建虚拟环境、安装 Faster Whisper 依赖，并下载模型到 `%LOCALAPPDATA%\FreeFilmCut\`（非 Windows 为 `$HOME/...`）。使用上述功能时请保持 ASR 服务在运行。

---

## 特效编辑器

用来做可复用特效（不是剪成片）：搭场景、后处理栈、媒体输入 → 导出 `.vfxpack` 进剪辑端。

文档：[vfxpack-editor](docs/vfxpack-editor.md) · [postprocess](docs/postprocess-stack.md)

---

## 计划

更多资源包 · 美体塑形 · 更强粒子 · 把「做包 → 剪辑」链路继续做好、保持免费

---

## 交流

- **Discord：** [加入](https://discord.gg/QmNQBrtXrU)  
- **QQ 群：** [FreeFilmCut 交流群](https://qm.qq.com/q/MywTcYMNci)

---

## 致谢

- [OpenCut](https://github.com/OpenCut-app/OpenCut) — 剪辑端基础  
- [three.js](https://github.com/mrdoob/three.js) — WebGL 与我们扩展后的 Editor

---

## 协议与免责声明

本仓库包含并依赖多项第三方软件、模型与资源，各自适用**其原有许可证**（例如 OpenCut / three.js 的 MIT、MediaPipe 的 Apache-2.0、Faster Whisper 及相关模型条款，以及美颜 DLMV 皮肤模型的 **GPL-3.0** 等）。请查阅对应 LICENSE 与模型说明。

**商业用途：** 若将本项目（或其捆绑 / 自动下载的依赖）用于商业用途，须**自行审查并遵守**全部适用的许可、署名与再分发要求。

**免责：** 本软件按现状提供，仅供学习与试验。作者**不承担**因使用、再分发或商业部署本项目及其依赖而产生的任何法律主张、损害或其他责任；相关法律风险由使用者自行承担，与作者本人无关。
