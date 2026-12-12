"""Render orchestration.

Engine selection, in preference order:

  1. **headless browser** — Chrome/Edge (or Firefox/Gecko) for maximum fidelity:
     real fonts, CJK text, the full SVG feature set
  2. **native Rust rasterizer** — fast, no browser needed, same feature set as
     the pure-Python engine because geometry/transform/gradient work is shared
  3. **pure-Python rasterizer** — zero-dependency fallback, always available

Animation (`mp4` / `webm` / `gif` / `zip`) is produced by streaming baked SMIL
frames to FFmpeg, the GIF encoder or a lossless PNG sequence archive.

Everything long-running accepts `progress(stage, done, total)` and `cancel()`
callbacks so the HTTP layer can expose real job progress and cancellation.
"""

import base64
import math
import os
import selectors
import shutil
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
from contextlib import suppress
from pathlib import Path

from . import animate, images, platform, rslib
from .escape import parse_color
from .framecache import FrameCache, check_surface
from .logs import log
from .platform import fs

SUPPORTED_STILL = ("png", "jpg", "jpeg", "bmp", "webp")
SUPPORTED_VIDEO = ("mp4", "webm", "gif", "zip")
SUPPORTED = SUPPORTED_STILL + SUPPORTED_VIDEO

MAX_DIMENSION = 8192
MAX_OUTPUT_PIXELS = 24 * 1024**2


def _sampling(engine, supersample, width, height):
    if engine not in ("rust", "raster") and supersample != 2:
        raise RenderError("Custom supersampling requires --engine rust or raster")
    try:
        check_surface(width, height, supersample)
    except ValueError as exc:
        raise RenderError(str(exc)) from exc


def _check_size(width, height):
    if width * height > MAX_OUTPUT_PIXELS:
        raise RenderError("Canvas exceeds 24 Mi pixels; reduce the output size")


def _check_cancel(cancel):
    if cancel and cancel():
        raise Cancelled("cancelled")


def _selected(callback, name):
    if callback:
        callback(name)



class RenderError(Exception):
    """Anything that stops a render, with a message safe to show a user."""


class Cancelled(RenderError):
    """Raised when a cancellation callback asks us to stop."""


def _noop_progress(stage, done=0, total=0):
    pass


def _never_cancel():
    return False


# --------------------------------------------------------------------------
# SVG helpers
# --------------------------------------------------------------------------


def _parse_root(svg_text):
    if isinstance(svg_text, bytes):
        svg_text = svg_text.decode("utf-8", "replace")
    if isinstance(svg_text, str) and any(token in svg_text.lower() for token in ("<!doctype", "<!entity")):
        raise RenderError("DOCTYPE/ENTITY declarations are not accepted")
    if not isinstance(svg_text, str) or not svg_text.strip():
        raise RenderError("empty SVG")
    try:
        root = ET.fromstring(svg_text)
        if root.tag.rsplit('}', 1)[-1] != "svg":
            raise RenderError("Expected an SVG root element")
        # Bound recursion in tree copies, inheritance and XML serialization.
        pending = [(root, 1)]
        count = 0
        while pending:
            el, depth = pending.pop()
            count += 1
            if depth > 200 or count > 200000:
                raise RenderError("SVG too complex; use ≤200 levels and ≤200000 nodes")
            pending.extend((child, depth + 1) for child in el)
        return root
    except ET.ParseError as exc:
        raise RenderError("Invalid SVG: %s" % exc)


def _set_svg_size(svg_text, width, height):
    """Force absolute pixel dimensions on the root <svg>.

    If the document has a viewBox the geometry scales into the new box; if it has
    neither viewBox nor usable width/height we synthesise one from the original
    attributes so the artwork is not silently clipped to its natural size.
    """
    root = _parse_root(svg_text)
    orig_w = root.get("width")
    orig_h = root.get("height")
    root.set("width", "%dpx" % int(width))
    root.set("height", "%dpx" % int(height))
    if root.get("viewBox") is None and orig_w and orig_h:
        w = _unitless(orig_w)
        h = _unitless(orig_h)
        if w != "0" and h != "0":
            root.set("viewBox", "0 0 %s %s" % (w, h))
    return ET.tostring(root, encoding="unicode")


def _unitless(value):
    try:
        return str(int(float(str(value).replace("px", "").strip())))
    except (TypeError, ValueError, OverflowError):
        return "0"


def _composite_bg(svg_text, background, width, height):
    """Inject a background rectangle (for engines that cannot do transparency)."""
    try:
        root = _parse_root(svg_text)
    except RenderError:
        return svg_text
    ns = root.tag[: root.tag.rindex("}") + 1] if "}" in root.tag else ""
    bg = ET.Element(ns + "rect")
    bg.set("x", "0")
    bg.set("y", "0")
    bg.set("width", str(int(width)))
    bg.set("height", str(int(height)))
    bg.set("fill", background)
    root.insert(0, bg)
    return ET.tostring(root, encoding="unicode")


