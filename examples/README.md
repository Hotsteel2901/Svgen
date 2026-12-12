# 示例工程 / Sample projects

[中文](#中文) · [English](#english) · [Studio](../README.md)

| 工程 / Studio project | 动画 / SVG | 尺寸 / Canvas | 帧率 / fps | 时长 / s | 帧数 / Frames | 图层 / Layers |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [潮汐航标 · Beacon](Beacon.svgen.json) | [Beacon.svg](Beacon.svg) | 1280 × 720 | 24 | 4 | 96 | 47 |
| [日蚀轨道 · Eclipse orbit](Eclipse.svgen.json) | [Eclipse.svg](Eclipse.svg) | 1280 × 720 | 30 | 3 | 90 | 5 |
| [至日 · Solstice](Solstice.svgen.json) | [Solstice.svg](Solstice.svg) | 1280 × 720 | 30 | 3 | 90 | 6 |

## 中文

在[工作台](../README_zh.md#开始创作)先保存手头作品，按 `Ctrl+O` 打开下载的 **.svgen.json**，按空格播放。GitHub 文件页不一定播放 SVG，下载到本机用现代浏览器单独打开即可。要改动图层、轨道和元件，请打开工程而不是重新导入 SVG。

- **潮汐航标**：`Shift+F` 跳到第 31 帧，检查两张燕鸥如何换姿势。`M` 可以跳到 2 秒的「引航」。用 `F8` 找到四颗同源星星，试试换色。[动画练习](../docs/FILM.md#中文)
- **日蚀轨道**：在属性时间轴展开「月影 · 掩食」，找 X、Y 和旋转的关键帧，调节曲线，再单独导出播放头静帧。
- **至日**：`M` 跳到 1.5 秒的 Nadir 标记，选中旭日，观察它如何沿着圆环运动。[日晷练习](../docs/WORKBENCH.md#中文)

模板库 `Shift+T` 有 8 个可编辑起点，其中「潮汐航标」「日蚀轨道」也在此目录。至日是独立示例，不是第九个模板。CLI 需要对应的 SVG 文件，详见[渲染示例](../docs/RENDERING.md#中文)。

## English

Save your current work in [Studio](../README.md#start), open the downloaded **.svgen.json** with `Ctrl+O` and press Space. GitHub’s file preview may not play SVG animation; open the downloaded SVG directly in a modern browser. Use the project, not a reimported SVG, for layers, keyframes and symbols.

- **Beacon:** press `Shift+F` and go to frame 31. Compare the two tern drawings, jump to the cue at 2 s with `M`, then inspect the four linked stars with `F8`. [Animation exercise](../docs/FILM.md#english)
- **Eclipse orbit:** expand the Moon layer in property tracks. Adjust an X, Y or rotation curve, then export a still at the playhead.
- **Solstice:** press `M` and jump to Nadir at 1.5 s. Follow the sun around the ring. [Sundial exercise](../docs/WORKBENCH.md#english)

`Shift+T` offers eight editable templates, including Beacon and Eclipse. Solstice is a separate sample, not a ninth template. For batch rendering use the matching SVG and the [render guide](../docs/RENDERING.md#english).
