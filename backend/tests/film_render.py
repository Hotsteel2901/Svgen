"""R3 Studio: golden pixel probes, held-frame codecs and recovery checks.
The mandatory assertions use only Python's standard library. Rust and Chrome
checks are optional and reported explicitly when those tools are unavailable.
"""

import io
import math
import os
import random
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path
from unittest.mock import patch

from svgen import animate, images, jobs, platform, renderer, rslib, rsops
from svgen.framecache import FrameCache, check_surface

DOC = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48">%s</svg>'
RECT = '<rect x="4" y="4" width="35" height="32" fill="#ff4000"/>'
STILL = DOC % RECT
HELD = DOC % (
    '<g opacity="0.5"><animate attributeName="display" calcMode="discrete" '
    'values="inline;none;inline" keyTimes="0;0.25;0.75" dur="1s"/>'
    + RECT
    + '<rect x="20" y="10" width="32" height="24" fill="#0040ff"/></g>'
)
REFERENCE = DOC % (
    '<rect x="1" y="1" width="62" height="46" fill="#152135"/>'
    '<g opacity="0.6"><rect x="3" y="2" width="28" height="20" fill="#ff5019"/>'
    '<rect x="12" y="8" width="29" height="21" fill="#47d9c6"/></g>'
    '<path d="M3 37 L56 37" stroke="#ffba25" stroke-dasharray="4 2" stroke-dashoffset="3" stroke-width="4"/>'
    '<path d="M49 27 L56 5 L61 27" fill="none" stroke="white" stroke-width="3" stroke-linejoin="miter" stroke-miterlimit="1"/>'
    '<circle cx="42" cy="14" r="9" opacity="0.5" fill="#6c68ff" stroke="#fefefe" stroke-width="4"/>'
)


def require_exception(exc, fn, *args, **kw):
    try:
        fn(*args, **kw)
    except exc as err:
        return str(err)
    raise AssertionError("Expected " + exc.__name__)


def rgba(svg, engine, **kwargs):
    png = renderer.render_static(svg, "png", engine=engine, **kwargs)
    w, h, raw = renderer._decode_png_stdlib(png)
    assert (w, h, len(raw)) == (64, 48, 64 * 48 * 4)
    return raw


def pixel(buf, x, y):
    at = (y * 64 + x) * 4
    return tuple(buf[at : at + 4])


def near(a, b, tol=1):
    assert len(a) == len(b) and max(abs(x - y) for x, y in zip(a, b)) <= tol, (a, b)


def poses():
    svg = DOC % (
        '<rect id="r" x="99" data-svgen-anim="a0">'
        '<animate attributeName="x" values="5;25;55" calcMode="discrete" dur="3s"/>'
        '<animate attributeName="x" begin="1.5s" values="40;44" dur=".25s" fill="remove"/>'
        '</rect><rect x="1"><animate attributeName="x" values="8;10" dur="1s" href="#missing"/></rect>'
        '<animate attributeName="y" values="0;60" dur="1s" href="#r" fill="freeze" repeatCount="1.5"/>'
    )
    root, anims, _ = animate.collect_animations(svg)

    def at(t):
        return ET.fromstring(animate.sample_at(root, anims, t))

    got = [float(at(t)[0].get("x")) for t in (0, 0.99, 1, 1.625, 1.75, 2.2, 3)]
    assert got == [5, 5, 25, 42, 25, 55, 99], got
    assert float(at(1.6)[0].get("y")) == 30
    assert at(0.6)[1].get("x") == "1"
    assert at(0.6)[0].get("data-svgen-anim") == "a0"
    assert len(root[0]) == 2
    assert not any(e.tag.endswith("animate") for e in at(0.6).iter())
    return "staggered targets, fractional freeze, missing href, no marker collisions"


def splines():
    svg = DOC % (
        '<rect><animate attributeName="x" values="0;100" calcMode="spline" '
        'keySplines="0.42 0 1 1" dur="1s"/></rect>'
    )
    tl = animate.Timeline(svg, fps=10)
    assert tl.sample(5)
    assert abs(float(tl.tree[0].get("x")) - 31.5357) < 0.001
    assert not tl.sample(5)
    assert tl.sample(0)
    assert "keySplines" in require_exception(
        ValueError, animate.Timeline, svg.replace("0.42", "1.3")
    )
    path = DOC % (
        '<path d="M0 0H10"><animate attributeName="d" calcMode="discrete" '
        'values="M0 0H10;M1 1L7 7" dur="1s"/></path>'
    )
    tl = animate.Timeline(path, fps=10)
    tl.sample(6)
    assert tl.tree[0].get("d") == "M1 1L7 7"
    return "cubic inversion and discrete path command round trip"