# --------------------------------------------------------------------------
# Headless browsers
# --------------------------------------------------------------------------


def _browser_document(svg_text):
    """Render artwork as a non-scriptable SVG image, not an active file page.
    A local font is embedded in the temporary image only when it is used.
    Neither the installed fonts nor the standalone project SVG are modified.
    """
    root = _parse_root(svg_text)
    if "}" not in root.tag:
        root.set("xmlns", "http://www.w3.org/2000/svg")
    text = [e for e in root.iter() if e.tag.rsplit("}", 1)[-1] == "text"]
    if text:
        weights = set()
        for node in text:
            weight = node.get("font-weight", "400")
            weights.add(weight in ("bold", "bolder", "600", "700", "800", "900"))
            family = node.get("font-family", "")
            if "HarmonyOS Sans SC" not in family:
                node.set("font-family", (family + "," if family else "") + "'HarmonyOS Sans SC'")
        rules = []
        for bold in sorted(weights):
            font = platform.studio_font(bold)
            if not font:
                if any(not "".join(el.itertext()).isascii() for el in text):
                    raise RenderError("Bundled font missing. Restore frontend/fonts, or save SVG / local PNG.")
                continue
            source = base64.b64encode(font.read_bytes()).decode("ascii")
            rules.append("@font-face{font-family:'HarmonyOS Sans SC';font-weight:%s;"
                         "src:url(data:font/ttf;base64,%s) format('truetype')}" %
                         ("600 900" if bold else "100 500", source))
        ns = root.tag.split("}")[0] + "}" if "}" in root.tag else ""
        style = ET.Element(ns + "style")
        style.text = "".join(rules)
        root.insert(0, style)
    data = base64.b64encode(ET.tostring(root, encoding="utf-8")).decode("ascii")
    return ("<!doctype html><meta charset=utf-8><meta http-equiv='Content-Security-Policy' "
            "content=\"default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'\">"
            "<style>html,body{margin:0;overflow:hidden}img{display:block}</style>"
            "<img src=\"data:image/svg+xml;base64," + data + "\">")


def _chrome_cmd(browser, url, width, height, out_path, transparent, profile):
    cmd = [
        browser, "--headless=new", "--disable-gpu", "--hide-scrollbars",
        "--disable-extensions", "--disable-dev-shm-usage", "--no-first-run",
        "--disable-background-networking", "--disable-sync", "--disable-default-apps",
        "--user-data-dir=" + profile, "--force-device-scale-factor=1",
        "--run-all-compositor-stages-before-draw", "--virtual-time-budget=1000",
    ]
    if os.environ.get("SVGEN_CHROME_NO_SANDBOX") == "1":
        # Explicitly opt in on isolated CI containers without a user namespace.
        cmd.append("--no-sandbox")
    if transparent:
        cmd.append("--default-background-color=00000000")
    return cmd + ["--screenshot=%s" % out_path, "--window-size=%d,%d" % (width, height), url]


def _native_guard(root):
    for el in root.iter():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "text" and not "".join(el.itertext()).isascii():
            raise RenderError("Non-ASCII text needs a browser engine. Choose Chrome, SVG or a local PNG snapshot.")
        if tag in ("image", "use", "clipPath", "mask", "filter", "foreignObject", "textPath", "pattern"):
            raise RenderError("%s requires a browser. Try Chrome or export SVG." % tag)


def _require_engine(engine, root):
    if engine in ("chrome", "firefox") and not _pick_browser(engine):
        raise RenderError("%s unavailable. Install it or choose Auto." % engine)
    if engine == "rust" and not rslib.available():
        raise RenderError("Rust unavailable. Run build-rs or choose the Python engine.")
    if engine in ("raster", "rust"):
        _native_guard(root)


