# SVGen Studio — SVG 绘图与动画工作室

> **中文** · [English](README.md) · [改动记录](CHANGELOG.md) · [工作台手册](docs/WORKBENCH.md#中文) · [动画手册](docs/FILM.md#中文) · [本轮验收](docs/R3-ACCEPTANCE-zh.md) · [第二轮记录](docs/R2-ACCEPTANCE-zh.md) · [首轮记录](docs/ACCEPTANCE-zh.md)

在本机绘制矢量图形、调关键帧并导出静帧或动画。前端是原生 ES Modules 和 Canvas 2D，后端以 Python 标准库为核心。无需前端构建、账号或联网服务。

![动画工作台：潮汐航标，第 31 帧的双姿势海鸟与曝光表](docs/film-workbench.png)

## 开始创作

解压源码后，在仓库根目录运行：

```sh
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
```

浏览器打开 [http://127.0.0.1:8090](http://127.0.0.1:8090)。用 `Ctrl+C` 停止服务。不要双击 HTML 或将本地服务暴露到公网。

- 第一次打开会显示可拆解的 [日蚀轨道](examples/Eclipse.svgen.json)：1280 × 720，30 fps，3 秒。轻按空格播放，在图层中选「月影」检查轨道。示例也可从左上角菜单重新打开；[动画 SVG](examples/Eclipse.svg) 可单独预览。
- 点左上角新建按钮开始空白工程。`Ctrl+O` 打开工程或按 SVG 原尺寸新建工程；`Ctrl+Shift+O` 将 SVG 导入当前作品。也支持拖入文件和粘贴 SVG。替换工程时可取消；草稿保存失败时先下载工程备份。
- 按 `R` 拖出矩形，或直接按 `Enter` 将预设形状置于画板中心。按 `V` 选择；拖动空白处框选，`Shift` 加选。选中后拖角点缩放、顶部手柄旋转。数字标签可拖调，数值框支持精确输入。右键或触屏长按打开菜单。按 `Esc` 取消当前手势。
- 画布中按住空格拖动或按鼠标中键平移；双指同时缩放和平移。桌面拖动侧栏边界、时间轴上沿改变大小，左上菜单可恢复布局。平板可收起侧栏；手机底栏切换图层、属性、播放、时间轴和导出，窄屏时间轴用「工具」展开更多操作。

## 第三轮 · 逐帧动画与渲染（源码交付，未发布）

按 `Shift+T` 选择[潮汐航标](examples/Beacon.svgen.json)，观察燕鸥的两张画交替曝光。`Shift+F` 在曝光表和属性轨道间切换，`Shift+W` 打开 15 种补间及帧段操作。`Shift+O` 设置前后帧，`F8` 管理联动的图形元件。旧工具保留。

- [从海鸟开始练习](docs/FILM.md#中文) · [直接看动画 SVG](examples/Beacon.svg) · [实测与局限](docs/R3-ACCEPTANCE-zh.md)
- 显式选 Rust 或 Python 光栅器可设置每轴 1–4 倍采样。4K 用至多 3 倍。旧原生库升级需重新执行 `python3 backend/svgen.py build-rs`，仅用标准库则无需构建。
- 旧工程可打开。使用新元件、留白或虚线动画后，请保存单独副本，避免旧版本回存时丢失新字段。

## 第二轮创作工作台升级（源码交付，未发布）

桌面切到**设计**，左侧可搜索图形、拖入画布，用导航图平移；切到**动画**展开时间轴，**专注**收起面板。手机点「插入」。Ctrl+K 双语搜索命令、图形和图层，Shift+K 为 1–9 绑定常用操作。

- **搭建：**40 种参数图形（Shift+S），在日蚀轨道之外新增 6 个可编辑模板（Shift+T）；收藏部件（Shift+U）、网格/环形/步进阵列、标尺与参考线、复合镂空、拆分轮廓和选区对映。
- **配色：**16 套预设（Shift+C），复制粘贴样式，查找并替换包括渐变色标在内的原色（Shift+I），确认前可比较。
- **动效：**15 种动效（Shift+M），包括沿路径写入普通关键帧；支持错峰、变速、连续曲线倒放、时间标记（M）与历史预览（Shift+H）。
- **交付：**选区 SVG / 透明 PNG、浏览器本地图集 + JSON（Shift+E）及原导出管线。运行时无新依赖，工程仍为 v3，保留旧版迁移。

试试[六图层示例「至日」](examples/Solstice.svgen.json)和[动画 SVG](examples/Solstice.svg)。[工作台手册](docs/WORKBENCH.md#中文)介绍完整操作、兼容性与限制；[原动画视图](docs/studio-preview.png)仍可使用。

## 矢量与动画

1. **着色。** 选中对象 → 属性 → 矢量编辑。选填充或描边，切换线性、径向或纯色。在色带空白处增加色标，可拖动、删除、输入位置与透明度；在画板上改变端点、圆心或半径。复制后的渐变独立保存。已有 SVG 渐变按对象局部坐标保存。
2. **节点。** 选择路径并进入节点编辑，选锚点后可增删、拖动、切换角点和光滑点、编辑手柄、开闭轮廓。曲线细分直接作用于三次贝塞尔控制点，不反复采样成折线。导入圆弧会转成曲线近似。
3. **组织。** 图层支持筛选、双击重命名、显隐、锁定和拖动排序。多选后成组，`Ctrl`/`Cmd` 点击进入单个成员。单层逻辑组不改变世界坐标、已有动画或堆叠顺序；先解组再组嵌套对象。锁定成员会阻止整组解组。选中至少三个可编辑对象，可按边界等间距分布。画板智能参考线、网格吸附与时间吸附是不同开关。
4. **关键帧。** 选中对象和属性，在两个时刻分别设置值并打关键帧。支持 X、Y、旋转、缩放 X/Y、不透明度与描边宽度。展开图层轨道，滚动时间轴，用缩放按钮或 `Ctrl`+滚轮调节时间刻度。框选或用 `Shift` 跨轨加选；拖过中间帧不删除它们。释放时仅替换同一属性上重合的目标帧，冲突先预览，取消不修改轨道。
5. **节奏。** 时间轴有焦点时，`←/→` 步进一帧，`Shift+←/→` 移动选中关键帧。`Ctrl+C/V` 在原轨复制并以播放头为粘贴起点，`Delete` 仅删除选中的帧。曲线面板标示受影响区段，可拖两只控制点、输入四个数值或用预设、重置。工作区间可用于循环与导出。原工程保留曲线；动画 SVG 以采样值表达运动，保持帧在切换点前插入紧邻样本。

## 保存和恢复

- `Ctrl+S` 下载工程；另存为会创建独立项目。点击保存状态或左上菜单「最近工程与恢复」检查草稿、恢复前一版、重试和清理。切换工程会终止旧的延时保存；另一标签页已修改同一草稿时，后写入的版本会分叉保存。
- 工程版本 **3**。兼容旧版工程和 `svgen.scene.v2`，迁移不删除旧槽；合法空工程不会被示例覆盖。损坏、过新或非法工程不会自动替换打开的作品。旧版软件不理解新节点、分组和渐变字段，请保留原件。
- 草稿依赖当前浏览器、配置及站点地址的本地存储，`localhost` 与 `127.0.0.1` 不共享。空间允许时保留一个前版本；清理站点数据、无痕窗口关闭或配额不足会影响恢复。请定期另存工程，不要把本地缓存当作备份。撤销历史仅限当前会话，最多 240 步、约 48 MiB（至少保留最后一步）。

## 导出和回退

在导出面板选格式、预设或宽高、比例锁、背景和引擎。静帧默认使用播放头，可切换首帧；动画支持全部、工作区间或自定义入点/出点。改变输出尺寸不修改画板，宽高比不符时等比居中。任务架显示请求及实际引擎、进度、取消、重试和再次下载。

| 格式 | 行为与条件 |
| --- | --- |
| SVG | 浏览器本地生成静态或 SMIL 动画 SVG。外部设备需有对应字体。 |
| PNG | 支持透明。本地 PNG 快照与保存 SVG 在已加载的编辑器断开后仍可用。 |
| PNG 序列 | 选 PNG → 帧下拉框 → PNG 序列 · ZIP。`frame-000001.png` 起连续编号，`sequence.json` 记录尺寸、帧率和数量；逐帧编码，无需 FFmpeg 或 Pillow，压缩包上限 128 MiB。 |
| BMP / JPG / WebP | BMP 使用标准库；JPG 和 WebP 需要 Pillow。BMP、JPG 不保留透明，面板默认以白色填充透明背景。 |
| GIF | 纯 Python 或可选 Rust，透明只有一级。最多 50 fps，延时按累计百分秒分配。终端播放器的最低帧延时可能影响观感。 |
| MP4 / WebM | 需 FFmpeg 的 libx264 / libvpx-vp9，静音、无透明通道，宽高向上补到偶数，CRF 越小质量越高。 |

**运行环境。** Python 3.9+，现代浏览器。无需 Node、npm、Rust 或 Pillow 即可启动。可选：在虚拟环境中 `python3 -m pip install Pillow`；按系统安装 FFmpeg、Chrome/Chromium 或 Firefox；用 Rust 1.88+ 和 Cargo 执行 `python3 backend/svgen.py build-rs`。运行时不下载依赖。换版后请重编旧原生库，当前绘制协议为 v3。

自动引擎优先为静帧选浏览器；只含支持图形的动画可优先走 Rust，其他情形按可用性回退。手动指定不可用的引擎会报错，不会冒充成功。原生和 Python 光栅器不是完整 SVG 浏览器，内置 ASCII 点阵不适合排版；非 ASCII 文本请用随附字体与浏览器引擎，或选择本地 PNG / SVG。Firefox 截图铺白底，透明输出选 Chrome 或本地 PNG。SVG **导入**侧重可编辑的基础几何，不恢复外部 SMIL 时间轴；外部样式、图像、图案、蒙版、滤镜、裁剪以及独立径向焦点不能保证还原，导入后检查提示和画面。往返编辑请用工程文件。

**边界。** 工程输入及 HTTP 请求上限 32 MiB，最多 2 万层、40 万几何点；画板单边上限 2 万。渲染单边 1–8192 px、总像素 ≤24 Mi、最长 600 秒、最高 120 fps。超限请缩短区间、减小尺寸或分段导出。服务默认同源，`SVGEN_ALLOWED_ORIGIN` 可额外指定一个可信来源；此本地服务不提供身份认证。

## 命令行与 HTTP

```sh
python3 backend/svgen.py info
python3 backend/svgen.py engines
python3 backend/svgen.py validate examples/Eclipse.svg
python3 backend/svgen.py render examples/Eclipse.svg --engine raster --width 384 --height 216 -f png -o eclipse.png
python3 backend/svgen.py render examples/Eclipse.svg -f zip --duration 1 --fps 12 --width 384 --height 216 -o frames.zip
python3 backend/svgen.py render --help
```

`render` 支持文件或 `-`（stdin）。`--engine` 可指定 `auto/chrome/firefox/rust/raster`；`logs on/off` 控制日志。API 使用 JSON；异步提交示例见下方。`GET /api/health`、`/api/info`、`/api/engines` 查看可用性；`GET/POST /api/logs` 管理日志。`POST /api/validate` 检查 SVG；`POST /api/render` 与 `/api/export` 同步返回字节，后者附文件名。

```sh
BASE=http://127.0.0.1:8090
ID=$(python3 -c 'import json;print(json.dumps({"svg":open("examples/Eclipse.svg",encoding="utf8").read(),"format":"gif","engine":"raster","width":160,"height":90,"duration":1,"fps":8}))' |
  curl -fsS -H 'Content-Type: application/json' --data-binary @- "$BASE/api/jobs" |
  python3 -c 'import sys,json;print(json.load(sys.stdin)["job"]["id"])')
curl -fsSN "$BASE/api/jobs/$ID/events"
curl -fsS "$BASE/api/jobs/$ID/result" -o eclipse.gif
```

`GET /api/jobs` 列表，`GET /api/jobs/<id>?summary=1` 轻量进度，`DELETE /api/jobs/<id>` 取消。断流时客户端回退轮询。失败或取消后可从任务详情的 `job.request` 重提；下载只接受已完成结果。服务同一进程内最多 4 个工作线程、64 个活跃任务，所有可重试 SVG 负载共享 128 MiB，成品共享 512 MiB。最多保留 30 分钟，压力下较旧终态任务可提前淘汰。前端仅保留任务 ID，刷新后可恢复服务仍持有的任务，服务退出后不可恢复。

## 键盘

下表来自 [统一快捷键定义](frontend/js/core/shortcuts.js)。浏览器可能保留部分组合键，请使用相应菜单或面板入口。`Ctrl+Y` 可重做，`Backspace` 可删除，`F1` 帮助，`F3` 搜索图层。输入框、中文输入法及弹窗优先处理自己的按键；支持的组合可用 `Cmd` 代替 `Ctrl`。

<!-- shortcuts:start -->

### 创作工作台

按键 | 操作 | 按键 | 操作
--- | --- | --- | ---
`Ctrl+K` | 快速命令 | `Shift+K` | 自定义数字键
`Shift+S` | 图形库 | `Shift+T` | 可编辑模板
`Shift+C` | 快速配色 | `Shift+I` | 批量换色
`Shift+U` | 我的部件 | `Shift+D` | 阵列复制
`Shift+R` | 标尺与参考线 | `Shift+F` | 逐帧曝光表
`Shift+W` | 补间与帧段 | `Shift+O` | 洋葱皮与运动路径
`F8` | 图形元件库 | `F5` | 插入一帧
`Shift+F5` | 移除一帧 | `F6` | 插入姿势关键帧
`Shift+F6` | 清除曝光标记 | `F7` | 插入空白关键帧
`Shift+M` | 动效工作室 | `M` | 时间标记
`Shift+H` | 编辑历史 | `Shift+E` | 分镜与精灵图集
`Ctrl+Alt+C` | 复制图层样式 | `Ctrl+Alt+V` | 粘贴图层样式
`Ctrl+Shift+E` | 导出选区 SVG |  |

### 工具

按键 | 操作 | 按键 | 操作
--- | --- | --- | ---
`V` | 选择 | `H` | 平移
`I` | 取色 | `P` | 自由绘制
`B` | 曲线 | `T` | 文字
`R` | 矩形 | `U` | 圆角矩形
`O` | 椭圆 | `L` | 直线
`A` | 箭头 | `G` | 多边形
`S` | 星形 | `Enter` | 居中放置图形或文字
`X` | 交换填充与描边 | `Shift+B` | 填充画布

### 编辑

按键 | 操作 | 按键 | 操作
--- | --- | --- | ---
`Ctrl+P` | 工程与视图菜单 | `Ctrl+F` | 搜索图层
`Ctrl+N` | 新建 | `Ctrl+O` | 打开工程或 SVG…
`Ctrl+Shift+O` | 导入 SVG… | `Ctrl+S` | 保存工程
`Ctrl+Shift+S` | 另存为… | `Ctrl+E` | 导出
`Ctrl+Z` | 撤销 | `Ctrl+Shift+Z` | 重做
`Ctrl+C` | 复制 | `Ctrl+V` | 粘贴
`Ctrl+D` | 再制 | `Ctrl+A` | 全选
`Delete` | 删除 | `Ctrl+G` | 编组
`Ctrl+Shift+G` | 解组 |  |

### 播放

按键 | 操作 | 按键 | 操作
--- | --- | --- | ---
`Space` | 播放 | `Home` | 回到开头
`End` | 跳到结尾 | `[` | 上一个关键帧
`]` | 下一个关键帧 | `,` | 上一帧
`.` | 下一帧 | `K` | 在播放头添加关键帧
`Ctrl+L` | 循环播放 |  |

### 视图

按键 | 操作 | 按键 | 操作
--- | --- | --- | ---
`Shift+1` | 适应窗口 | `Shift+2` | 聚焦选中对象
`Ctrl+0` | 实际大小 | `Ctrl++` | 放大
`Ctrl+-` | 缩小 | `Ctrl+'` | 显示网格
`Alt+O` | 洋葱皮 | `F` | 专注模式
`?` | 快捷键 |  |

<!-- shortcuts:end -->

## 测试与性能复现

本轮新增回归已接入下方原测试入口。若要单测多选查找，将上一轮源码 ZIP 解压到项目外，运行 `node frontend/tests/bench-selection.mjs ../previous/Svgen .`。每次计时后检查逆序选择的对象顺序，不需要网络与浏览器。浏览器用例使用 Playwright 与 Chromium；Pillow、FFmpeg / ffprobe 可启用额外像素和视频校验。详见[动画手册](docs/FILM.md#中文) · [本轮验收](docs/R3-ACCEPTANCE-zh.md) · [第二轮记录](docs/R2-ACCEPTANCE-zh.md)。

```sh
node frontend/tests/units.mjs
python3 backend/tests/test_pipeline.py --fast
cargo test --locked --manifest-path backend/rust/svgen_rs/Cargo.toml
python3 backend/svgen.py build-rs
python3 backend/tests/test_pipeline.py

# 1
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
# 2
SVGEN_URL=http://127.0.0.1:8090 python3 backend/tests/test_studio_ui.py
python3 backend/tests/bench_studio.py samples.json
python3 backend/tests/bench_stream.py > memory.json
node frontend/tests/shortcuts.mjs --write
```

浏览器测试另需 Python Playwright、配套 Chromium 与 Pillow；完整媒体验证还需 FFmpeg、ffprobe、Chrome/Chromium 和编译好的 Rust 库。性能脚本使用 Linux 的 `resource`。详见 [验收记录与边界](docs/ACCEPTANCE-zh.md)。

## HarmonyOS Sans 字体合规

HarmonyOS Sans 字体许可协议（© 2021 华为终端有限公司，全文见
`frontend/fonts/Huawei_HarmonyOS_Sans_License.txt`）授予免版税、全球范围许可，
允许*使用、复制、合并、嵌入、捆绑、再分发和/或销售**未经修改**的副本……与任何软件
（字体软件除外）*，我们按如下方式满足其条件：

| 协议条件 | 满足方式 |
| --- | --- |
| **显著声明使用了 HarmonyOS Sans 字体** | 状态栏常驻声明；关于面板（`?` / F1）中的完整声明与许可引用；仓库 `NOTICE`；两版 README |
| **不修改字体** | 随附 TTF 为官方文件，逐字节一致（SHA-256 已校验）。不转换（不做 WOFF2）、不子集化、不编辑 |
| **不单独再分发 / 销售** | 字体仅随本软件捆绑，绝不单独分发或销售 |
| **保留版权声明与协议** | 逐字完整的协议随字体一同分发；© 2021 华为版权声明保留 |

随附字体校验和（SHA-256，与官方发布文件一致）：

```
frontend/fonts/HarmonyOS_SansSC_Regular.ttf   984CF609545ACEE8EF060780FB70FC3099B058C0553416331B6E863FDF7C26FA
frontend/fonts/HarmonyOS_SansSC_Bold.ttf      C215D8AB1CB6709FEC2E063F8213E9AF86D7587D345B56325E36B67D6B947D98
frontend/fonts/Huawei_HarmonyOS_Sans_License.txt  （与官方协议文本一致）
```

*HarmonyOS 是华为终端有限公司的商标。*

---

## 许可

[MIT](LICENSE) —— 文本取自权威的 [Open Source Initiative](https://opensource.org/license/mit)
/ [SPDX MIT](https://spdx.org/licenses/MIT.html)。Copyright (c) 2026 SVGen Studio contributors。

---

**[English](README.md) · 中文**