def surface_bounds():
    check_surface(1920, 1080, 4)
    check_surface(3840, 2160, 3)
    for ss in [0, 5, True, 1.2, math.inf, None]:
        require_exception(ValueError, check_surface, 64, 48, ss)
    for w, h, ss in [(0, 1, 1), (8000, 6000, 1), (3840, 2160, 4)]:
        require_exception(ValueError, check_surface, w, h, ss)
    require_exception(
        renderer.RenderError,
        renderer.render_static,
        STILL,
        engine="auto",
        supersample=3,
    )
    require_exception(
        renderer.RenderError,
        renderer.render_video,
        STILL,
        "zip",
        engine="raster",
        width=3840,
        height=2160,
        supersample=4,
    )
    return "1–4 sample grid, 24 Mi px / 96 Mi samples, explicit native only"


def coverage(engine):
    p = rgba(HELD, engine)
    near(pixel(p, 10, 16), (255, 64, 0, 128))
    near(pixel(p, 29, 16), (0, 64, 255, 128))
    near(pixel(p, 45, 16), (0, 64, 255, 128))
    assert pixel(p, 59, 46)[3] == 0
    svg = DOC % (
        '<rect fill="red" width="30" height="24" x="12" y="12" opacity="50%" '
        'stroke="#213fed" stroke-width="8"/>'
    )
    p = rgba(svg, engine)
    near(pixel(p, 14, 16), (33, 63, 237, 128))
    near(pixel(p, 28, 20), (255, 0, 0, 128))
    svg = DOC % (
        '<g fill="blue" color="#97301d" visibility="hidden"><rect width="60" height="46"/>'
        '<g visibility="visible" style="fill:currentColor;"><rect x="4" y="8" width="20" height="20" '
        'fill="green" style="fill:red;fill:inherit;fill-opacity:50%"/></g></g>'
    )
    p = rgba(svg, engine)
    near(pixel(p, 14, 16), (151, 48, 29, 128))
    assert pixel(p, 39, 29)[3] == 0
    return "isolated group, isolated paint, inherited CSS, currentColor, visible child"


def dashed(engine):
    def dash(offset, pattern="6 4", cap="butt"):
        return rgba(
            DOC
            % (
                f'<path d="M2 12H61" fill="none" stroke="red" stroke-width="4" '
                f'stroke-dashoffset="{offset}" stroke-dasharray="{pattern}" stroke-linecap="{cap}"/>'
            ),
            engine,
        )

    for offset in (-203, -5, 0, 2, 5, 109):
        p = dash(offset)
        for x in range(3, 60):
            assert pixel(p, x, 12)[3] == (255 if (x - 2 + offset) % 10 < 6 else 0), (
                x,
                offset,
            )
    p = dash(0, "0 8", "round")
    assert pixel(p, 10, 12)[3] > 240 and not pixel(p, 14, 12)[3]
    assert dash(-2, "3 4 5") == dash(22, "3 4 5 3 4 5")
    assert dash(0, "0 0") == dash(0, "120 0")
    return "positive/negative phase, round dots, odd/zero pattern"


def png_lanes():
    rng = random.Random(741)
    for w in [1, 2, 3, 17, 128, 1279, 1920, 4096, 8192]:
        h = 3
        data = rng.randbytes(w * h * 4)
        packed = images.write_png(w, h, data)
        assert renderer._decode_png_stdlib(packed) == (w, h, data)
        pos = packed.index(b"IDAT")
        length = int.from_bytes(packed[pos - 4 : pos], "big")
        filtered = zlib.decompress(packed[pos + 4 : pos + 4 + length])
        reference = bytearray()
        for j in range(h):
            row = data[j * w * 4 : (j + 1) * w * 4]
            reference.append(1)
            reference.extend(
                (byte - (row[i - 4] if i >= 4 else 0)) & 255
                for i, byte in enumerate(row)
            )
        assert filtered == reference
    require_exception(ValueError, images.write_png, 4, 4, b"bad")
    return "1–8192 px: all filtered bytes equal independent scalar formula"