def _headless_screenshot(browser, kind, svg_text, width, height, out_path, transparent,
                         background=None, cancel=None):
    """Run one headless screenshot. Returns out_path or raises RenderError.

    Background handling: when a background colour is requested it is baked into
    the SVG, because relying on the browser's default page colour silently
    ignores the choice (headless Chrome paints white). Gecko cannot produce an
    alpha channel at all, so a transparent request is flattened onto white.
    """
    fs.unlink(out_path)
    svg_text = _set_svg_size(svg_text, width, height)
    if background:
        svg_text = _composite_bg(svg_text, background, width, height)
        transparent = False
    elif transparent and kind == "firefox":
        svg_text = _composite_bg(svg_text, "#ffffff", width, height)
        transparent = False

    profile = tempfile.mkdtemp(prefix="svgen-browser-")
    try:
        page = Path(profile) / "render.html"
        page.write_text(_browser_document(svg_text), encoding="utf-8")
        if kind == "firefox":
            cmd = [
                browser, "--headless", "--profile", profile, "--no-remote",
                "--window-size", "%d,%d" % (width, height), "--screenshot", out_path,
                page.as_uri(),
            ]
        else:
            cmd = _chrome_cmd(browser, page.as_uri(), width, height, out_path, transparent, profile)
        log.debug("%s: %s" % (kind, " ".join(cmd)))
        _check_cancel(cancel)
        with subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                              start_new_session=os.name == "posix") as proc:
            deadline = time.monotonic() + 90
            try:
                while True:
                    _check_cancel(cancel)
                    try:
                        _, err = proc.communicate(timeout=.15)
                        break
                    except subprocess.TimeoutExpired:
                        if time.monotonic() >= deadline:
                            raise RenderError("%s timed out after 90s" % kind)
            finally:
                if proc.poll() is None:
                    if os.name == "posix":
                        import signal
                        try:
                            os.killpg(proc.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                    else:
                        proc.kill()
                    proc.communicate()
        rc = proc.returncode
        stderr = err.decode("utf-8", "replace")[-400:] if err else ""
        # The CLI is synchronous; a failed launch cannot produce a file later.
        if rc == 0 and os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
            return out_path
        if rc not in (0, None):
            raise RenderError("%s render failed (rc=%s): %s" % (kind, rc, stderr.strip()))
        raise RenderError("%s produced no output file%s" % (
            kind, (": " + stderr.strip()) if stderr.strip() else ""))
    finally:
        shutil.rmtree(profile, ignore_errors=True)


def _pick_browser(engine):
    """('chrome'|'firefox', path) for the requested engine, or None."""
    if engine in ("auto", "chrome"):
        chrome = platform.find_chrome()
        if chrome:
            return ("chrome", chrome)
    if engine in ("auto", "firefox"):
        fx = platform.find_firefox()
        if fx:
            return ("firefox", fx)
    return None


def _browser_png(svg_text, width, height, kind, path, transparent, background=None, cancel=None):
    """Bytes of a PNG produced by the chosen browser."""
    out = fs.temp_file(".png")
    try:
        _headless_screenshot(path, kind, svg_text, width, height, out, transparent, background, cancel)
        return fs.read_bytes(out)
    finally:
        fs.unlink(out)


# --------------------------------------------------------------------------
# Size resolution
# --------------------------------------------------------------------------


def _resolve_size(svg_text, width=None, height=None):
    """Work out the output pixel size from the request and/or the SVG."""
    try:
        root = svg_text if isinstance(svg_text, ET.Element) else _parse_root(svg_text)
    except RenderError:
        root = None

    vb = None
    if root is not None and root.get("viewBox"):
        try:
            parts = [float(x) for x in root.get("viewBox").replace(",", " ").split()]
        except ValueError as exc:
            raise RenderError("Invalid SVG viewBox") from exc
        if len(parts) != 4 or not all(map(math.isfinite, parts)) or min(parts[2:]) <= 0:
            raise RenderError("Invalid SVG viewBox; expected x y width height")
        vb = parts

    def attr_size(name):
        if root is None:
            return None
        raw = root.get(name)
        if not raw:
            return None
        try:
            v = float(str(raw).replace("px", "").strip())
        except ValueError:
            return None
        return v if v > 0 else None

    if width is None and height is None:
        if vb:
            width, height = vb[2], vb[3]
        else:
            width = attr_size("width") or 800
            height = attr_size("height") or 600
    elif width is None:
        aspect = (vb[2] / vb[3]) if vb else ((attr_size("width") or 800) / (attr_size("height") or 600))
        width = height * aspect
    elif height is None:
        aspect = (vb[3] / vb[2]) if vb else ((attr_size("height") or 600) / (attr_size("width") or 800))
        height = width * aspect

    def clean(v, fallback):
        try:
            n = int(round(float(v)))
        except (TypeError, ValueError, OverflowError):
            n = fallback
        return max(1, min(MAX_DIMENSION, n))

    return clean(width, 800), clean(height, 600)


def _even(n):
    """libx264 with yuv420p needs even dimensions."""
    n = int(n)
    return n if n % 2 == 0 else n + 1


# --------------------------------------------------------------------------
# Still images
# --------------------------------------------------------------------------


def _normalize_fmt(fmt):
    fmt = str(fmt or "png").lower().strip().lstrip(".")
    if fmt == "jpeg":
        fmt = "jpg"
    if fmt not in SUPPORTED:
        raise RenderError("Unsupported format: %s" % fmt)
    return fmt


# Public alias — other modules (jobs, cli) validate user input with this.
normalize_format = _normalize_fmt


def _png_to_rgba(png_bytes, width=None, height=None):
    """Decode a PNG into RGBA bytes. Pillow first, tiny stdlib decoder second."""
    try:
        import io

        from PIL import Image

        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        return img.size[0], img.size[1], img.tobytes()
    except ImportError:
        pass
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise RenderError("Cannot decode rendered PNG: %s" % exc)
    return _decode_png_stdlib(png_bytes)


def _decode_png_stdlib(data):
    """Bounded, 8-bit non-interlaced browser PNG decoder, including tRNS."""
    import struct
    import zlib

    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise RenderError("not a PNG")
    pos = 8
    width = height = None
    bit_depth = colour_type = 0
    idat = bytearray()
    palette = None
    trns = None
    while pos + 12 <= len(data):
        (length,) = struct.unpack_from(">I", data, pos)
        end = pos + 8 + length
        if end + 4 > len(data):
            raise RenderError("truncated PNG chunk")
        ctype = data[pos + 4:pos + 8]
        body = data[pos + 8:end]
        if zlib.crc32(body, zlib.crc32(ctype)) != struct.unpack_from(">I", data, end)[0]:
            raise RenderError("PNG checksum mismatch")
        pos = end + 4
        if ctype == b"IHDR":
            if width is not None or length != 13:
                raise RenderError("invalid PNG header")
            width, height, bit_depth, colour_type, comp, filt, interlace = struct.unpack(">IIBBBBB", body)
            if comp or filt or not 1 <= width <= MAX_DIMENSION or not 1 <= height <= MAX_DIMENSION:
                raise RenderError("invalid PNG header")
            _check_size(width, height)
            if interlace:
                raise RenderError("interlaced PNG needs Pillow")
        elif ctype == b"PLTE":
            palette = body
        elif ctype == b"tRNS":
            trns = body
        elif ctype == b"IDAT":
            idat += body
        elif ctype == b"IEND":
            break
    else:
        raise RenderError("missing PNG end")
    if width is None or bit_depth != 8 or colour_type not in (0, 2, 3, 4, 6):
        raise RenderError("unsupported PNG (needs Pillow)")
    if colour_type == 3 and (not palette or len(palette)%3 or len(palette)>768):
        raise RenderError("invalid PNG colour table")
    alpha_key = None
    if trns and colour_type in (0,2):
        expected = 2 if colour_type == 0 else 6
        if len(trns) != expected:
            raise RenderError("invalid PNG transparency key")
        alpha_key = tuple(trns[1::2])
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[colour_type]
    stride = width * channels
    expected = (stride + 1) * height
    inflater = zlib.decompressobj()
    try:
        raw = inflater.decompress(idat, expected + 1)
    except zlib.error as exc:
        raise RenderError("corrupt PNG data") from exc
    if not inflater.eof or len(raw) != expected:
        raise RenderError("PNG data length mismatch")
    out = bytearray(width * height * 4)
    prev = bytearray(stride)
    src = 0
    for y in range(height):
        ftype = raw[src]
        if ftype > 4:
            raise RenderError("invalid PNG row filter")
        src += 1
        line = bytearray(raw[src:src + stride])
        src += stride
        if ftype == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 0xFF
        elif ftype == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif ftype == 3:
            for i in range(stride):
                left = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif ftype == 4:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pred = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pred) & 0xFF
        prev = line
        base = y * width * 4
        for x in range(width):
            s = x * channels
            d = base + x * 4
            if colour_type == 6:
                out[d:d + 4] = line[s:s + 4]
            elif colour_type == 2:
                out[d:d + 3] = line[s:s + 3]
                out[d + 3] = 0 if alpha_key and tuple(line[s:s + 3]) == alpha_key else 255
            elif colour_type == 3:
                index = line[s]
                start = 3 * index
                if start >= len(palette):
                    raise RenderError("PNG colour index out of bounds")
                out[d:d + 3] = palette[start:start + 3]
                out[d + 3] = trns[index] if trns and index < len(trns) else 255
            elif colour_type == 4:
                g = line[s]
                out[d] = out[d + 1] = out[d + 2] = g
                out[d + 3] = line[s + 1]
            else:  # grayscale
                g = line[s]
                out[d] = out[d + 1] = out[d + 2] = g
                out[d + 3] = 0 if alpha_key == (g,) else 255
    return width, height, bytes(out)


