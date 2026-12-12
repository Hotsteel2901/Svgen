"""Second workbench. Real pointer, touch, keyboard and download flows.

Run as part of test_studio_ui.py. State evaluation is strictly observational;
the browser receives input via Playwright, not calls to editor actions.
"""

from __future__ import annotations

import importlib.util
import json
import math
import subprocess
import time
import traceback
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError


def run_creative(browser, host, folder, results, only=None):
    out = Path(folder) / "creative"
    out.mkdir(exist_ok=True, parents=True)
    errors = []
    chooser_count = {}

    def page(w=1440, h=900, touch=False, language="zh", theme="dark"):
        p = browser.new_page(
            viewport={"width": w, "height": h},
            has_touch=touch,
            color_scheme=theme,
            accept_downloads=True,
        )
        # Arm Chromium's chooser interception before navigation, not in the
        # same protocol turn as Ctrl+O. Count actual dialogs; never retry a
        # missed interaction or change the timeout to make a failure pass.
        chooser_count[p] = 0

        def count_dialog(_):
            chooser_count[p] += 1

        p.on("filechooser", count_dialog)
        p.on("close", lambda _: chooser_count.pop(p, None))
        p.on("pageerror", lambda exc: errors.append(str(exc)))
        p.on(
            "console",
            lambda msg: errors.append(msg.text) if msg.type == "error" else None,
        )
        p.set_default_timeout(5600)
        p.add_init_script(
            "localStorage.setItem('svgen.lang','"
            + language
            + "');localStorage.setItem('svgen.theme','"
            + theme
            + "')"
        )
        p.goto(host)
        p.wait_for_function("()=>!!window.__svgen?.layout")
        p.evaluate("document.fonts.ready")
        p.wait_for_timeout(150)
        return p

    def current(p):
        return p.evaluate("__svgen.doc")

    def primary(p):
        return p.evaluate("__svgen.scene.primary()")

    def depth(p):
        return p.evaluate("__svgen.history.depth")

    def snap(p, name):
        p.wait_for_timeout(205)
        p.screenshot(path=str(out / (name + ".png")), animations="disabled")

    def screen(p, x, y):
        return p.evaluate(
            """([x,y])=>{const st=__svgen.stage,r=st.canvas.getBoundingClientRect(),v=st.view;
         return [r.x+v.panX+x*v.zoom,r.y+v.panY+y*v.zoom]}""",
            [x, y],
        )

    def drag(p, source, target, steps=12, cancel=False):
        p.mouse.move(*source)
        p.mouse.down()
        p.mouse.move(*target, steps=steps)
        if cancel:
            p.keyboard.press("Escape")
        p.mouse.up()
        p.wait_for_timeout(80)

    def centre(p, sel):
        elem = p.locator(sel)
        elem.scroll_into_view_if_needed()
        b = elem.bounding_box()
        return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2

    def press(p, cmd):
        p.keyboard.press(cmd)

    def act(p, cmd):
        p.click('[data-action="' + cmd + '"]')

    def opt(k):
        return '[data-option="' + k + '"]'

    def option(p, k, val):
        p.fill(opt(k), str(val))

    def param(p, key, val):
        field = p.locator('[data-param="' + key + '"]')
        field.fill(str(val))
        field.press("Enter")
        p.wait_for_timeout(60)

    def save(p, action, filename):
        with p.expect_download(timeout=40000) as req:
            action()
        path = out / filename
        req.value.save_as(path)
        assert path.stat().st_size > 40
        return path

    def blank(p):
        act(p, "file.new")
        if current(p)["elements"]:
            p.locator(".modal-foot button").last.click()
        p.wait_for_function("!__svgen.doc.elements.length")

    def choose(p, path):
        before = chooser_count[p]
        with p.expect_file_chooser() as choose:
            press(p, "Control+o")
        choose.value.set_files(str(path))
        assert chooser_count[p] == before + 1

    def shape(p, kind):
        press(p, "Shift+s")
        p.click('[data-figure="' + kind + '"]')
        assert primary(p)["figure"]["kind"] == kind

    def design(p):
        p.click("[data-workspace=design]")
        p.wait_for_timeout(200)

    def drop(p, kind, x, y, cancel=False):
        start = centre(p, '[data-source="' + kind + '"]')
        drag(p, start, screen(p, x, y), cancel=cancel)
        if not cancel:
            e = primary(p)
            assert e["figure"]["kind"] == kind

    def close(p):
        press(p, "Escape")
        assert not p.locator(".modal").count()

    def assert_width(p):
        bad = p.evaluate("""()=>{
          const wrong=[...document.querySelectorAll('.top,.dock-tabs,.dock-tab,.modal,.modal-body,.kit-tabs,.kit-browser,.kit-settings,.bench-items,.studio-form,.studio-row,.compact-nav,.figure-props,.kit-pairs,.dock-body')]
           .filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+1).map(e=>[e.className,e.clientWidth,e.scrollWidth]);
          if(document.documentElement.scrollWidth>innerWidth)wrong.push("page");
          for(const d of document.querySelectorAll('.modal')){const b=d.getBoundingClientRect();
             if(b.left<0||b.right>innerWidth+1||b.top<0||b.bottom>innerHeight+1)wrong.push(b)}
          return wrong
        }""")
        assert not bad, bad

    def bench():
        p = page()
        design(p)
        assert_width(p)
        snap(p, "workbench-design")
        initial = len(current(p)["elements"])
        drop(p, "gear", 350, 230, True)
        assert (
            len(current(p)["elements"]) == initial
            and not p.locator(".lifted-asset").count()
        )
        drop(p, "gear", 350, 230)
        before = primary(p)
        assert abs(before["x"] - 350) < 0.02 and abs(before["y"] - 230) < 0.02
        sx, sy = screen(p, before["x"] + before["w"] / 2, before["y"] + before["h"] / 2)
        drag(p, (sx, sy), (sx + 85, sy + 85), 18)
        bigger = primary(p)
        assert bigger["w"] > before["w"] + 95
        assert math.isclose(
            bigger["figure"]["width"] / before["figure"]["width"],
            bigger["w"] / before["w"],
            rel_tol=1e-4,
        )
        param(p, "count", 18)
        assert abs(primary(p)["w"] - bigger["w"]) < 2
        assert primary(p)["figure"]["params"]["count"] == 18
        act(p, "tray-colors")
        p.locator(".bench-palette").nth(2).click()
        assert primary(p)["gradient"]["type"] == "linear"
        act(p, "view.zoomFit")
        press(p, "Control+=")
        p.wait_for_timeout(150)
        view = p.evaluate("__svgen.stage.view")
        drag(p, centre(p, ".design-map"), (88, 125))
        assert abs(p.evaluate("__svgen.stage.view.panX") - view["panX"]) > 40
        assert p.locator(".design-map i").bounding_box()["width"] > 5
        act(p, "close-bench")
        assert not p.locator(".design-bench").is_visible()
        design(p)
        act(p, "tray-templates")
        p.click("[data-action=theme]")
        p.click("[data-action=lang]")
        p.wait_for_timeout(230)
        assert_width(p)
        assert p.locator(".bench-head").inner_text().startswith("Navigator")
        assert (
            "Drag" in p.locator(".tool-hint").inner_text()
            or "Shift" in p.locator(".tool-hint").inner_text()
        )
        snap(p, "workbench-design-en-light")
        # Both searches are visible in Design. Ctrl+F must address layers.
        press(p, "Control+f")
        assert p.locator(".layer-search input[type=search]").evaluate(
            "e=>e===document.activeElement"
        )
        assert p.locator(".design-bench input[type=search]").is_visible()
        press(p, "Escape")
        p.click("[data-workspace=animate]")
        assert (
            p.locator("#timeline").is_visible()
            and not p.locator(".design-bench").is_visible()
        )
        p.click("[data-workspace=focus]")
        assert (
            not p.locator("#timeline").is_visible()
            and not p.locator("#rail").is_visible()
        )
        press(p, "Escape")
        assert p.locator("#timeline").is_visible()
        print(
            "bench: x,y before",
            before["x"],
            before["y"],
            "w",
            before["w"],
            "scaled",
            bigger["w"],
            "recipe",
            bigger["figure"]["width"],
        )

    def shapes():
        p = page()
        blank(p)
        act(p, "open-library")
        snap(p, "library")
        kinds = p.locator("[data-figure]").evaluate_all(
            "ns=>ns.map(n=>n.dataset.figure)"
        )
        assert len(set(kinds)) == 40
        for i, kind in enumerate(kinds):
            if i:
                act(p, "open-library")
            p.click('[data-figure="' + kind + '"]')
            e = primary(p)
            assert e["figure"]["kind"] == kind and e["contours"]
            assert p.locator("[data-param]").count() == len(e["figure"]["params"])
        assert len(current(p)["elements"]) == 40 and depth(p) == 40
        p.click("[data-action=reset-figure]")
        press(p, "Control+e")
        p.click("[data-format=svg]")
        p.select_option("[data-output=svg]", "still")
        svg = save(p, lambda: act(p, "export-now"), "all-figures.svg")
        root = ET.parse(svg).getroot()
        assert sum("data-svgen-figure" in el.attrib for el in root.iter()) == 40
        blank(p)
        choose(p, svg)
        p.wait_for_function("__svgen.doc.elements.length===40")
        assert [
            el.get("figure", {}).get("kind") for el in current(p)["elements"]
        ] == kinds
        print("editable through SVG", len(kinds))

    def templates():
        p = page()
        press(p, "Shift+t")
        snap(p, "templates")
        kinds = p.locator("[data-template]").evaluate_all(
            "ns=>ns.map(n=>n.dataset.template)"
        )
        assert kinds == ["beacon", "tide", "pulse", "tickets", "luma", "marks", "loader", "eclipse"]
        ids = set()
        initial = current(p)
        for i, kind in enumerate(kinds):
            if i:
                press(p, "Shift+t")
            p.click('[data-template="' + kind + '"]')
            if not i:
                p.locator(".modal-foot button").first.click()
                assert current(p) == initial
                press(p, "Shift+t")
                p.click('[data-template="' + kind + '"]')
            p.locator(".modal-foot button").last.click()
            p.wait_for_timeout(150)
            d = current(p)
            assert len(d["elements"]) >= 3 and depth(p) == 0
            assert any(o["keys"] for o in d["elements"])
            ids.add(p.evaluate("__svgen.drafts.id"))
            if kind in ("pulse", "tide", "tickets"):
                snap(p, "template-" + kind)
        assert len(ids) == len(kinds)

    def commands():
        p = page()
        blank(p)
        press(p, "Control+k")
        query = p.locator(".action-palette input")
        assert query.evaluate("e=>e===document.activeElement")
        query.fill("geAr")
        assert p.locator(".action-result").count() == 1
        query.dispatch_event(
            "keydown", {"key": "Enter", "isComposing": True, "keyCode": 229}
        )
        assert query.is_visible() and not current(p)["elements"]
        query.press("Enter")
        assert primary(p)["figure"]["kind"] == "gear"
        press(p, "Control+k")
        query.fill("齿轮")
        assert p.locator(".action-result").count() >= 2
        query.press("ArrowDown")
        snap(p, "commands")
        query.press("Enter")
        assert len(current(p)["elements"]) == 1
        assert (
            p.locator(".dock-tab[data-tab=layers]").get_attribute("aria-selected")
            == "true"
        )
        press(p, "Control+k")
        query.fill("no such feature zzz")
        query.press("Enter")
        assert (
            query.is_visible() and query.get_attribute("aria-activedescendant") is None
        )
        close(p)
        p.click("[data-action=lang]")
        press(p, "Control+k")
        query.fill("团花")
        query.press("Enter")
        assert primary(p)["figure"]["kind"] == "bloom"
        press(p, "Control+k")
        query.fill("Shift+H")
        query.press("Enter")
        assert p.locator(".version-browser").is_visible()
        close(p)

    def history():
        p = page()
        blank(p)
        shape(p, "gear")
        param(p, "count", 16)
        shape(p, "sun")
        assert depth(p) == 3
        press(p, "Shift+h")
        p.click("[data-step='1']")
        assert len(current(p)["elements"]) == 2
        close(p)
        assert depth(p) == 3
        act(p, "studio.history")
        p.click("[data-step='1']")
        snap(p, "history")
        act(p, "restore-step")
        assert depth(p) == 1 and primary(p)["figure"]["params"]["count"] == 12
        press(p, "Control+y")
        assert depth(p) == 2 and primary(p)["figure"]["params"]["count"] == 16
        press(p, "Shift+h")
        act(p, "next-step")
        act(p, "restore-step")
        assert depth(p) == 3 and primary(p)["figure"]["kind"] == "sun"

    def palette():
        p = page()
        blank(p)
        shape(p, "ring")
        press(p, "Shift+c")
        assert p.locator(".kit-palette").count() == 16
        p.select_option(opt("mode"), "radial")
        act(p, "palette-flip")
        snap(p, "palette")
        act(p, "palette-2")
        gradient = primary(p)["gradient"]
        assert (
            gradient["type"] == "radial" and gradient["stops"][0]["color"] == "#ff89e4"
        )
        press(p, "Control+Alt+c")
        shape(p, "tag")
        press(p, "Control+Alt+v")
        assert primary(p)["gradient"] == gradient
        before = depth(p)
        press(p, "Shift+i")
        p.click('[data-ink="#ff89e4"]')
        p.check(opt("only"))
        option(p, "hex", "#345")
        assert p.is_disabled("[data-action=replace-ink]")
        option(p, "hex", "#123acf")
        p.check(opt("compare"))
        snap(p, "ink-original")
        p.uncheck(opt("compare"))
        snap(p, "ink-change")
        act(p, "replace-ink")
        assert current(p)["elements"][0]["gradient"] == gradient
        assert primary(p)["gradient"]["stops"][0]["color"] == "#123acf"
        assert depth(p) == before + 1
        press(p, "Control+z")
        assert primary(p)["gradient"] == gradient
        press(p, "x")
        assert primary(p)["strokeGradient"] == gradient and not primary(p)["gradient"]
        press(p, "Control+z")
        press(p, "Control+a")
        press(p, "Shift+c")
        p.select_option(opt("mode"), "sequence")
        act(p, "palette-3")
        assert [e["fill"] for e in current(p)["elements"]] == ["#fff2a7", "#ff7e45"]

    def motion():
        p = page()
        blank(p)
        shape(p, "spiral")
        guide = primary(p)["id"]
        shape(p, "spark")
        press(p, "Shift+m")
        motions = p.locator("[data-motion]").evaluate_all(
            "ns=>ns.map(n=>n.dataset.motion)"
        )
        assert len(motions) == 15
        for i, kind in enumerate(motions):
            if i:
                press(p, "Shift+m")
            p.click('[data-motion="' + kind + '"]')
            if kind == "trace":
                assert p.input_value(opt("guide")) == guide
                p.locator(opt("sample")).press("ArrowRight")
                snap(p, "follow-path")
            assert p.is_enabled("[data-action=motion-apply]"), (
                kind,
                p.inner_text(".studio-note"),
            )
            act(p, "motion-apply")
            assert not p.locator(".scrim").count()
            assert primary(p)["keys"] and depth(p) == 3
            if kind == "trace":
                assert len(primary(p)["keys"]["x"]) >= 65
                src = current(p)["elements"][0]
                for axis in ["x", "y"]:
                    for end in [0, -1]:
                        expected = src[axis] + src["contours"][0]["nodes"][end][axis]
                        assert abs(primary(p)["keys"][axis][end]["v"] - expected) < 1e-4
                    values = [k["v"] for k in primary(p)["keys"][axis]]
                    assert max(values) - min(values) > 100
            press(p, "Control+z")
            assert not primary(p)["keys"] and depth(p) == 2
        press(p, "Shift+m")
        p.click("[data-motion=rise]")
        option(p, "duration", 8)
        assert not p.is_enabled("[data-action=motion-apply]")
        option(p, "duration", 1)
        act(p, "motion-apply")
        first = primary(p)["keys"]
        press(p, "Shift+m")
        assert p.locator(opt("replace")).is_visible() and p.is_disabled(
            "[data-action=motion-apply]"
        )
        p.check(opt("replace"))
        act(p, "motion-apply")
        assert primary(p)["keys"] == first
        press(p, "Shift+m")
        p.click(".studio-retime summary")
        option(p, "speed", 2)
        act(p, "retrograde")
        rev = primary(p)["keys"]["opacity"]
        assert rev[-1]["t"] == 0.5 and rev[-1]["v"] == 0 and rev[0]["v"] == 1
        print("motion presets", motions)

    def arrays_and_shelf():
        p = page()
        blank(p)
        shape(p, "ring")
        shape(p, "spark")
        press(p, "Control+a")
        press(p, "Control+g")
        before = depth(p)
        for mode, n in [("grid", 12), ("radial", 16), ("step", 16)]:
            press(p, "Shift+d")
            p.select_option(opt("mode"), mode)
            if mode == "radial":
                option(p, "radius", 95)
                option(p, "count", 129)
                assert p.is_disabled("[data-action=array-apply]")
                option(p, "count", 8)
                snap(p, "repeat-radial")
            act(p, "array-apply")
            d = current(p)
            assert (
                len(d["elements"]) == n
                and len({e["group"] for e in d["elements"]}) == n // 2
            )
            assert depth(p) == before + 1
            press(p, "Control+z")
            assert len(current(p)["elements"]) == 2
        press(p, "Shift+m")
        p.click("[data-motion=turn]")
        option(p, "delay", 0.25)
        act(p, "motion-apply")
        assert current(p)["elements"][1]["keys"]["rotation"][0]["t"] == 0.25
        press(p, "Shift+u")
        p.click(".kit-settings [data-action=save-part]")
        p.fill(".modal input", "Orbit pin")
        p.locator(".modal-foot button").last.click()
        p.wait_for_timeout(900)
        p.reload()
        p.wait_for_function("window.__svgen?.doc.elements.length===2")
        press(p, "Shift+u")
        assert "Orbit pin" in p.inner_text(".kit-grid")
        snap(p, "shelf")
        act(p, "insert-part")
        d = current(p)
        assert (
            len(d["elements"]) == 4
            and d["elements"][0]["group"] != d["elements"][2]["group"]
        )
        assert d["elements"][1]["keys"] == d["elements"][3]["keys"]
        press(p, "Shift+u")
        act(p, "delete-part")
        p.locator(".modal-foot button").last.click()
        p.wait_for_selector(".kit-none")
        close(p)
        assert len(current(p)["elements"]) == 4

    def guides_and_cues():
        p = page()
        blank(p)
        shape(p, "soft-poly")
        x, y = screen(p, 287, 250)
        drag(p, centre(p, ".ruler-x"), (x, y))
        guides = current(p)["guideLines"]
        assert len(guides) == 1 and guides[0]["axis"] == "x"
        assert abs(guides[0]["at"] - 287) < 0.02
        drag(p, centre(p, ".ruler-y"), (x, y), cancel=True)
        assert len(current(p)["guideLines"]) == 1
        press(p, "Shift+r")
        act(p, "guide-thirds")
        act(p, "guide-margin")
        act(p, "guide-center")
        assert len(current(p)["guideLines"]) == 11
        option(p, "line-0", 311.125)
        act(p, "line-edit-0")
        act(p, "line-delete-3")
        assert len(current(p)["guideLines"]) == 10
        snap(p, "guides")
        close(p)
        old = primary(p)
        drag(p, screen(p, old["x"], old["y"]), screen(p, 313, old["y"]))
        assert abs(primary(p)["x"] - 311.125) < 0.01, (old["x"], primary(p)["x"])
        act(p, "markers")
        option(p, "marker-name", "Cut / 开始")
        option(p, "at", 1.25)
        act(p, "cue-save")
        option(p, "marker-name", "Tick")
        act(p, "cue-save")
        assert current(p)["markers"] == [{"at": 1.25, "name": "Tick"}]
        snap(p, "time-cues")
        act(p, "cue-jump-0")
        assert current(p)["time"] == 1.25
        press(p, "m")
        act(p, "cue-delete-0")
        close(p)
        assert not current(p)["markers"]
        press(p, "Control+z")
        assert current(p)["markers"][0]["name"] == "Tick"
        p.wait_for_timeout(850)
        p.reload()
        p.wait_for_function("window.__svgen?.doc.markers.length===1")
        assert len(current(p)["guideLines"]) == 10
        snap(p, "guides-on-board")

    def figure_to_path():
        p = page()
        blank(p)
        shape(p, "gear")
        slider = p.locator("[data-slider=count]")
        box = slider.bounding_box()
        left = box["x"] + box["width"] * 0.35
        y = box["y"] + box["height"] * 0.5
        drag(p, (left, y), (left + 42, y))
        assert depth(p) == 2 and primary(p)["figure"]["params"]["count"] > 12
        press(p, "Control+z")
        assert primary(p)["figure"]["params"]["count"] == 12
        act(p, "nodes")
        assert primary(p)["figure"]["kind"] == "gear"
        field = p.locator("input[data-prop=node-x]")
        field.fill("42.5")
        field.press("Enter")
        assert not primary(p).get("figure")
        assert primary(p)["contours"][0]["nodes"][0]["x"] == 42.5
        snap(p, "detached")
        press(p, "Escape")
        press(p, "Control+z")
        assert primary(p)["figure"]["kind"] == "gear"
        assert p.locator("[data-param=bore]").is_visible()
        for action in [
            "board-left",
            "board-right",
            "board-top",
            "board-bottom",
            "board-middle",
            "board-vertical",
            "board-center",
        ]:
            act(p, action)
            e = primary(p)
            c = current(p)["canvas"]
            if action == "board-left":
                assert abs(e["x"] - e["w"] / 2) < 0.01
            elif action == "board-bottom":
                assert abs(e["y"] + e["h"] / 2 - c["height"]) < 0.01
            elif action == "board-center":
                assert (
                    abs(e["x"] - c["width"] / 2) < 0.01
                    and abs(e["y"] - c["height"] / 2) < 0.01
                )

    def atlas():
        p = page()
        snap(p, "animate-home")
        original = current(p)
        press(p, "Shift+e")
        option(p, "edge", 2048)
        assert p.is_disabled("[data-action=atlas-png]")
        option(p, "edge", 256)
        p.wait_for_selector(".atlas-map[data-ready=true]")
        snap(p, "atlas-preview")
        manifest = save(p, lambda: act(p, "atlas-json"), "eclipse-atlas.json")
        data = json.loads(manifest.read_text())
        assert (
            data["width"] == 1030
            and data["height"] == 436
            and len(data["frames"]) == 12
        )
        assert data["frames"][-1]["time"] == 2.75
        save(p, lambda: act(p, "atlas-png"), "eclipse-atlas.png")
        assert current(p) == original
        p.check(opt("reverse"))
        p.wait_for_selector(".atlas-map[data-ready=true]")
        box = p.locator(".atlas-map").bounding_box()
        p.mouse.click(box["x"] + box["width"] * 0.08, box["y"] + box["height"] * 0.1)
        assert current(p)["time"] == 2.75
        press(p, "Control+e")
        act(p, "open-atlas")
        assert p.is_disabled(opt("selection"))
        close(p)
        shape(p, "ring")
        press(p, "Shift+e")
        p.check(opt("selection"))
        assert p.is_disabled(opt("clear"))
        option(p, "samples", 4)
        option(p, "columns", 2)
        option(p, "gap", 0)
        p.wait_for_selector(".atlas-map[data-ready=true]")
        save(p, lambda: act(p, "atlas-png"), "ring-atlas.png")
        close(p)
        assert primary(p)["figure"]["kind"] == "ring"

    def atlas_cancel():
        p = page()
        press(p, "Shift+e")
        option(p, "samples", 100)
        option(p, "columns", 10)
        option(p, "edge", 360)
        p.wait_for_selector(".atlas-map[data-ready=true]")
        downloads = []
        p.on("download", lambda d: downloads.append(d.suggested_filename))
        act(p, "atlas-png")
        act(p, "atlas-cancel")
        p.wait_for_timeout(650)
        assert not downloads, downloads
        assert p.is_enabled("[data-action=atlas-png]")
        option(p, "samples", 2)
        option(p, "columns", 2)
        save(p, lambda: act(p, "atlas-png"), "retry.png")
        assert len(downloads) == 1
        close(p)

    def atlas_pixels():
        from PIL import Image, ImageChops, ImageStat

        p = page()
        p.click(".dock-tab[data-tab=export]")
        with Image.open(out / "eclipse-atlas.png") as img:
            im = img.convert("RGBA")
            assert im.size == (1030, 436) and im.getpixel((257, 20))[3] == 0
            first = im.crop((0, 0, 256, 144))
            middle = im.crop((516, 146, 772, 290))
            diff = ImageStat.Stat(ImageChops.difference(first, middle)).mean
            assert sum(diff) > 12, diff
            ref = save(p, lambda: act(p, "frame-png"), "reference-local.png")
            reference = Image.open(ref).convert("RGBA").resize((256, 144))
            errors = ImageStat.Stat(ImageChops.difference(first, reference)).mean
            assert sum(errors) / 4 < 4, errors
            print("Atlas: MAE per channel", errors, "motion delta", diff)
        with Image.open(out / "ring-atlas.png") as img:
            assert img.size == (512, 288)
            # Outer radius = 0.30 × 720 × 0.2 / 2 = 21.6 px; inner radius 14.69.
            for cx, cy in [(128, 72), (384, 72), (128, 216), (384, 216)]:
                assert (
                    img.getpixel((cx, cy))[3] == 0
                    and img.getpixel((cx + 32, cy))[3] == 0
                )
                for delta in [16, 18, 20]:
                    assert img.getpixel((cx + delta, cy)) == (203, 255, 77, 255)
            assert img.getpixel((5, 5))[3] == 0

    def touch_matrix():
        for w, h, language, theme in [
            (320, 640, "zh", "dark"),
            (320, 640, "en", "light"),
            (390, 844, "zh", "dark"),
            (390, 844, "en", "light"),
            (844, 390, "zh", "dark"),
            (768, 1024, "en", "light"),
        ]:
            print("touch surface", w, h, language, theme)
            p = page(w, h, True, language, theme)
            prefix = f"touch-{w}-{language}-{theme}"
            assert_width(p)
            snap(p, prefix + "-home")
            p.tap("[data-action=open-library]")
            p.wait_for_timeout(180)
            assert_width(p)
            snap(p, prefix + "-library")
            p.tap("[data-kit=tools]")
            assert p.locator(".kit-implement").count() == 13
            p.tap("[data-action=switch-star]")
            assert p.evaluate("__svgen.tools.tool") == "star"
            p.tap("[data-action=open-library]")
            p.tap("[data-figure=gear]")
            p.wait_for_timeout(150)
            assert_width(p)
            assert primary(p)["figure"]["kind"] == "gear"
            p.tap("[data-param=count]")
            param(p, "count", 16)
            assert primary(p)["figure"]["params"]["count"] == 16
            snap(p, prefix + "-gear")
            p.tap("[data-action=kit-colors]")
            p.wait_for_timeout(180)
            assert_width(p)
            p.tap("[data-action=palette-1]")
            assert primary(p)["gradient"]["type"] == "linear"
            p.tap("[data-action=kit-motion]")
            p.wait_for_timeout(195)
            assert_width(p)
            p.tap("[data-motion=turn]")
            if language == "en":
                assert "1 layer · " in " ".join(
                    p.locator(".modal .studio-note").last.inner_text().split()
                )
            snap(p, prefix + "-motion")
            p.tap("[data-action=motion-apply]")
            assert primary(p)["keys"]["rotation"][-1]["v"] == 360
            p.tap("[data-panel=play]")
            p.wait_for_timeout(220)
            assert p.evaluate("__svgen.playing")
            p.tap("[data-panel=play]")
            assert current(p)["time"] > 0
            p.tap("[data-panel=export]")
            p.tap("[data-action=open-atlas]")
            p.wait_for_selector(".atlas-map[data-ready=true]")
            assert_width(p)
            snap(p, prefix + "-atlas")
            p.tap("[data-action=atlas-close]")
            if w == 390:
                save(
                    p,
                    lambda p=p: p.tap("[data-action=frame-png]"),
                    prefix + "-export.png",
                )
            p.context.close()

    def desk_matrix():
        for w, h in [(1024, 540), (1280, 720), (1440, 900)]:
            for language, theme in [("zh", "dark"), ("en", "light")]:
                p = page(w, h, False, language, theme)
                print("desk", w, h, language, theme)
                assert_width(p)
                design(p)
                assert_width(p)
                p.fill(".design-bench input[type=search]", "gear")
                assert p.locator(".bench-items [data-source]").count() == 1
                p.click(".bench-items [data-source=gear]")
                assert_width(p)
                p.click("[data-action=tray-colors]")
                p.locator(".bench-palette").first.click()
                assert primary(p)["gradient"]["type"] == "linear"
                snap(p, f"desk-{w}-{language}-{theme}")
                p.click('[data-action="studio.palette"]')
                p.wait_for_timeout(200)
                assert_width(p)
                close(p)
                p.click("[data-workspace=animate]")
                act(p, "kit-motion")
                p.wait_for_timeout(180)
                assert_width(p)
                close(p)
                p.context.close()

    def journey():
        # Compose a kinetic solar mark from new parametric artwork.
        p = page()
        blank(p)
        p.fill(".doc-name input", "Solstice")
        p.press(".doc-name input", "Enter")
        press(p, "Shift+c")
        p.click('[data-color="#0d1127"]')
        press(p, "Shift+b")
        assert current(p)["canvas"]["background"] == "#0d1127"

        def set_prop(prop, v):
            n = p.locator('.field[data-prop="' + prop + '"] input').first
            n.fill(str(v))
            n.press("Enter")
            assert abs(primary(p)[prop] - v) < 0.01, (prop, v, primary(p)[prop])

        def item(name, scale, colour, params=None, xy=None, rotation=None):
            shape(p, name)
            for k, v in (params or {}).items():
                param(p, k, v)
            for prop in ["scaleX", "scaleY"]:
                set_prop(prop, scale)
            if xy:
                set_prop("x", xy[0])
                set_prop("y", xy[1])
            if rotation:
                set_prop("rotation", rotation)
            press(p, "Shift+c")
            if isinstance(colour, str):
                p.locator('[data-color="' + colour + '"]').first.click()
            else:
                act(p, "palette-" + str(colour))

        def animate(id, distance=None):
            press(p, "Shift+m")
            p.click("[data-motion=" + id + "]")
            option(p, "duration", 3)
            if distance is not None:
                option(p, "distance", distance)
            act(p, "motion-apply")

        item("dial", 2.45, 1, {"count": 48, "inner": 94, "gap": 83})
        animate("turn")
        item("ring", 2.09, 2, {"inner": 97 - 2})
        item("crescent", 1.65, 6, {"phase": 13}, (613, 360), -10)
        item("spark", 0.78, 4, {"count": 4, "inner": 18}, (715, 360))
        animate("pulse")
        item("spark", 0.2, "#fffbd5", {"count": 4}, (785, 275))
        item("sun", 0.38, 3, {"count": 9, "core": 66}, (865, 360))
        animate("orbit", 225)
        press(p, "Control+z")
        assert not primary(p)["keys"]
        press(p, "Control+y")
        assert len(primary(p)["keys"]["x"]) >= 120
        for ext in ["svg", "png"]:
            save(p, lambda ext=ext: act(p, "part-" + ext), "solstice-part." + ext)
        assert (
            len(
                [
                    e
                    for e in ET.parse(out / "solstice-part.svg").getroot().iter()
                    if "data-svgen-figure" in e.attrib
                ]
            )
            == 1
        )
        press(p, "m")
        option(p, "marker-name", "Nadir")
        option(p, "at", 1.5)
        act(p, "cue-save")
        close(p)
        press(p, "Shift+r")
        act(p, "guide-center")
        close(p)
        press(p, "Control+a")
        press(p, "Control+g")
        assert len({e["group"] for e in current(p)["elements"]}) == 1
        press(p, "Escape")
        project = save(p, lambda: press(p, "Control+s"), "Solstice.svgen.json")
        original = json.loads(project.read_text())["scene"]
        assert [e["figure"]["kind"] for e in original["elements"]] == [
            "dial",
            "ring",
            "crescent",
            "spark",
            "spark",
            "sun",
        ]
        assert len(original["guideLines"]) == 2
        print("authoring history", depth(p), "file", project.stat().st_size)
        p.reload()
        p.wait_for_function("window.__svgen?.doc.elements.length===6")
        assert [e["figure"] for e in current(p)["elements"]] == [
            e["figure"] for e in original["elements"]
        ]
        reloaded = current(p)
        blank(p)
        choose(p, project)
        p.wait_for_function("__svgen.doc.elements.length===6")
        assert current(p) == reloaded
        snap(p, "solstice-reopened")
        press(p, "Control+e")
        p.click("[data-format=svg]")
        svg = save(p, lambda: act(p, "export-now"), "Solstice.svg")
        root = ET.parse(svg).getroot()
        assert (
            len([el for el in root.iter() if el.tag.endswith("animateTransform")]) >= 3
        )
        assert "Nadir" not in svg.read_text()
        assert len([el for el in root.iter() if "data-svgen-figure" in el.attrib]) == 6
        save(p, lambda: act(p, "frame-png"), "Solstice.png")
        press(p, "Shift+e")
        p.wait_for_selector(".atlas-map[data-ready=true]")
        snap(p, "solstice-atlas")
        close(p)
        assert current(p) == reloaded

    def media_pixels():
        if not (out / "Solstice.svgen.json").is_file():
            journey()
        import io

        from PIL import Image, ImageChops, ImageStat

        p = page()
        blank(p)
        choose(p, out / "Solstice.svgen.json")
        p.wait_for_function("__svgen.doc.elements.length===6")
        press(p, "Control+e")
        p.select_option("[data-output=preset]", "384x216")
        p.select_option("[data-output=engine]", "rust")
        refs = {}
        for i in [0, 45, 89]:
            p.fill("[data-action=playhead]", str(i / 30))
            p.press("[data-action=playhead]", "Enter")
            path = save(p, lambda: act(p, "frame-png"), f"solstice-ref-{i}.png")
            refs[i] = Image.open(path).convert("RGB")
            assert refs[i].size == (384, 216)
        stats = {}
        for fmt in ("mp4", "webm"):
            p.click("[data-format=" + fmt + "]")
            output = save(p, lambda: act(p, "export-now"), "Solstice." + fmt)
            report = json.loads(
                subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-count_frames",
                        "-show_entries",
                        "stream=width,height,codec_name,nb_read_frames,avg_frame_rate:format=duration",
                        "-of",
                        "json",
                        str(output),
                    ]
                )
            )
            stream = report["streams"][0]
            assert [
                stream["width"],
                stream["height"],
                int(stream["nb_read_frames"]),
            ] == [384, 216, 90]
            assert (
                stream["avg_frame_rate"] == "30/1"
                and abs(float(report["format"]["duration"]) - 3) < 0.04
            )
            compare = {}
            for i, ref in refs.items():
                png = subprocess.check_output(
                    [
                        "ffmpeg",
                        "-loglevel",
                        "error",
                        "-i",
                        str(output),
                        "-vf",
                        "select=eq(n\\," + str(i) + ")",
                        "-vframes",
                        "1",
                        "-f",
                        "image2pipe",
                        "-vcodec",
                        "png",
                        "pipe:1",
                    ]
                )
                actual = Image.open(io.BytesIO(png)).convert("RGB")
                actual.save(out / f"solstice-{fmt}-{i}.png")
                diff = ImageStat.Stat(ImageChops.difference(actual, ref)).mean
                average = sum(diff) / 3
                assert average < 6, (fmt, i, diff)

                # Every coloured region, not just the near-black background.
                def bright(im):
                    return im.convert("L").point(lambda v: 255 if v >= 92 else 0)

                a, b = bright(actual), bright(ref)
                union = ImageChops.lighter(a, b).histogram()[255]
                both = ImageChops.darker(a, b).histogram()[255]
                assert union > 1500 and both / union > 0.86, (
                    fmt,
                    i,
                    union,
                    both / union,
                )
                compare[i] = {"mean_absolute_error": average, "mask_iou": both / union}
            stats[fmt] = {"ffprobe": report, "frames": compare}
            print(fmt, compare)
        (out / "solstice-verification.json").write_text(json.dumps(stats, indent=2))

    def paths_and_symmetry():
        p = page()
        blank(p)
        shape(p, "heart")
        act(p, "board-left")
        shape(p, "gear")
        press(p, "Control+a")
        assert len(current(p)["selection"]) == 2
        before = p.evaluate("__svgen.scene.snapshot()")
        act(p, "mirror-x")
        after = current(p)["elements"]
        assert after[0]["x"] > after[1]["x"] and all(e["scaleX"] == -1 for e in after)
        act(p, "mirror-y")
        assert all(e["scaleY"] == -1 for e in current(p)["elements"])
        press(p, "Control+z")
        press(p, "Control+z")
        assert p.evaluate("__svgen.scene.snapshot()") == before
        # Overlap two primitives. Editability, preview cancellation, actual
        # fill-rule on export, separation and recovery of both recipes.
        press(p, "Control+z")
        press(p, "Control+z")
        shape(p, "gear")
        press(p, "Control+a")
        before = p.evaluate("__svgen.scene.snapshot()")
        act(p, "combine-paths")
        snap(p, "compound-preview")
        close(p)
        assert p.evaluate("__svgen.scene.snapshot()") == before
        press(p, "Control+k")
        field = p.locator(".action-palette input")
        field.fill("Combine paths")
        field.press("Enter")
        p.locator(".modal-foot button").last.click()
        el = primary(p)
        assert (
            not el.get("figure")
            and len(el["contours"]) == 3
            and el["fillRule"] == "evenodd"
        )
        svg = save(p, lambda: act(p, "part-svg"), "compound.svg")
        objs = [
            item
            for item in ET.parse(svg).getroot().iter()
            if item.attrib.get("fill-rule") == "evenodd"
        ]
        assert len(objs) == 1 and objs[0].attrib["d"].count("M") == 3
        snap(p, "compound-result")
        act(p, "separate-paths")
        p.locator(".modal-foot button").last.click()
        assert len(current(p)["elements"]) == 3 and all(
            len(e["contours"]) == 1 for e in current(p)["elements"]
        )
        press(p, "Control+z")
        press(p, "Control+z")
        assert p.evaluate("__svgen.scene.snapshot()") == before
        choose(p, svg)
        p.locator(".modal-foot button").last.click()
        p.wait_for_function("__svgen.doc.elements.length===1")
        assert current(p)["elements"][0]["fillRule"] == "evenodd"

    def many_inks():
        p = page(390, 844, True, "en", "light")
        blank(p)
        svg = out / "many-colours.svg"
        svg.write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="250">'
            + "".join(
                f'<rect x="{i % 25 * 20}" y="{i // 25 * 20}" width="20" height="20" fill="#A5{i:04x}"/>'
                for i in range(250)
            )
            + "</svg>"
        )
        choose(p, svg)
        p.wait_for_function("__svgen.doc.elements.length===250")
        press(p, "Shift+i")
        assert p.locator("[data-ink]").count() == 96
        assert p.is_disabled("[data-action=previous-inks]")
        for _ in range(2):
            act(p, "next-inks")
        assert p.locator("[data-ink]").count() == 58 and p.is_disabled(
            "[data-action=next-inks]"
        )
        act(p, "previous-inks")
        option(p, "filter-inks", "A500EE")
        assert p.locator("[data-ink]").count() == 1
        p.press(opt("filter-inks"), "Enter")
        option(p, "hex", "#038acd")
        assert_width(p)
        snap(p, "ink-page")
        act(p, "replace-ink")
        assert [e["fill"] for e in current(p)["elements"]].count("#038acd") == 1
        press(p, "Control+z")
        assert current(p)["elements"][238]["fill"].lower() == "#a500ee"

    def number_slots():
        p = page()
        blank(p)
        act(p, "kit-numberSlots")
        p.select_option("[data-slot='1']", "figure.gear")
        p.select_option("[data-slot='2']", "figure.gear")
        assert p.is_disabled("[data-action=save-slots]")
        assert p.locator(".slot-row [aria-invalid=true]").count() == 2
        p.select_option("[data-slot='2']", "studio.motion")
        p.select_option("[data-slot='3']", "tool.rect")
        assert not p.is_disabled("[data-action=save-slots]")
        snap(p, "number-keys")
        act(p, "save-slots")
        # Focused text controls, open dialogs, held keys and IME are out of scope.
        title = p.locator("#topbar input").first
        title.fill("Test")
        title.press("1")
        assert not current(p)["elements"]
        title.press("Enter")
        p.locator("body").dispatch_event("keydown", {"key": "1", "isComposing": True})
        p.locator("body").dispatch_event("keydown", {"key": "1", "repeat": True})
        assert not current(p)["elements"]
        press(p, "1")
        assert primary(p)["figure"]["kind"] == "gear"
        press(p, "2")
        assert p.locator(".motion-studio").count()
        press(p, "1")
        close(p)
        assert len(current(p)["elements"]) == 1
        press(p, "3")
        assert p.evaluate("__svgen.tools.tool") == "rect"
        p.reload()
        p.wait_for_function("!!window.__svgen?.layout")
        press(p, "Shift+k")
        assert p.input_value("[data-slot='1']") == "figure.gear"
        act(p, "clear-slots")
        close(p)
        press(p, "Shift+k")
        assert p.input_value("[data-slot='2']") == "studio.motion"
        act(p, "clear-slots")
        act(p, "save-slots")
        n = len(current(p)["elements"])
        press(p, "1")
        assert len(current(p)["elements"]) == n
        p = page(320, 640, True, "en", "light")
        blank(p)
        press(p, "Shift+k")
        p.select_option("[data-slot='9']", "figure.heart")
        assert_width(p)
        p.tap("[data-action=run-slot-9]")
        assert primary(p)["figure"]["kind"] == "heart"

    cases = [
        bench,
        shapes,
        templates,
        commands,
        history,
        palette,
        motion,
        arrays_and_shelf,
        guides_and_cues,
        figure_to_path,
        atlas,
        atlas_cancel,
        atlas_pixels,
        touch_matrix,
        desk_matrix,
        journey,
        media_pixels,
        paths_and_symmetry,
        many_inks,
        number_slots,
    ]
    for case in cases:
        if only and case.__name__ not in only:
            continue
        name = "creative · " + case.__name__.replace("_", " ")
        if (
            case.__name__ in ("atlas_pixels", "media_pixels")
            and importlib.util.find_spec("PIL") is None
        ):
            results.append(("SKIP", name, "Pillow not installed"))
            continue
        if case.__name__ == "media_pixels":
            import shutil
            from urllib.request import urlopen

            with urlopen(host.rstrip("/") + "/api/info", timeout=10) as response:
                caps = json.load(response)["capabilities"]
            missing = [key for key in ["rust", "ffmpeg"] if not caps.get(key)]
            missing.extend(
                tool for tool in ["ffprobe", "ffmpeg"] if not shutil.which(tool)
            )
            if missing:
                results.append(("SKIP", name, "missing: " + ", ".join(missing)))
                continue
        start = time.monotonic()
        errors.clear()
        keep = list(browser.contexts)
        try:
            case()
            if errors:
                raise AssertionError(errors)
            results.append(("PASS", name, f"{time.monotonic() - start:.2f} s"))
        except (
            AssertionError,
            LookupError,
            TypeError,
            ValueError,
            RuntimeError,
            ArithmeticError,
            PlaywrightError,
            OSError,
            subprocess.SubprocessError,
            ET.ParseError,
        ) as exc:
            traceback.print_exc()
            results.append(("FAIL", name, f"{type(exc).__name__}: {exc}"))
            for ctx in browser.contexts:
                if ctx not in keep and ctx.pages:
                    ctx.pages[-1].screenshot(
                        path=str(out / (case.__name__ + "-failure.png")), timeout=4000
                    )
        finally:
            print(results[-1], flush=True)
            for ctx in browser.contexts:
                if ctx not in keep:
                    ctx.close()
