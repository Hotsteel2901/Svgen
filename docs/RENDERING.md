# 渲染、命令行与 HTTP / Rendering, CLI and HTTP

[中文](#中文) · [English](#english) · [CLI](#cli) · [HTTP API](#http-api) · [文档 / Guides](README.md)

## 中文

1. **先分清输入。** 用工作台打开 `.svgen.json` 继续编辑；命令行和 HTTP 只接收 SVG。要从工程批量渲染，先在工作台导出动画 SVG。需要精确的播放头静帧时，直接从工作台导出当前帧，不要靠命令行从动画 SVG 猜播放头位置。
2. **先试小图。** 在仓库根目录执行下方 [CLI](#cli) 第一组命令。`engines` 给出本机检测结果；`validate` 检查 XML 和支持的动画时间信息，不保证每种 SVG 特效都可还原。只用 Python 标准库也能处理示例的 PNG、BMP、GIF 和 PNG 序列。
3. **按内容选择引擎。** Auto 会为静帧优先尝试浏览器；符合条件的几何动画可直接用 Rust。显式选择不可用的引擎会报错。缺 FFmpeg 时可改用 GIF 或无损 PNG 序列；缺 Rust 时选 Python 光栅器。若需要中文或复杂文字，安装可检测的 Chrome/Chromium，或选择 SVG、本地 PNG，不能仅靠提高采样补字形。
4. **确认范围。** `Ctrl+E` 的静帧默认用播放头，可改首帧；动画可选全片、工作区间或自定义区间。动画按 `i/fps` 采样，不补循环末帧。导出尺寸不修改画板。`Shift+E` 导出一张精灵图和坐标表，与逐帧的 PNG 序列 ZIP 不同。
5. **快速排错。** 检查服务打印的地址与端口。安装引擎后重启服务并复查 `engines`。上传过大时缩小作品或缩短区间；不要把本机文件路径当作 API 的 `svg` 传入。失败或已取消的任务可从任务架重试，不要等待旧任务自动续算。

## English

1. **Use the right input.** Open `.svgen.json` in Studio to edit. The command line and HTTP take SVG, not project files. Export animated SVG to feed a batch job. To render an exact playhead still, use Studio’s current-frame option instead of expecting the CLI to know the project playhead.
2. **Check a small image first.** Run the first [CLI](#cli) block from the repository root. `engines` detects tools. `validate` checks XML and supported timing, not visual fidelity. The standard library can render the example artwork to PNG, BMP, GIF and PNG sequences.
3. **Choose by content.** Auto tries a browser first for stills; some geometry-only animation can go straight to Rust. An explicit missing engine fails. Without FFmpeg use GIF or PNG sequences. Without Rust choose Python raster. For non-ASCII type use Chrome/Chromium, SVG or local PNG. More samples cannot replace missing glyphs.
4. **Check the interval.** `Ctrl+E` exports the playhead or first frame for stills, or the full clip, work area or custom interval for animations. Sampling at `i/fps` omits the duplicate loop endpoint. Output size does not resize the artboard. `Shift+E` makes one sprite sheet and a coordinate map, not one PNG per frame.
5. **Recover.** Check the printed port. Restart Studio after installing an engine and check `engines` again. Reduce size or shorten the interval for large jobs. Submit SVG text, not a local filename. Retry a failed or cancelled job from the shelf; it starts a new job, not a partial resume.

### 可选依赖 / Optional dependencies

| 目标 / Goal | 安装与检查 / Setup and checks |
| --- | --- |
| 本地服务 / Local Studio | Python 3.9+ · `python3 backend/svgen.py serve --host 127.0.0.1 --port 8090`. 不需要 Node 或 Cargo / No Node or Cargo required. |
| JPEG / WebP | 在项目虚拟环境中执行 `python3 -m pip install Pillow`，用同一解释器重启。Use the same Python environment to install Pillow and run Studio. |
| MP4 / WebM | `ffmpeg -encoders` 中找 `libx264` 和 `libvpx-vp9`。Look for the corresponding encoder; detecting FFmpeg alone does not guarantee both. Install ffprobe to inspect the movie. |
| Rust | Rust 1.88+ and Cargo → `python3 backend/svgen.py build-rs`. 旧绘制协议需要重编 / Rebuild for protocol v3. Use `SVGEN_RS_LIB` only to point to a trusted matching library. |
| 浏览器 / Browser | `chrome` can use Chromium/Edge. 若找不到，`SVGEN_CHROME` 可指定本机可执行文件。Firefox 的截图会铺白底 / Firefox screenshots use a white background. |
| 采样 / Sampling | `raster` 或 `rust` 每轴 1–4 倍，默认 2×。Native only: `width × height × grid² ≤ 96 × 1024²`. UHD 3840 × 2160 fits 3×, not 4×. |

**CachyOS / Arch Linux**：已有 Python 时无需额外安装。需要系统工具时，使用发行版软件包（如 `python`、`ffmpeg`、`rust`、`chromium`）；若已用 rustup 管理工具链，无需重复安装系统 Rust。For optional Python packages, prefer a virtual environment rather than changing system Python:

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install Pillow
python3 backend/svgen.py engines
```

## CLI

以下命令均在源码根目录执行。例子会写入当前目录，请避开已有同名文件。Run at the source root; choose unused output names to avoid overwriting files. The executable is the Python script, not a globally installed `svgen` command.

```sh
python3 backend/svgen.py --help
python3 backend/svgen.py --version
python3 backend/svgen.py info
python3 backend/svgen.py engines
python3 backend/svgen.py validate examples/Beacon.svg
python3 backend/svgen.py render --help
python3 -S backend/svgen.py render examples/Beacon.svg --engine raster --width 384 --height 216 --supersample 2 -f png -o beacon.png
python3 -S backend/svgen.py render examples/Eclipse.svg --engine raster --width 192 --height 108 --duration 1 --fps 12 -f zip -o eclipse-frames.zip
python3 -S backend/svgen.py render - --engine raster --width 160 --height 90 --duration 1 --fps 8 -f gif -o dial.gif < examples/Solstice.svg
```

`-S` 用于演示无需第三方 Python 包；需要 Pillow 时请去掉它。`render -` 从标准输入读取，`validate` 只接收文件路径。`-S` demonstrates the standard-library path. Omit it for Pillow. Only `render -` reads stdin; `validate` takes a path.

**可选 / Optional: Rust + FFmpeg**

```sh
python3 backend/svgen.py build-rs
python3 backend/svgen.py render examples/Beacon.svg --engine rust --width 1280 --height 720 --supersample 2 --duration 4 --fps 24 --quality 17 -f mp4 -o Beacon.mp4
ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=codec_name,width,height,r_frame_rate,nb_read_frames,duration -of json Beacon.mp4
```

预期 H.264、1280 × 720、24/1、96 帧、4 秒。Expected: 96 video frames over four seconds. MP4 and WebM are silent, opaque, yuv420p; odd sizes round up. `--quality` is JPEG/WebP quality (higher is better) or video CRF (lower is better). The direct video defaults are 28 for MP4 and 36 for WebM; the Studio panel starts at 22.

- `png`, `bmp`, `jpg` (`jpeg` alias), `webp`: stills. `gif`, `zip`, `mp4`, `webm`: animations. SVG is a Studio export, not a backend output format.
- ZIP contains `frame-000001.png` onwards and `sequence.json` (`width`, `height`, `frames`, `fps`, `startNumber`, `pattern`, `timeBase`). 上限 / Limit: 128 MiB. GIF uses binary transparency and cumulative centisecond delays.
- `logs on` / `logs off` 保存开关 / persist the logging preference. `info` 输出本机信息；分享诊断前请隐去主机名和私人路径。Redact hostnames and user paths before sharing diagnostic output.

## HTTP API

在另一个终端运行服务。请按实际端口替换地址。使用本机回环地址；服务不提供身份验证。Keep the server running in another terminal. Use its actual port. No authentication: keep it on loopback. Browser requests are same-origin unless an additional exact origin is configured via `SVGEN_ALLOWED_ORIGIN`.

```sh
BASE=http://127.0.0.1:8090
curl -fsS "$BASE/api/health"
curl -fsS "$BASE/api/engines"
curl -fsS -H 'Content-Type: application/json' --data-binary '{"format":"png","width":64,"height":64,"engine":"raster","supersample":3,"svg":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"64\" height=\"64\"><circle cx=\"32\" cy=\"32\" r=\"23\" fill=\"#7bdc55\"/></svg>"}' "$BASE/api/render" -o circle.png
```

**可直接运行的队列客户端 / Runnable queued client.** 在仓库根目录执行，按需改端口。Run in the source root, adjusting the port if necessary. The default request generates a short, 12-frame PNG ZIP.

```sh
python3 - <<'PY'
import json, time
from pathlib import Path
from urllib.request import Request, urlopen
from zipfile import ZipFile

base = "http://127.0.0.1:8090/api"
def call(route, payload=None):
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    req = Request(base + route, data=body, headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=15) as response:
        return json.load(response)

payload = dict(svg=Path("examples/Beacon.svg").read_text(encoding="utf-8"),
               format="zip", engine="raster", width=192, height=108,
               duration=1, fps=12, supersample=2, name="beacon")
job = call("/jobs", payload)["job"]
route = "/jobs/" + job["id"]
deadline = time.monotonic() + 90
while job["state"] in ("queued", "running"):
    if time.monotonic() >= deadline:
        raise TimeoutError("Check or cancel " + route)
    time.sleep(0.2)
    job = call(route + "?summary=1")["job"]
if job["state"] != "done":
    raise RuntimeError(job.get("error") or job["state"])
with urlopen(base + route + "/result", timeout=15) as response:
    Path("beacon-api.zip").write_bytes(response.read())
with ZipFile("beacon-api.zip") as archive:
    assert archive.testzip() is None
    manifest = json.loads(archive.read("sequence.json"))
    assert manifest["frames"] == 12
    print(manifest)
PY
```

| 方法 / Method | 路径 / Path | 结果 / Result |
| --- | --- | --- |
| GET | `/api/health` · `/api/info` · `/api/engines` | 存活、平台与限制、可用引擎 / Health, capabilities and limits, engine report. |
| GET / POST | `/api/logs` | 日志配置 / Read or set `enabled` and `level` (`quiet`, `info`, `debug`). |
| POST | `/api/validate` | 传 `{"svg":"…"}`，检查响应中的 `ok` 和 `warnings` / Inspect the response, not just the HTTP status. |
| POST | `/api/render` · `/api/export` | 同步字节 / Synchronous bytes. Export adds a filename; `"async":true` on export submits a job instead. |
| POST | `/api/jobs` | HTTP 202 → `{"ok":true,"job":{"id":"…",...}}`，编号位于 `job.id` / Nested ID, not a completed file. |
| GET | `/api/jobs` · `/api/jobs/{id}` | 列表或详情 / List or detail. `?summary=1` on detail excludes `job.request` and the source SVG. |
| GET | `/api/jobs/{id}/events` | SSE：每条 `data:` 是任务本身，结束后发 `event: end` / Bare job snapshots, then an end event. Poll if the stream disconnects. |
| DELETE | `/api/jobs/{id}` | 请求取消 / Request cancellation; poll until terminal. |
| GET | `/api/jobs/{id}/result` | 下载成功结果 / Bytes only for `done`. HTTP 409 if not done, 404 if missing or expired. |

**输入 / Input.** JSON object, UTF-8. Required: `svg` string. Optional: `name`, `format` (default `png`), `engine` (`auto`, `chrome`, `firefox`, `rust`, `raster`), `width`, `height`, `duration` in seconds, `fps` (30), `supersample` (2), `background` (e.g. `"#101827"` or null) and `quality` (1–100). API 限定每边 1–8192、总计 24 Mi 像素、时长大于 0 且不超过 600 秒、1–120 fps；GIF 最多 50 fps。Custom sampling requires an explicit native engine. Body limit: 32 MiB, including JSON escaping.

**状态 / State.** `queued` → `running` → `done`, `error` or `cancelled`. A queued job may be cancelled before it starts. Inspect `requested_engine`, `engine`, `effective_fps`, `supersample`, `stage`, `percent` and `error`. 失败或取消后，重新提交详情中的 `job.request` 到 `POST /api/jobs`，生成新编号。For retries resubmit the retained request; there is no separate retry endpoint.

**留存 / Retention.** 4 workers, at most 64 live jobs, 128 MiB of retained SVG requests and 512 MiB of buffered results. Completed entries expire after 30 minutes or earlier under pressure. Refresh can recover retained jobs by ID, not restart them. 任务保存在内存，停止服务后清空；请及时下载，切勿把含源 SVG 的完整请求作为公开日志分享。
