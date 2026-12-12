# 创作工作台 / Creative workbench

[中文](#中文) · [English](#english) · [启动与依赖](../README_zh.md) · [Setup](../README.md) · [更改记录](../CHANGELOG.md)

## 中文

### 一个三分钟练习：做一枚会转的日晷

1. 打开[至日工程](../examples/Solstice.svgen.json)，按空格预览。原作有六个图层：刻度盘、圆环、新月、两颗闪光和旭日。它们是实际可调的图形，不是平铺的图片。用图层面板展开组合；也可按住 Ctrl 单击组内元素。取消选择后，按 M 可跳转到 1.5 秒的 Nadir 标记。
2. 新建空白，切到**设计**。从左侧素材架拖入「圆环」，按 Shift+C 选一种线性渐变；在属性中修改内径。按 Shift+S 找到「旭日」，点击在画板中央插入。双击对象名称或通过属性重命名，方便下一步找轨迹。
3. 保持选中旭日，按 Shift+M 选「沿路径运动」，指定圆环的**外轮廓**，起点 0 秒，时长 3 秒。拖预览滑条检查方向，确认后写入 X/Y 关键帧。圆环与它的样式保持独立。要隐藏轨迹，写入后在图层中闭眼。若只想走正圆也可用「圆周运动」并指定距离。
4. 切到**动画**，给刻度盘加旋转，给星芒加脉冲。按 Shift+H 在历史缩略图中回看，跳转回去仍能重做，直到你写入新的修改。按 Ctrl+S 下载工程，重新用 Ctrl+O 打开。项目文件才保留原始参数、轨道、分组、标记与参考线；不要把导出的动画 SVG 当成完整工程。
5. 打开导出面板保存静帧或视频。要交付给游戏引擎，按 Shift+E 做精灵图，选择 12 帧、4 列、单帧长边 256、间隔 0。对 16:9 作品会得到 1024 × 432 的 PNG；同时保存 JSON，里面有每格的位置、尺寸与原时间。点击预览的任一有效格可回到对应播放头。

### 画布、素材与键盘

- 桌面「设计」把素材、导航缩略图和画布并排；「动画」把空间让给时间轴；「专注」隐藏面板。点按或拖动导航图平移，聚焦后方向键微调，Shift 加速。素材架可收起。在手机点**插入**，用「工具」标签选完整工具集，不必找狭窄工具条的末尾。
- Ctrl+K 中英双语搜索命令、图形和图层；上下移动，Enter 确认，Esc 退出。Shift+K 可将 1–9 绑定到图形或常用命令，不替换默认快捷键。例：1 插入齿轮，2 打开动效，3 切到矩形。同一操作不能占两格，输入框、输入法合成和弹窗不触发。手机可点「执行」，会先保存整组设置。仅存在当前浏览器，不能写入存储时只保留到标签页结束。
- Shift+S 打开 40 种参数图形。试试齿轮的齿数和孔径、扇形的扫角、圆角多边形的边数、点阵的行列数、云朵与螺旋。滑动或输入数值，单次连续拖动合为一个撤销步骤。节点编辑只在**改动几何**时解除参数关联，撤销可恢复。SVG 保留真实路径；只有内嵌配方能生成完全相同的路径时才会恢复参数。
- Shift+T 打开六个新模板「蓝调海岸、脉冲电台、夜航票根、日光工坊、几何标识、旋转进度」，也可重开「日蚀轨道」。作为独立工程打开；若当前草稿保存失败，先备份。模板中的每层仍可编辑。
- Shift+R 管理标尺和参考线。桌面可从左标尺向右拉竖线、从上标尺向下拉横线。精确输入位置或添加中线、三分线、10% 安全区。开启对应吸附选项后移动对象，按 Alt 暂时绕过。每个工程最多 128 条参考线与 128 个时间标记；这些辅助线不会烧进导出。M 打开时间标记，同一时刻以新名称覆盖旧名称。

### 形状、样式与复用

- Shift+C 有 16 套配色。可用色条选单色，向填充或描边应用线性、径向渐变，反转色序或逐层换色。Ctrl+Alt+C / V 复制、粘贴样式，保留独立渐变与目标的动画轨道。已有描边宽度关键帧时，播放头读数仍取轨道值。
- Shift+I 按源 RGB 查找图层中的纯色或渐变色标，输入 #RRGGBB，切换原图/效果和仅选区。保留透明度，跳过隐藏和锁定图层以及画板背景；每页 96 种原色，支持 HEX 筛选。对比度按不透明目标色相对纯黑和纯白计算，不代表与实际背景合成后的对比度。
- 选区属性 → 快捷操作：七种画板对齐将整个选区视为一个对象；左右/上下对映围绕当前选区包围盒的固定轴反射，连同位置、旋转、缩放轨道一起变换。它与每个对象绕自身中心翻转的按钮不同。
- **复合镂空**：先选两个或更多未编组、未锁定、可见、静态且闭合的图形。检查预览后确认，按奇偶规则挖空重叠区，使用最上方对象的样式和堆叠位置；**不是**布尔并集。**拆分轮廓**把单一复合路径拆成若干层，原来的孔也会填色。两者都会将参数对象转为节点，重新适配渐变和描边；可撤销。椭圆与圆角采用三次曲线近似，拆分最多 1000 个轮廓。
- Shift+D 支持网格、环形和步进阵列。份数包含原件；2–256 份，新增不超过 1000 层。复制保留原轨迹方向，各副本组合互相独立，取消不添加图层。阵列可一次撤销。复制不是实时实例链接。
- 选区 → 收藏部件，Shift+U 跨工程插入。独立复制 ID 与动画，部件不上传，不跟随原图更新。最多 24 个，每个最多 262144 个 UTF-16 码元；浏览器总配额可能更小。清理网站数据会删除收藏和草稿，请另存工程。超出目标工程时长的轨道需延长时间轴才能播放到。

### 关键帧与输出

- Shift+M 包含 15 种动效：向上浮现、淡入、淡出、摇摆、脉冲、弹入、旋转、弹跳、横向滑入、横向摇晃、漂浮、缩小离场、闪烁、圆周运动、沿路径运动。指定开始、时长、层间错峰，预览后才写入普通关键帧；一次最多 200 层。与现有关键帧冲突时必须显式勾选替换，只影响目标通道和区间。
- 路径跟随取当前时刻一条轮廓，按近似弧长生成 X/Y 轨道；不是实时约束，不自动按切线转向。源轨迹改变后需重新生成。现有轨道支持整体变速（0.05–20 倍）和倒放，保留曲线控制点；保持帧不能精确反转会拒绝，时间碰撞或超出时长也不会写入一半结果。
- 选区 → 选区 SVG / PNG（Ctrl+Shift+E 导出 SVG）冻结当前姿态，裁切到选区并留边，背景透明。SVG 边长不超过 20000；PNG 边长不超过 8192 且总像素不超过 16 Mi。
- Shift+E 图集可取完整动画或工作区间，支持倒序、透明背景与仅选区。「仅选区」仍保留画板原点，避免运动中每格抖动。起点含、终点不含，不重复循环末帧。1–120 帧、1–20 列、单帧长边 8–2048、间隔 0–64，成图每边 ≤4096，总像素 ≤12 Mi，图层数 × 帧数 ≤120000。分镜、图集 PNG 与 JSON 在浏览器本地生成，取消后可重试。它不同于原有逐帧 PNG 序列 ZIP。
- [原有导出与依赖说明](../README_zh.md#导出和回退)适用于本版。基础使用无新增依赖。旧工程仍从原入口迁移；新字段写入 v3 可选字段。旧软件可能不保留新图形参数与辅助线，请留一份新版本工程。

## English

### A quick project: build an animated sundial

1. Open [Solstice](../examples/Solstice.svgen.json) with Ctrl+O. Press Space to play. Expand the group in Layers or Ctrl-click a member. Six editable shapes make up the dial, ring, moon, two sparks and sun. Press M and jump to the Nadir cue at 1.5 seconds.
2. Start blank. Switch to **Design** and drag a ring from the shelf. Use Shift+C for a linear gradient and adjust the inner radius in Inspector. Press Shift+S and insert a Sun. Give the layers distinctive names.
3. Select the sun, press Shift+M and choose **Follow path**. Choose the ring’s outer contour, starting at zero for three seconds. Scrub the preview before applying the X/Y keys. You can hide the guide layer afterwards; baked motion is independent of its source. Use Orbit instead for a simple circle.
4. Switch to **Animation**. Try Spin on the dial and Pulse on a spark. Shift+H previews session history and lets you jump to a revision. Moving back is reversible until the next edit forks history. Download with Ctrl+S and reopen with Ctrl+O. Use the project, not exported SVG, as your editable master.
5. Export a still or video, or press Shift+E for a sprite sheet. For a 16:9 project, try 12 frames, 4 columns, a 256 px long edge and zero gap. This produces a 1024 × 432 PNG. Save the companion JSON with the cell coordinates, sizes and source times. Click a preview cell to seek.

### Canvas, keyboard and touch

- **Design** makes room for assets and a live navigator; **Animation** exposes the timeline. **Focus** hides the chrome. Click or drag in the navigator to pan, or focus it and use the arrow keys. Shift moves farther. On a phone, Insert → Tools lists every drawing tool without scrolling the entire rail.
- Ctrl+K finds tools, shapes and layers in either language. Navigate with the arrow keys, Enter and Esc. Shift+K binds number keys 1–9 to shapes or selected actions without changing default shortcuts. Try 1 for Gear, 2 for Motion and 3 for Rectangle. Each assignment must be unique. Text entry, composition, held keys and open dialogs are excluded. On touchscreens, Run saves the whole set first. Bindings are browser-local, or last only for this tab if storage is blocked.
- Shift+S opens 40 parametric shapes. Try changing the gear tooth count and bore, sector sweep, soft polygon corners, dot grid or spiral. A continuous slider gesture is one undo step. Editing an actual node detaches the recipe; undo restores it. The SVG always contains a real path. Only matching recipe metadata that regenerates that path can restore its controls.
- Shift+T opens **Blue hour**, **Pulse radio**, **Night pass**, **Solar works**, **Shape stamps**, **Orbit loop** and the original **Eclipse orbit** as independent projects. If the current draft cannot be saved, download it before switching.
- Shift+R manages rulers and guides. Drag a vertical guide out of the left ruler or a horizontal guide from the top. Enter coordinates or use Centres, Thirds and Safe area 10%. Hold Alt while moving to ignore snaps. Guides are editor-only. M creates, renames or jumps to timeline cues. A name at the same instant updates the existing cue. A project holds up to 128 guides and 128 cues.

### Shapes, paint and reuse

- **Shift+C:** 16 palettes. Pick solids, use linear or radial ramps on fill or stroke, reverse the order or distribute colours by layer. Ctrl+Alt+C / V copies and pastes independent styles without replacing animation tracks. A keyed stroke width still follows its track.
- **Shift+I:** choose a document ink and type a replacement #RRGGBB. Compare with the original or limit the operation to the selection. RGB matching covers solids and gradient stops and preserves alpha. Hidden and locked layers and the artboard background are excluded. Search by HEX; 96 entries per page. Contrast refers to opaque target RGB against pure black and white, not the composited result.
- **Inspector → Quick edits:** seven alignments move the selection as a unit. Mirror set X/Y reflects positions, rotations and scale tracks about a fixed axis through the current selection bounds. This differs from flipping each layer in its own local frame.
- **Combine paths** previews an even-odd compound of two or more ungrouped, visible, unlocked, closed, static shapes. Overlaps become holes. It uses the highest selected layer’s style and stacking position, not a geometric Boolean union. **Split paths** turns the individual contours of one compound into layers, painting holes too. Both convert generators to nodes and refit gradients and strokes. Undo restores originals. Round primitives use cubic approximations. Maximum 1,000 split outlines.
- **Shift+D:** grid, radial and step repeats. Counts include the source (2–256 copies in total, at most 1,000 new layers). Copies keep their animation direction and get independent groups. Cancel makes no change; one undo removes the whole repeat. Copies are not live instances.
- **Save part**, then Shift+U: reuse a local selection in another document, retaining editable tracks with independent IDs. Up to 24 parts with at most 262,144 UTF-16 units each; actual browser quotas may be smaller. Site data removal clears these parts and drafts. Keep project backups. Extend the destination duration to play keys beyond its end.

### Animation and export

- **Shift+M:** Rise, Fade in, Fade out, Swing, Pulse, Pop, Spin, Bounce, Slide in, Shake, Float, Shrink, Blink, Orbit and Follow path. Set start, duration and stagger. Preview first; a maximum 200 layers per operation. Replacing conflicts requires explicit consent and affects only the target channels in the interval.
- Follow path samples one contour at the current pose, approximating equal arc-length travel. It does not link or auto-orient the target. Regenerate after changing the source. Retime existing keys (0.05–20×) and reverse continuous curves including custom Béziers. Hold segments cannot reverse exactly, so a reversal with holds is rejected rather than approximated. Colliding times and out-of-range plans do not commit partial edits.
- **Selection SVG / PNG:** the current visible pose is cropped with padding on transparent background. Ctrl+Shift+E emits selection SVG. Max edge 20,000 for SVG; 8,192 and 16 Mi pixels for PNG.
- **Shift+E:** browser-local storyboard, sprite PNG and JSON. Sample the full timeline or work area, optionally in reverse or with a transparent background. Selection-only sheets retain artboard coordinates. The source interval includes the start, excludes the end and does not duplicate the loop seam. Limits: 1–120 frames, 1–20 columns, 8–2,048 px long edge, 0–64 px gap, output up to 4,096 px per edge and 12 Mi pixels; visible layers × samples ≤120,000. You can cancel and immediately retry. This is separate from the existing ZIP of numbered PNGs.
- No new runtime dependency. Existing [export and fallback rules](../README.md#export) apply. Older projects are read through the existing importer. New controls use optional v3 fields; older software may drop new recipes and guides when re-saving. Keep a copy of the current project file.
