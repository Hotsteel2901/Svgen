"""Exercise the real HTTP service, subprocess lifetimes and capability fallbacks."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

from svgen import animate, api, images, jobs, platform, renderer, rslib
from upgrade import DOC, MOVIE, REQ


def until(predicate, seconds=6):
    end = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= end:
            raise AssertionError("timed out waiting for job")
        time.sleep(0.01)


@contextmanager
def paused_first_job():
    """Only delay the first invocation. Use the real renderer for every request."""
    ready, release = threading.Event(), threading.Event()
    render = renderer.render
    manager = jobs.JobManager(workers=1)

    def wait_once(*args, **kwargs):
        if not ready.is_set():
            ready.set()
            if not release.wait(12):
                raise AssertionError("test harness did not unblock worker")
        return render(*args, **kwargs)

    with (
        patch.object(renderer, "render", wait_once),
        patch.object(jobs, "manager", return_value=manager),
    ):
        try:
            yield manager, ready, release
        finally:
            release.set()
            manager.shutdown()
            for t in manager._workers:
                t.join(timeout=5)
                assert not t.is_alive()


@contextmanager
def local_server():
    s = api.make_server("127.0.0.1", 0)
    thread = threading.Thread(
        target=s.serve_forever, kwargs={"poll_interval": 0.03}, daemon=True
    )
    thread.start()
    try:
        yield f"http://127.0.0.1:{s.port}"
    finally:
        s.shutdown()
        s.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()


def http_lifecycle():
    with paused_first_job() as (manager, ready, release), local_server() as host:

        with urlopen(host + "/api/info", timeout=5) as response:
            info = json.load(response)
            assert info["limits"]["max_samples"] == 96 * 1024**2
            assert info["limits"]["max_pixels"] == 24 * 1024**2

        def call(path="", method="GET", data=None, status=200, origin=host):
            raw = json.dumps(data).encode() if data is not None else None
            req = Request(
                host + "/api/jobs" + path,
                data=raw,
                method=method,
                headers={"Content-Type": "application/json", "Origin": origin},
            )
            try:
                answer = urlopen(req, timeout=5)
            except HTTPError as exc:
                answer = exc
            with answer:
                assert answer.code == status, (
                    path,
                    method,
                    answer.code,
                    answer.read(500),
                )
                assert answer.getheader("Access-Control-Allow-Origin") == (
                    host if origin == host else None
                )
                if status == 200 and path.endswith("/result"):
                    assert "filename*=UTF-8''" + quote(
                        "日蚀轨道.gif"
                    ) in answer.getheader("Content-Disposition")
                    assert answer.getheader("Content-Type") == "image/gif"
                    return answer.read()
                payload = json.load(answer)
                assert payload["ok"] == (200 <= status < 300), payload
                return payload

        def submit(data):
            return "/" + call(method="POST", data=data, status=202)["job"]["id"]

        call(status=403, origin="https://example.invalid")
        call(method="POST", status=403, origin="null", data=REQ)
        for bad in [
            {"supersample": True},
            {"supersample": 5},
            {"engine": "auto", "supersample": 3},
            {"engine": "raster", "supersample": 4, "width": 3840, "height": 2160},
            {"fps": 0},
            {"fps": 12.3},
            {"fps": 121},
            {"width": "nan"},
            {"width": 8192, "height": 8192},
            {"background": []},
            {"svg": "\ud800"},
            {"duration": "Infinity"},
        ]:
            call(method="POST", data={**REQ, **bad}, status=400)
        first = submit({**REQ, "name": "日蚀轨道"})
        assert ready.wait(2)
        second = submit(REQ)
        assert call(second)["job"]["state"] == "queued"
        for _ in range(2):
            assert call(second, "DELETE")["job"]["state"] == "cancelled"
        call(second + "/result", status=409)
        assert len(manager.list()) == 2 and not manager._queue
        assert "request" not in call(first + "?summary=1")["job"]
        assert "request" not in call()["jobs"][0]
        first_job = manager.get(first[1:])
        url = host + "/api/jobs" + first + "/events"
        with urlopen(url, timeout=5) as disconnected:
            assert disconnected.getheader("Content-Type").startswith(
                "text/event-stream"
            )
            assert json.loads(disconnected.readline()[6:])["state"] == "running"
        with urlopen(url, timeout=5) as reconnected:
            assert json.loads(reconnected.readline()[6:])["state"] == "running"
            call(first, "DELETE")
            call(first, "DELETE")
            release.set()
            end = reconnected.read()
            assert b'"state": "cancelled"' in end and b"event: end" in end, end
        until(lambda: not first_job._listeners)
        call(first + "/result", status=409)
        record = call(first)["job"]
        assert record["state"] == "cancelled" and record["size"] == 0
        retry = submit(record["request"])
        until(lambda: manager.get(retry[1:]).terminal)
        data = call(retry + "/result")
        assert data.startswith(b"GIF89a") and data.endswith(b";")
        finished = call(retry, "DELETE")["job"]
        assert (
            finished["state"] == "done"
            and finished["requested_engine"] == finished["engine"] == "raster"
        )
        assert finished["expires"] > finished["finished"]
        with patch.object(jobs, "JOB_TTL", -1):
            call(retry, status=404)
            call(retry + "/result", status=404)
            assert not call()["jobs"]
    return (
        "real SSE reconnect · queued/running/repeated cancel · retry · UTF-8 · expiry"
    )


def retained_bytes():
    with (
        paused_first_job() as (manager, ready, release),
        patch.object(jobs, "REQUEST_BYTE_LIMIT", sys.getsizeof(MOVIE) * 2),
    ):
        a = manager.submit(REQ)
        assert ready.wait(2)
        b = manager.submit(REQ)
        try:
            manager.submit(REQ)
        except renderer.RenderError as exc:
            assert "memory" in str(exc)
        else:
            raise AssertionError("live requests exceeded budget")
        assert len(manager.list()) == 2
        manager.cancel(b.id)
        c = manager.submit(REQ)
        assert not manager.get(b.id) and manager.get(a.id)
        release.set()
        until(lambda: c.terminal)
        assert a.state == c.state == jobs.DONE
        with patch.object(jobs, "RESULT_BYTE_LIMIT", len(c.result)):
            assert manager.get(c.id) and not manager.get(a.id)
    return "bounded active requests and retained results; no stale queue references"


@contextmanager
def tracked_resources():
    """Wrap, don't replace, the actual child process and temporary file factories."""
    paths = []
    children = []
    create = renderer.fs.temp_file
    launch = renderer.subprocess.Popen
    tmp = renderer.tempfile.mkdtemp

    def path(suffix):
        result = create(suffix)
        paths.append(Path(result))
        return result

    def directory(*args, **kwargs):
        result = tmp(*args, **kwargs)
        paths.append(Path(result))
        return result

    def child(*args, **kwargs):
        proc = launch(*args, **kwargs)
        children.append(proc)
        return proc

    with (
        patch.object(renderer.fs, "temp_file", path),
        patch.object(renderer.tempfile, "mkdtemp", directory),
        patch.object(renderer.subprocess, "Popen", child),
    ):
        yield children, paths
    assert children and all(c.poll() is not None for c in children)
    assert paths and not any(p.exists() for p in paths), paths