def _encode_rgba(rgba, width, height, fmt, quality=92):
    if fmt == "png":
        return images.write_png(width, height, rgba)
    if fmt == "bmp":
        return images.write_bmp(width, height, rgba)
    try:
        return images.convert_pixels_to(rgba, width, height, fmt, quality)
    except ImportError:
        raise RenderError("Format %s needs Pillow (pip install Pillow)" % fmt)
    except RenderError:
        raise
    except (OSError, RuntimeError, ValueError, TypeError, KeyError) as exc:
        raise RenderError("Encoding %s failed: %s" % (fmt, exc))


def render_static(svg_text, fmt="png", width=None, height=None, background=None,
                  engine="auto", quality=None, progress=None, cancel=None, selected=None, *, supersample=2) -> bytes:
    fmt = _normalize_fmt(fmt)
    if fmt in ("mp4", "webm", "zip"):
        raise RenderError("%s is a video format — use render_video" % fmt)
    if engine not in ("auto", "chrome", "firefox", "raster", "rust"):
        raise RenderError("Unknown engine %r" % engine)
    progress = progress or _noop_progress
    cancel = cancel or _never_cancel
    quality = 92 if quality is None else int(quality)

    _check_cancel(cancel)
    root = _parse_root(svg_text)
    _require_engine(engine, root)
    width, height = _resolve_size(root, width, height)
    _check_size(width, height)
    _sampling(engine, supersample, width, height)

    # A single-frame GIF is a legitimate still; wrap the pixel encoder.
    def encode(rgba, w, h):
        if fmt == "gif":
            return images.write_gif([rgba], w, h, delay_cs=8, loop=False)
        return _encode_rgba(rgba, w, h, fmt, quality)

    # 1. headless browser
    if engine not in ("raster", "rust"):
        picked = _pick_browser(engine)
        if picked:
            kind, path = picked
            progress("browser", 0, 1)
            try:
                transparent = kind == "chrome"
                png = _browser_png(svg_text, width, height, kind, path, transparent,
                                   None if transparent else background, cancel)
                if len(png) < 24 or int.from_bytes(png[16:20], "big") != width or int.from_bytes(png[20:24], "big") != height:
                    raise RenderError("Browser returned the wrong dimensions")
                _selected(selected, kind)
                if fmt == "png" and transparent and not background:
                    progress("browser", 1, 1)
                    return png
                w, h, rgba = _png_to_rgba(png)
                if transparent:
                    rgba = _flatten(rgba, w, h, background)
                progress("encode", 0, 1)
                out = encode(rgba, w, h)
                progress("encode", 1, 1)
                return out
            except Cancelled:
                raise
            except RenderError:
                if engine in ("chrome", "firefox"):
                    raise
                log.debug("%s engine unavailable, falling through" % kind)
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                if engine in ("chrome", "firefox"):
                    raise RenderError("%s render failed: %s" % (kind, exc))
                log.debug("%s engine failed (%s), falling through" % (kind, exc))

    if cancel():
        raise Cancelled("cancelled")

    if engine == "auto":
        _native_guard(root)

    # 2. native Rust rasterizer
    # NOTE: the background is deliberately NOT handed to the rasterizers. They
    # composite it themselves and historically got it wrong (an opaque
    # background replaced the whole image). We flatten here, once, with correct
    # source-over maths, so every engine produces identical output.
    still = FrameCache(check=lambda: _check_cancel(cancel))
    if engine in ("auto", "rust") and rslib.available():
        try:
            progress("raster", 0, 1)
            w, h, rgba = rslib.render_to_pixels(root, width, height, None, ss=supersample, cache=still)
            _check_cancel(cancel)
            _selected(selected, 'rust')
            rgba = _flatten(rgba, w, h, background)
            progress("raster", 1, 1)
            return encode(rgba, w, h)
        except RenderError:
            raise
        except (RuntimeError, ValueError, OverflowError, OSError, MemoryError) as exc:
            if engine == "rust":
                raise RenderError("Rust render failed: %s" % exc)
            log.debug("rust engine failed (%s), falling through" % exc)

    # 3. pure-Python rasterizer
    from . import raster

    progress("raster", 0, 1)
    try:
        width, height, rgba = raster.render_to_pixels(root, width, height, None, ss=supersample, cache=still)
    except Cancelled:
        raise
    except (ValueError, ArithmeticError, MemoryError) as exc:
        raise RenderError("Rasterization failed: %s" % exc) from exc
    _check_cancel(cancel)
    _selected(selected, 'raster')
    rgba = _flatten(rgba, width, height, background)
    progress("raster", 1, 1)
    return encode(rgba, width, height)


