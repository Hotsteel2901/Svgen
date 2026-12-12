# SVGen Studio

**简体中文** · [English](README.md) · [文档导航](docs/README.md#中文) · [示例工程](examples/README.md#中文) · [更新记录](CHANGELOG.md)

在浏览器里画矢量图，用属性关键帧控制运动，或逐帧画出动作，再导出循环动画、精灵图集和视频。**SVGen Studio 在本机运行**，只需 Python 和浏览器即可开始，不用构建前端、注册账号或接入云服务。

![《潮汐航标》动画工作台：播放头停在第 31 帧，曝光表中两张燕鸥交替显示](docs/film-workbench.png)

*《潮汐航标》第 31 帧，共 96 帧。燕鸥的两张画交替出现，无需改动透明度关键帧。[可编辑工程](examples/Beacon.svgen.json) · [动画 SVG](examples/Beacon.svg)*

## 开始创作

准备 Python 3.9+ 和启用 JavaScript 的现代浏览器。完整流程在 Linux x86-64、Python 3.12、Chromium 上验证。Rust、FFmpeg 和 Pillow 都是可选项。

```sh
git clone https://github.com/Hotsteel2901/Svgen.git
cd Svgen
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
```

已经下载源码？解压后进入**同时包含 `backend/` 和 `frontend/` 的目录**，只执行最后一行。Windows 如果用 Python 启动器，可将 `python3` 换成 `py -3`。

打开终端提示的网址，通常是 [127.0.0.1:8090](http://127.0.0.1:8090)。端口被占用时会依次尝试后续 11 个端口，以终端实际地址为准。创作时保持终端运行，用 `Ctrl+C` 停止。不要双击 `frontend/index.html`，也不要把没有身份验证的服务暴露到公网。

### 试做第一段动画

1. 第一次打开会看到[日蚀轨道](examples/Eclipse.svgen.json)，按空格播放。已有草稿时，先按 `Ctrl+S` 下载备份。
2. 按 `Shift+T` 选**潮汐航标**。按 `Shift+F` 切到曝光表，点第 31 帧，对照「燕鸥 1」「燕鸥 2」。实心点表示开始显示，空心点表示从这帧起留白。
3. 选中一颗引航星，按 `F8` 查看图形元件。回到属性面板改填充，四颗星会一起换色；移动时则只影响当前实例。`Ctrl+Z` 可撤销。
4. 用 `Ctrl+S` 保存 **.svgen.json 工程**。`Ctrl+E` 导出的是交付作品，不能代替工程备份。换浏览器时用 `Ctrl+O` 打开工程继续编辑。

[三个可拆解示例](examples/README.md#中文) · [制作旋转日晷](docs/WORKBENCH.md#中文) · [让燕鸥扇动翅膀](docs/FILM.md#中文)

## 矢量与动画

| 想做什么 | 从这里开始 |
| --- | --- |
| 布置画面 | 「设计」显示导航图和素材架，拖动图形放到画板上，手机可点「插入」。「动画」展开时间轴，按 `F` 进入专注模式。 |
| 画图和配色 | `Shift+S` 打开 **40 种参数图形**，`Shift+T` 选 **8 个可编辑模板**，`Shift+C` 选 **16 套配色**。可直接调整渐变手柄和贝塞尔节点，`Shift+I` 批量换色。 |
| 整理图层 | 搜索、排序、锁定、编组、对齐与等间距分布。`Shift+R` 管理参考线，`Shift+D` 创建网格、环形或步进阵列。复合镂空使用奇偶填充，不等于布尔并集。 |
| 复用图形 | `Shift+U` 从本机收藏插入独立部件；`F8` 在当前工程内管理联动的单图层元件。几何和外观共享，变换、透明度、轨道与曝光独立。 |
| 调整属性动画 | 可为 **X、Y、旋转、X/Y 缩放、不透明度、描边宽度、虚线偏移**这 8 项打键。`Shift+M` 提供 **15 个动效预设**，包括沿路径运动；还能调整缓动、变速和倒放。 |
| 逐帧绘制 | `Shift+F` 切换曝光表。`F5` 插帧，`F6` 记录姿势，`F7` 从当前帧留白。新画可保持 1 至 4 帧；`Shift+O` 设置洋葱皮。 |
| 编辑一段帧 | `Shift+W` 打开 **15 种帧段操作**，与动效预设是两套工具。可连接姿势、生成形状过渡、描线、逐帧倒放、循环粘贴或设工作区间。 |
| 查找操作 | `Ctrl+K` 中英双语搜索命令、图形和图层；`Shift+K` 给数字键 1–9 绑定常用操作；`?` 或 `F1` 打开帮助。 |

**补间怎么选？** 动效预设、运动补间和传统补间写入可编辑的属性键。形状补间从两个纯色单轮廓生成 3–120 张逐帧画，原图层只隐藏、不删除。[查看限制与用法](docs/FILM.md#中文)。项目不支持 FLA、SWF 或 ActionScript。

## 保存和恢复

- `Ctrl+O` 打开工程或按 SVG 画板新建工程；`Ctrl+Shift+O` 把 SVG 加入当前作品。导入只还原支持的基础几何，不会重建外部动画时间轴或所有 CSS 效果。请保留原件。
- 点保存状态打开「最近工程与恢复」。草稿、收藏部件和数字键绑定跟浏览器及网址绑定。端口变化、将 `127.0.0.1` 换成 `localhost` 或切换浏览器配置，都可能让草稿看似消失。先回原地址看看。
- `Shift+H` 回看本次会话的历史，最多 240 步或约 48 MiB。存储空间允许时还保留一版旧草稿。清除网站数据可能丢失草稿，`Ctrl+S` 下载的文件不受影响。
- **工程格式 v3** 可读取旧工程。旧版软件回存时可能丢掉新增的元件、曝光、虚线轨道等字段，请另存副本。工程格式、Rust 绘制协议和命令行版本是三件事。

## 导出和回退

用 `Ctrl+E` 导出整张画板。静帧默认取播放头位置，动画可选全片、工作区间或自定义入点和出点。导出尺寸不会改变工程画板。

| 交付物 | 入口与依赖 |
| --- | --- |
| 静态或动画 SVG | 浏览器直接生成，动画使用 SMIL。换设备后文字外观取决于可用字体。 |
| PNG、BMP、GIF | 对支持的矢量内容，Python 标准库光栅器即可完成。GIF 只支持二值透明，最多 50 fps。 |
| 无损 PNG 序列 | 「PNG → PNG 序列 · ZIP」，每帧一个文件，附 `sequence.json`，压缩包上限 128 MiB。无需 Pillow 或 FFmpeg。 |
| JPEG、WebP | 在启动服务的同一 Python 环境安装 Pillow。 |
| MP4、WebM | 需要 PATH 中可用的 FFmpeg，分别使用 `libx264`、`libvpx-vp9`。成片无声、不含透明通道，奇数边长向上取偶数。 |
| 局部素材、游戏图集 | 选区可导出 SVG 或透明 PNG。`Shift+E` 在浏览器生成分镜、精灵图 PNG 和 JSON 坐标表，与逐张 PNG 的 ZIP 不同。 |

中文文字请优先用 Chrome 和随附字体，或保存 SVG、本地 PNG。明确选 Rust 或 Python 光栅器时可设置每轴 1–4 倍采样，默认 2 倍。3840 × 2160 最多 3 倍，4 倍会超过 96 Mi 个采样点的上限。[引擎、依赖与常见问题](docs/RENDERING.md#中文)

## 命令行与 HTTP

在源码根目录另开终端，检查环境并导出一张图片：

```sh
python3 backend/svgen.py engines
python3 backend/svgen.py validate examples/Beacon.svg
python3 backend/svgen.py render examples/Beacon.svg --engine raster --supersample 2 --width 384 --height 216 -f png -o beacon.png
```

命令行和本地 API 的输入是 **SVG**，不是工程 JSON。若要可选的 Rust 引擎，请安装 Rust 1.88+ 与 Cargo，执行 `python3 backend/svgen.py build-rs`。旧库必须按**绘制协议 v3** 重新编译，随后重启工作台。[批量渲染、异步队列和取消](docs/RENDERING.md#中文)

## 键盘

完整列表与[工作台快捷键注册表](frontend/js/core/shortcuts.js)同步。系统或浏览器拦截快捷键时，请使用对应菜单。输入框、输入法合成和弹窗优先响应；支持的组合可用 Cmd 代替 Ctrl。

<details>
<summary>展开全部 76 个快捷键</summary>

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

</details>

## 测试与性能复现

[动画版验收记录](docs/R3-ACCEPTANCE-zh.md)：前端 119 项、Chromium 80 项、Rust 6 项全部通过；Python 管线 68 项通过、1 项因已安装 FFmpeg 而跳过，缺失提示另做了隔离验证。这是 Linux 上的实测，不代表所有设备都已验证。

同一机器交替运行 7 组对照：1000 个矩形、10% 运动、320 × 180、12 帧的 Rust GIF，耗时中位数 **170.238 → 66.799 毫秒**。这个结果不能直接套到 4K 视频上。[架构、测试命令和六组完整对照](docs/DEVELOPMENT.md#中文)

## HarmonyOS Sans 字体合规

本软件使用 **HarmonyOS Sans SC**，© 2021 Huawei Device Co., Ltd.。原始 TTF 字体未修改，仅随软件提供，不单独分发。请保留 [NOTICE](NOTICE) 和[完整字体协议](frontend/fonts/Huawei_HarmonyOS_Sans_License.txt)。HarmonyOS 是华为终端有限公司的商标。

<details>
<summary>随附字体校验值（SHA-256）</summary>

```text
C215D8AB1CB6709FEC2E063F8213E9AF86D7587D345B56325E36B67D6B947D98  frontend/fonts/HarmonyOS_SansSC_Bold.ttf
984CF609545ACEE8EF060780FB70FC3099B058C0553416331B6E863FDF7C26FA  frontend/fonts/HarmonyOS_SansSC_Regular.ttf
```

</details>

## 许可

[MIT](LICENSE) · Copyright (c) 2026 SVGen Studio contributors。字体另按上面的协议授权。
