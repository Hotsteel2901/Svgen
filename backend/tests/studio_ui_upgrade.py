"""SVGen Studio integration scenarios; run via test_studio_ui.py.

All authoring and exports use normal browser events. We only read the editor
state for assertions/geometry. Fixture data and faults are provided at the
storage, file chooser, network, or browser boundary. Each case has a new,
isolated browser context. Rendered images are checked against the same-time
Canvas export; this catches a whole missing layer as well as timing errors.
"""

from __future__ import annotations

import importlib.util
import json
import math
import shutil
import time
import traceback
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from urllib.request import urlopen


def run_upgrade(browser, host, folder, results):
    out = Path(folder)
    errors = []

    def page(w=1440, h=900, touch=False, storage=None, scale=1, init="", offline=False):
        p = browser.new_context(
            viewport={"width": w, "height": h},
            has_touch=touch,
            device_scale_factor=scale,
            color_scheme="dark",
            locale="en-US",
        ).new_page()
        p.on("pageerror", lambda exc: errors.append(str(exc)))
        p.on(
            "console",
            lambda msg: errors.append(msg.text) if msg.type == "error" else None,
        )
        p.set_default_timeout(8500)
        if storage:
            p.add_init_script(
                "for(const [k,v] of Object.entries("
                + json.dumps(storage)
                + ")) localStorage.setItem(k,v)"
            )
        if init:
            p.add_init_script(init)
        if offline:
            p.route(
                "**/api/**",
                lambda route: route.fulfill(
                    status=200, content_type="application/json", body="{}"
                ),
            )
        p.goto(host)
        p.wait_for_function("() => !!window.__svgen?.dock")
        p.evaluate("document.fonts.ready")
        p.wait_for_timeout(300)
        return p

    def draw():
        p = page()
        p.keyboard.press("Control+n")
        p.locator(".modal-foot .btn").last.click()
        p.wait_for_timeout(100)
        p.click('#rail [data-tool="rect"]')
        m = p.mouse

        def move(a, b):
            m.move(*a)
            m.down()
            m.move(*b, steps=8)

        move((295, 230), (555, 390))
        m.up()
        return p, m, move

    def test_gest():
        p, m, move = draw()

        def state():
            return p.evaluate(
                "() => {const a=__svgen,e=a.scene.primary();return [e?.x,e?.y,e?.w,e?.rotation,a.history.depth,a.drafts.state,a.scene.elements.length]}"
            )

        before = state()
        print(before)
        move((420, 300), (475, 345))
        m.up()
        after = state()
        print(after)
        assert after[0] != before[0] and after[4] == before[4] + 1
        p.keyboard.press("Control+z")
        assert state()[:5] == before[:5], state()
        p.keyboard.press("Control+y")
        assert state()[:5] == after[:5]
        move((475, 345), (505, 340))
        p.keyboard.press("Escape")
        m.up()
        assert state()[:5] == after[:5], state()
        field = p.locator('.field[data-prop="x"] input')
        r = field.bounding_box()
        x, y = r["x"] + 15, r["y"] + 10
        move((x, y), (x + 45, y))
        m.up()
        print("scrub", state())
        assert state()[0] == after[0] + 45 and state()[4] == after[4] + 1
        p.keyboard.press("Control+z")
        assert after[:5] == state()[:5]
        move((x, y), (x + 37, y))
        p.keyboard.press("Escape")
        m.up()
        assert after[:5] == state()[:5]
        field.fill("368.2")
        field.press("Enter")
        assert state()[0] == 368.2, state()
        p.keyboard.press("Space")
        p.wait_for_timeout(60)
        assert p.evaluate("__svgen.playing")
        p.keyboard.press("Space")
        assert not p.evaluate("__svgen.playing")
        p.keyboard.down("Space")
        move((450, 335), (480, 356))
        m.up()
        p.keyboard.up("Space")
        assert not p.evaluate("__svgen.playing")
        p.keyboard.press("Delete")
        p.locator(".modal-foot .btn").last.click()
        p.wait_for_timeout(900)
        print("empty", state())
        assert state()[6] == 0
        p.reload()
        p.wait_for_timeout(500)
        assert state()[6] == 0 and state()[5] == "saved", state()
        print("after reload", state())

    def test_transform():
        p, m, move = draw()

        def doc():
            return p.evaluate("__svgen.scene.toJSON()")

        def handle(tag):
            return p.evaluate(
                """id=>{const a=__svgen,s=a.stage,r=s.canvas.getBoundingClientRect(),v=s.view;const [x,y]=a.tools.handlePoints().find(h=>h.id===id).p;return [r.x+v.panX+x*v.zoom,r.y+v.panY+y*v.zoom]}""",
                tag,
            )

        def depth():
            return p.evaluate("__svgen.history.depth")

        def round_trip(initial, gesture):
            d = depth()
            gesture()
            p.keyboard.press("Escape")
            m.up()
            assert doc() == initial and depth() == d
            gesture()
            m.up()
            final = doc()
            assert final != initial and depth() == d + 1
            p.keyboard.press("Control+z")
            assert doc() == initial
            p.keyboard.press("Control+Shift+z")
            assert doc() == final
            return final

        nw, se = handle("nw"), handle("se")
        center = [(x + y) / 2 for x, y in zip(nw, se)]
        p.wait_for_timeout(140)
        pixel = p.evaluate(
            """([x,y])=>{const c=document.querySelector('#stage'),r=c.getBoundingClientRect();return [...c.getContext("2d").getImageData(Math.floor((x-r.x)*c.width/r.width),Math.floor((y-r.y)*c.height/r.height),1,1).data]}""",
            center,
        )
        assert pixel == [203, 255, 77, 255], pixel
        m.click(*center)
        assert depth() == 1
        m.click(*center, button="right")
        assert p.locator(".menu").is_visible()
        p.keyboard.press("Escape")
        assert not p.locator(".menu").count()
        r = handle("rotate")
        rot = round_trip(doc(), lambda: move(r, (r[0] + 110, r[1] + 30)))
        angle = rot["elements"][0]["rotation"]
        assert 20 < angle < 80, angle
        nw, se = handle("nw"), handle("se")
        v = (se[0] - nw[0], se[1] - nw[1])
        flip = (nw[0] - 0.35 * v[0], nw[1] - 0.35 * v[1])
        print("rotate,resize", angle, nw, se, flip)
        flipped = round_trip(rot, lambda: move(se, flip))
        e = flipped["elements"][0]
        assert e["scaleX"] < 0 and e["scaleY"] < 0, e
        assert math.dist(handle("nw"), nw) < 1.5, (nw, handle("nw"))
        p.keyboard.press("Shift+2")
        assert p.evaluate("__svgen.stage.view.zoom") > 1
        p.keyboard.press("Shift+1")
        m.click(*center)
        p.keyboard.press("Control+z")
        assert doc()["elements"][0]["scaleX"] > 0
        p.keyboard.press("Control+y")
        p.keyboard.press("f")
        assert not p.locator(".dock").is_visible()
        p.keyboard.press("Escape")
        assert p.locator(".dock").is_visible()
        for sel, delta, axis in [
            (".dock-grip", (-35, 0), "width"),
            (".time-grip", (0, -48), "height"),
        ]:
            node = p.locator(sel)
            box = node.bounding_box()
            a, b = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            el = p.locator(".dock" if axis == "width" else ".time")
            original = el.bounding_box()[axis]
            move((a, b), (a + delta[0], b + delta[1]))
            m.up()
            assert el.bounding_box()[axis] > original + 20
        sizes = lambda: [
            p.locator(".time").bounding_box()["height"],
            p.locator(".dock").bounding_box()["width"],
        ]
        before = sizes()
        with p.expect_download() as info:
            p.click('[data-action="file.save"]')
        dest = out / "test-saved.svgen.json"
        info.value.save_as(dest)
        saved = json.loads(dest.read_text())
        assert (
            saved["version"] == 3 and saved["scene"]["elements"] == flipped["elements"]
        )
        p.reload()
        p.wait_for_timeout(400)
        assert before == sizes()
        assert doc()["elements"] == saved["scene"]["elements"]
        p.click("[data-action=menu]")
        p.click(".menu [data-action=reset-layout]")
        assert before != sizes()
        p.click('[data-action="file.new"]')
        p.locator(".modal-foot .btn").last.click()
        p.wait_for_timeout(220)
        assert not doc()["elements"]
        with p.expect_file_chooser() as choose:
            p.click("[data-action=menu]")
            p.click('.menu [data-action="file.open"]')
        choose.value.set_files(str(dest))
        p.wait_for_function("__svgen.scene.elements.length===1")
        assert doc()["elements"] == saved["scene"]["elements"]
        p.screenshot(path=str(out / "transform.png"))
        print("transforms, cancel, records, pixels, save/reopen OK")

    def test_vec():
        p, m, move = draw()

        def click(key):
            p.click(f'button[data-action="{key}"]')

        def prop(key):
            return p.locator(f'[data-prop="{key}"]')

        def current():
            return p.evaluate("__svgen.scene.primary()")

        prop("paint-mode").select_option("linear")
        click("add-stop")
        prop("stop-alpha").fill("70")
        prop("stop-alpha").press("Enter")
        assert current()["gradient"]["stops"][1]["opacity"] == 0.7
        rect = p.locator(".stop-bar").bounding_box()
        x, y = rect["x"] + rect["width"] / 2, rect["y"] + 18
        move((x, y), (x - 35, y))
        m.up()
        print(current()["gradient"])
        assert current()["gradient"]["stops"][1]["offset"] < 0.45

        def coords():
            return p.evaluate(
                """() => {const a=__svgen,e=a.tools.editor,view=a.stage.view,r=a.stage.canvas.getBoundingClientRect();return e.points(a.scene.primary()).map(s=>({kind:s.kind,i:s.i,point:[s.p[0]*view.zoom+view.panX+r.x,s.p[1]*view.zoom+view.panY+r.y]}))}"""
            )

        a, _ = coords()
        pt = a["point"]
        move(pt, (pt[0] + 45, pt[1] - 35))
        m.up()
        assert current()["gradient"]["x1"] > 0.1, current()["gradient"]
        p.screenshot(path=str(out / "gradient-preview.png"))
        click("nodes")
        click("node-split")
        assert len(current()["contours"][0]["nodes"]) == 5
        click("node-smooth")
        a = next(o for o in coords() if o["kind"] == "out")
        pt = a["point"]
        print(a)
        move(pt, (pt[0], pt[1] + 50))
        m.up()
        assert (
            current()["contours"][0]["nodes"][1]["out"][1]
            > current()["contours"][0]["nodes"][1]["y"] + 35
        )
        p.screenshot(path=str(out / "node-preview.png"))
        p.keyboard.press("Control+z")
        assert (
            abs(
                current()["contours"][0]["nodes"][1]["out"][1]
                - current()["contours"][0]["nodes"][1]["y"]
            )
            < 1e-5
        )
        p.keyboard.press("Control+y")
        click("node-close")
        assert not current()["contours"][0]["closed"]
        click("node-remove")
        assert len(current()["contours"][0]["nodes"]) == 4
        print("vectors OK")

    def test_group():
        p, m, move = draw()

        p.keyboard.press("o")
        move((630, 240), (790, 435))
        m.up()
        p.keyboard.press("r")
        move((810, 460), (929, 540))
        m.up()

        def doc():
            return p.evaluate("__svgen.scene.toJSON()")

        p.keyboard.press("Control+a")
        assert len(doc()["selection"]) == 3, doc()
        p.click('[data-action="space-x"]')
        p.keyboard.press("Control+g")
        els = doc()["elements"]
        assert len({x["group"] for x in els}) == 1 and els[0]["group"]
        m.click(840, 179)
        assert len(doc()["selection"]) == 0
        move((360, 275), (399, 311))
        m.up()
        els2 = doc()["elements"]
        assert len({a["x"] - b["x"] for a, b in zip(els, els2)}) == 1
        p.keyboard.down("Control")
        m.click(399, 311)
        p.keyboard.up("Control")
        assert len(doc()["selection"]) == 1, doc()
        p.keyboard.press("Control+Shift+g")
        assert all(not e["group"] for e in doc()["elements"])
        p.keyboard.press("Control+z")
        p.click('.dock-tab[data-tab="layers"]')
        p.fill(".layer-search input[type=search]", "ellipse")
        assert p.locator(".layer").count() == 1
        p.click(".layer .nm")
        assert len(doc()["selection"]) == 3
        p.keyboard.press("Control+d")
        assert len({x["group"] for x in doc()["elements"]}) == 2
        print("groups OK")

    def test_timeline():
        p = page()
        m = p.mouse

        def xy(loc):
            a = loc.bounding_box()
            return (a["x"] + a["width"] / 2, a["y"] + a["height"] / 2)

        def slide(a, b):
            m.move(*a)
            m.down()
            m.move(*b, steps=5)

        def key(layer, t, prop=None):
            return p.locator(
                f'.tl-key[data-id="eclipse-{layer}"][data-t="{t}"]'
                + (f'[data-prop="{prop}"]' if prop else ":not([data-prop])")
            )

        def els():
            return p.evaluate("__svgen.scene.toJSON().elements")

        def keys():
            return p.evaluate("__svgen.timeline.selectedKeys")

        def action(name):
            p.click('[data-action="' + name + '"]')

        def depth():
            return p.evaluate("__svgen.history.depth")

        key("sun", 0).click()
        assert len(keys()) == 1, keys()
        action("bezier")
        p.wait_for_timeout(240)
        print(p.locator(".modal-foot").inner_text())
        p.screenshot(path=str(out / "easing-preview.png"))
        x, y = xy(p.locator(".curve-handle").first)
        slide((x, y), (x - 40, y - 55))
        m.up()
        p.locator(".ease-fields input").last.fill("0.91")
        p.locator(".modal-foot button").last.click()
        p.wait_for_timeout(150)
        data = els()[2]["keys"]["strokeWidth"][0]
        print("ease", data)
        assert data["e"] == "bezier" and data["b"][-1] == 0.91 and data["b"][0] < 0.4, (
            data
        )
        a = key("sun", 1.5)
        c = key("moon", 1.5)
        a.click()
        c.click(modifiers=["Shift"])
        print(keys())
        assert len(keys()) == 4
        a0 = els()
        h0 = depth()
        x, y = xy(c)
        w = p.locator(".tl-rows").bounding_box()["width"]
        slide((x, y), (x + w / 2, y))
        assert p.locator(".key-ghost.clash").count() >= 2
        assert els() == a0
        p.keyboard.press("Escape")
        m.up()
        assert els() == a0 and depth() == h0
        slide((x, y), (x + w / 6, y))
        m.up()
        assert depth() == h0 + 1
        assert all(
            e["keys"][name][1]["t"] == 2 for e in els()[2:4] for name in e["keys"]
        )
        print("after key drag", keys())
        p.keyboard.press("Control+c")
        for _ in range(4):
            p.keyboard.press(".")
        p.keyboard.press("Control+v")
        assert all(
            len(e["keys"][name]) == 4 for e in els()[2:4] for name in e["keys"]
        ), els()[2]
        p.keyboard.press("Delete")
        assert all(len(e["keys"][name]) == 3 for e in els()[2:4] for name in e["keys"])
        x, y = xy(key("sun", 2))
        slide((x - 20, y - 8), (x + 38, y + 33))
        m.up()
        print("marquee", keys())
        assert len(keys()) == 4
        p.keyboard.press("Control+z")
        action("range")
        p.locator(".modal-body input").first.fill(".4")
        p.locator(".modal-body input").last.fill(".8")
        p.locator(".modal-foot button").last.click()
        assert p.evaluate("__svgen.doc.range") == [0.4, 0.8]
        p.keyboard.press("Space")
        p.wait_for_timeout(930)
        assert p.evaluate("__svgen.playing")
        assert 0.4 <= p.evaluate("__svgen.doc.time") <= 0.8
        p.keyboard.press("Space")
        for _ in range(3):
            action("zoom-in")
        assert p.locator(".tl-scroll").evaluate("e=>e.scrollWidth/e.clientWidth") > 3
        p.locator('.tl-label[data-id="eclipse-sun"] .tw').click()
        p.wait_for_timeout(80)
        p.locator(".tl-scroll").hover()
        m.wheel(80, 100)
        p.wait_for_timeout(350)
        offsets = p.evaluate(
            "Array.from(document.querySelectorAll('.tl-label')).map((e,i)=>Math.round(e.getBoundingClientRect().y-document.querySelectorAll('.tl-row')[i].getBoundingClientRect().y))"
        )
        # Five Eclipse layers; the expanded Sun now exposes the dash phase too.
        expected = [
            "x", "y", "rotation", "scaleX", "scaleY", "opacity", "strokeWidth", "dashOffset"
        ]
        props = p.locator('.tl-row.sub[data-id="eclipse-sun"]').evaluate_all(
            "rows => rows.map(row => row.dataset.prop)"
        )
        assert props == expected, props
        assert p.locator(".tl-row:not(.sub)").count() == 5
        assert p.locator(".tl-row").count() == len(offsets) == 5 + len(expected), offsets
        assert all(i == 0 for i in offsets), offsets
        scroll = p.locator(".tl-scroll")
        assert scroll.evaluate("s=>s.scrollLeft>0 && s.scrollTop>0"), scroll.evaluate(
            "s=>[s.scrollLeft,s.scrollTop]"
        )
        assert p.locator(".tl-ruler").evaluate(
            "e => e.width > 3 * e.parentElement.clientWidth * devicePixelRatio"
        )
        p.screenshot(path=str(out / "timeline-preview.png"))
        p.wait_for_timeout(850)
        p.reload()
        p.wait_for_function("() => !!__svgen?.timeline")
        assert els()[2]["keys"]["strokeWidth"][0]["b"] == data["b"]
        assert p.evaluate("__svgen.doc.range") == [0.4, 0.8]
        print("timeline OK")

    def test_touch():
        p = page(390, 844, True, scale=2)
        cdp = p.context.new_cdp_session(p)

        def touch(kind, *pts):
            cdp.send(
                "Input.dispatchTouchEvent",
                {
                    "type": "touch" + kind,
                    "touchPoints": [
                        {"x": x, "y": y, "id": i + 1, "radiusX": 4, "radiusY": 4}
                        for i, (x, y) in enumerate(pts)
                    ],
                },
            )

        def grab(label):
            print(
                label,
                p.evaluate(
                    "()=>[__svgen.scene.elements.length,__svgen.history.depth,__svgen.stage.view.zoom,__svgen.stage.view.panX,__svgen.stage.view.panY, __svgen.scene.primary()?.x]"
                ),
                flush=True,
            )
            p.screenshot(path=str(out / ("touch-" + label + ".png")))

        start = p.evaluate("__svgen.scene.toJSON()")
        view = p.evaluate("({...__svgen.stage.view})")
        p.tap("[data-tool=pen]")
        touch("Start", (110, 320))
        touch("Move", (120, 342))
        touch("Start", (120, 342), (236, 341))
        touch("Move", (69, 352), (289, 341))
        touch("Move", (60, 402), (318, 372))
        touch("End")
        p.wait_for_timeout(150)
        grab("pinch")
        assert p.evaluate("__svgen.scene.toJSON()") == start
        assert p.evaluate("__svgen.history.depth") == 0
        assert p.evaluate("__svgen.stage.view.zoom") > view["zoom"] * 1.4
        assert abs(p.evaluate("__svgen.stage.view.panX") - view["panX"]) > 15
        assert p.evaluate("!__svgen.tools.draft && !__svgen.tools.gesture")
        p.wait_for_timeout(300)
        p.tap('[data-action="view.zoomFit"]')
        p.wait_for_timeout(90)
        assert abs(p.evaluate("__svgen.stage.view.zoom") - view["zoom"]) < 0.001
        touch("Start", (146, 272))
        touch("Move", (179, 357))
        touch("Cancel")
        p.wait_for_timeout(100)
        assert (
            p.evaluate("__svgen.scene.toJSON()") == start
            and p.evaluate("__svgen.history.depth") == 0
        )
        p.tap("[data-tool=select]")
        touch("Start", (171, 383))
        p.wait_for_timeout(740)
        touch("End")
        p.wait_for_selector(".menu")
        grab("hold")
        p.touchscreen.tap(12, 150)
        assert p.locator(".menu").count() == 0
        p.tap("[data-panel=layers]")
        p.tap(".layer[data-id=eclipse-moon] .nm")
        assert p.evaluate("__svgen.scene.primary().id") == "eclipse-moon"
        p.tap("[data-panel=inspector]")
        p.wait_for_timeout(150)
        grab("moon")
        x = p.locator(".field[data-prop=x] input")
        x.tap()
        assert x.evaluate("n=>document.activeElement===n")
        x.press("Control+a")
        x.press_sequentially("638.5")
        x.press("Enter")
        assert p.evaluate("__svgen.scene.primary().keys.x[0].v") == 638.5, p.evaluate(
            "__svgen.scene.primary().keys.x"
        )
        grab("edit")
        p.tap("[data-panel=play]")
        p.wait_for_timeout(460)
        assert p.evaluate("__svgen.playing && __svgen.scene.time>.1")
        p.tap("[data-panel=play]")
        assert not p.evaluate("__svgen.playing")
        p.tap("[data-panel=export]")
        p.select_option("[data-output=preset]", "384x216")
        p.tap("[data-format=png]")
        with p.expect_download(timeout=20000) as info:
            p.tap("[data-action=export-now]")
        info.value.save_as(out / "mobile.png")
        assert (out / "mobile.png").read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
        grab("done")
        p.tap("[data-action=close-panel]")
        p.tap("[data-panel=time]")
        p.tap("[data-action=timeline-tools]")
        p.wait_for_selector("[data-action=bezier]")
        p.wait_for_timeout(150)
        grip = p.locator(".time-grip").bounding_box()
        gx, gy = grip["x"] + grip["width"] / 2, grip["y"] + grip["height"] / 2
        touch("Start", (gx, gy))
        touch("Move", (gx, gy - 125))
        touch("End")
        assert p.locator(".time").bounding_box()["height"] > 300
        grab("time")
        p.set_viewport_size({"width": 844, "height": 390})
        p.wait_for_timeout(150)
        p.tap("[data-panel=layers]")
        grab("landscape")
        p.set_viewport_size({"width": 390, "height": 844})
        p.wait_for_timeout(150)
        assert p.evaluate("__svgen.scene.primary().keys.x[0].v") == 638.5
        print("touch OK", flush=True)

    def test_compare():
        old = (Path(__file__).parent / "fixtures" / "legacy-v2.svgen.json").read_text()
        for w, h in [(1440, 900), (1280, 720), (768, 1024), (390, 844)]:
            p = page(w, h, storage={"svgen.scene.v2": old})
            p.evaluate("document.fonts.ready")
            assert p.evaluate("__svgen.scene.elements.map(x=>x.name)") == [
                e["name"] for e in json.loads(old)["elements"]
            ]
            assert p.evaluate("localStorage.getItem('svgen.scene.v2')") == old
            assert p.evaluate("!!localStorage.getItem('svgen.current.v3')")
            p.screenshot(path=str(out / f"after-{w}.png"))
            if w == 1440:
                p.click(".dock-tab[data-tab=export]")
                p.click("[data-format=svg]")
                with p.expect_download() as saved:
                    p.click("[data-action=export-now]")
                saved.value.save_as(out / "after.svg")
            p.close()
        print("migration lightbox OK", flush=True)

    def test_matrix():
        def verify(p, name):
            p.evaluate("document.fonts.ready")
            p.wait_for_timeout(300)
            report = p.evaluate("""() => {
         const over=Array.from(document.querySelectorAll(".top,.time-bar,.dock-body,.dock-tabs,.grid2,.vector-line,.modal,.menu,.compact-nav,.stage-strip,.layer-actions,.draft-row")).filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.clientWidth,el.scrollWidth]);
         const off=Array.from(document.querySelectorAll(".menu,.modal,.cp-panel,.compact-nav,.dock,.time,.top")).filter(el=>{const r=el.getBoundingClientRect();return r.width && (r.right>innerWidth+1||r.bottom>innerHeight+1||r.x<0||r.y<0)}).map(el=>el.className);
         return {width:[document.documentElement.scrollWidth,innerWidth],overflow:over,off};
        }""")
            if report["overflow"] or report["off"]:
                print("layout issue:", name, report, flush=True)
            assert report["width"][0] == report["width"][1]
            assert not report["off"] and not report["overflow"], report
            p.screenshot(path=str(out / (name + ".png")))

        for w, h in [(1440, 900), (1280, 720), (768, 1024), (390, 844), (844, 390)]:
            p = page(w, h, touch=w < 1000)

            def click(q, p=p, w=w):
                p.tap(q) if w < 1000 else p.click(q)

            def panel(tab, w=w):
                if w < 1000:
                    click("[data-panel=" + tab + "]")
                else:
                    click(".dock-tab[data-tab=" + tab + "]")

            def menu_item(k, p=p):
                click(".studio-menu")
                p.wait_for_timeout(180)
                click('.menu [data-action="' + k + '"]')

            for locale in ["zh", "en"] if w in (1440, 390) else ["zh"]:
                if locale == "en":
                    menu_item("lang")
                for theme in ["dark", "light"] if w in (1440, 390) else ["dark"]:
                    if p.evaluate("document.documentElement.dataset.theme") != theme:
                        menu_item("theme")
                    assert p.evaluate("document.documentElement.lang").startswith(
                        locale
                    )
                    name = f"{locale}-{theme}-{w}"
                    if w < 1000 and p.locator(".dock").is_visible():
                        click("[data-action=close-panel]")
                    if w >= 1000:
                        panel("inspector")
                    if p.locator(".time").is_visible() is False and w != 844:
                        panel("time")
                    awaiter = p.locator(".stage-strip")
                    awaiter.wait_for()
                    verify(p, name + "-stage")
                    panel("layers")
                    click(".layer[data-id=eclipse-moon] .nm")
                    panel("inspector")
                    verify(p, name + "-selected")
                    if w < 1000:
                        if p.locator(".dock").is_visible():
                            click("[data-action=close-panel]")
                        if not p.locator(".time").is_visible():
                            panel("time")
                    if (
                        p.locator("[data-action=timeline-tools]").is_visible()
                        and not p.locator(".time-bar .tools").is_visible()
                    ):
                        click("[data-action=timeline-tools]")
                    if not p.locator(".tl-label.open").count():
                        click('.tl-label[data-id="eclipse-moon"] .tw')
                    verify(p, name + "-timeline")
                    panel("export")
                    p.select_option("[data-output=preset]", "384x216")
                    verify(p, name + "-export")
                    if w in (1440, 390):
                        # Corrupt one response deliberately without manipulating any editor state.
                        p.route(
                            "**/api/jobs",
                            lambda route: route.fulfill(
                                status=200,
                                content_type="application/json",
                                body="{broken",
                            ),
                            times=1,
                        )
                        click("[data-action=export-now]")
                        p.wait_for_selector("[data-action=retry-submit]")
                        p.locator(
                            "[data-action=retry-submit]"
                        ).scroll_into_view_if_needed()
                        verify(p, name + "-failed")
                        with p.expect_download(timeout=10000) as dl:
                            click("[data-action=retry-submit]")
                        assert dl.value.failure() is None
                        click('[data-action="file.new"]')
                        p.locator(".modal-foot .btn").last.click()
                        p.wait_for_function("__svgen.doc.elements.length===0")
                        if w >= 1000:
                            panel("inspector")
                        elif p.locator(".dock").is_visible():
                            click("[data-action=close-panel]")
                        verify(p, name + "-empty")
                        menu_item("example")
                        p.wait_for_function("__svgen.doc.elements.length===5")
                        p.wait_for_timeout(250)
                    print(name, "checked", flush=True)
            p.close()

    def test_paint():
        p, m, move = draw()

        def current():
            return p.evaluate(
                "[__svgen.paint.fill,__svgen.scene.primary()?.fill,__svgen.history.depth,__svgen.doc.canvas.background]"
            )

        initial = current()
        p.click("#rail .swatch.fg")
        p.click('.cp-swatch[title="#7c3aed"]')
        p.click('.cp-swatch[title="#ff8a5b"]')
        square = p.locator(".cp-square")
        box = square.bounding_box()
        move((box["x"] + 18, box["y"] + 37), (box["x"] + 94, box["y"] + 63))
        m.up()
        assert current()[0] != initial[0] and current()[2] == initial[2], current()
        p.keyboard.press("Escape")
        assert current() == initial and not p.locator(".cp-panel").count(), current()
        p.click("#rail .swatch.fg")
        p.click('.cp-swatch[title="#7c3aed"]')
        p.click('.cp-swatch[title="#ff8a5b"]')
        p.click(".cp-actions .btn.brand")
        assert current() == ["#ff8a5b", "#ff8a5b", initial[2] + 1, None], current()
        p.keyboard.press("Control+z")
        assert current()[1:] == initial[1:]
        p.keyboard.press("Control+y")
        m.click(760, 275)
        p.click(".dock-body button.swatch")
        p.click('.cp-swatch[title="#ffffff"]')
        p.click('.cp-swatch[title="#7c3aed"]')
        p.click(".cp-actions .btn.brand")
        assert current()[3] == "#7c3aed" and current()[2] == initial[2] + 2, current()
        p.keyboard.press("Control+z")
        assert current()[3] is None
        p.click(".dock-body button.swatch")
        p.click('.cp-swatch[title="#ffffff"]')
        p.keyboard.press("Escape")
        assert current()[3] is None and current()[2] == initial[2] + 1
        p.click(".dock-body .swatch-row button.btn")
        assert current()[3] is None
        print("colour sessions OK", current())

    def test_svgRound():
        import struct

        p = page()
        svg = """<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><defs><linearGradient id="c"><stop offset="0" stop-color="#ff0000"/><stop offset="100%" stop-color="#0000ff"/></linearGradient></defs><g transform="translate(1 0)"><path d="M2 2 H46 V46 H2 Z M12 12 H36 V36 H12 Z" fill="url(#c)" fill-rule="evenodd"/></g></svg>"""

        def open_file(data, add=False):
            with p.expect_file_chooser() as chooser:
                if add:
                    p.keyboard.press("Control+Shift+o")
                else:
                    p.click("[data-action=menu]")
                    p.click('.menu [data-action="file.open"]')
            chooser.value.set_files(
                {
                    "name": "静物.svg",
                    "mimeType": "image/svg+xml",
                    "buffer": data.encode(),
                }
            )

        open_file(svg)
        p.wait_for_function("__svgen.doc.elements.length===1")
        original = p.evaluate("__svgen.scene.toJSON()")
        el = original["elements"][0]
        assert original["canvas"]["width"] == 48 and original["canvas"]["height"] == 48
        assert (
            el["fillRule"] == "evenodd"
            and len(el["contours"]) == 2
            and el["gradient"]["type"] == "linear"
        )
        p.click(".dock-tab[data-tab=export]")
        p.click("[data-format=svg]")
        p.select_option("[data-output=svg]", "still")

        def export(selector, name):
            with p.expect_download() as dl:
                p.click('[data-action="' + selector + '"]')
            dl.value.save_as(out / name)

        export("export-now", "import-export.svg")
        root = ET.parse(out / "import-export.svg").getroot()
        assert (
            root.find(".//{*}path").get("fill-rule") == "evenodd"
            and len(root.findall(".//{*}stop")) == 2
        )
        export("frame-png", "import-export.png")
        png = (out / "import-export.png").read_bytes()
        assert struct.unpack(">II", png[16:24]) == (48, 48)
        if importlib.util.find_spec("PIL"):
            from PIL import Image

            with Image.open(out / "import-export.png") as im:
                rgba = im.convert("RGBA")
                assert rgba.getpixel((24, 24))[-1] == 0
                assert (
                    rgba.getpixel((6, 6))[0] > 200 and rgba.getpixel((43, 6))[2] > 200
                )
        open_file((out / "import-export.svg").read_text(encoding="utf-8"), add=True)
        p.wait_for_function("__svgen.doc.elements.length===2")
        assert p.evaluate(
            "__svgen.doc.elements.every(e=>e.fillRule==='evenodd'&&e.contours.length===2&&e.gradient.stops.length===2)"
        )
        assert p.evaluate("!__svgen.doc.onion")
        p.keyboard.press("Control+z")
        restored = p.evaluate("__svgen.scene.toJSON().elements")
        assert restored == original["elements"], [
            (k, restored[0].get(k), v)
            for k, v in original["elements"][0].items()
            if v != restored[0].get(k)
        ]
        p.keyboard.press("Control+y")
        p.click(".dock-tab[data-tab=inspector]")
        p.select_option("[data-prop=paint-mode]", "radial")
        assert p.evaluate("__svgen.doc.elements.map(e=>e.gradient.type)") == [
            "linear",
            "radial",
        ]
        with p.expect_download() as save_project:
            p.keyboard.press("Control+s")
        assert not save_project.value.failure()
        p.reload()
        p.wait_for_function("() => !!window.__svgen?.dock")
        assert p.evaluate("__svgen.doc.elements.map(e=>e.gradient.type)") == [
            "linear",
            "radial",
        ]
        p.click(".dock-tab[data-tab=export]")
        p.click("[data-format=svg]")
        export("export-now", "isolated-gradients.svg")
        doc = ET.parse(out / "isolated-gradients.svg").getroot()
        ids = [
            g.get("id")
            for g in doc.findall(".//{*}linearGradient")
            + doc.findall(".//{*}radialGradient")
        ]
        assert len(set(ids)) == len(ids) == 2
        assert {x.get("fill") for x in doc.findall(".//{*}path")} == {
            "url(#" + i + ")" for i in ids
        }
        print("SVG artboard, compound holes, independent references OK")

    def test_keysFlow():
        p = page()
        p.keyboard.press("Control+n")
        p.wait_for_selector(".modal-head button:focus")
        p.keyboard.press("Shift+Tab")
        p.keyboard.press("Enter")
        p.wait_for_function("__svgen.doc.elements.length===0")
        p.keyboard.press("r")
        p.keyboard.press("Enter")
        assert p.evaluate(
            "__svgen.scene.primary().x===640 && __svgen.scene.primary().y===360"
        )
        p.keyboard.press("k")
        p.keyboard.press("End")
        p.keyboard.press("k")
        p.keyboard.press("Shift+ArrowRight")
        frames = p.evaluate("__svgen.scene.primary().keys.x")
        assert [k["t"] for k in frames] == [0, 3], frames
        field = p.locator(".field[data-prop=x] input")
        field.fill("890")
        field.press("Enter")
        assert p.evaluate("__svgen.scene.primary().keys.x[1].v") == 890
        p.keyboard.press("Home")
        p.click("[data-action=bezier]")
        p.wait_for_selector(".ease-fields")
        p.locator(".ease-fields input").nth(1).fill("0.15")
        p.locator(".modal-foot button").last.click()
        assert p.evaluate("__svgen.scene.primary().keys.x[0].b[1]") == 0.15
        p.keyboard.press("Control+f")
        assert p.locator(".layer-search input[type=search]").evaluate("e=>e===document.activeElement")
        p.keyboard.type("CHECK THIS")
        p.keyboard.press("Control+a")
        p.keyboard.press("Backspace")
        assert p.locator(".layer").count() == 1
        p.keyboard.press("Escape")
        p.keyboard.press("Control+p")
        p.wait_for_selector(".menu")
        p.keyboard.press("Escape")
        p.click(".dock-tab[data-tab=inspector]")
        title = p.locator(".doc-name input")
        title.fill("")
        title.focus()
        cdp = p.context.new_cdp_session(p)
        cdp.send(
            "Input.imeSetComposition",
            {"text": "日蚀", "selectionStart": 2, "selectionEnd": 2},
        )
        assert p.evaluate('!__svgen.playing && __svgen.doc.name===""')
        cdp.send("Input.insertText", {"text": "日蚀测试"})
        title.press("Enter")
        assert p.evaluate("__svgen.doc.name") == "日蚀测试"
        p.keyboard.press("b")
        for pt in ((180, 220), (370, 325), (535, 230)):
            p.mouse.click(*pt)
        p.keyboard.press("Space")
        assert p.evaluate(
            "!__svgen.playing && __svgen.doc.elements.length===2 && __svgen.scene.primary().type==='path'"
        )
        p.keyboard.press("Alt+o")
        assert p.evaluate("__svgen.doc.onion")
        p.keyboard.press("Alt+o")
        print("keys, native field editing, IME and curve ending OK")

    def test_recovery():
        p = page()
        title = p.locator(".doc-name input")
        title.fill("Before")
        title.press("Enter")
        p.wait_for_function("__svgen.drafts.state==='saved'")
        initial = p.evaluate("__svgen.scene.toJSON()")
        history = p.evaluate("__svgen.history.depth")
        slot = p.evaluate("localStorage.getItem('svgen.current.v3')")
        for bad in [
            "{broken",
            '{"version":999,"elements":[]}',
            '{"canvas":{"width":"nan"},"elements":[]}',
        ]:
            with p.expect_file_chooser() as choose:
                p.keyboard.press("Control+o")
            choose.value.set_files(
                {
                    "name": "bad.svgen.json",
                    "mimeType": "application/json",
                    "buffer": bad.encode(),
                }
            )
            p.wait_for_timeout(220)
            assert p.evaluate("__svgen.scene.toJSON()") == initial
            assert p.evaluate("[__svgen.history.depth,__svgen.drafts.id]") == [
                history,
                slot,
            ]
        title.fill("Newer")
        title.press("Enter")
        p.keyboard.press("Control+n")
        p.locator(".modal-foot .btn").first.click()
        assert p.evaluate("__svgen.doc.name") == "Newer"
        assert p.evaluate("__svgen.drafts.id") == slot
        p.wait_for_function("__svgen.drafts.state==='saved'")
        p.keyboard.press("Control+Shift+s")
        p.fill(".modal-body input", "最终设计")
        with p.expect_download() as dl:
            p.locator(".modal-foot button").last.click()
        file = out / "save-as.svgen.json"
        dl.value.save_as(file)
        assert (
            json.loads(file.read_text(encoding="utf-8"))["scene"]["name"] == "最终设计"
        )
        assert p.evaluate("__svgen.drafts.id") != slot
        assert (
            p.evaluate(
                "id=>JSON.parse(localStorage.getItem('svgen.draft.v3:'+id)).scene.name",
                slot,
            )
            == "Newer"
        )
        p.click(".save-state")
        p.locator(".draft-open").filter(has_text="Before").click()
        p.wait_for_function("__svgen.doc.name==='Before'")
        assert p.evaluate("__svgen.scene.toJSON().elements") == initial["elements"]
        p.screenshot(path=str(out / "restore-previous.png"))
        p.close()
        # Simulate a corrupt primary record with an intact independent backup.
        raw = json.dumps({"version": 3, "scene": initial})
        p = page(
            storage={
                "svgen.current.v3": "broken",
                "svgen.draft.v3:broken": "{bad",
                "svgen.previous.v3:broken": raw,
            }
        )
        assert p.evaluate(
            '__svgen.drafts.state==="damaged" && !__svgen.doc.elements.length'
        )
        p.click(".save-state")
        assert p.locator(".draft-open:disabled").count() == 1
        p.screenshot(path=str(out / "damaged-recovery.png"))
        p.locator(".draft-open:enabled").first.click()
        p.wait_for_function("__svgen.doc.name==='Before'")
        assert p.evaluate("localStorage.getItem('svgen.draft.v3:broken')") == "{bad"
        assert p.evaluate("__svgen.drafts.id") != "broken"
        # Exhaust a disposable context's real local-storage quota (no editor hooks).
        p.evaluate("""() => {
         let i=0;
         for (const n of [524288,65536,4096,256,8]) {
           try {while (i<200) localStorage.setItem('quota-fixture:'+(i++),'x'.repeat(n))}
           catch (e) { if(e.name!=='QuotaExceededError') throw e; }
         }
        }""")
        title = p.locator(".doc-name input")
        new_name = "超长图层命名" * 26
        title.fill(new_name)
        title.press("Enter")
        p.wait_for_function("__svgen.drafts.state==='failed'")
        p.keyboard.press("Control+n")
        p.locator(".modal-foot .btn").last.click()
        p.wait_for_timeout(110)
        assert p.evaluate("__svgen.doc.name") == new_name
        p.screenshot(path=str(out / "quota-failure.png"))
        p.evaluate(
            "Object.keys(localStorage).filter(k=>k.startsWith('quota-fixture:')).forEach(k=>localStorage.removeItem(k))"
        )
        p.click(".save-state")
        p.locator(".modal-foot button").last.click()
        p.wait_for_function("__svgen.drafts.state==='saved'")
        assert (
            p.evaluate(
                "JSON.parse(localStorage.getItem('svgen.draft.v3:'+__svgen.drafts.id)).scene.name"
            )
            == new_name
        )
        print(
            "corrupt, future, nonfinite, cancel switch, backup, quota failure/retry OK"
        )

    def test_interrupt():
        p, m, move = draw()
        initial = p.evaluate("__svgen.scene.toJSON()")
        move((420, 300), (510, 365))
        assert p.evaluate("__svgen.scene.toJSON()") != initial
        # A disposable, same-browser document takes focus in the middle of the drag.
        p.evaluate(
            "window.addEventListener('blur',()=>window.lostFocus=true,{once:true})"
        )
        p.evaluate("""() => {
         const child=document.createElement('iframe');
         child.setAttribute('id','away');
         child.srcdoc='<input aria-label="away">';
         child.style='position:fixed;bottom:0;right:0;width:50px;height:35px';
         document.body.appendChild(child);
        }""")
        p.frame_locator("#away").locator("input").focus()
        p.wait_for_timeout(100)
        assert p.evaluate("!!window.lostFocus")
        m.up()
        assert p.evaluate("__svgen.scene.toJSON()") == initial
        assert p.evaluate("__svgen.history.depth") == 1
        p.evaluate("document.getElementById('away').remove()")
        p.locator("#stage").focus()
        # A real system paste within this isolated headless context must offer to
        # keep the dirty document; cancelling leaves its history/selection untouched.
        p.context.grant_permissions(["clipboard-read", "clipboard-write"], origin=host)
        p.evaluate(
            '()=>navigator.clipboard.writeText(JSON.stringify({version:2,name:"From clipboard",elements:[]}))'
        )
        p.keyboard.press("Control+v")
        p.wait_for_selector(".modal")
        p.keyboard.press("Escape")
        assert p.evaluate("__svgen.scene.toJSON()") == initial
        data = p.evaluate_handle(
            """()=>{const dt=new DataTransfer();dt.items.add(new File([JSON.stringify({version:3,elements:[],name:"Dropped"})],"open.svgen.json",{type:"application/json"}));return dt}"""
        )
        p.dispatch_event("#stage", "drop", {"dataTransfer": data})
        p.wait_for_selector(".modal")
        p.keyboard.press("Escape")
        assert p.evaluate("__svgen.scene.toJSON()") == initial
        print("blur, clipboard, file-drop cancellation OK")

    def test_offline():
        p = page(offline=True)
        p.wait_for_function("__svgen.conn.online===false")
        p.keyboard.press("r")
        p.keyboard.press("Enter")
        p.wait_for_function("__svgen.doc.elements.length===6")
        p.click(".dock-tab[data-tab=export]")
        assert p.locator("[data-action=export-now]").is_disabled()
        p.screenshot(path=str(out / "offline-local.png"))
        for action, suffix in [("save-svg", "svg"), ("frame-png", "png")]:
            with p.expect_download() as dl:
                p.click(f"[data-action={action}]")
            dest = out / ("offline-local." + suffix)
            dl.value.save_as(dest)
            assert dest.stat().st_size > 1024
        assert b"stroke-width" in (out / "offline-local.svg").read_bytes()
        assert (out / "offline-local.png").read_bytes()[:4] == b"\x89PNG"
        p.close()
        # When the browser has no EventSource, polling must not transfer the entire
        # original SVG on every progress tick. It must resolve the download, too.
        p = page(init='Object.defineProperty(window,"EventSource",{value:undefined})')
        poll = []
        p.on(
            "response", lambda r: poll.append(r.url) if "?summary=1" in r.url else None
        )
        p.click(".dock-tab[data-tab=export]")
        p.select_option("[data-output=preset]", "384x216")
        p.select_option("[data-output=engine]", "raster")
        with p.expect_download(timeout=12000) as dl:
            p.click("[data-action=export-now]")
        assert not dl.value.failure() and poll
        assert p.evaluate("__svgen.exports.list[0].engine") == "raster"
        print("offline SVG/PNG & no SSE fallback OK")

    def test_png_sequence():
        p = page(390, 844, touch=True)
        art = out / "exports"
        art.mkdir(exist_ok=True)
        p.tap("[data-panel=export]")
        # The dock scrolls beneath a *separate* action bar, not under a floating button.
        assert p.evaluate("""() => {
          const body=document.querySelector('.export-options').getBoundingClientRect();
          const button=document.querySelector('[data-action=export-now]').getBoundingClientRect();
          return body.bottom <= button.y && button.height >= 44 && button.bottom<=innerHeight;
        }""")
        p.screenshot(path=str(out / "mobile-png-start.png"))
        p.select_option("[data-output=preset]", "384x216")
        p.select_option("[data-output=engine]", "raster")
        p.select_option("[data-output=frame]", "sequence")
        p.select_option("[data-output=range]", "custom")
        for k, v in [("start", ".25"), ("end", ".75"), ("fps", "8")]:
            field = p.locator(f"[data-output={k}]")
            field.fill(v)
            field.press("Enter")
        assert "4f @ 8" in p.locator(".out-summary").inner_text()
        p.screenshot(path=str(out / "mobile-png-range.png"))
        with p.expect_download(timeout=60000) as dl:
            p.tap("[data-action=export-now]")
        assert dl.value.suggested_filename.endswith(".zip")
        dl.value.save_as(art / "Eclipse-interval.zip")
        with zipfile.ZipFile(art / "Eclipse-interval.zip") as z:
            assert z.testzip() is None
            meta = json.loads(z.read("sequence.json"))
            assert (meta["frames"], meta["fps"]) == (4, 8)
            assert z.read("frame-000001.png") != z.read("frame-000004.png")
        p.tap("[data-format=bmp]")
        assert p.locator("[data-output=frame]").input_value() == "now"
        p.close()

    def test_journey():
        p, m, move = draw()

        def doc():
            return p.evaluate("__svgen.scene.toJSON()")

        def handle(tag):
            return p.evaluate(
                """id=>{const a=__svgen,s=a.stage,r=s.canvas.getBoundingClientRect(),v=s.view;const [x,y]=a.tools.handlePoints().find(h=>h.id===id).p;return [r.x+v.panX+x*v.zoom,r.y+v.panY+y*v.zoom]}""",
                tag,
            )

        def step(tag, dx, dy):
            coords = handle(tag)
            before = p.evaluate("__svgen.history.depth")
            move(coords, (coords[0] + dx, coords[1] + dy))
            m.up()
            assert p.evaluate("__svgen.history.depth") == before + 1

        m.click(420, 300, button="right")
        assert p.locator(".menu").is_visible()
        p.keyboard.press("Escape")
        move((420, 300), (470, 330))
        m.up()
        assert doc()["elements"][0]["x"] > 430
        step("rotate", 64, 0)
        b = doc()
        step("se", 48, 63)
        c = doc()
        p.keyboard.press("Control+z")
        assert doc() == b
        p.keyboard.press("Control+y")
        assert doc() == c
        p.select_option("[data-prop=paint-mode]", "radial")
        p.click("[data-action=add-stop]")
        p.click("[data-action=paint-edit]")
        p.keyboard.press("o")
        move((775, 255), (877, 356))
        m.up()
        p.keyboard.press("Control+a")
        p.keyboard.press("Control+g")
        els = doc()["elements"]
        assert len(els) == 2 and els[0]["group"] == els[1]["group"] and els[0]["group"]
        p.keyboard.down("Control")
        m.click(470, 330)
        p.keyboard.up("Control")
        assert doc()["selection"] == [els[0]["id"]], doc()["selection"]
        p.keyboard.press("k")
        p.keyboard.press("End")
        assert doc()["time"] == doc()["canvas"]["duration"]
        p.keyboard.press("k")
        field = p.locator('.field[data-prop="x"] input')
        field.fill("700")
        field.press("Enter")
        keys = doc()["elements"][0]["keys"]["x"]
        print("keys", keys)
        assert len(keys) == 2 and keys[1]["v"] == 700 and keys[0]["v"] != 700
        p.locator('.tl-key[data-prop="x"][data-t="0"]').first.click()
        p.click("[data-action=bezier]")
        p.locator(".ease-fields input").first.fill("0.22")
        p.locator(".ease-fields input").last.fill("0.87")
        p.locator(".modal-foot button").last.click()
        p.wait_for_timeout(150)
        art = doc()["elements"]
        assert art[0]["keys"]["x"][0]["b"][0] == 0.22
        assert art[0]["keys"]["x"][0]["b"][-1] == 0.87
        assert len(art[0]["gradient"]["stops"]) == 3
        with p.expect_download() as dl:
            p.keyboard.press("Control+s")
        target = out / "journey.svgen.json"
        dl.value.save_as(target)
        assert json.loads(target.read_text())["scene"]["elements"] == art
        p.reload()
        p.wait_for_function("__svgen.scene.elements.length===2")
        assert doc()["elements"] == art
        p.click('[data-action="file.new"]')
        p.locator(".modal-foot button").last.click()
        p.wait_for_function("__svgen.scene.elements.length===0")
        with p.expect_file_chooser() as choose:
            p.keyboard.press("Control+o")
        choose.value.set_files(str(target))
        p.wait_for_function("__svgen.scene.elements.length===2")
        assert doc()["elements"] == art
        p.click(".dock-tab[data-tab=export]")
        p.click("[data-format=svg]")
        with p.expect_download() as dl:
            p.click("[data-action=export-now]")
        dl.value.save_as(out / "journey.svg")
        root = ET.parse(out / "journey.svg").getroot()
        assert any(el.tag.endswith("radialGradient") for el in root.iter())
        assert any(
            el.tag.endswith("animateTransform")
            and el.get("type") == "translate"
            and "700" in el.get("values", "")
            for el in root.iter()
        )
        p.screenshot(path=str(out / "journey.png"))
        print("journey OK")

    def test_outputs():
        p = page()
        art = out / "exports"
        art.mkdir(exist_ok=True)

        def export(name, selector="[data-action=export-now]"):
            started = time.monotonic()
            with p.expect_download(timeout=90000) as dl:
                p.click(selector)
            dl.value.save_as(art / name)
            print(
                name,
                (art / name).stat().st_size,
                round(time.monotonic() - started, 2),
                flush=True,
            )

        def choose(key, value):
            p.select_option(f'[data-output="{key}"]', value)

        p.click(".dock-tab[data-tab=export]")
        choose("preset", "384x216")
        choose("engine", "rust")
        p.wait_for_timeout(220)
        p.screenshot(path=str(out / "export-preview.png"))
        before = p.evaluate("__svgen.scene.toJSON()")
        for fmt in ["svg", "png", "jpg", "bmp", "webp", "gif", "mp4", "webm"]:
            p.click('[data-format="' + fmt + '"]')
            export("Eclipse." + fmt)
            assert before == p.evaluate("__svgen.scene.toJSON()")
        p.screenshot(path=str(out / "export-ready.png"))
        print(
            p.evaluate(
                "__svgen.exports.list.map(j=>[j.state,j.engine,j.requested_engine,j.filename])"
            )
        )
        p.click("[data-format=png]")
        choose("engine", "raster")
        export("Eclipse-raster.png")
        choose("engine", "chrome")
        export("Eclipse-chrome.png")
        p.click("[data-format=svg]")
        choose("svg", "still")
        p.locator('[data-action="playhead"]').fill("1.5")
        p.locator('[data-action="playhead"]').press("Enter")
        export("Eclipse-mid.svg")
        export("Eclipse-mid.png", "[data-action=frame-png]")
        choose("frame", "first")
        export("Eclipse-first.svg")
        assert (art / "Eclipse-first.svg").read_bytes() != (
            art / "Eclipse-mid.svg"
        ).read_bytes()
        p.reload()
        p.wait_for_function("__svgen.exports.list.length===9")
        p.click(".dock-tab[data-tab=export]")
        print("restored:", p.locator(".job[data-state=done]").count())
        assert p.locator(".job[data-state=done]").count() == 9
        with p.expect_download(timeout=4000) as dl:
            p.locator("[data-action=job-download]").first.click()
        dl.value.save_as(art / "redownload.png")
        assert (art / "redownload.png").read_bytes() == (
            art / "Eclipse-chrome.png"
        ).read_bytes()
        print("all outputs OK")

    def test_media_check():
        import subprocess

        from PIL import Image, ImageChops, ImageStat

        p = page()
        art = out / "exports"
        art.mkdir(exist_ok=True)

        def export(name, selector="[data-action=export-now]"):
            with p.expect_download(timeout=10000) as dl:
                p.click(selector)
            dl.value.save_as(art / name)

        p.click(".dock-tab[data-tab=export]")
        p.select_option("[data-output=preset]", "384x216")
        p.click("[data-format=png]")
        pick = (0, 45, 89)
        refs = {}
        for i in pick:
            f = p.locator("[data-action=playhead]")
            f.fill(str(i / 30))
            f.press("Enter")
            assert abs(p.evaluate("__svgen.doc.time") - i / 30) < 1e-6
            export("canvas-" + str(i) + ".png", "[data-action=frame-png]")
            refs[i] = Image.open(art / f"canvas-{i}.png").convert("RGB")
            assert refs[i].size == (384, 216)

        def compare(image, i, label):
            im = image.convert("RGB")
            assert im.size == (384, 216), (label, im.size)
            diff = ImageChops.difference(refs[i], im)
            mae = sum(ImageStat.Stat(diff).mean) / 3
            bad = sum(diff.convert("L").histogram()[45:]) / (384 * 216)
            assert mae < (14 if label == "gif" else 8), (i, label, mae)
            assert bad < 0.05, (i, label, bad)
            if label in {"gif", "mp4", "webm"}:
                im.save(art / f"{label}-{i}.png")
            return {"mae": round(mae, 4), "above45": round(bad, 6)}

        meta = {}
        svg = ET.parse(art / "Eclipse.svg").getroot()
        assert (svg.get("width"), svg.get("height"), svg.get("viewBox")) == (
            "384",
            "216",
            "0 0 1280 720",
        )
        assert any(n.get("attributeName") == "stroke-width" for n in svg.iter())
        v = browser.new_page(viewport={"width": 384, "height": 216})
        v.goto((art / "Eclipse.svg").resolve().as_uri())
        meta["svg"] = {}
        for i in pick:
            v.evaluate(
                "s=>{const svg=document.documentElement;svg.pauseAnimations();svg.setCurrentTime(s)}",
                i / 30,
            )
            v.wait_for_timeout(45)
            v.screenshot(path=str(art / f"smil-{i}.png"), omit_background=True)
            meta["svg"][i] = compare(Image.open(art / f"smil-{i}.png"), i, "smil")
        v.close()
        for fmt in ["png", "jpg", "bmp", "webp", "raster.png", "chrome.png"]:
            f = art / (("Eclipse-" if "." in fmt else "Eclipse.") + fmt)
            with Image.open(f) as im:
                im.load()
                assert im.format == {"jpg": "JPEG"}.get(fmt, fmt.split(".")[-1].upper())
                meta[fmt] = compare(im, 0, fmt)
        with Image.open(art / "Eclipse.gif") as im:
            assert im.n_frames == 90
            ms = 0
            meta["gif"] = {}
            for i in range(im.n_frames):
                im.seek(i)
                ms += im.info["duration"]
                if i in pick:
                    meta["gif"][i] = compare(im, i, "gif")
            assert ms == 3000
            meta["gif"]["delay_ms"] = ms
        for fmt in ("mp4", "webm"):
            fn = str(art / ("Eclipse." + fmt))
            report = json.loads(
                subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-count_frames",
                        "-select_streams",
                        "v:0",
                        "-show_entries",
                        "stream=codec_name,width,height,nb_read_frames,avg_frame_rate:format=duration",
                        "-of",
                        "json",
                        fn,
                    ]
                )
            )
            stream = report["streams"][0]
            assert (
                stream["width"] == 384
                and stream["height"] == 216
                and int(stream["nb_read_frames"]) == 90
            )
            assert abs(float(report["format"]["duration"]) - 3) < 0.005
            assert stream["avg_frame_rate"] == "30/1"
            meta[fmt] = {"ffprobe": report}
            raw = subprocess.check_output(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-i",
                    fn,
                    "-vf",
                    r"select=eq(n\,0)+eq(n\,45)+eq(n\,89)",
                    "-fps_mode",
                    "passthrough",
                    "-pix_fmt",
                    "rgb24",
                    "-f",
                    "rawvideo",
                    "-",
                ]
            )
            chunk = 384 * 216 * 3
            assert len(raw) == len(pick) * chunk
            for pos, i in enumerate(pick):
                meta[fmt][i] = compare(
                    Image.frombytes(
                        "RGB", (384, 216), raw[pos * chunk : pos * chunk + chunk]
                    ),
                    i,
                    fmt,
                )
        print(json.dumps(meta, ensure_ascii=False), flush=True)
        (art / "decoded-frames.json").write_text(
            json.dumps(meta, ensure_ascii=False, indent=2) + "\n"
        )

    with urlopen(host.rstrip("/") + "/api/info", timeout=10) as info:
        caps = json.load(info)["capabilities"]
    missing = [k for k in ("rust", "chrome", "ffmpeg", "pillow") if not caps.get(k)]
    missing += [k for k in ("ffmpeg", "ffprobe") if not shutil.which(k)]
    if not importlib.util.find_spec("PIL"):
        missing.append("Pillow for test client")
    output_ok = False
    for name, case, media in [
        ("live history · numeric drag, pan, empty reload", test_gest, False),
        ("pixels · rotation, signed resize, layout & files", test_transform, False),
        ("editable gradient · curves & handles", test_vec, False),
        ("groups · spacing, isolate, search", test_group, False),
        ("timeline · easing, clipboard, conflict, alignment", test_timeline, False),
        ("touch · pinch, hold, export, rotate", test_touch, False),
        ("migration · v2, four viewports", test_compare, False),
        ("layout · languages, themes, failed job retry", test_matrix, False),
        ("paint · commit, cancel, alpha & undo", test_paint, False),
        ("SVG · artboard, compound paths & gradient IDs", test_svgRound, False),
        ("keyboard · draw, keys, menu, IME & paths", test_keysFlow, False),
        ("projects · corrupt, future, fork, quota recovery", test_recovery, False),
        ("interruption · blur, system paste, file drop", test_interrupt, False),
        ("fallback · offline SVG/PNG, no EventSource", test_offline, False),
        ("mobile · custom PNG frame sequence & dock", test_png_sequence, False),
        ("unbroken blank to animated SVG · save & reopen", test_journey, False),
        ("eight downloads · restore & redownload", test_outputs, True),
        ("decode · SVG, stills, GIF & video timing", test_media_check, True),
    ]:
        if media and missing:
            results.append(("SKIP", name, "missing: " + ", ".join(missing)))
            continue
        if case == test_media_check and not output_ok:
            results.append(
                ("SKIP", name, "requires fresh downloads from preceding test")
            )
            continue
        keep = list(browser.contexts)
        errors.clear()
        start = time.monotonic()
        try:
            case()
            if errors:
                raise AssertionError(errors)
            if case == test_outputs:
                output_ok = True
            results.append(("PASS", name, f"{time.monotonic() - start:.2f} s"))
        except Exception as exc:  # noqa: BLE001 - one report for the whole matrix
            traceback.print_exc()
            results.append(("FAIL", name, f"{type(exc).__name__}: {exc}"))
            for ctx in browser.contexts:
                if ctx not in keep and ctx.pages:
                    ctx.pages[-1].screenshot(
                        path=str(out / (case.__name__ + "-failure.png")), timeout=4000
                    )
        finally:
            for ctx in browser.contexts:
                if ctx not in keep:
                    ctx.close()