# --------------------------------------------------------------------------
# Video
# --------------------------------------------------------------------------


def _frame_rgba(svg_text, width, height, engine, background=None, selected=None, cancel=None, *, ss=2, cache=None):
    """RGBA bytes for one static (already baked) SVG frame.

    Returns (rgba, composited) — `composited` is True when the engine could not
    hand back transparency and already flattened the frame onto `background`.
    """
    if engine in ("auto", "chrome", "firefox"):
        picked = _pick_browser(engine)
        if picked:
            kind, path = picked
            try:
                if kind == "chrome":
                    png = _browser_png(svg_text, width, height, "chrome", path, True, cancel=cancel)
                    w, h, rgba = _png_to_rgba(png)
                    if (w, h) != (width, height):
                        raise RenderError("Browser returned the wrong dimensions")
                    _selected(selected, kind)
                    return rgba, False
                # Gecko cannot screenshot with alpha, so flatten onto the frame
                # background here and tell the caller not to composite again.
                bg = background or "#ffffff"
                png = _browser_png(svg_text, width, height, "firefox", path, False, bg, cancel)
                w, h, rgba = _png_to_rgba(png)
                if (w, h) != (width, height):
                    raise RenderError("Browser returned the wrong dimensions")
                _selected(selected, kind)
                return rgba, bool(background)
            except Cancelled:
                raise
            except (RenderError, OSError, ValueError, subprocess.SubprocessError) as exc:
                if engine in ("chrome", "firefox"):
                    raise RenderError("%s frame failed: %s" % (kind, exc)) from exc
                log.debug("%s frame failed (%s), falling through" % (kind, exc))
    if engine == "auto":
        _native_guard(_parse_root(svg_text))
    if engine in ("auto", "rust") and rslib.available():
        try:
            _, _, rgba = rslib.render_to_pixels(svg_text, width, height, None, ss=ss, cache=cache)
            _selected(selected, 'rust')
            return rgba, False
        except Cancelled:
            raise
        except (RuntimeError, ValueError, OverflowError, OSError, MemoryError) as exc:
            if engine == "rust":
                raise RenderError("Rust render failed: %s" % exc)
            log.debug("rust frame failed (%s), falling through" % exc)
    from . import raster

    try:
        _, _, rgba = raster.render_to_pixels(svg_text, width, height, None, ss=ss, cache=cache)
    except (ValueError, OverflowError) as exc:
        raise RenderError("Rasterization failed: %s" % exc) from exc
    _selected(selected, 'raster')
    return rgba, False


