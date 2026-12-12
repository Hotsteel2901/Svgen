# SVGen Studio · 逐帧动画与渲染 / Animation & rendering

[中文](#中文) · [English](#english) · [工作台 / Workbench](WORKBENCH.md) · [输出 / Rendering](RENDERING.md) · [历史验收 / QA](R3-ACCEPTANCE-zh.md) · [示例工程 / Project](../examples/Beacon.svgen.json) · [动画 / SVG](../examples/Beacon.svg)

![实际工作台截图：潮汐航标，第 31 帧，燕鸥两张画交替曝光 / Beacon, frame 31, alternating tern drawings](film-workbench.png)

## 中文

`Shift+M` 是 15 个动效预设，`Shift+W` 是 15 个帧段操作。前者把常见动效写成关键帧，后者处理一段已有画面或生成过渡。无需为同一段动画先后运行两者。

### 从一只海鸟开始

1. 在源码根目录执行 `python3 backend/svgen.py serve --host 127.0.0.1 --port 8090`，打开终端打印的地址（通常是 [本地工作台](http://127.0.0.1:8090)）。若有未保存内容，先用 `Ctrl+S` 下载工程备份。
2. `Shift+T` 选择「潮汐航标」，也可以 `Ctrl+O` 打开 `examples/Beacon.svgen.json`。这是 1280 × 720、24 fps、4 秒、47 个可编辑图层的工程。按空格播放，再按一次暂停。
3. `Shift+F` 在曝光表和属性轨道间切换。在帧号框输入 31 后回车。对照「燕鸥 1」「燕鸥 2」：实心点起画，空心点留白；两幅画交错出现，位置与旋转仍由属性键控制。单击格子定位、拖动取帧段；格子有焦点时可用方向键，按住 Shift 延伸。帧号从 1 开始，工程以秒保存，首帧即第 0 秒。
4. 选「引航星」之一，按 `F8` 检查关联实例。改一颗星的填充并提交，另外三颗也会改变；移动或旋转只影响当前实例。按 `Ctrl+Z` 撤销。要独立改造一颗星，先解除它的关联。
5. 开启分色洋葱皮，再打开安全框，检查主体是否留在画面中心。用 `Ctrl+S` 保存可编辑工程；用导出面板生成动画 SVG 或 MP4。参考线、选框和洋葱皮都不会进入成片。导回 SVG 只适合提取基本几何，**不要用它代替工程文件**。

### 逐帧、补间与曝光

| 动作 | 操作与结果 |
| --- | --- |
| 插帧 / 删帧 | `F5` 在选中层增加一帧并后推后续键；尾部空间不足时自动延长工程，最长 600 秒。`Shift+F5` 删除一帧并前移，末帧无法再向前取样。 |
| 姿势 / 留白 | `F6` 记录当前姿势并恢复曝光，`F7` 从此处留白。留白独立于不透明度；用帧菜单「恢复曝光」不必新增属性键。`Shift+F6` 只清当前曝光标记，不删除属性键。帧菜单也可复制、粘贴姿势。 |
| 手绘 | 在曝光表工具栏里把「普通绘制」改成一拍一至一拍四，新建的画只保持对应帧数。`.` 向后一帧。结束后切回普通绘制。切换此选项不会截短已有图形。 |
| 临摹与构图 | `Alt+O` 开关洋葱皮，`Shift+O` 分别设前后各 0–8 帧、间隔 1–12、透明度、颜色、分色/轮廓/原色、仅选中图层及运动轨迹。舞台预览可切换画板外裁切并打开 90%/80% 安全框；这不是导出的剪切蒙版。 |
| 键盘受系统占用 | 点击工具栏或帧菜单；也可用 `Ctrl+K` 搜索中英文命令。数字键仍留给原有自定义快捷操作。 |

`Shift+W` 打开「补间与帧段」。先看首末帧、选中图层、预览和覆盖提示；有冲突时确认才写入。一次操作可以整体撤销。

- **运动补间** 从起始姿势设相对平移、旋转、缩放及不透明度；**传统补间** 连接已有首尾姿势，保留曝光事件。可查看缓动曲线，包括正弦、柔和、急停、回弹、弹跳、弹性及非对称方向变体。
- **形状补间**：准备两个解锁的纯色单轮廓，均闭合或均开放。例如把一个矩形和一个椭圆放在画面两侧，选中两层，设第 1–13 帧、间隔 1。检查五段预览，可交换起止。确认后原层隐藏而非删除，得到独立的 Morph 组和 13 张可编辑画。起止保留原轮廓，中间以 128 个等弧长采样点配对；复杂尖角可能平滑、凹形可能自交。仅支持 3–120 张；不接受文字、渐变、虚线或复合轮廓。这是逐帧化，不是实时连续路径插值。
- **描线 / 擦除** 仅改描边，填充保留。用无填充单轮廓制作签名；会替换该层虚线；若是元件实例，必须先手动解除关联。**虚线流动** 则要求已有虚线，移动四个周期。虚线偏移可在属性轨道继续编辑。
- **逐帧化 / 倒放** 按 1–12 帧间隔采样成保持键；与原动效工作室的曲线倒放不同。**多帧编辑** 平移已有键。**显示 / 留空 / 仅显示此段** 调整曝光。**复制片段 / 循环粘贴** 把采样姿势粘到目标层，可反向、可重复，检查覆盖范围。**工作区间** 可传给导出面板。

### 图形元件、保存与兼容

`F8` 管理图形元件。可从单图层建立元件、放置多个实例、查找、改名、复制定义、选择关联实例、替换或解除关联；删除定义保留图形。一份工程最多 256 个定义。几何和画笔样式共享；位置、变换、透明度、动画键和曝光独立。锁定能阻止直接编辑，不能阻断同一元件的同步。只需一份静态副本时，继续用 `Shift+U` 的「我的部件」。

旧版工程可以打开。工程仍为 v3，新增可选字段；旧应用可能丢掉曝光、元件等新数据，升级前保留一份原件。不支持嵌套影片剪辑、ActionScript、FLA 或 SWF 交换。

### 渲染

浏览器 / Auto 维持引擎原有采样。显式选择 Rust 或 Python 光栅器可调每轴 1–4 倍超采样，默认 2。每轴 4 倍需要每像素 16 个样本；单帧上限 24 Mi 像素、96 Mi 样本，因此 3840×2160 可选 3 倍但不能选 4 倍。中文与复杂浏览器特效优先浏览器引擎；原生光栅器不是全套浏览器实现。Rust 为可选路径，旧版原生库需要重新构建。命令见文末。

## English

Use `Shift+M` for 15 motion presets or `Shift+W` for 15 frame-span operations. The first writes familiar moves as keys; the second edits a range or generates new drawings. They are separate tools, not two steps of one wizard.

### A four-second loop

Start Studio on loopback (commands below). Save your current work first. Use **Shift+T → Beacon** or open `examples/Beacon.svgen.json` with Ctrl+O. Play with Space. This editable 1280 × 720 clip contains 47 layers and 96 frames at 24 fps.

1. Toggle the exposure sheet with **Shift+F**. Go to frame 31. The two tern drawings take turns: a filled dot starts an exposure, a hollow dot blanks it. Position and rotation remain keyframed independently. Click a cell, drag across frames, or focus the grid and extend with Shift + arrows. Frame 1 is time zero. Saved times use seconds.
2. **F6** captures the pose and exposes it. **F7** blanks it without rewriting alpha. Reveal from the Frame menu without creating property keys, or **Shift+F6** to clear only the exposure mark. Copy/paste poses from the same menu. **F5** inserts one frame, pushing later keys and extending the clip if necessary (600 s limit); **Shift+F5** removes one, except at the last frame.
3. Pick *Ink · ones/twos/threes/fours* to expose each new drawing for that many frames. Move a frame with `.`. Return to *All frames* afterwards. Existing drawings are unaffected. Use toolbar buttons or Ctrl+K if your OS reserves function keys.
4. **Alt+O** toggles onion skin. **Shift+O** adjusts 0–8 samples on each side, 1–12 frame spacing, strength, colours, tint/outline/original, selection scope and motion trail. Stage clipping and 90%/80% safe guides are preview aids. Guides, ghosts and selection handles never enter the export.
5. With a star selected, open **F8**. Change one instance’s paint and commit: all four change. Undo, move one star, then detach it before editing its artwork separately. Save the project with Ctrl+S, reopen it and export a time range. SVG import is for base geometry, not an editable round trip.

### Frame spans & symbols

**Shift+W** opens the span editor. Check the target layers, inclusive frame range, preview and overwrite prompts before applying. Each edit has a single undo step.

- Motion tween sets relative movement, rotation, scale and opacity. Classic tween connects existing endpoint poses without replacing exposure events. Preview easing including sine, soft, snap, back, bounce, elastic and directional variants.
- For a shape tween select two unlocked, solid, single outlines (both open or both closed). Try a rectangle and an ellipse at frames 1–13, step 1. Preview five poses, swap direction if needed and confirm. The source layers are hidden, not deleted. Edit the 13 exposed drawings in the Morph group. Exact endpoints, 128 arc-length samples between them; sharp corners can soften and concavities may cross. This bakes 3–120 drawings, not a live path constraint. No text, dashed, gradient or compound sources.
- Draw-on and erase replace the dash pattern of one stroked outline. Detach linked instances first. They preserve fill, so choose no fill for handwriting. March advances an existing dash pattern four periods. Dash offset is editable on the property timeline.
- Bake and reverse sample held poses every 1–12 frames. For curve reversal keep using Motion Studio. Offset existing keys, expose, blank or isolate a range, copy sampled poses, stamp repeated or reversed loops, or define an export work area.
- The **F8** library can create a graphic from a single layer, place, find, rename or duplicate a definition, select or swap instances, unlink and remove a definition while keeping its artwork. Up to 256 definitions per document. Geometry and paint are shared, even for locked siblings. Each instance keeps its transform, opacity, animation and exposure. Use Shift+U for independent parts.

Older projects open. Save a separate copy: v3 now has optional fields older applications can discard. No FLA, SWF, ActionScript or nested movie clip support.

### Render and reproduce / 运行与复现

Use a browser for complex CSS or non-ASCII type. Explicit Rust and Python raster engines take a per-axis integer sampling grid of 1–4 (default 2). Browser and Auto use their normal sampling. The grid squares the cost: 24 Mi output pixels and 96 Mi samples per surface; 3840×2160 fits 3× but not 4×. Rebuild older Rust libraries for paint protocol v3. The standard-library renderer does not need Rust, FFmpeg or Pillow for PNG sequences. MP4 requires FFmpeg with libx264.

```sh
# From the repository root / 在源码根目录运行
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
# Open http://127.0.0.1:8090 — stop with Ctrl+C
python3 -S backend/svgen.py render examples/Beacon.svg --engine raster \
  --supersample 2 --width 384 --height 216 -f png -o beacon.png
# Optional native path / 可选加速
python3 backend/svgen.py build-rs
python3 backend/svgen.py render examples/Beacon.svg --engine rust \
  --supersample 2 --width 1280 --height 720 --fps 24 --duration 4 \
  --quality 17 -f mp4 -o beacon.mp4
```

[HTTP 调用与下载 / HTTP workflow](RENDERING.md#http-api): `POST /api/jobs` accepts `{"svg":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"64\" height=\"64\"><circle cx=\"32\" cy=\"32\" r=\"23\"/></svg>","engine":"raster","format":"png","supersample":3}`. Inspect `GET /api/info` → `limits.max_samples` before choosing a high-resolution grid.

### 工作流参考 / Workflow references

Adobe’s [Animate updates](https://helpx.adobe.com/animate/desktop/introduction-to-animate/whats-new.html), [timeline](https://helpx.adobe.com/animate/desktop/workspace-and-workflow/timeline.html), [frames](https://helpx.adobe.com/animate/desktop/animation/frames-keyframes.html), [frame-by-frame animation](https://helpx.adobe.com/animate/desktop/animation/frame-by-frame-animation.html), [motion tween](https://helpx.adobe.com/animate/desktop/animation/creating_a_motion_tween_animation.html), [classic tween](https://helpx.adobe.com/animate/desktop/animation/classic-tween-animation.html) and [symbols](https://helpx.adobe.com/animate/desktop/multimedia-and-video/symbols.html) informed the workflow. SVGen uses its own project model, shortcuts and renderer, not an Adobe runtime. 参考创作流程，不代表与 Adobe 软件或工程格式兼容。
