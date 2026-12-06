# 文字动画：全数值可 K + 任意帧设值 — 设计

日期：2026-12-06  
状态：已评审（对话确认）  
范围：仅编辑器端（`three.js/editor`）  
前置：`docs/superpowers/specs/2026-10-22-textanim-keyframes-design.md`（已落地的 `textAnim.*` 轨道路径）

## 背景

- 文字动画侧栏属性已部分可 K：`progress` / `enabled` / `number|bool` 参数 / `selector.start|end|amount|delay`。
- 缺口：`selector.seed` 等数值未进可 K 列表；侧栏对已 K 字段只读，改值必须去动画编辑器；首帧依赖动画面板下拉，侧栏无法一键建轨。
- 用户目标：侧栏**所有数值类**属性可 K；在动画编辑器任意帧设关帧数值；侧栏改已 K 数值 = 在当前播放头写/更新关帧（工作流 A+B）。

## 目标

1. 侧栏可见的**数值类**字段全部可进 `.anim` 的 `textAnim.*` 轨道（含 `selector.seed`；`pair` 预留 `.0/.1`）。
2. 动画编辑器：拖播放头到任意帧，可新建/选中关帧并用顶部数值框改 `v`（既有能力保留并覆盖新字段）。
3. 侧栏：已有轨道的数值保持可编辑；改值 → 当前播放头 `upsert` 关帧；◆ 可点击建首帧 / 清轨。

## 非目标

- 枚举（`select`：方向 / 顺序 / 缓动 / blendMode 等）关帧。
- 通道勾选 `channels.*` 关帧。
- 全局 Autokey 开关。
- 剪辑端 / 导包格式 / `freecapcut.anim` 版本号变更。
- Bezier 曲线编辑器。

## 1. 数据模型

路径不变：`textAnim.<compId>.<field>`，目标为文字 Text group 的 `objectUuid`。

| 字段 | 本期 | 插值 |
|---|---|---|
| `progress` | 已有 | linear（可带 key.ease） |
| `enabled` | 已有 | step |
| `params` 中 `number` / 缺省 type | 已有 | linear |
| `params` 中 `bool` | 已有 | step |
| `selector.start` / `end` / `amount` / `delay` | 已有 | linear |
| `selector.seed` | **新增** | linear（整数语义由 UI step=1 约束） |
| `params` 中 `pair` → `name.0` / `name.1` | schema 预留；当前 builtins 无 pair | linear |
| `select` / `channels.*` | 不可 K | — |

采样规则不变：有轨道 → `TextAnimOverrides`；无轨道 → 组件静态 JSON。不 bump anim format。

## 2. 交互

### 2.1 侧栏（`Sidebar.Object.TextAnim.js`）

- 去掉「已 K → disabled / 只读」。
- 数值 `onChange`：
  - 该字段**已有**任意 clip 上的非空轨道 → `setTextAnimKeyAtPlayhead(editor, object, path, value)`；
  - 否则 → 写 `comp.params` / `comp.selector` 静态值（现状）。
- ◆ 标记保留且**可点击**：
  - 无轨道：在播放头建首帧，值 = 控件当前值；
  - 有轨道：删除该路径全部关帧（所有相关 clip），恢复纯静态编辑。
- 有轨道时控件显示值 = **播放头采样值**（与预览一致）；改完后 `refreshAnimPanel` + 场景刷新。
- 枚举 / 通道 UI 不变（不可 K、无 ◆ 写轨）。

### 2.2 动画编辑器（`Animation.js`）

- 「文字动画关帧」下拉由 `listTextAnimKeyPaths` 驱动，自动包含 `selector.seed` 等新字段。
- 既有：播放头任意帧 → 选关帧 → 顶部数值 / 缓动；下拉在播放头批量或单轨加帧。
- 暴露播放头时间给侧栏（若尚无稳定 API）：例如 `editor.getAnimPlayheadTime()`，对齐到帧，与面板内 `snapTimeToFrame(mapAnimTime(...))` 一致。
- 文案：侧栏也可改已 K 数值（去掉「只能在动画编辑器改」的误导提示）。

## 3. 模块

### 3.1 `ui/TextAnimKeys.js`

- `SELECTOR_FIELDS` / `SELECTOR_RANGES` 增加 `seed`。
- `describeField` / `fieldsOf`：支持 `selector.seed`；若 `def.type === 'pair'`，暴露 `key.0` / `key.1`。
- `setTextAnimKeyAtPlayhead(editor, object, path, value)`：
  - 使用与 `addDefaultProgressKeys` 相同的 active-clip 绑定（`withObjectClip`）；
  - `t = snap` 后的播放头时间；
  - `upsertKey(ensureTrack(...), t, value)`；`recomputeDuration`；返回 clip。
- `clearTextAnimFieldKeys(editor, objectUuid, path)`：在所有 editor clips 上移除该 path 轨道（或清空 keys）。
- 既有 `listTextAnimKeyPaths` / `findTextAnimTrack` / `textAnimTrackInfo` 继续为面板与侧栏服务。

### 3.2 `Sidebar.Object.TextAnim.js`

- `markKeyed`：不再 disable 输入；仅视觉 ◆ + title；◆ 绑定 click → toggle 建帧/清轨。
- `addNumber` / selector / param 行接入写关帧与采样显示。
- `dirty` / rebuild 时勿丢掉播放头位置。

### 3.3 `Animation.js`

- 提供 `editor.getAnimPlayheadTime()`（或等价）；`refreshTextKeyOptions` 无需特殊分支。
- 侧栏写帧后调用既有 `editor.refreshAnimPanel` 重建轨道菱形。

## 4. 错误与边界

- 未选中 UIText / 无 active clip：建帧时按现有 `ensureObjectAnimClip` / `withObjectClip` 创建并绑定。
- Timeline 占用采样时（`timelinePreviewOwnsAnim`）：侧栏仍写 clip 数据；预览归属规则不改。
- 清轨后静态值保留控件上最后一次显示的采样值，写回 `comp`（避免清轨后跳回过期静态默认）。
- 已在可 K 列表中的 `bool` / `enabled`：与数值相同——可编辑、◆ 建/清轨、改值在播放头 upsert `0|1`（step 轨）。

## 5. 测试

`three.js/editor/test/textanim-keys.test.mjs`（或紧邻新文件）：

1. 带 `selector` 的组件 → `listTextAnimKeyPaths` 含 `textAnim.<id>.selector.seed`。
2. `setTextAnimKeyAtPlayhead` 在给定 t 写入；同 t 再写则更新 `v`、保留既有 ease（除非显式改）。
3. `clearTextAnimFieldKeys` 后 `findTextAnimTrack` 为空。
4. （可选）pair schema fixture → paths 含 `.0` / `.1`。

手动：侧栏 ◆ 建帧 → 拖播放头 → 改数值出现第二帧；动画编辑器选帧改值；◆ 清轨后改值只动静态。

## 6. 成功标准

- 侧栏每个数值控件都能通过 ◆ 进入 K 帧，且可在任意播放头帧更新数值。
- 动画编辑器轨道列表与下拉覆盖全部数值可 K 字段（含 seed）。
- 枚举仍不可 K；既有 progress 默认键与导出包行为不回归。