def grids(engine):
    svg = DOC % '<path d="M0 0L60 40H0Z" fill="#00b485"/>'
    counts = []
    for ss in range(1, 5):
        p = rgba(svg, engine, supersample=ss)
        near(pixel(p, 8, 40), (0, 0, 0, 0))
        near(pixel(p, 6, 28), (0, 180, 133, 255))
        counts.append(len(set(p[3::4])))
        # Scanlines have analytic horizontal coverage even at one sample.
        # Integrate the intersection x=1.5*y independently at each subrow.
        for y in range(40):
            for x in range(60):
                area = (
                    sum(
                        max(0, min(1, 1.5 * (y + (i + 0.5) / ss) - x))
                        for i in range(ss)
                    )
                    / ss
                )
                assert abs(pixel(p, x, y)[3] - round(255 * area)) <= 1, (ss, x, y)
    assert counts == [4, 6, 6, 6], counts
    return f"alpha levels at 1×,2×,3×,4×: {counts}"


def held(engine):
    data = []

    def progress(stage, done, total):
        if stage == "frames":
            data.append((done, total))

    with (
        patch.object(renderer, "_frame_rgba", wraps=renderer._frame_rgba) as frames,
        patch.object(images, "write_png", wraps=images.write_png) as encodes,
    ):
        z = renderer.render_video(
            HELD,
            "zip",
            engine=engine,
            duration=1,
            fps=12,
            progress=progress,
            supersample=3,
        )
        assert frames.call_count == 3 and encodes.call_count == 3, (
            frames.call_count,
            encodes.call_count,
        )
    assert data == [(i, 12) for i in range(1, 13)], data
    with zipfile.ZipFile(io.BytesIO(z)) as f:
        assert f.testzip() is None and len(f.namelist()) == 13
        buf = [
            renderer._decode_png_stdlib(f.read(f"frame-{i + 1:06d}.png"))[2]
            for i in range(12)
        ]
        assert buf[0] == buf[1] == buf[-1]
        assert [pixel(frame, 29, 16)[3] for frame in buf] == [128] * 3 + [0] * 6 + [
            128
        ] * 3
    return "12 ticks → 3 repaints / 3 PNG encodes, decoded all archive frames"


def cache():
    svg = DOC % (
        "<g>"
        + RECT
        + RECT
        + '</g><g fill="blue"><animate attributeName="fill" values="#4466ff;#eca124" dur="1s"/>'
        '<path d="M0 0C10 22 20 25 40 8Z"/></g>'
    )
    tl = animate.Timeline(svg, 1, 12)
    cache = FrameCache(tl.tree, {b.host for b in tl.bindings})
    for i in [0, 2, 4, 8, 3, 0]:
        tl.sample(i)
        before = ET.tostring(tl.tree)
        a = rsops.build_ops(tl.tree, ss=3, cache=cache)
        b = rsops.build_ops(tl.tree, ss=3)
        assert a == b and ET.tostring(tl.tree) == before
        assert not tl.tree[1][0].get("fill")
    assert cache.hits == 5 and cache.curve_hits == 5, (cache.hits, cache.curve_hits)
    cache = FrameCache(tl.tree, {b.host for b in tl.bindings})
    cache.MAX_POINTS = cache.MAX_PAINT = 1
    assert rsops.build_ops(tl.tree, cache=cache) == rsops.build_ops(tl.tree)
    assert not cache.curves and not cache.fragments
    return "cache hits, backwards seeks, no tree mutation, budget fallback"


def definitions():
    doc = DOC % (
        '<defs><linearGradient id="grad"><stop offset="0" stop-color="red">'
        '<animate attributeName="stop-color" values="#ff0000;#0000ff" dur="1s"/></stop>'
        '<stop offset="1" stop-color="green"/></linearGradient></defs>'
        '<rect width="64" height="48" fill="url(#grad)"/>'
    )
    tl = animate.Timeline(doc, 1, 10)
    cache = FrameCache(tl.tree, {b.host for b in tl.bindings})
    assert cache.changing_defs
    frames = []
    for i in (0, 5, 9):
        tl.sample(i)
        frames.append(rsops.build_ops(tl.tree, cache=cache)[2])
        assert frames[-1] == rsops.build_ops(tl.tree)[2]
    assert len(set(frames)) == 3 and not cache.fragments
    return "animated gradient invalidates every dependent fragment"


