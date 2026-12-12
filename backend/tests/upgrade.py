"""Regression checks for the Studio upgrade. No test framework required."""

import io
import json
import struct
import time
import zipfile
import zlib
from unittest.mock import patch

from svgen import images, jobs, renderer, rslib

DOC = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">%s</svg>'
MOVIE = DOC % (
    '<rect x="0" y="6" width="4" height="12" fill="#cf5566">'
    '<animate attributeName="x" values="0;44" dur="1s" fill="freeze"/></rect>'
)
REQ = {"svg": MOVIE, "format": "gif", "engine": "raster", "duration": 1, "fps": 8}


def cancel_two():
    manager = jobs.JobManager(1)
    seen = []

    def on_progress(j):
        if j.stage == "frames" and not j.cancelled and j.done == 2:
            j.cancel()

    original = renderer._frame_rgba

    def tracked(*a, **k):
        seen.append(len(seen) + 1)
        return original(*a, **k)

    try:
        job = jobs.Job(REQ)
        job.subscribe(on_progress)
        with patch.object(renderer, "_frame_rgba", tracked):
            manager._run(job)
        assert job.state == "cancelled" and not job.result
        assert seen == [1, 2], f"actual frames: {seen!r}"
        second = manager.submit(REQ)
        deadline = time.monotonic() + 10
        while not second.terminal and time.monotonic() < deadline:
            time.sleep(0.002)
        assert second.state == "done" and second.result
        second.cancel()
        assert not second.cancelled and second.state == "done"
        queued = jobs.Job(REQ)
        queued.cancel()
        queued.cancel()
        queued.finish(b"bad", "bad.gif", "image/gif")
        assert queued.state == "cancelled" and queued.result is None
    finally:
        manager.shutdown()
    return "2/8 actually processed; queue recovers; no result on cancel"


def gif_time(engine):
    from PIL import Image, ImageSequence

    total = []
    for fps in [25, 30, 24, 50, 60]:
        blob = renderer.render_video(MOVIE, "gif", engine=engine, duration=1, fps=fps)
        with Image.open(io.BytesIO(blob)) as im:
            delays = [frame.info["duration"] for frame in ImageSequence.Iterator(im)]
        assert abs(sum(delays) - 1000) <= 10, f"{fps}fps: {sum(delays)}ms"
        assert len(delays) == min(fps, 50) and min(delays) >= 20
        total.append(sum(delays))
    return str(total)


def holes(engine):
    same = "M12 12 H36 V36 H12 Z"
    opposite = "M12 12 V36 H36 V12 Z"
    for rule, inner, expect in [
        ("evenodd", same, 0),
        ("nonzero", same, 255),
        ("nonzero", opposite, 0),
        ("evenodd", "M8 8 H14 V30 H8 Z M20 10 H35 V30 H20 Z", 0),
    ]:
        svg = DOC % (
            f'<g transform="translate(1,1)"><path d="M2 2 H46 V46 H2 Z {inner}" '
            f'fill="#767fff" fill-rule="{rule}"/></g>'
        )
        _, _, pixels = renderer._png_to_rgba(renderer.render_static(svg, engine=engine))
        center = pixels[4 * (48 * 24 + 24) + 3]
        assert center == expect, f"{rule}: center alpha={center} expected={expect}"
        assert pixels[4 * (48 * 6 + 6) + 3] == 255
    return "evenodd, nonzero ± winding, multiple holes, translation"


def png_sequence():
    def export(**kwargs):
        return renderer.render_video(
            MOVIE, "zip", engine="raster", duration=1, fps=8, **kwargs
        )

    data = export()
    assert data == export(), "archive is not reproducible"
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.testzip() is None
        assert z.namelist() == ["sequence.json"] + [
            f"frame-{i + 1:06d}.png" for i in range(8)
        ]
        manifest = json.loads(z.read("sequence.json"))
        assert manifest["timeBase"] == [1, 8] and manifest["frames"] == 8
        for i in range(8):
            w, h, rgba = renderer._decode_png_stdlib(z.read(f"frame-{i + 1:06d}.png"))
            assert (w, h) == (48, 48)
            assert rgba[3] == 0
            x = round(i / 8 * 44) + 1
            assert rgba[(48 * 8 + x) * 4 + 3] == 255
    with patch.object(images.PngSequence, "MAX_BYTES", 500):
        try:
            export()
        except renderer.RenderError as ex:
            assert "128 MiB" in str(ex)
        else:
            raise AssertionError("PNG sequence ignores its archive limit")
    done = []

    def mark(stage, value, total):
        if stage == "frames":
            done.append(value)

    try:
        export(progress=mark, cancel=lambda: len(done) == 2)
    except renderer.Cancelled:
        assert done == [1, 2]
    else:
        raise AssertionError("Cancelled PNG sequence returned partial bytes")
    return "8 exact RGBA frames, stable ZIP, manifest, budget, cancellation"


def png_fallback():
    def chunk(kind, data):
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data))
        )

    def image(raw):
        return (
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 1, 8, 3, 0, 0, 0))
            + chunk(b"PLTE", bytes([11, 22, 33, 200, 210, 220]))
            + chunk(b"tRNS", bytes([0, 121]))
            + chunk(b"IDAT", zlib.compress(raw))
            + chunk(b"IEND", b"")
        )

    png = image(bytes([0, 0, 1]))
    assert renderer._decode_png_stdlib(png) == (
        2,
        1,
        bytes([11, 22, 33, 0, 200, 210, 220, 121]),
    )
    for bad in [
        png[:-1],
        png[:-5] + b"\x01" + png[-4:],
        image(bytes([0, 1, 2])),
        image(bytes([5, 0, 1])),
        image(bytes(50_000)),
        image(bytes(1)),
    ]:
        try:
            renderer._decode_png_stdlib(bad)
        except renderer.RenderError:
            pass
        else:
            raise AssertionError("damaged or oversized PNG was accepted")
    return "indexed alpha, checksum, malformed and oversized streams"


def extend(checks, Skip):
    def optional(fn, engine):
        if engine == "rust" and not rslib.available():
            raise Skip("Rust not built")
        try:
            if engine == "raster":
                with patch.object(rslib, "available", return_value=False):
                    return fn(engine)
            return fn(engine)
        except ImportError as e:
            if "PIL" in str(e):
                raise Skip("GIF decoder needs Pillow")
            raise

    checks.append(("studio: cancel at second frame", cancel_two))
    checks.append(("studio: PNG sequence", png_sequence))
    checks.append(("studio: PNG fallback", png_fallback))
    for engine in ["raster", "rust"]:
        checks.extend(
            [
                ("studio: gif time " + engine, lambda e=engine: optional(gif_time, e)),
                ("studio: winding " + engine, lambda e=engine: optional(holes, e)),
            ]
        )

    from studio_api import register

    register(checks, Skip)
