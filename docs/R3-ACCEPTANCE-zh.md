# SVGen Studio R3 验收记录

**2026-12-12 · 本地源码交付，未提交、未合并、未发布。** 本轮参考 Animate 与经典 Flash 的逐帧、曝光、补间和图形元件流程。仍以原生 SVG、Canvas、工程 JSON 和本地服务为核心，不读取或输出 FLA/SWF，不运行 ActionScript。

## 先试作品

解压完整源码，在 `Svgen/` 内执行 `python3 backend/svgen.py serve --host 127.0.0.1 --port 8090`。打开 [http://127.0.0.1:8090](http://127.0.0.1:8090)，按 `Shift+T` 选「潮汐航标」，按空格播放。`Shift+F` 看燕鸥两幅姿势如何交错，`F8` 查看四颗星的联动关系。使用手册：源码内 `docs/FILM.md`（中英双语，含 Adobe 资料链接）。

- **示例**：`examples/Beacon.svgen.json`、`examples/Beacon.svg`。1280 × 720、24 fps、4 秒。47 图层、4 个同源星标、两张交替曝光的鸟、3 个标记，导出 SVG 有 38 条动画元素。浏览器通过模板入口创建，保存、重新打开并导出。`Beacon.mp4` 为此 SVG 用实际 Rust → FFmpeg 管线导出的静音演示，不是工作台录屏。
- **解码**：ffprobe 读到 H.264、yuv420p、24/1、96 帧，4.000000 秒。FFmpeg 全片解码退出码 0。逐帧将实际 MP4 的 RGB24 与 Chromium 暂停原始 SVG 后跳至 `i/24` 秒的屏幕像素比较：96 帧平均绝对通道差 1.78329/255，单帧最高 1.83021；任一通道差大于 45 的像素比例最高 0.1206%。相邻帧的平均差最小 0.09206，未出现两张解码帧完全相同。数字同时包含浏览器与光栅器差异及有损编码误差，不表示无损。
- **独立编辑链**：真实浏览器里把矩形、椭圆生成 13 张独立画，两个原件隐藏不删除；撤销、重做、写出与重开，确认中间画 128 个节点。另一工程 Clockwork 经实际导出面板选择 Rust 3×，核对 HTTP 参数、三张 PNG 和 384 × 216、90 帧 MP4，解码对照有画、留白、恢复等状态。验证包中保留对应工程和输出。

## 交付边界与升级

可直接使用完整 ZIP。增量补丁**只适用于原第二轮源码 ZIP**，不针对 GitHub 任意分支。基线 `SVGen-Studio-R2-Source.zip`，123 文件，SHA-256 `de64d6f3b489afdfd624039d6e60966459f0b4e8e8ba7167b12dac975ccaa970`；独立本地索引树 `181c013732c851fc1f0490c45c6afdbb6bc9a396`（树哈希，不是提交号）。

```sh
# 单独目录解压原始 R2，避免覆盖用户改动
unzip SVGen-Studio-R2-Source.zip -d upgraded
cd upgraded/Svgen
git apply --check ../../SVGen-Studio-R3-from-R2.patch
git apply ../../SVGen-Studio-R3-from-R2.patch
# 仅在使用本机 Rust 扩展时需要；旧绘制协议 v2 与 v3 不混用
python3 backend/svgen.py build-rs
```

归档按追踪文件清单构造。对独立解压的 R2 做 `git apply --check` 和实际应用，与完整源码 ZIP、测试树按文件内容逐项比较；再从新解压源码执行 Node 测试和 `python3 -S` 无第三方包的 PNG 渲染。比对清单、文件哈希和命令结果见 QA 包。无 Git 元数据、虚拟环境、原生动态库、Rust target、缓存或账号材料。

## 这轮改动在哪里

| 工作流 | 实现与边界 | 主要源码 |
| --- | --- | --- |
| 曝光表 | 虚拟滚动、冻结图层名、键盘/拖选、帧号、F5/6/7、姿势复制、一拍一至四；曝光独立于透明度，SVG 使用离散 display | `frontend/js/ui/cel-sheet.js`、`core/exposure.js`、`core/output.js` |
| 帧段 | Shift+W 共 15 种操作：相对运动、双轮廓形状变化、描线、擦除、虚线流动、传统补间、逐帧化、采样倒放、多帧偏移、显示、留空、隔离、复制、循环粘贴、工作区间。帧段面板 15 个时序选项，非对称曲线支持反向 | `ui/film-dialogs.js`、`core/anim.js`、`core/exposure.js`、`core/ink-tween.js` |
| 形状补间 | 选两个同为开或闭的纯色单轮廓，自动配对方向与闭环起点；3–120 张曝光画，中间按 128 点近似。尖角有平滑、自交可能；非连续实时形变，不处理文字、渐变或复合轮廓 | `core/shape-tween.js` |
| 洋葱皮与构图 | 前后各 0–8 帧、步长、强度、颜色、分色/轮廓/原色、仅选中、运动轨迹；画板外裁切与 90/80% 安全框为预览，不污染导出 | `ui/film-dialogs.js`、`core/render.js` |
| 图形元件 | F8 单图层元件、放置/搜索/选同源/互换/复制/改名/解除/移除；外观联动，实例变换、动画、留白独立。上限 256 个定义；非嵌套影片剪辑 | `core/symbols.js`、`core/projects.js`、`core/scene.js` |
| 光栅正确性 | 整组和单元素的透明隔离、填充与描边重叠、样式继承、currentColor、可见子级、斜接限制、虚线奇偶/点线/偏移、1–4× 采样，命令行、HTTP 和面板贯通 | `backend/svgen/{raster,rsops,renderer,cli,api}.py`、`backend/rust/svgen_rs/src/lib.rs` |
| 时序与速度 | XML 目标绑定、延迟、分数循环冻结、离散与三次曲线；任务内复用树、静态绘制命令和局部几何，动态定义失效；重复画复用、PNG 字节并行过滤、原生 RGBA 直送 FFmpeg | `backend/svgen/{animate,framecache,images,renderer}.py` |
| 稳定性 | 无效采样、任务失败→取消→重试、队列/结果边界、绘制中止、管道阻塞取消、子进程与临时文件回收，SSE 断连恢复 | `backend/svgen/{jobs,platform,api}.py`、`backend/tests/{film_render,studio_api,studio_film}.py` |

表中 `core/` 和 `ui/` 均相对 `frontend/js/`。保留属性时间轴、路径、形状库、图集与原有导出路径。工程 v3 新增可选字段；R3 可开旧资料，不应让旧版覆盖含新曝光/元件的工程。

## 实测与缺陷记录

Linux x86-64，Python 3.12.16、Node 24.24.0、Rust 1.100.1、Playwright 1.62.0、Chromium 151.0.7922.34、Pillow 13.0.0、FFmpeg 7.1.6。原生库在独立干净目录重新构建。只把实际执行的检查记为通过，检查数不等于独立功能数。

| 检查 | R2 基线 | R3 最终 |
| --- | --- | --- |
| Node 前端 | 98 过 | 119 过，0 失败 |
| Python 完整管线 | 47 过，1 跳过 | 68 过，0 失败，1 跳过。机器已装 FFmpeg，缺失提示用例跳过；另外隔离模拟找不到 FFmpeg，确认给出安装或 GIF 建议，不并入通过数 |
| Rust | 可重新构建 | 6 过，0 失败；fmt、Clippy 全目标拒绝警告通过 |
| 浏览器从应用入口操作 | 70 过 | 80 过，0 失败，0 跳过；包括新增动画 10 项及零控制台错误断言 |
| Python 静态检查 | 同 10 个既有后端模块 176 项默认规则诊断 | 122 项：110 个百分号格式化、7 个可省的 int 转换、5 处宽异常边界。不是全仓 lint 清零。既有模块 E9/F/I/B025 通过，新增缓存与三个新测试/基准文件按项目规则检查通过 |

- 最初测试对插帧时的曝光保持、私有几何缓存、移动面板选择器和低倍次像素覆盖作了不准确假设。后续核对实际保存的 JSON、逐行轨道与解析覆盖结果；手机色块过窄已修复。早期静态 PNG 样本反而变慢，优化过滤后用独立标量公式核对 1–8192 像素宽输入，再重新交替测量。
- 一轮干净测试在导出下载处超时，查到清理导入后 `/api/info` 间接访问失效。已从采样限制模块直接引入常量，增加真实 GET 和 4 组非法采样 POST 断言。其后浏览器 79/80，新增功能 10 项全部通过，旧用例仍按 5 图层 + 7 属性算 12 行；实际新增虚线偏移后 13 行均零偏差。已加严为逐一断言 8 个属性名、5 个主体行、标签与轨道总数相等且每行偏差为 0，再完整重跑。保留前次和末次日志，未把分轮单测拼成整套通过。
- 桌面、虚拟触控、中文英文、深浅模式、输入焦点与 IME、断网降级、八种模板、图集取消重试、失效任务、SSE 和实际下载均在浏览器或本地服务测试。新增手机界面检查 320、390、768 宽。**不是实体手机测试**；Windows、macOS、Safari 以及 Windows 下阻塞管道行为未实机验证。POSIX 阻塞测试使用不读数据的本地子进程，并验证强制退出清理。
- 资源上限：本机光栅输出最多 24 Mi 像素、96 Mi 采样，4K UHD 可选 3× 而非 4×；透明离屏组最多 16 层及 128 MiB 预算。静态绘制缓存按任务隔离，至多 8192 个条目、24 MiB 绘制片段、18 万点局部几何。超限显式拒绝或回到不缓存的正确路径。Auto / 浏览器引擎不能强指定原生超采样。中文文本和复杂外部 SVG 优先用浏览器，不宣称完整 CSS/SMIL 标准覆盖。

## 质量与性能前后对比

**黄金图**：固定 64 × 48 SVG，覆盖重叠透明组、独立透明对象、带偏移的虚线和尖角。以 Chromium 同图 RGBA 为参考，比较全部通道绝对差的均值，单位 0–255，越小越好。原图、参考与各次输出均在 QA 的 `golden/`。

| 路径 | R2 默认 2× | R3 2× | R3 4× |
| --- | ---: | ---: | ---: |
| Rust | 7.52067 | 0.27563 | 0.20866 |
| Python | 7.52075 | 0.27547 | 0.20915 |

**速度**：同机、固定随机种子 741，R2/R3 交替启动独立进程 7 对，每个样例独立预热一次，计时不含解释器启动、输入构造或预热。数字为一次完整输出的墙钟中位数（毫秒），并非 FPS。六组各自的所有输出 SHA-256 均与基线一致；在新的干净目录再跑一次 worker，逐项复核了输出哈希。成绩只代表所列样例，不外推整机、4K 或视频编码速度。

| 样例 | R2 ms | R3 ms | 用时减少 |
| --- | ---: | ---: | ---: |
| Rust GIF，1000 矩形、10% 运动，320 × 180、12 帧 | 170.238 | 66.799 | 60.76% |
| Rust GIF，240 路径、10% 运动、12 帧 | 176.066 | 53.285 | 69.74% |
| Rust GIF，120 图形全部运动、12 帧 | 43.730 | 35.152 | 19.62% |
| Rust PNG ZIP，200 图形、保持画、24 帧 | 433.161 | 10.994 | 97.46% |
| Python PNG ZIP，40 图形、保持画、96 × 54、12 帧 | 97.800 | 7.920 | 91.90% |
| Rust PNG，1000 个静态矩形 | 27.262 | 11.875 | 56.44% |

除特别说明外均为 320 × 180。保持画能跳过相同帧重绘，收益通常最大；另有独立测试将 12 帧归为 3 次重绘、3 次 PNG 编码，再逐张解码验证 12 帧仍在。黄金图校正场景的像素有意变动，不是上述字节一致的速度样本。

## 复现入口

```sh
# 源码根目录；完整验收需要 Node、Cargo、Pillow、Playwright + Chromium、
# FFmpeg/ffprobe，浏览器引擎需能找到 Chrome 或设 SVGEN_CHROME。
python3 backend/svgen.py build-rs
node frontend/tests/units.mjs
cargo test --locked --manifest-path backend/rust/svgen_rs/Cargo.toml
cargo fmt --manifest-path backend/rust/svgen_rs/Cargo.toml --check
cargo clippy --locked --manifest-path backend/rust/svgen_rs/Cargo.toml --all-targets -- -D warnings
SVGEN_TEST_VERBOSE=1 python3 backend/tests/test_pipeline.py
python3 -S backend/svgen.py render examples/Beacon.svg --width 384 --height 216 \
  --engine raster --supersample 2 -f png -o stdlib.png
python3 backend/svgen.py render examples/Beacon.svg --width 1280 --height 720 \
  --engine rust --supersample 2 --fps 24 --duration 4 --quality 17 -f mp4 -o Beacon.mp4
ffprobe -v error -count_frames -select_streams v:0 -show_streams -of json Beacon.mp4
ffmpeg -v error -xerror -i Beacon.mp4 -f null -
# 两棵源码树各自 build-rs，替换为本机 R2 位置
python3 backend/tests/bench_film.py --baseline ../baseline/Svgen --runs 7 --out metrics.json
# 终端 A
python3 backend/svgen.py serve --host 127.0.0.1 --port 8171
# 终端 B，建议指定独立临时目录保存测试画面
SVGEN_URL=http://127.0.0.1:8171 python3 backend/tests/test_studio_ui.py
```

QA 的 `compare.py` 以两份已构建的源码目录和输出目录为参数，生成图像和差值；`inspect_beacon.py` 需额外安装 NumPy，以 `Beacon.svg Beacon.mp4 metrics.json` 为参数重新检查全部 96 帧。它们都是离线验收工具，不是运行工作台的必需依赖。