def child_cancel(kind, skip):
    path = platform.find_ffmpeg() if kind == "mp4" else platform.find_chrome()
    if not path:
        raise skip("missing " + kind + " renderer")
    frames = []

    def mark(stage, done, total):
        if stage == "frames":
            frames.append(done)

    with tracked_resources() as (children, paths):
        try:
            if kind == "mp4":
                renderer.render_video(
                    MOVIE,
                    kind,
                    duration=1,
                    fps=8,
                    engine="raster",
                    cancel=lambda: len(frames) == 2,
                    progress=mark,
                )
            else:
                renderer._browser_png(
                    MOVIE, 48, 48, "chrome", path, True, cancel=lambda: bool(children)
                )
        except renderer.Cancelled:
            pass
        else:
            raise AssertionError("cancellation did not interrupt " + kind)
        if kind == "mp4":
            assert frames == [1, 2], frames
    return f"{len(children)} process(es) reaped, {len(paths)} temp files/directories removed"


def expect_error(fn, needle):
    try:
        fn()
    except renderer.RenderError as exc:
        assert needle.lower() in str(exc).lower(), str(exc)
    else:
        raise AssertionError("missing error: " + needle)


TEXT = '<svg xmlns="http://www.w3.org/2000/svg" width="224" height="64"><text x="12" y="46" font-size="36">日蚀轨道</text></svg>'


