import { readFileSync } from "node:fs";
import { reference, keyTable } from "./shortcuts.mjs";
import { SHORTCUTS, actionFor } from "../js/core/shortcuts.js";
import { t } from "../js/i18n/index.js";
import { Emitter } from "../js/core/emitter.js";
import { ExportQueue } from "../js/net/queue.js";
import { sceneBounds } from "../js/core/elements.js";
import { groupSelection, selectLayer, distribute, guideTargets, snapGuide } from "../js/core/arrange.js";
import { parseContours, pointOnSegment, splitSegment, contoursData, moveNode } from "../js/core/curves.js";
import { newGradient, adjustGradient, handles, insertStop, gradientDefinition } from "../js/core/gradient.js";
import { captureKeys, planKeys, commitKeys, deleteKeys } from "../js/core/keys.js";
import { defaults, setAxis, outputPlan, exportRequest } from "../js/core/output.js";
import { Drafts, LEGACY_KEY, parseProject } from "../js/core/projects.js";
/** Document/SMIL regressions: use the public store and real writer. */
import assert from "node:assert/strict";
import { Scene, blankDocument } from "../js/core/scene.js";
import { History } from "../js/core/history.js";
import { createElement } from "../js/core/elements.js";
import { sceneToStaticSVG, sceneToSVG } from "../js/core/svg-export.js";