def _apply_bg(rgba, width, height, background):
    """Composite RGBA over a background colour using proper source-over.

    The source's own alpha is what decides coverage. (The original code scaled
    by the *background's* alpha instead, so an opaque background replaced every
    pixel with the background colour — a still exported with `--background
    "#fff"` came out blank white.)
    """
    bgc = parse_color(background)
    if not bgc:
        return rgba
    br, bg, bb, ba = bgc
    if ba <= 0:
        return rgba

    out = bytearray(rgba)
    n = width * height
    if ba >= 255:
        # Fast path: opaque background.
        for i in range(n):
            idx = i * 4
            a = out[idx + 3]
            if a == 255:
                continue
            inv = 255 - a
            out[idx] = (out[idx] * a + br * inv + 127) // 255
            out[idx + 1] = (out[idx + 1] * a + bg * inv + 127) // 255
            out[idx + 2] = (out[idx + 2] * a + bb * inv + 127) // 255
            out[idx + 3] = 255
        return bytes(out)

    da = ba / 255.0
    for i in range(n):
        idx = i * 4
        sa = out[idx + 3] / 255.0
        if sa >= 1.0:
            continue
        inv = 1.0 - sa
        alpha = sa + da * inv
        for channel, base in enumerate((br, bg, bb)):
            out[idx + channel] = int((out[idx + channel] * sa + base * da * inv) / alpha + .5)
        out[idx + 3] = int(alpha * 255 + .5)
    return bytes(out)


def _flatten(rgba, width, height, background):
    """Composite only when there is something to composite onto."""
    if not background:
        return rgba
    if parse_color(background) is None:
        raise RenderError("background must be a CSS colour")
    return _apply_bg(rgba, width, height, background)


