"""Film workbench regressions. Ctrl+O is intercepted before navigation.
The editor state and geometry are read through Playwright; all editing,
downloads and panel actions enter via normal UI events.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
import traceback
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright


def run_film(browser, host, folder, results, only=None):
    out = Path(folder) / "film"
    out.mkdir(parents=True, exist_ok=True)
    errors = []
    requests = []
    dialogs = []

    def page(w=1440, h=900, lang="zh", theme="dark"):
        p = browser.new_page(
            viewport={"width": w, "height": h}, has_touch=w < 800, accept_downloads=True
        )
        p.set_default_timeout(5500)
        p.on("filechooser", lambda f: dialogs.append(f))
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on(
            "console",
            lambda msg: errors.append(msg.text) if msg.type == "error" else None,
        )
        p.on(
            "request",
            lambda req: (
                requests.append(req.post_data_json)
                if req.method == "POST"
                and req.post_data
                and req.post_data.startswith("{")
                else None
            ),
        )
        p.add_init_script(
            f"localStorage.setItem('svgen.lang','{lang}');localStorage.setItem('svgen.theme','{theme}');"
        )
        p.goto(host)
        p.wait_for_function("!!window.__svgen?.layout")
        p.evaluate("document.fonts.ready")
        return p

    def snapshot(p, name):
        p.wait_for_timeout(160)
        p.screenshot(path=str(out / (name + ".png")), animations="disabled")

    def doc(p):
        return p.evaluate("__svgen.doc")

    def selected(p):
        return p.evaluate("__svgen.scene.primary()")

    def blank(p):
        p.click('[data-action="file.new"]')
        if doc(p)["elements"]:
            p.locator(".modal-foot button").last.click()
        p.wait_for_function("!__svgen.doc.elements.length")

    def openfile(p, path):
        count = len(dialogs)
        with p.expect_file_chooser() as req:
            p.keyboard.press("Control+o")
        req.value.set_files(str(path))
        assert len(dialogs) == count + 1
        p.wait_for_function("__svgen.doc.elements.length>0")

    def save(p, name, action):
        with p.expect_download(timeout=45000) as req:
            action()
        target = out / name
        req.value.save_as(target)
        assert target.stat().st_size > 50
        return target

    def shape(p):
        p.keyboard.press("Shift+s")
        p.click('[data-figure="gear"]')
        assert selected(p)["figure"]["kind"] == "gear"

    def draw(p, tool, a, b):
        def screen(xy):
            return p.evaluate(
                """([x,y])=>{const st=__svgen.stage,r=st.canvas.getBoundingClientRect(),v=st.view;
              return [r.x+v.panX+x*v.zoom,r.y+v.panY+y*v.zoom]}""",
                xy,
            )

        p.keyboard.press(tool)
        p.mouse.move(*screen(a))
        p.mouse.down()
        p.mouse.move(*screen(b), steps=16)
        p.mouse.up()

    def sheet(p):
        if not p.evaluate("__svgen.timeline.sheetOpen"):
            p.keyboard.press("Shift+f")
        p.wait_for_selector(".xs-scroll canvas", state="visible")

    def index(p, n):
        field = p.locator("[data-cel=index]")
        field.fill(str(n))
        field.press("Enter")
        c = doc(p)
        assert round(c["time"] * c["canvas"]["fps"]) + 1 == n

    def span(p, mode, first, last=None, **values):
        p.keyboard.press("Shift+w")
        p.select_option("[data-film=mode]", mode)
        p.fill("[data-film=first]", str(first))
        if last is not None:
            p.fill("[data-film=last]", str(last))
        for k, v in values.items():
            selector = f"[data-film={k}]"
            if k == "easing":
                p.select_option(selector, v)
            elif k in ("reverse", "flip"):
                p.locator(selector).set_checked(v)
            else:
                p.fill(selector, str(v))
        if p.is_visible("[data-film=replace]"):
            assert p.is_disabled("[data-operation=span-apply]")
            p.check("[data-film=replace]")
        if mode in ("tween", "draw", "shape"):
            snapshot(p, mode + "-dialog")
        p.click("[data-operation=span-apply]")
        assert not p.is_visible(".film-form"), p.locator(
            ".film-error"
        ).all_text_contents()

    def field(p, op, value):
        p.click(f"[data-operation={op}]")
        inp = p.locator(".modal").last.locator("input").first
        inp.fill(value)
        inp.press("Enter")
        p.wait_for_function("document.querySelectorAll('.modal').length===1")

    def width(p):
        bad = p.evaluate("""()=>[...document.querySelectorAll('.modal,.modal-body,.film-form,.film-fields,.film-foot,.film-actions,.film-symbols,.film-checks')]
           .filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.clientWidth,e.scrollWidth])""")
        assert not bad, bad
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")

    def cell_operations():
        p = page()
        blank(p)
        shape(p)
        sheet(p)
        index(p, 1)
        p.keyboard.press("F6")
        index(p, 4)
        p.keyboard.press("F7")
        index(p, 7)
        p.keyboard.press("F6")
        layer = selected(p)
        assert [k["blank"] for k in layer["cels"]] == [False, True, False]
        assert len(layer["keys"]) == 8
        index(p, 2)
        p.keyboard.press("F5")
        fps = doc(p)["canvas"]["fps"]

        # Ripple includes an explicit hold at the insertion point.
        def cels():
            return [(round(k["t"] * fps), k["blank"]) for k in selected(p)["cels"]]

        assert cels() == [(0, False), (1, False), (4, True), (7, False)], cels()
        p.keyboard.press("Shift+F5")
        assert cels() == [(0, False), (1, False), (3, True), (6, False)], cels()
        index(p, 4)
        p.keyboard.press("Shift+F6")
        assert all(not k["blank"] for k in selected(p)["cels"])
        p.keyboard.press("Control+z")
        assert any(k["blank"] for k in selected(p)["cels"])
        index(p, 3)
        p.keyboard.press("Shift+ArrowRight")
        p.keyboard.press("Shift+ArrowRight")
        p.keyboard.press("Shift+w")
        assert [int(p.input_value(f"[data-film={a}]")) for a in ("first", "last")] == [
            3,
            5,
        ]
        p.keyboard.press("Escape")
        c = p.locator(".xs-scroll canvas")
        c.click(position={"x": 33, "y": 37})
        assert doc(p)["elements"][0]["locked"]
        c.click(position={"x": 33, "y": 37})
        c.click(position={"x": 11, "y": 37})
        assert not doc(p)["elements"][0]["visible"]
        c.click(position={"x": 11, "y": 37})
        assert doc(p)["elements"][0]["visible"]
        p.click("[data-cel=close]")
        assert not c.is_visible()
        p.locator(".xs-open:visible").first.click()
        assert c.is_visible()
        snapshot(p, "frames")

    def animation():
        p = page()
        blank(p)
        shape(p)
        sheet(p)
        x = selected(p)["x"]
        span(
            p,
            "tween",
            1,
            19,
            dx=245,
            dy=-36,
            easing="bounce",
            degrees=120,
            scale=82,
            opacity=60,
        )
        layer = selected(p)
        assert layer["keys"]["x"][-1]["v"] == x + 245
        assert layer["keys"]["x"][0]["e"] == "bounce"
        span(p, "blank", 8, 10)
        assert len(selected(p)["cels"]) == 4
        span(p, "copy", 1, 10)
        span(p, "stamp", 21, loops=2, reverse=True)
        assert len(selected(p)["keys"]["x"]) == 22
        span(p, "bake", 1, 19, stride=3)
        assert all(k["e"] == "hold" for k in selected(p)["keys"]["x"][:7])
        span(p, "reverse", 1, 19, stride=3)
        assert selected(p)["keys"]["x"][0]["v"] == x + 245
        span(p, "between", 1, 19, easing="soft")
        assert selected(p)["keys"]["x"][0]["e"] == "soft"
        span(p, "offset", 1, 19, dx=20, dy=40)
        assert selected(p)["keys"]["x"][0]["v"] == x + 265
        span(p, "work", 1, 30)
        assert doc(p)["range"] == [0, 1]
        p.click("[data-cel=play]")
        p.wait_for_function("__svgen.doc.time>0.1")
        p.click("[data-cel=play]")
        assert 0 < doc(p)["time"] < 1
        snapshot(p, "baked-loop")

    def symbols():
        p = page()
        blank(p)
        shape(p)
        sheet(p)
        p.keyboard.press("F8")
        field(p, "create", "晨星 · Dawn")
        p.wait_for_selector(".film-symbols button")
        p.click("[data-operation=place]")
        assert len(doc(p)["elements"]) == 2
        p.fill("[data-param=count]", "17")
        p.press("[data-param=count]", "Enter")
        assert [e["figure"]["params"]["count"] for e in doc(p)["elements"]] == [17, 17]
        p.keyboard.press("Control+z")
        assert all(e["figure"]["params"]["count"] != 17 for e in doc(p)["elements"])
        p.keyboard.press("Control+y")
        assert all(e["figure"]["params"]["count"] == 17 for e in doc(p)["elements"])
        p.keyboard.press("F8")
        p.click("[data-operation=duplicate]")
        field(p, "rename", "Evening")
        p.fill("[data-film=search]", "even")
        assert p.locator(".film-symbols button").count() == 1
        p.fill("[data-film=search]", "")
        snapshot(p, "symbols")
        p.click("[data-operation=swap]")
        d = doc(p)
        assert d["elements"][0]["symbolId"] != d["elements"][1]["symbolId"]
        p.keyboard.press("F8")
        p.click("[data-operation=detach]")
        assert not selected(p).get("symbolId")
        p.keyboard.press("F8")
        p.click("[data-operation=remove]")
        p.locator(".modal-foot button").last.click()
        assert len(doc(p)["symbols"]) == 1
        p.click("[data-operation=done]")

    def shape_sequence():
        p = page()
        blank(p)
        draw(p, "r", [205, 275], [405, 425])
        draw(p, "o", [707, 238], [934, 472])
        p.keyboard.press("Control+a")
        assert len(doc(p)["selection"]) == 2
        sheet(p)
        span(p, "shape", 1, 25, easing="sine", stride=2, flip=True)
        d = doc(p)
        assert len(d["elements"]) == 15
        assert not d["elements"][0]["visible"] and not d["elements"][1]["visible"]
        assert all(el["visible"] for el in d["elements"][2:])
        assert d["elements"][2]["type"] == "ellipse"
        assert d["elements"][-1]["type"] == "rect"
        p.keyboard.press("Control+z")
        assert len(doc(p)["elements"]) == 2 and all(
            el["visible"] for el in doc(p)["elements"]
        )
        p.keyboard.press("Control+y")
        assert len(doc(p)["elements"]) == 15
        index(p, 13)
        project = save(
            p, "Transition.svgen.json", lambda: p.keyboard.press("Control+s")
        )
        blank(p)
        openfile(p, project)
        assert len(doc(p)["elements"][8]["contours"][0]["nodes"]) == 128
        sheet(p)
        snapshot(p, "shape-between")

    def beacon():
        p = page(1536, 960)
        p.keyboard.press("Shift+t")
        p.click("[data-template=beacon]")
        p.locator(".modal-foot button").last.click()
        p.wait_for_function("__svgen.doc.name==='潮汐航标'")
        d = doc(p)
        assert d["canvas"]["fps"] == 24 and d["canvas"]["duration"] == 4
        assert (
            len(d["symbols"]) == 1
            and sum(e.get("symbolId") == "guide-star" for e in d["elements"]) == 4
        )
        assert len([e for e in d["elements"] if e.get("cels")]) == 2
        assert len(d["markers"]) == 3
        sheet(p)
        p.keyboard.press("Escape")
        index(p, 31)
        snapshot(p, "beacon")
        assert p.evaluate("__svgen.scene.filmView") == 1
        p.click("[data-cel=framing]")
        assert p.evaluate("__svgen.scene.filmView") == 2
        snapshot(p, "safe-guides")
        p.click("[data-cel=framing]")
        assert p.evaluate("__svgen.scene.filmView") == 0
        p.click("[data-cel=framing]")
        assert p.evaluate("__svgen.scene.filmView") == 1
        p.click("[data-cel=more]")
        p.click('[data-action="frame-copy"]')
        index(p, 33)
        p.click("[data-cel=more]")
        p.click('[data-action="frame-paste"]')
        assert any(abs(k["t"] - 32 / 24) < 0.00001 for k in selected(p)["cels"])
        p.keyboard.press("Control+z")
        index(p, 31)
        project = save(p, "Beacon.svgen.json", lambda: p.keyboard.press("Control+s"))
        blank(p)
        openfile(p, project)
        assert len(doc(p)["elements"]) == len(d["elements"])
        p.keyboard.press("Control+e")
        p.click("[data-format=svg]")
        path = save(p, "Beacon.svg", lambda: p.click("[data-action=export-now]"))
        attrs = [el.get("attributeName") for el in ET.parse(path).getroot().iter()]
        assert attrs.count("display") == 2 and attrs.count("stroke-dashoffset") == 1
        print(
            "Beacon layers",
            len(d["elements"]),
            "XML timelines",
            sum(bool(attr) for attr in attrs),
        )

    def inks():
        p = page()
        blank(p)
        sheet(p)
        index(p, 5)
        p.select_option("[data-cel=ink]", "2")
        draw(p, "o", [250, 225], [490, 415])
        l = selected(p)
        assert l["type"] == "ellipse"
        assert [round(k["t"] * 30) for k in l["cels"]] == [0, 4, 6]
        assert [k["blank"] for k in l["cels"]] == [True, False, True]
        assert doc(p)["onion"]
        p.select_option("[data-cel=ink]", "0")
        index(p, 1)
        draw(p, "l", [170, 465], [990, 465])
        assert selected(p)["type"] == "line"
        span(p, "draw", 1, 20, easing="soft")
        d = selected(p)
        assert d["dashArray"][0] > 800
        assert d["keys"]["dashOffset"][-1]["v"] == 0
        span(p, "erase", 21, 40, easing="sine")
        span(p, "march", 42, 62, easing="linear")
        assert len(selected(p)["keys"]["dashOffset"]) == 6
        index(p, 11)
        snapshot(p, "ink")

    def onions():
        p = page()
        sheet(p)
        p.keyboard.press("Shift+o")
        for k, val in [
            ("past", "4"),
            ("future", "3"),
            ("step", "3"),
            ("alpha", "67"),
            ("past-colour", "#00c8fc"),
            ("future-colour", "#e33752"),
        ]:
            key = f"[data-film={k}]"
            if "colour" in k:
                assert p.locator(key).evaluate(
                    "e=>e.offsetWidth>40 && getComputedStyle(e).opacity==='1' && getComputedStyle(e).pointerEvents==='auto'"
                )
            p.fill(key, val)
        p.select_option("[data-film=style]", "outline")
        p.check("[data-film=selected]")
        p.check("[data-film=trail]")
        snapshot(p, "onion")
        p.locator(".modal-foot button").last.click()
        d = doc(p)
        assert d["onion"] and d["motionTrail"]
        assert d["skin"] == {
            "before": 4,
            "after": 3,
            "step": 3,
            "alpha": 0.67,
            "past": "#00c8fc",
            "future": "#e33752",
            "selection": True,
            "mode": "outline",
        }
        p.click("[data-cel=trail]")
        assert not doc(p)["motionTrail"]
        p.click("[data-cel=onion]")
        assert not doc(p)["onion"]

    def project_roundtrip():
        p = page()
        blank(p)
        shape(p)
        sheet(p)
        p.keyboard.press("F8")
        field(p, "create", "Clockwork")
        p.click("[data-operation=place]")
        span(p, "tween", 1, 30, dx=310, dy=-75, degrees=166, easing="elastic")
        span(p, "blank", 12, 15)
        index(p, 18)
        p.click("[data-cel=trail]")
        p.click("[data-cel=onion]")
        original = p.evaluate("__svgen.scene.toJSON()")
        project = save(p, "Clockwork.svgen.json", lambda: p.keyboard.press("Control+s"))
        saved = json.loads(project.read_text())["scene"]
        assert saved == original, [k for k in saved if saved[k] != original.get(k)]
        blank(p)
        openfile(p, project)
        d = doc(p)
        assert d["motionTrail"] and d["onion"]
        assert len(d["symbols"]) == 1
        assert [e["cels"] for e in d["elements"] if "cels" in e] == [
            original["elements"][1]["cels"]
        ]
        assert d["elements"][1]["keys"] == original["elements"][1]["keys"]
        sheet(p)
        snapshot(p, "reopened")
        p.keyboard.press("Control+e")
        p.click("[data-format=svg]")
        svg = save(p, "Clockwork.svg", lambda: p.click("[data-action=export-now]"))
        root = ET.parse(svg).getroot()
        displays = [el for el in root.iter() if el.get("attributeName") == "display"]
        assert len(displays) == 1 and displays[0].get("calcMode") == "discrete"
        assert "none" in displays[0].get("values")
        assert "motionTrail" not in svg.read_text()

    def pixels():
        p = page()
        blank(p)
        openfile(p, out / "Clockwork.svgen.json")
        p.keyboard.press("Control+e")
        p.click("[data-format=png]")
        p.select_option("[data-output=preset]", "384x216")
        p.select_option("[data-output=engine]", "rust")
        p.select_option("[data-output=supersample]", "3")
        for i in (5, 13, 19):
            p.fill("[data-action=playhead]", str(i / 30))
            p.press("[data-action=playhead]", "Enter")
            target = save(
                p, f"Clockwork-{i}.png", lambda: p.click("[data-action=export-now]")
            )
            assert target.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
        assert any(req.get("supersample") == 3 for req in requests), [
            list(req) for req in requests
        ]
        p.click("[data-format=mp4]")
        movie = save(p, "Clockwork.mp4", lambda: p.click("[data-action=export-now]"))
        info = json.loads(
            subprocess.check_output(
                ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(movie)]
            )
        )["streams"][0]
        assert [info[k] for k in ["width", "height", "nb_frames"]] == [384, 216, "90"]

        def frame(i):
            return subprocess.check_output(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-i",
                    str(movie),
                    "-vf",
                    f"select=eq(n\\,{i})",
                    "-frames:v",
                    "1",
                    "-pix_fmt",
                    "rgb24",
                    "-f",
                    "rawvideo",
                    "-",
                ]
            )

        a, b, c = [frame(i) for i in (5, 13, 19)]
        assert len(a) == len(b) == len(c) == 384 * 216 * 3
        assert sum(abs(x - y) for x, y in zip(a, b)) > 40000
        assert sum(abs(x - y) for x, y in zip(c, b)) > 40000
        snapshot(p, "export")

    def touch_matrix():
        for w, h, lang, theme in [
            (320, 640, "zh", "dark"),
            (390, 844, "en", "light"),
            (768, 850, "zh", "light"),
        ]:
            p = page(w, h, lang, theme)
            if not p.locator(".xs-open:visible").count():
                p.tap("[data-panel=time]")
            p.locator(".xs-open:visible").first.tap()
            p.wait_for_selector(".xs-scroll canvas")
            p.tap("[data-cel=pose]")
            p.tap("[data-cel=next]")
            p.tap("[data-cel=blank]")
            assert selected(p)["cels"][-1]["blank"]
            p.tap("[data-cel=next]")
            p.tap("[data-cel=pose]")
            width(p)
            snapshot(p, f"{w}-sheet")
            for key in ("skin", "symbols", "span"):
                p.tap(f"[data-cel={key}]")
                width(p)
                snapshot(p, f"{w}-{key}")
                if key == "skin":
                    assert (
                        p.locator("[data-film=past-colour]").bounding_box()["width"]
                        > 40
                    )
                p.tap(
                    ".modal .modal-close"
                    if p.is_visible(".modal .modal-close")
                    else ".modal-head button"
                )
            p.close()

    for fn in (
        cell_operations,
        shape_sequence,
        beacon,
        animation,
        symbols,
        inks,
        onions,
        project_roundtrip,
        pixels,
        touch_matrix,
    ):
        if only and fn.__name__ not in only:
            continue
        name = "film · " + fn.__name__.replace("_", " ")
        errors.clear()
        requests.clear()
        dialogs.clear()
        if fn == pixels:
            with urlopen(host.rstrip("/") + "/api/info", timeout=8) as r:
                caps = json.load(r)["capabilities"]
            if not all(
                (
                    caps.get("rust"),
                    caps.get("ffmpeg"),
                    shutil.which("ffprobe"),
                    shutil.which("ffmpeg"),
                )
            ):
                results.append(("SKIP", name, "Rust/FFmpeg unavailable"))
                continue
        before = list(browser.contexts)
        start = time.monotonic()
        try:
            fn()
            assert not errors, errors
            results.append(("PASS", name, f"{time.monotonic() - start:.2f} s"))
        except (
            AssertionError,
            PlaywrightError,
            RuntimeError,
            ValueError,
            TypeError,
            LookupError,
            subprocess.SubprocessError,
            ET.ParseError,
            ArithmeticError,
            OSError,
        ) as e:
            traceback.print_exc()
            results.append(("FAIL", name, f"{type(e).__name__}: {e}"))
            for ctx in browser.contexts:
                if ctx not in before and ctx.pages:
                    p = ctx.pages[-1]
                    snapshot(p, fn.__name__ + "-failure")
        finally:
            print(results[-1], flush=True)
            for ctx in browser.contexts:
                if ctx not in before:
                    ctx.close()


if __name__ == "__main__":
    results = []
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        run_film(
            b,
            os.environ.get("SVGEN_URL", "http://127.0.0.1:8080"),
            Path(tempfile.gettempdir()) / "svgen_ui",
            results,
            os.environ.get("SVGEN_FILM_TESTS", "").split() or None,
        )
        b.close()
    raise SystemExit(any(s == "FAIL" for s, _, _ in results))