function fixture() {
  const scene = new Scene(),
    history = new History(scene);
  scene.add(createElement("rect", { x: 10, w: 60, h: 30, stroke: "#222", strokeWidth: 2 }));
  history.clear();
  return { scene, history };
}
export function studioTests(test) {
  test("gesture: undo/redo restores initial and final values", () => {
    const { scene: s, history: h } = fixture();
    for (const x of [20, 30, 40]) s.update({ x }, { live: true });
    s.commit("move");
    assert.equal(h.depth, 1);
    h.undo();
    assert.equal(s.primary().x, 10);
    h.redo();
    assert.equal(s.primary().x, 40);
    s.live();
    assert.equal(s.commit("move"), false);
    assert.equal(h.depth, 1);
  });
  test("gesture: cancellation and independent numeric edits", () => {
    const { scene: s, history: h } = fixture();
    s.update({ x: 40 });
    for (const x of [50, 60, 70]) s.update({ x }, { live: true });
    s.cancel();
    assert.equal(s.primary().x, 40);
    for (const x of [44, 48]) {
      s.update({ x }, { live: true });
      s.commit("prop");
    }
    assert.equal(h.depth, 3);
    h.undo();
    assert.equal(s.primary().x, 44);
  });
  test("animation: seven properties, explicit targets, first/middle/end", () => {
    const { scene: s } = fixture(),
      e = s.primary();
    s.doc.canvas.duration = 1;
    for (const [k, v] of Object.entries({
      x: 70,
      y: 10,
      rotation: 90,
      scaleX: 2,
      scaleY: 0.5,
      opacity: 0.5,
      strokeWidth: 12,
    })) {
      e.keys[k] = [
        { t: 0, v: e[k], e: "linear" },
        { t: 1, v, e: "linear" },
      ];
    }
    for (const [t, v] of [
      [0, 2],
      [0.5, 7],
      [1, 12],
    ])
      assert.ok(sceneToStaticSVG(s, t).includes('stroke-width="' + v + '"'));
    const svg = sceneToSVG(s);
    const width = svg.match(/<animate [^>]*attributeName="stroke-width"[^>]*>/)?.[0];
    assert.ok(width, "missing animated stroke-width");
    const values = width
      .match(/values="([^"]+)"/)[1]
      .split(";")
      .map(Number);
    assert.deepEqual([values[0], values[(values.length - 1) / 2], values.at(-1)], [2, 7, 12]);
    for (const m of svg.matchAll(/data-svgen-parent="([^"]+)"/g)) assert.ok(svg.includes(' id="' + m[1] + '"'));
    assert.match(sceneToSVG(s, { width: 640, height: 360 }), /viewBox="0 0 1280 720"/);
  });

  test("gesture: one capture, one final snapshot; locks cannot be modified in bulk", () => {
    const { scene: s, history: h } = fixture();
    const locked = createElement("rect", { locked: true, x: 123 });
    s.add(locked);
    const original = s.snapshot.bind(s);
    let calls = 0;
    s.snapshot = () => {
      calls++;
      return original();
    };
    s.select(s.elements.map((e) => e.id));
    for (let i = 0; i < 200; i++) s.update({ x: i }, { live: true });
    s.commit("gesture");
    assert.equal(calls, 2);
    assert.equal(locked.x, 123);
    s.toggleKey(locked.id, "x", 1);
    assert.deepEqual(locked.keys, {});
    s.remove(s.selection);
    assert.equal(s.elements.length, 1);
    assert.equal(s.elements[0].id, locked.id);
    h.undo();
    assert.equal(s.elements.length, 2);
  });
  test("animated output: playhead default, hold boundary, long timeline", () => {
    const { scene: s } = fixture();
    const el = s.primary();
    s.doc.canvas.duration = 42;
    el.keys.strokeWidth = [
      { t: 0, v: 1, e: "hold" },
      { t: 1.025, v: 12, e: "out" },
      { t: 42, v: 4 },
    ];
    s.setTime(1.025);
    assert.ok(sceneToStaticSVG(s).includes('stroke-width="12"'));
    const xml = sceneToSVG(s, { fps: 30 });
    const animation = xml.match(/<animate [^>]*attributeName="stroke-width"[^>]*>/)[0];
    const times = animation
      .match(/keyTimes="([^"]+)"/)[1]
      .split(";")
      .map((t) => 42 * Number(t));
    const values = animation
      .match(/values="([^"]+)"/)[1]
      .split(";")
      .map(Number);
    assert.ok(values.length > 1260);
    const boundary = times.findIndex((t) => Math.abs(t - 1.025) < 1e-7);
    assert.equal(values[boundary], 12);
    assert.equal(values[boundary - 1], 1);
    assert.ok(times[boundary] - times[boundary - 1] < 0.000002);
    assert.ok(sceneToSVG(s, { start: 1.025, duration: 1 }).includes('stroke-width="12"'));
  });
  class Storage {
    data = new Map();
    get length() {
      return this.data.size;
    }
    key(i) {
      return [...this.data.keys()][i];
    }
    getItem(k) {
      return this.data.get(k) ?? null;
    }
    setItem(k, v) {
      if (this.full) throw new Error("quota");
      this.data.set(k, v);
    }
    removeItem(k) {
      this.data.delete(k);
    }
  }
  test("drafts: migrate legal empty v2, preserve name, size, background and old slot", () => {
    const db = new Storage();
    const json = JSON.stringify({
      version: 2,
      scene: {
        version: 2,
        elements: [],
        name: "云",
        canvas: { width: 555, height: 222, background: "#abcdef" },
      },
    });
    db.setItem(LEGACY_KEY, json);
    const d = new Drafts(db).boot(() => assert.fail("demo over empty draft"));
    assert.equal(d.version, 3);
    assert.equal(d.name, "云");
    assert.deepEqual([d.canvas.width, d.canvas.height, d.canvas.background], [555, 222, "#abcdef"]);
    assert.equal(db.getItem(LEGACY_KEY), json);
    assert.equal(new Drafts(db).boot().name, "云");
    const old = parseProject({
      version: 1,
      layers: [
        {
          type: "rounded",
          x: 5,
          keys: {
            x: [
              [0, 7],
              [1, 9],
            ],
          },
        },
      ],
    });
    assert.equal(old.elements[0].keys.x[1].v, 9);
  });
  test("drafts: separate slots, previous version, delayed writes invalidated, quota retry", () => {
    const db = new Storage(),
      manager = new Drafts(db);
    const a = blankDocument();
    a.name = "First";
    assert.ok(manager.write(a));
    a.name = "Edit";
    assert.ok(manager.write(a));
    assert.ok(manager.list().some((x) => x.name === "First" && x.backup));
    manager.schedule(() => assert.fail("delayed overwrite"), 0);
    manager.switchTo();
    assert.ok(manager.write(blankDocument()));
    assert.equal(manager.list().filter((x) => x.id).length, 2);
    db.full = true;
    assert.equal(manager.write(a), false);
    assert.equal(manager.state, "failed");
    assert.equal(new Drafts(db).boot().name, "");
    db.full = false;
    assert.equal(manager.write(a), true);
    assert.equal(new Drafts(db).boot().name, "Edit");
  });
  test("drafts: malformed, non-finite and newer projects never replace the current one", () => {
    const db = new Storage();
    db.setItem(LEGACY_KEY, "broken");
    const d = new Drafts(db);
    assert.equal(d.boot(() => assert.fail("demo over damage")).elements.length, 0);
    assert.equal(d.state, "damaged");
    assert.equal(db.getItem(LEGACY_KEY), "broken");
    for (const bad of [
      "{}",
      { version: 99, scene: blankDocument() },
      { elements: [{ type: "rect", x: Infinity }] },
      { elements: [], canvas: { width: null } },
      { elements: [{ type: "path", points: [[null, 7]] }] },
    ]) {
      assert.throws(() => parseProject(bad));
    }
  });
  test("drafts: changes from a second open tab fork instead of overwriting", () => {
    const db = new Storage(),
      a = new Drafts(db),
      doc = blankDocument();
    doc.name = "Seed";
    assert.ok(a.write(doc));
    const b = new Drafts(db),
      other = b.boot();
    doc.name = "Alice";
    other.name = "Bob";
    assert.ok(a.write(doc));
    assert.ok(b.write(other));
    assert.notEqual(a.id, b.id);
    assert.deepEqual(
      a
        .list()
        .filter((d) => d.id)
        .map((d) => d.name)
        .sort(),
      ["Alice", "Bob"],
    );
  });
  test("path: repeated cubic editing keeps de Casteljau subdivision exact", () => {
    const [original] = parseContours("M0 7 C 55 119 -46 99 150 20");
    const contour = structuredClone(original);
    const node = splitSegment(contour, 0, 0.31);
    assert.ok(node.smooth);
    assert.equal(contour.nodes.length, 3);
    for (let i = 0; i <= 100; i++) {
      const t = i / 100;
      const point = pointOnSegment(contour, t <= 0.31 ? 0 : 1, t <= 0.31 ? t / 0.31 : (t - 0.31) / 0.69);
      const ref = pointOnSegment(original, 0, t);
      assert.ok(Math.hypot(point[0] - ref[0], point[1] - ref[1]) < 1e-10);
    }
    const round = parseContours(contoursData([contour]))[0];
    assert.ok(round.nodes[1].out);
    assert.ok(round.nodes[1].in);
    const delta = round.nodes[1].in[0] - round.nodes[1].x;
    moveNode(round.nodes[1], 125, -3);
    assert.ok(Math.abs(round.nodes[1].in[0] - 125 - delta) < 1e-9);
  });
  test("gradient: non-square object and skew preserve dragged radial centre and radius", () => {
    const g = newGradient("radial", "rgba(30,10,20,.2)"),
      b = { x: 10, y: 5, w: 120, h: 40 };
    g.matrix = [1, 0.2, -0.1, 0.5, 0.4, 0.05];
    const [a, z] = handles(g, b);
    adjustGradient(g, b, 0, [33, 85]);
    const [start, end] = handles(g, b);
    assert.ok(Math.hypot(start[0] - 33, start[1] - 85) < 1e-10);
    assert.ok(Math.hypot(start[0] - end[0] - a[0] + z[0], start[1] - end[1] - a[1] + z[1]) < 1e-9);
    assert.equal(insertStop(g, 0.25), 1);
    assert.ok(Math.abs(g.stops[1].opacity - 0.4) < 1e-6);
    assert.match(gradientDefinition("g", g), /<radialGradient id="g"[^>]+gradientTransform=/);
  });
  test("gradient: duplication, references and project round-trip are independent", () => {
    const { scene: s } = fixture();
    const el = s.primary();
    el.gradient = newGradient("linear", "#cbff4d");
    s.duplicate(el.id);
    const copy = s.primary();
    copy.gradient.stops[0].color = "#ff0000";
    assert.notEqual(el.gradient.stops[0].color, copy.gradient.stops[0].color);
    assert.deepEqual(parseProject(s.doc).elements[0].gradient, el.gradient);
    const xml = sceneToStaticSVG(s);
    const ids = [...xml.matchAll(/<linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, 2);
    for (const id of ids) assert.ok(xml.includes("url(#" + id + ")"));
  });
  test("groups: nested/locked refusal, inner selection, undo and unchanged animation", () => {
    const { scene: s, history: h } = fixture();
    const a = s.primary(),
      b = createElement("ellipse", { x: -99, scaleX: -2 });
    a.keys.x = [
      { t: 0, v: 10 },
      { t: 1, v: 90 },
    ];
    s.add(b);
    s.select([a.id, b.id]);
    h.clear();
    const before = sceneToStaticSVG(s, 0.45);
    assert.equal(groupSelection(s, "Orbit"), undefined);
    const group = a.group;
    assert.ok(group && group === b.group);
    assert.equal(groupSelection(s, "Nest"), "nested");
    assert.equal(sceneToStaticSVG(s, 0.45), before);
    selectLayer(s, a, { inner: true });
    assert.deepEqual(s.selection, [a.id]);
    b.locked = true;
    assert.equal(groupSelection(s, "", true), "locked");
    assert.equal(b.group, group);
    b.locked = false;
    selectLayer(s, b);
    assert.equal(s.selection.length, 2);
    groupSelection(s, "", true);
    h.undo();
    assert.equal(s.element(a.id).group, group);
    h.undo();
    assert.equal(sceneToStaticSVG(s, 0.45), before);
  });
  test("distribution uses signed bounds and shifts the whole track", () => {
    const { scene: s } = fixture(),
      a = s.primary(),
      b = createElement("rect", { x: 145, w: 25, h: 20, scaleX: -1.5, rotation: 21 }),
      c = createElement("rect", { x: 500, w: 15, h: 40 });
    b.keys.x = [
      { t: 0, v: b.x },
      { t: 1, v: b.x + 70 },
    ];
    s.add(b);
    s.add(c);
    s.select([a.id, b.id, c.id]);
    assert.ok(distribute(s, "x"));
    const [l, m, r] = [a, b, c].map((item) => sceneBounds(s.resolve(item, 0)));
    assert.ok(Math.abs(m.x - l.x - l.w - (r.x - m.x - m.w)) < 1e-9);
    assert.ok(Math.abs(b.keys.x[1].v - b.keys.x[0].v - 70) < 1e-9);
    assert.equal(b.keys.x[0].v, b.x);
    c.visible = false;
    const targets = guideTargets(s, [a, b]);
    assert.deepEqual(targets.x.stationary, [0, 640, 1280]);
    assert.deepEqual(snapGuide({ moving: [10, 30], stationary: [21, 80] }, 10, 2), {
      dist: 1,
      line: 21,
      delta: 11,
    });
    assert.equal(snapGuide({ moving: [10, 30], stationary: [21, 80] }, 8, 2), null);
  });
  test("key planner: crossed keys survive, only the committed target is replaced", () => {
    const { scene: s, history: h } = fixture(),
      el = s.primary(),
      id = el.id;
    el.keys.x = [0, 0.5, 1, 1.5].map((t, i) => ({ t, v: 10 + i, e: "linear" }));
    el.keys.y = [{ t: 0.25, v: 50, e: "custom", b: [0.2, 0.3, 0.8, 0.55] }];
    const refs = [
      { id, prop: "x", t: 0 },
      { id, prop: "y", t: 0.25 },
    ];
    const sources = captureKeys(s, refs),
      before = s.snapshot();
    const plan = planKeys(s, sources, 1.5);
    assert.deepEqual(plan.conflicts, [{ id, prop: "x", t: 1.5 }]);
    assert.equal(s.snapshot(), before);
    const moved = commitKeys(s, plan);
    assert.equal(h.depth, 1);
    assert.deepEqual(
      el.keys.x.map((k) => k.v),
      [11, 12, 10],
    );
    assert.equal(el.keys.y[0].t, 1.75);
    const copy = planKeys(s, captureKeys(s, moved), 10, { copy: true });
    assert.equal(copy.delta, s.canvas.duration - 1.75);
    const pasted = commitKeys(s, copy);
    assert.equal(el.keys.y.length, 2);
    el.keys.y[1].b[0] = 0.4;
    assert.equal(el.keys.y[0].b[0], 0.2);
    assert.ok(deleteKeys(s, pasted));
    assert.equal(el.keys.y.length, 1);
    h.undo();
    h.undo();
    h.undo();
    assert.deepEqual(
      s.primary().keys.x.map((k) => k.v),
      [10, 11, 12, 13],
    );
  });
  test("output: mixed script warnings, missing capabilities, capped GIF and invalid range", () => {
    const { scene: s } = fixture();
    s.add(createElement("text", { text: "Éclipse / 轨道" }));
    const o = defaults(s.canvas),
      caps = { chrome: false, firefox: false, pillow: false, ffmpeg: false };
    setAxis(o, "width", 640);
    assert.equal(o.height, 360);
    Object.assign(o, { format: "gif", fps: 60, engine: "raster", range: "custom", start: 0.25, end: 1.25 });
    const gif = outputPlan(s.doc, o, caps);
    assert.equal(gif.fps, 50);
    assert.equal(gif.frames, 50);
    assert.ok(gif.warnings.length > 0);
    assert.ok(gif.errors.length > 0);
    const video = outputPlan(s.doc, { ...o, format: "mp4", width: 641, height: 361 }, caps);
    assert.deepEqual([video.width, video.height], [642, 362]);
    assert.ok(video.errors.length >= 2);
    const invalid = outputPlan(s.doc, { ...o, format: "svg", start: 2 }, caps);
    assert.throws(() => exportRequest(s, invalid));
    const svg = outputPlan(s.doc, { ...o, format: "svg" }, caps, false);
    assert.equal(svg.errors.length, 0);
    assert.match(exportRequest(s, svg).svg, /轨道/);
  });
  test("jobs: null expiry must not evict a long-running job on the next tick", () => {
    const q = Object.create(ExportQueue.prototype);
    q.ids = ["live", "expired", "running", "valid"];
    q.jobs = new Map([
      ["live", { state: "queued", expires: null }],
      ["expired", { state: "done", expires: 0 }],
      ["running", { state: "running", expires: null }],
      ["valid", { state: "done", expires: Date.now() / 1000 + 30 }],
    ]);
    q.writeIds = () => {};
    q.emit = () => {};
    q.prune();
    assert.deepEqual(q.ids, ["live", "running", "valid"]);
  });
  test("events: locale rebuilds do not retain panel listeners", () => {
    const e = new Emitter();
    let count = 0;
    for (let i = 0; i < 100; i++) {
      const panel = e.scoped(() => {
        e.on("time", () => count++);
        return {};
      });
      e.emit("time");
      panel.unsubscribe();
      panel.unsubscribe();
    }
    assert.equal(count, 100);
    assert.equal(e.emit("time"), false);
  });
  test("keys: all registry values are localized; aliases, zoom and IME are unambiguous", () => {
    const names = new Set();
    for (const [section, entries] of SHORTCUTS) {
      for (const locale of ["en", "zh"]) assert.notEqual(t(section, null, locale), section);
      for (const [key, id] of entries) {
        assert.ok(!names.has(key));
        names.add(key);
        for (const locale of ["en", "zh"]) assert.notEqual(t(id, null, locale), id);
      }
    }
    assert.equal(actionFor({ key: "O", ctrlKey: true, shiftKey: true }), "file.importSvg");
    assert.equal(actionFor({ key: "o", altKey: true }), "view.onion");
    assert.equal(actionFor({ key: "@", shiftKey: true }), "view.focusSelection");
    assert.equal(actionFor({ key: "F3" }), "layers.search");
    assert.equal(actionFor({ key: " ", isComposing: true }), undefined);
  });

  test("PNG sequence: interval, frame count, alpha and no FFmpeg requirement", () => {
    const { scene } = fixture();
    const o = {
      ...defaults(scene.canvas),
      format: "png",
      frame: "sequence",
      range: "custom",
      start: 0.25,
      end: 0.75,
      fps: 8,
    };
    const plan = outputPlan(scene.doc, o, { ffmpeg: false });
    assert.equal(plan.format, "zip");
    assert.equal(plan.video, false);
    assert.equal(plan.frames, 4);
    assert.equal(plan.background, null);
    assert.equal(exportRequest(scene, plan).duration, 0.5);
  });
  test("recovery rejects malformed work areas, playheads and dash arrays", () => {
    for (const bad of [
      { time: NaN },
      { time: Infinity },
      { range: [0, "NaN"] },
      { range: [0, null] },
      { range: [0.1, 0.1] },
      { elements: [{ type: "rect", dashArray: [2, NaN] }] },
    ]) {
      assert.throws(() => parseProject({ elements: [], ...bad }));
    }
  });
  test("events: failed construction detaches every scoped listener", () => {
    const e = new Emitter();
    assert.throws(() =>
      e.scoped(() => {
        e.on("time", () => {});
        throw Error("aborted render");
      }),
    );
    assert.equal(e.emit("time"), false);
  });
  test("shortcuts: both README tables match the live bindings", () => {
    for (const locale of ["zh", "en"])
      assert.ok(
        readFileSync(reference(locale), "utf8").includes(keyTable(locale)),
        "Regenerate keyboard tables: node frontend/tests/shortcuts.mjs --write",
      );
  });
  test("example: source stays editable and regenerates the delivered animation", () => {
    const saved = parseProject(
      readFileSync(new URL("../../examples/Eclipse.svgen.json", import.meta.url), "utf8"),
    );
    const expected = readFileSync(new URL("../../examples/Eclipse.svg", import.meta.url), "utf8");
    assert.deepEqual(
      [saved.canvas.width, saved.canvas.height, saved.canvas.duration, saved.canvas.fps],
      [1280, 720, 3, 30],
    );
    assert.equal(sceneToSVG(saved), expected);
    assert.ok(saved.elements.some((e) => e.fillRule === "evenodd" && e.contours?.length > 1));
  });
}