def recovery(engine):
    # Real worker code, deterministic cancellation on a held frame. No sleeps
    # needed, and the next request uses the same queue/engine.
    manager = jobs.JobManager(1)
    req = {
        "svg": HELD,
        "format": "zip",
        "engine": engine,
        "duration": 1,
        "fps": 20,
        "supersample": 2,
    }
    try:
        failed = jobs.Job({**req, "supersample": 5})
        manager._run(failed)
        assert failed.state == "error" and failed.result is None
        task = jobs.Job(req)

        def stop(job):
            if job.stage == "frames" and job.done == 3 and not job.cancelled:
                job.cancel()

        task.subscribe(stop)
        with patch.object(renderer, "_frame_rgba", wraps=renderer._frame_rgba) as calls:
            manager._run(task)
            assert calls.call_count == 1, calls.call_count
        assert task.state == "cancelled" and task.result is None
        retry = jobs.Job(req)
        manager._run(retry)
        assert retry.state == "done" and retry.result[:2] == b"PK"
        depth = DOC % ('<g opacity=".5">' * 17 + RECT + (RECT + "</g>") * 17)
        require_exception(
            renderer.RenderError, renderer.render_static, depth, engine=engine
        )
    finally:
        manager.shutdown()
    return "bad SS → cancel during held exposure → retry; opacity depth rejected"


def cancellation(engine):
    svg = DOC % (RECT * 600)

    def interrupted():
        raise renderer.Cancelled("stop at a subtree")

    cache = FrameCache(check=interrupted)
    require_exception(
        renderer.Cancelled,
        renderer._frame_rgba,
        ET.fromstring(svg),
        64,
        48,
        engine,
        cache=cache,
    )
    assert cache.visits == 256
    return "cancelled in the paint walk before frame commit"


def browser_reference(engine):
    a = rgba(REFERENCE, "chrome")
    b = rgba(REFERENCE, engine, supersample=4)
    mae = sum(abs(x - y) for x, y in zip(a, b)) / len(a)
    assert mae < 3.0, mae
    return f"Chrome vs 4× native: MAE {mae:.3f}/255"


def blocked_pipe():
    # Stand in for an encoder that never reads stdin. A 1 MiB frame will
    # exceed the pipe buffer, and the cancellation callback must stay live.
    with tempfile.TemporaryDirectory() as folder:
        target = Path(folder) / "candidate.mp4"
        real = subprocess.Popen

        def blocked(_args, **kw):
            return real([sys.executable, "-c", "import time; time.sleep(16)"], **kw)

        with patch.object(renderer.subprocess, "Popen", side_effect=blocked):
            pipe = renderer._FFmpegPipe("ffmpeg", str(target), 24, "mp4", 18, 512, 512)
        started = time.monotonic()
        try:
            require_exception(renderer.RenderError, pipe.write, b"short")
            require_exception(
                renderer.Cancelled,
                pipe.write,
                bytes(512 * 512 * 4),
                lambda: time.monotonic() - started > 0.15,
            )
        finally:
            pipe.abort()
            pipe.cleanup()
        assert pipe.proc.poll() is not None
        assert not target.exists() and not Path(pipe.err_path).exists()
        assert time.monotonic() - started < 3
    return "cancelled a stalled raw frame pipe; child and temp files reaped"


def register(checks, skip):
    def posix_cancel():
        if os.name != "posix":
            raise skip("nonblocking pipe is POSIX only")
        return blocked_pipe()

    checks.append(("film: stalled ffmpeg pipe", posix_cancel))

    def optional(fn, e):
        if e == "rust" and not rslib.available():
            raise skip("Rust not built")
        if fn == browser_reference and not platform.find_chrome():
            raise skip("Chrome not installed")
        return fn(e)

    for test in [poses, splines, surface_bounds, cache, definitions, png_lanes]:
        checks.append(("film: " + test.__name__.replace("_", " "), test))
    for e in ("raster", "rust"):
        for fn in [
            coverage,
            dashed,
            grids,
            held,
            recovery,
            cancellation,
            browser_reference,
        ]:
            checks.append(
                (
                    "film: " + fn.__name__.replace("_", " ") + " " + e,
                    lambda e=e, fn=fn: optional(fn, e),
                )
            )