class _FFmpegPipe:
    """Stream exactly width × height × 4 bytes per frame.

    On POSIX a stalled encoder cannot block cancellation indefinitely. On
    Windows pipe descriptors cannot be selected, so retain buffered writes.
    """

    def __init__(self, ffmpeg, out_path, fps, fmt, quality, width, height):
        self.out_path = out_path
        self.err_path = fs.temp_file(".log")
        args = self._codec_args(fmt, quality, width, height)
        self.cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", f"{width}x{height}",
            "-framerate", str(fps), "-i", "pipe:0",
            *args, out_path,
        ]
        self._selector = None
        self.proc = None
        self.frame_bytes = width * height * 4
        try:
            # Popen duplicates the fd. Do not keep an unnecessary handle
            # open for the lifetime of the encoder.
            with open(self.err_path, "wb") as err:
                self.proc = subprocess.Popen(
                    self.cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err
                )
            if os.name == "posix":
                fd = self.proc.stdin.fileno()
                os.set_blocking(fd, False)
                self._selector = selectors.DefaultSelector()
                self._selector.register(fd, selectors.EVENT_WRITE)
        except (OSError, ValueError) as exc:
            self.abort()
            self.cleanup()
            raise RenderError(f"Cannot start ffmpeg: {exc}") from exc

    @staticmethod
    def _codec_args(fmt, quality, width, height):
        if fmt == "mp4":
            return [
                "-c:v", "libx264", "-preset", "medium", "-crf", str(min(51, quality)),
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
            ]
        if fmt == "webm":
            return [
                "-c:v", "libvpx-vp9", "-crf", str(min(63, quality)), "-b:v", "0",
                "-pix_fmt", "yuv420p", "-row-mt", "1", "-an",
            ]
        return ["-c:v", "libx264", "-crf", str(quality), "-pix_fmt", "yuv420p", "-an"]

    def write(self, rgba, cancel=None):
        if len(rgba) != self.frame_bytes:
            raise RenderError("Wrong raw video frame size")
        _check_cancel(cancel)
        try:
            stream = self.proc.stdin
            if self._selector is None:
                if stream.write(rgba) != self.frame_bytes:
                    raise RenderError("Short ffmpeg frame write")
                return
            data = memoryview(rgba)
            end = time.monotonic() + 120
            while data:
                _check_cancel(cancel)
                if time.monotonic() > end:
                    raise RenderError("ffmpeg stopped reading raw frames")
                if not self._selector.select(.1):
                    continue
                try:
                    n = os.write(stream.fileno(), data[:1024 * 1024])
                except BlockingIOError:
                    continue
                if not n:
                    raise RenderError("Short ffmpeg frame write")
                data = data[n:]
        except (OSError, ValueError) as exc:
            raise RenderError(f"ffmpeg stopped accepting frames: {self._read_err()}") from exc

    def finish(self, cancel=None):
        self._close_input()
        deadline = time.monotonic() + 900
        while True:
            _check_cancel(cancel)
            try:
                rc = self.proc.wait(timeout=.15)
                break
            except subprocess.TimeoutExpired:
                if time.monotonic() > deadline:
                    raise RenderError("ffmpeg timed out") from None
        if rc != 0 or not os.path.isfile(self.out_path) or os.path.getsize(self.out_path) == 0:
            raise RenderError("ffmpeg failed: %s" % self._read_err())
        if os.path.getsize(self.out_path) > 512 * 1024**2:
            raise RenderError("Video exceeds 512 MiB; use a smaller size or shorter duration")
        return fs.read_bytes(self.out_path)

    def _close_input(self):
        if self._selector is not None:
            self._selector.close()
            self._selector = None
        if self.proc and self.proc.stdin and not self.proc.stdin.closed:
            with suppress(OSError, ValueError):
                self.proc.stdin.close()

    def abort(self):
        if self.proc is not None and self.proc.poll() is None:
            with suppress(ProcessLookupError):
                self.proc.kill()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                log.warn("Encoder did not exit after cancellation")
        self._close_input()

    def _read_err(self):
        try:
            return fs.read_text(self.err_path).strip()[-600:]
        except (OSError, UnicodeError):
            return ""

    def cleanup(self):
        fs.unlink(self.out_path)
        fs.unlink(self.err_path)


