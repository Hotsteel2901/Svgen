# Changelog / 变更记录

[中文入门](README_zh.md) · [English quick start](README.md) · [文档 / Guides](docs/README.md)

**当前主线 / Current main.** R1、R2、R3 是开发阶段，不是三个发行版本。三轮源码已在 [0490997](https://github.com/Hotsteel2901/Svgen/commit/0490997f8d8bafa6356a56b823e98a03220df588) 一并进入 main；下文基线和协议号只描述各阶段。直接使用当前源码，不必寻找旧 ZIP 或依次应用补丁。

R1–R3 are development milestones, not tags or separate releases. All three landed together in the linked commit. Historical baselines and protocol versions below apply only to those stages. Use the current source directly.

## Documentation / 文档与帮助

- Reorganised both READMEs around current workflows. Added the [example index](examples/README.md), [render/API guide](docs/RENDERING.md) and [development reference](docs/DEVELOPMENT.md). 中英文首页以实际使用流程为主，分开说明模板与示例、动效预设与帧段操作、工程和导出物。
- Corrected in-app recovery and version labels, command examples and asynchronous API response notes. 修正帮助面板、命令示例和异步响应说明；原验收记录按时间归档。

## R3 · Animation & rendering / 逐帧动画与渲染

Base / 基线：`SVGen-Studio-R2-Source.zip` (SHA-256 `de64d6f3b489afdfd624039d6e60966459f0b4e8e8ba7167b12dac975ccaa970`). No required dependency. Project v3 adds optional fields. Rebuild native libraries for paint protocol v3. / 不新增必需依赖，v3 工程扩展，需重编可选 Rust 库。

- **Frame animation / 逐帧**: virtualised exposure sheet, independent blank keys, ripple insert/remove, pose clipboard, ones to fours, configurable onion skin, crop and safe-area previews. 曝光表与属性轨道并存，支持逐帧、姿势、留白、洋葱皮、裁切及安全框。
- **Spans / 帧段**: motion, classic, baked shape and ink tweens, editable dash offset, frame baking, reversal, multiple-frame offsets, exposure control, loop paste and work range. 补间、描线、逐帧化、倒放、多帧偏移、帧段显隐、循环与工作区间。
- **Graphics / 图形**: linked symbols with independent poses, plus an editable 47-layer Beacon clip. 图形元件共享外观，实例动画独立，附「潮汐航标」工程。
- **Native / 原生**: 1–4× antialias grids, grouped opacity, inherited paint and visibility, miter and dash fixes, SMIL timing, bounded per-job caches, repeated frame reuse, PNG lane filtering and direct native RGBA → FFmpeg. 修正不透明度、虚线、尖角和动画时序，降低重复渲染开销，补充资源限制及失败恢复测试。
- **Guide / 说明**: [使用 / Usage](docs/FILM.md) · [验证与限制 / QA](docs/R3-ACCEPTANCE-zh.md).

## R2 · Creative workbench / 创作工作台

Base / 增量基线：first handoff `SVGen-Studio-Source.zip`，SHA-256 `5589b77b7a47b506d966f51d21348f6981970d9b8d1486a26fa5444762bb4278`。This is a source handoff, not a version tag. No required new dependency; schema v3 and native protocol v2 remain unchanged.

- **Workbench / 工作台**：live navigator, collapsible design shelf, drag-to-place assets, compact touch Insert, bilingual command search, numbered aliases, visual history, rulers, guides and timeline cues。导航图、可收起的设计素材架、拖放、手机插入、中英命令面板、数字键绑定、历史回看、标尺、参考线与时间标记。
- **Artwork / 矢量创作**：40 editable generators, 6 extra templates, 16 palettes, ink search and replace, style transfer, local parts, grid/radial/step arrays, compound paths, splitting and selection reflection。参数图形、模板、换色、样式、部件和阵列；复合镂空使用奇偶填充，不等同于布尔并集。
- **Motion and output / 动效交付**：15 motion presets with real keyframes, path sampling, stagger, conflict checks, retime/reverse, selection PNG/SVG, browser-native sprite sheet and map。支持路径采样、错峰、覆盖确认、变速与连续曲线倒放、选区导出、精灵图及 JSON。Added the six-layer Solstice example / 附六图层「至日」工程。
- **Correctness / 修复**：swap active gradient paints rather than tool defaults, keep duplicate order and independent IDs, restore history without re-importing snapshots, prevent repeated resize exponentiation, fix skew/flip math, refresh translated status and prevent stale cancelled sheet jobs。修正渐变交换、复制、历史恢复、连续缩放、剪切和翻转、语言切换和取消图集后重试。
- **Tests / 验证**：the normal Node and Playwright suites include the new workbench cases, a standalone selection benchmark and real file/decoded-frame checks. [使用方法 / Guide](docs/WORKBENCH.md) · [验收报告](docs/R2-ACCEPTANCE-zh.md).

## R1 · Studio upgrade / 基础工作台与恢复

Base: `cdf40622818fb151c9a0fab4e222287774699d9f`. This is a source handoff, not a tag or published release. Version **3** is the project schema; **2** is the native rendering protocol.

### Fixed / 修复

- 一次连续手势只保存一次起点；撤销、重做、取消、失焦和触摸中断恢复正确。修复独立数值操作合并、锁定对象随批量操作被改动、无变化点击增加历史的问题。
- 修复动画 SVG 中的描边宽度丢失、变换目标和工作区间采样。静帧默认取播放头，首帧可选。
- 修复第 2 帧取消仍跑满全部帧、重复取消和完成竞态。修复长任务的空过期时间被当作时间零而提前清理的问题。
- Python 和 Rust 路径按累计百分秒分配 GIF 延时；UI、任务有效帧率和 CLI 明示 50 fps 上限。复合路径统一求交，保留 evenodd / nonzero 孔洞和透明边缘。
- 区分首次打开、空工程、坏草稿、未来版本和写满存储。修复导入与洋葱皮快捷键冲突、工作区弹窗关闭后的空格焦点、旧语言面板订阅残留，以及移动端导出按钮压住输入区域的问题。

### Added / 新增

- Editable linear/radial fill and stroke gradients, independent colour stops, direct handles, editable cubic contours, flat groups, inner selection, layer search, smart guides and edge-gap distribution.
- 跨轨关键帧框选、冲突预览、整组平移、剪贴板、逐帧步进、区间循环、时间吸附、双控制点缓动编辑器。
- Versioned v3 documents, migration from v1/v2, per-project drafts, quota handling, previous revision recovery, save as and stale-tab write protection.
- 原创「日蚀轨道」工程，双语明暗工作区、可调面板、专注模式、手机底部导航、双指手势。快捷键参考由同一注册表生成。
- Shared export planner, still/video previews, size lock, presets, work ranges, local SVG/PNG fallback and resumable job shelf. Lossless PNG frames in ZIP with a fixed-rate manifest are available from PNG → frame menu or `render -f zip`.

### Compatibility / 兼容性

- No frontend build step or mandatory third-party Python package. Rebuild the optional Rust library (Rust 1.88+, `python3 backend/svgen.py build-rs`) after changing versions. C entry points now document caller ownership explicitly.
- 保留原 CLI、HTTP、SSE 和原有八种输出。API 默认同源；跨源开发按需指定 `SVGEN_ALLOWED_ORIGIN`。新增资源和输入限额、能力提示与显式引擎错误。复杂 SVG 导入不是无损往返，请保留原始 SVG，继续创作时使用工程文件。
- Detailed evidence, measurements and limitations: [验收记录](docs/ACCEPTANCE-zh.md). See [English](README.md) / [中文](README_zh.md) for shortcuts and reproducible commands.
