# 开发与性能 / Development and performance

[中文](#中文) · [English](#english) · [源码索引 / Source map](#source-map) · [测试 / Checks](#checks) · [基准 / Measurements](#measurements) · [文档 / Guides](README.md)

## 中文

从仓库根目录执行下方命令。**使用工作台不需要安装 Node、Playwright 或 Rust。** [快速启动](../README_zh.md#开始创作)只需 Python 和浏览器。开发时先按改动所在层选择测试，再跑完整导出。工作台由原生 ES 模块组成，不需要打包。用 HTTP 打开，不要双击 HTML。

- **新增图形或属性**：先定义默认值、范围和旧工程缺省值；再检查缩放、锁定与成组后的编辑、撤销、保存、重开、画布表现与 SVG 输出。前端的属性插值和后端的 SVG 采样是两条路径，必须分别验证。
- **新增命令**：同步中英文、按键注册表、实际事件处理器、面板和两份 README。输入框、中文输入法组字和弹窗要优先。别把 15 套动效预设算成 15 种帧段操作。
- **动渲染器**：保留标准库路径。在非整像素位置、半透明边缘、分组、停格、曝光切换和取消后重试的场景做像素对照。原生绘制协议变更需联动 Python 编码、Rust 解码和版本检查；不要把工程格式号当作后端版本。
- **复测范围**：下表是 [R3 同机记录](R3-ACCEPTANCE-zh.md)，不是所有工程的预期耗时。R2 是独立归档，不是主分支上一个提交。没有该基线时仍可跑完整回归，但不能用旧 Git 提交代替 R2。桌面与窄屏触控在 Linux Chromium 验证，不代表已覆盖实体手机、Safari、Firefox、Windows 或 macOS。

## English

Run commands from the repository root. **Node, Playwright and Rust are not needed to draw.** The [quick start](../README.md#start) needs Python and a browser. The frontend uses native ES modules over HTTP without a bundler. Test the layer you touched first, then exercise the full export path.

- **Shapes or properties:** define defaults, limits and old-project behavior. Test scaling, locked and grouped edits, undo, save, reopen, canvas and SVG output. Browser property interpolation and backend SVG sampling are separate paths.
- **Commands:** update both languages, the key registry, event handlers, UI and both READMEs. Respect text fields, IME composition and dialogs. The 15 motion presets and 15 frame-span actions are different sets.
- **Renderers:** preserve the standard-library fallback. Compare fractional coordinates, translucent edges, groups, holds, exposure changes and retry after cancellation. Update the Python encoder, Rust decoder and version check together when the native protocol changes. The project schema is not the backend version.
- **Scope:** the [R3 measurements](R3-ACCEPTANCE-zh.md) below are observations on one host. R2 is a separate archive, not the parent commit on main. You can run the full regression suite without that archive, but substituting an old Git revision would not reproduce this comparison. Desktop and emulated touch layouts were tested on Linux Chromium, not on physical phones, Safari, Firefox, Windows or macOS.

## Source map

| 层 / Layer | 入口 / Start here |
| --- | --- |
| 工作台 / Shell | [main.js](../frontend/js/main.js) → [app.js](../frontend/js/ui/app.js) · [输入 / Input](../frontend/js/tools/index.js) · [帮助 / Help](../frontend/js/ui/infopane.js) |
| 工程 / Project | [Scene](../frontend/js/core/scene.js) · [History](../frontend/js/core/history.js) · [Recovery](../frontend/js/core/projects.js) |
| 绘制 / Drawing | [Figure library](../frontend/js/core/figures.js) · [Stage](../frontend/js/ui/stage.js) · [Canvas](../frontend/js/core/render.js) |
| 动画 / Animation | [Keys](../frontend/js/core/keys.js) · [Exposure sheet](../frontend/js/ui/cel-sheet.js) · [Exposure](../frontend/js/core/exposure.js) · [Symbols](../frontend/js/core/symbols.js) · [Tween](../frontend/js/core/shape-tween.js) |
| 交换 / Interchange | [SVG import](../frontend/js/core/svg-import.js) · [SVG export](../frontend/js/core/svg-export.js) · [Output](../frontend/js/core/output.js) · [Atlas](../frontend/js/core/atlas.js) |
| 任务 / Jobs | [Browser queue](../frontend/js/net/queue.js) → [HTTP](../backend/svgen/api.py) → [Worker](../backend/svgen/jobs.py) · [CLI](../backend/svgen/cli.py) |
| 渲染 / Rendering | [Router](../backend/svgen/renderer.py) · [Sampling](../backend/svgen/animate.py) · [Frame cache](../backend/svgen/framecache.py) · [Python](../backend/svgen/raster.py) · [Images](../backend/svgen/images.py) |
| 原生 / Native | [Paint commands](../backend/svgen/rsops.py) → [FFI](../backend/svgen/rslib.py) → [Rust](../backend/rust/svgen_rs/src/lib.rs) |

## Checks

**快速检查 / Fast checks** · Node.js + Python. `--fast` 跳过慢速视频用例，不等同完整检查。The fast run omits slow video cases.

```sh
node frontend/tests/units.mjs
python3 backend/tests/test_pipeline.py --fast
```

**完整环境 / Full environment** · 使用独立虚拟环境，并在系统准备 FFmpeg、ffprobe、Rust 1.88+ 和 Cargo。Use an isolated virtual environment with FFmpeg, ffprobe, Rust 1.88+ and Cargo available on PATH. See [engine detection](RENDERING.md#cli). POSIX shell:

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install Pillow playwright
python3 -m playwright install chromium
python3 backend/svgen.py build-rs
cargo test --locked --manifest-path backend/rust/svgen_rs/Cargo.toml
python3 backend/tests/test_pipeline.py
```

**终端 A / Terminal A** · 使用空闲端口。Use a free port.

```sh
. .venv/bin/activate
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
```

**终端 B / Terminal B** · 按服务打印的地址修改 `SVGEN_URL`。Match the printed URL. The Playwright browser and the backend’s Chrome executable are separate detections. 若服务没找到 Chrome，可在启动服务前把 `SVGEN_CHROME` 设为本机浏览器的可执行文件路径。If necessary, set `SVGEN_CHROME` to a local browser executable before starting the server.

```sh
. .venv/bin/activate
SVGEN_URL=http://127.0.0.1:8090 python3 backend/tests/test_studio_ui.py
```

**验收 / Evidence.** R3: Linux x86-64, Python 3.12.16, Node 24.24.0, Rust 1.100.1, Playwright 1.62.0, Chromium 151.0.7922.34, Pillow 13.0.0, FFmpeg 7.1.6. JS 119/119 · Chromium 80/80 · Rust 6/6 · Python 68 passed, 0 failed, 1 skipped. 已装 FFmpeg 时，“找不到 FFmpeg”用例会跳过；隔离模拟缺失已单独检查，不并入通过数。With FFmpeg present, the missing-binary check skips. Its separate simulated run is not counted. 本次文档核对另用 Rust 1.88.0 重建并跑过 6 项原生测试。The documentation check also rebuilt and passed the six native tests on Rust 1.88.0.

## Measurements

[基准脚本 / Harness](../backend/tests/bench_film.py) · 同机、固定种子 741、独立进程、7 对交错测量；每个样例预热一次。计时不含进程启动、生成输入和预热。Same host, seed 741, seven interleaved process pairs and one warm-up per fixture. Times exclude process startup, input generation and warm-up. **每次完整导出中位耗时（毫秒），不是 FPS / Median wall time per export in ms, not FPS.** 320 × 180 unless noted.

| 场景 / Fixture | 帧 / Frames | R2 (ms) | R3 (ms) | 用时减少 / Time saved |
| --- | ---: | ---: | ---: | ---: |
| Rust GIF · 1,000 rectangles · 10% moving | 12 | 170.238 | 66.799 | 60.76% |
| Rust GIF · 240 paths · 10% moving | 12 | 176.066 | 53.285 | 69.74% |
| Rust GIF · 120 shapes · all moving | 12 | 43.730 | 35.152 | 19.62% |
| Rust PNG ZIP · 200 shapes · holds | 24 | 433.161 | 10.994 | 97.46% |
| Python PNG ZIP · 40 shapes · holds · 96 × 54 | 12 | 97.800 | 7.920 | 91.90% |
| Rust PNG · 1,000 static rectangles | 1 | 27.262 | 11.875 | 56.44% |

六个计时样例各自的 R2/R3 输出哈希一致。停格可复用，不能据此推算持续运动或 4K 的速度。另一项 64 × 48 边缘图与 Chromium 的平均绝对通道误差（0–255，2× 采样）从 7.52067 降至 0.27563（Rust），从 7.52075 降至 0.27547（Python）。这不是所有 SVG 的误差上限。

The paired output hashes matched for each timing fixture. Hold frames can be reused; these results do not predict 4K or continuous animation. In a separate 64 × 48 edge test at 2× sampling, mean absolute channel error against Chromium (0–255) fell from 7.52067 to 0.27563 for Rust and 7.52075 to 0.27547 for Python. These are not error bounds for arbitrary SVG.

**仅有原始 R2 归档时运行 / Only with the original R2 archive.** 解压到 `../baseline/Svgen`，两份源码均需编译各自的 Rust 库。Extract the R2 tree to `../baseline/Svgen` and build both libraries separately. `SVGen-Studio-R2-Source.zip` SHA-256: `de64d6f3b489afdfd624039d6e60966459f0b4e8e8ba7167b12dac975ccaa970`.

```sh
(cd ../baseline/Svgen && python3 backend/svgen.py build-rs)
python3 backend/svgen.py build-rs
python3 backend/tests/bench_film.py --baseline ../baseline/Svgen --runs 7 --out metrics.json
```