def missing_dependencies():
    with (
        patch.object(renderer, "_pick_browser", return_value=None),
        patch.object(rslib, "available", return_value=False),
        patch.object(images, "_pil", side_effect=ImportError()),
        patch.object(platform, "find_ffmpeg", return_value=None),
    ):
        selected = []
        assert renderer.render_static(
            MOVIE, "png", selected=selected.append
        ).startswith(b"\x89PNG")
        assert selected == ["raster"]
        assert renderer.render_static(MOVIE, "bmp").startswith(b"BM")
        assert renderer.render_video(MOVIE, "gif", fps=8).startswith(b"GIF")
        expect_error(lambda: renderer.render_static(MOVIE, "jpg"), "Pillow")
        expect_error(lambda: renderer.render_static(MOVIE, "webp"), "Pillow")
        expect_error(lambda: renderer.render_video(MOVIE, "mp4"), "ffmpeg")
        expect_error(lambda: renderer.render_static(MOVIE, engine="rust"), "rust")
        expect_error(lambda: renderer.render_static(MOVIE, engine="chrome"), "chrome")
        expect_error(lambda: renderer.render_static(TEXT), "Non-ASCII")
        expect_error(lambda: renderer.render_video(TEXT, "gif"), "Non-ASCII")
        expect_error(lambda: renderer.render_static(DOC % "<mask/>"), "browser")
    with patch.object(platform, "studio_font", return_value=None):
        expect_error(lambda: renderer._browser_document(TEXT), "font")
    with (
        patch.object(rslib, "available", return_value=True),
        patch.object(rslib, "render_to_pixels", side_effect=ValueError("test refusal")),
    ):
        selected = []
        rendered = renderer.render_video(
            MOVIE, "gif", fps=3, engine="auto", selected=selected.append
        )
        assert rendered.startswith(b"GIF") and selected == ["raster"] * 3, selected
        expect_error(
            lambda: renderer.render_video(MOVIE, "gif", fps=3, engine="rust"), "Rust"
        )
    for svg in [
        DOC % ("<g>" * 202 + "</g>" * 202),
        '<svg viewBox="0 0 nan 3"/>',
        "<html/>",
    ]:
        expect_error(
            lambda svg=svg: renderer.render_static(svg, engine="raster"), "SVG"
        )
    return "native/browser/Pillow/fonts/FFmpeg unavailable · auto vs explicit engines"