def render_video(svg_text, fmt="mp4", width=None, height=None, duration=None,
                 fps=30, background=None, engine="auto", quality=None,
                 progress=None, cancel=None, selected=None, *, supersample=2) -> bytes:
    fmt = _normalize_fmt(fmt)
    if fmt not in SUPPORTED_VIDEO:
        raise RenderError("%s is not a video format" % fmt)
    progress = progress or _noop_progress
    cancel = cancel or _never_cancel
    quality = (28 if fmt == "mp4" else 36) if quality is None else int(quality)
    fps = max(1, min(120, int(fps or 30)))

    _check_cancel(cancel)
    root = _parse_root(svg_text)
    _require_engine(engine, root)
    width, height = _resolve_size(root, width, height)
    _check_size(width, height)
    _sampling(engine, supersample, width, height)

    progress("bake", 0, 0)
    if fmt == "gif":
        fps = min(fps, 50)
    if engine not in ("auto", "chrome", "firefox", "rust", "raster"):
        raise RenderError("Unknown engine %r" % engine)
    try:
        timeline = animate.Timeline(root, duration, fps)
        total, dur = timeline.count, timeline.duration
        cache = FrameCache(timeline.tree, {b.host for b in timeline.bindings}, lambda: _check_cancel(cancel))
    except (ValueError, ET.ParseError) as exc:
        raise RenderError(str(exc)) from exc
    if total == 0:
        raise RenderError("nothing to render")

    active = engine
    if engine == "auto":
        browser = _pick_browser("auto")
        fast_tags = {"svg", "g", "defs", "path", "rect", "ellipse", "polygon", "line", "circle",
                     "polyline", "linearGradient", "radialGradient", "stop", "animate", "animateTransform",
                     "desc", "title"}
        if not browser or (rslib.available() and all(
            el.tag.rsplit("}", 1)[-1] in fast_tags for el in root.iter()
        )):
            _native_guard(root)
            active = "rust" if rslib.available() else "raster"

    ffmpeg = None
    pipe = None
    if fmt in ("mp4", "webm"):
        ffmpeg = platform.find_ffmpeg()
        if not ffmpeg:
            raise RenderError(
                "Format %s requires ffmpeg. Install it, or export an animated GIF instead." % fmt
            )
        # libx264/yuv420p requires even dimensions.
        width, height = _even(width), _even(height)
        _check_size(width, height)
        _sampling(engine, supersample, width, height)
        pipe = _FFmpegPipe(ffmpeg, fs.temp_file("." + fmt), fps, fmt, quality, width, height)

    log.info("rendering %s: %d frames at %d fps (%dx%d)" % (fmt, total, fps, width, height))

    gif = images.GifStream(width, height, native=engine != "raster") if fmt == "gif" else None
    sequence = images.PngSequence(width, height, fps, total) if fmt == "zip" else None
    delays = images.gif_delays(dur, total)
    previous = None

    def selected_frame(name):
        nonlocal active
        # Do not repeatedly try to launch a broken browser for each frame.
        if engine == "auto":
            active = name
        _selected(selected, name)
    try:
        for i in range(total):
            _check_cancel(cancel)
            changed = timeline.sample(i)
            held = not changed and previous is not None
            if not held:
                # Native renderers borrow the tree, never round-trip through
                # serialised XML. Browser engines still consume a string.
                frame = timeline.tree if active in ("rust", "raster") else ET.tostring(
                    timeline.tree, encoding="unicode"
                )
                try:
                    rgba, already = _frame_rgba(
                        frame, width, height, active, background, selected_frame, cancel,
                        ss=supersample, cache=cache,
                    )
                except Cancelled:
                    raise
                except RenderError:
                    if engine != "auto" or active not in ("rust", "chrome", "firefox"):
                        raise
                    _check_cancel(cancel)
                    _native_guard(root)
                    log.warn("%s unavailable; continuing in Python" % active)
                    active = "raster"
                    rgba, already = _frame_rgba(
                        timeline.tree, width, height, active, background, selected_frame, cancel,
                        ss=supersample, cache=cache,
                    )
                _check_cancel(cancel)
                if background and not already:
                    rgba = _apply_bg(rgba, width, height, background)
                previous = rgba
            else:
                # Identical exposure: reuse only the last composited frame.
                # Continue encoding, progress and cancellation for every tick.
                rgba = previous
                _selected(selected, active)
            _check_cancel(cancel)
            if gif or sequence:
                try:
                    if sequence:
                        sequence.append(rgba, repeat=held)
                    else:
                        gif.append(rgba, next(delays), repeat=held)
                except ValueError as exc:
                    raise RenderError(str(exc)) from exc
            else:
                pipe.write(rgba, cancel)
            progress("frames", i + 1, total)

        _check_cancel(cancel)
        progress("encode", 0, 1)
        _check_cancel(cancel)
        if sequence:
            data = sequence.finish()
        else:
            data = gif.finish() if gif else pipe.finish(cancel)
        _check_cancel(cancel)
        progress("encode", 1, 1)
        return data
    except BaseException:
        if pipe is not None:
            pipe.abort()
        raise
    finally:
        if sequence:
            sequence.close()
        if pipe is not None:
            pipe.cleanup()


def render(svg_text, fmt, width=None, height=None, duration=None, fps=30,
           background=None, engine="auto", quality=None, progress=None, cancel=None, selected=None, *, supersample=2) -> bytes:
    """Top-level dispatch by format."""
    fmt = _normalize_fmt(fmt)
    if fmt in SUPPORTED_VIDEO:
        return render_video(svg_text, fmt, width, height, duration, fps, background,
                            engine, quality, progress, cancel, selected, supersample=supersample)
    return render_static(svg_text, fmt, width, height, background, engine, quality,
                         progress, cancel, selected, supersample=supersample)


def engine_report():
    """What the backend can do right now — surfaced through /api/info."""
    caps = platform.capabilities()
    chain = []
    if caps.get("chrome"):
        chain.append("chrome")
    if caps.get("firefox"):
        chain.append("firefox")
    if caps.get("rust"):
        chain.append("rust")
    chain.append("raster")
    return {
        "default": caps.get("engine"),
        "chain": chain,
        "formats": {
            "still": list(SUPPORTED_STILL),
            "video": {
                "gif": True,
                "zip": True,
                "mp4": bool(caps.get("ffmpeg")),
                "webm": bool(caps.get("ffmpeg")),
            },
        },
        "tools": {
            "chrome": caps.get("chrome_path"),
            "firefox": caps.get("firefox_path"),
            "ffmpeg": caps.get("ffmpeg_path"),
            "rust": (caps.get("rust_info") or {}).get("path"),
            "pillow": caps.get("pillow"),
        },
    }