def browser_reference(skip):
    if not platform.find_chrome():
        raise skip("missing Chrome")
    svg = """<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72" viewBox="0 0 48 36">
      <defs><linearGradient id="ink" gradientTransform="rotate(15 .5 .5)"><stop offset="0" stop-color="#ef3c42"/><stop offset="1" stop-color="#244df8"/></linearGradient></defs>
      <g transform="translate(3 1)"><g transform="rotate(6 21 17)"><path fill-rule="evenodd" fill="url(#ink)" d="M2.4 1.25h36v30h-36Z M10 8h20v14h-20Z"/>
       <path d="M2 33H40" fill="none" stroke="#d531cc" stroke-dasharray="4 2" stroke-width="1.5"/></g></g></svg>"""

    def pixels(engine):
        w, h, rgba = renderer._png_to_rgba(
            renderer.render_static(svg, width=96, height=72, engine=engine)
        )
        assert (w, h) == (96, 72)
        assert rgba[(36 * 96 + 48) * 4 + 3] == 0 and rgba[(13 * 96 + 19) * 4 + 3] == 255
        assert any(0 < a < 255 for a in rgba[3::4])
        return [
            round(v * rgba[i // 4 * 4 + 3] / 255) if i % 4 < 3 else v
            for i, v in enumerate(rgba)
        ]

    ref = pixels("chrome")
    errors = []
    for engine in ["raster"] + (["rust"] if rslib.available() else []):
        data = pixels(engine)
        delta = [abs(a - b) for a, b in zip(ref, data)]
        mae = sum(delta) / len(delta)
        assert mae < 5 and sum(d > 48 for d in delta) / len(delta) < 0.03, (engine, mae)
        errors.append(f"{engine} {mae:.2f}")
    w, h, data = renderer._png_to_rgba(renderer.render_static(TEXT, engine="chrome"))
    assert w >= 156 and h >= 51
    for start in [12, 48, 84, 120]:
        opaque = sum(
            data[(w * y + x) * 4 + 3] > 150
            for y in range(8, 51)
            for x in range(start, start + 36)
        )
        assert opaque > 80, (start, opaque)
    assert data[3] == 0
    return "premul RGBA MAE/255 " + ", ".join(errors) + " · CJK glyphs + transparency"


def frontend_to_bake(skip):
    """Compare the actual JS resolver, SVG writer and Python SMIL baker."""
    node = shutil.which("node")
    if not node:
        raise skip("Node needed to run the real frontend SVG writer")
    script = """
    import {Scene} from "./frontend/js/core/scene.js";
    import {createElement} from "./frontend/js/core/elements.js";
    import {sceneToSVG, sceneToStaticSVG} from "./frontend/js/core/svg-export.js";
    const s=new Scene();
    s.canvas.duration=42;
    const el=createElement("rect",{x:10,y:20,stroke:"#222",strokeWidth:2,w:15,h:20,dash:3});
    s.add(el);
    const final={x:90,y:50,rotation:81,scaleX:-1.25,scaleY:.55,opacity:.25,strokeWidth:12};
    for(const [name,v] of Object.entries(final)){
      const hold=name==="y";
      el.keys[name]=[{t:0,v:el[name],e:name==="strokeWidth"?"linear":hold?"hold":"bezier",b:[.22,.08,.7,.88]},
        {t:1,v,e:"bezier",b:[.21,.13,.79,.97]},{t:42,v:el[name]}];
    }
    const times=[0,1/30,.5,29/30,1,123/30,600/30,1259/30,42];
    const keys=Object.keys(final);
    const samples=times.map(t=>({time:t,preview:keys.map(k=>s.resolve(el,t)[k]),still:sceneToStaticSVG(s,t)}));
    console.log(JSON.stringify({svg:sceneToSVG(s),samples}));
    """
    payload = json.loads(
        subprocess.check_output(
            [node, "--input-type=module", "-e", script],
            cwd=Path(__file__).resolve().parents[2],
            timeout=30,
        )
    )

    def read(xml):
        nodes = {node.get("id"): node for node in ET.fromstring(xml).iter()}
        values = []
        for name in ["e1p", "e1r", "e1s"]:
            text = nodes[name].get("transform")
            values.extend(
                float(n) for n in re.split(r"[, ]+", text.split("(")[1].rstrip(")"))
            )
        values += [
            float(nodes["e1o"].get("opacity")),
            float(nodes["e1f"].get("stroke-width")),
        ]
        assert len(values) == 7
        dash = [
            float(n) for n in re.split(r"[, ]+", nodes["e1f"].get("stroke-dasharray"))
        ]
        assert len(dash) == 2 and max(abs(n - 3 * values[-1]) for n in dash) < 0.001
        return values

    root, anim, duration = animate.collect_animations(payload["svg"])
    assert duration == 42
    worst = 0.0
    for sample in payload["samples"]:
        preview = sample["preview"]
        still = read(sample["still"])
        baked = read(animate.sample_at(root, anim, sample["time"]))
        for index, value in enumerate(preview):
            error = max(abs(still[index] - value), abs(baked[index] - value))
            assert error < 0.0001, (
                index,
                sample["time"],
                value,
                still[index],
                baked[index],
            )
            worst = max(worst, error)
    assert [payload["samples"][idx]["preview"][-1] for idx in [0, 2, 4]] == [2, 7, 12]
    return f"7 properties + dashes, 9 times over 42 s, max |delta| {worst:.7f}"


def register(checks, skip):
    checks.extend(
        [
            ("studio: frontend to baked SVG", lambda: frontend_to_bake(skip)),
            ("studio: API lifecycle", http_lifecycle),
            ("studio: queue and result byte limits", retained_bytes),
            ("studio: missing dependencies", missing_dependencies),
            ("studio: browser reference", lambda: browser_reference(skip)),
            ("studio: browser cancellation", lambda: child_cancel("chrome", skip)),
            ("studio: mp4 cancellation", lambda: child_cancel("mp4", skip)),
        ]
    )
