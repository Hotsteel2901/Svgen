/** Regressions for the second workbench. Pure equations snap to document
 * boundaries; the companion Playwright tests drive the same tools by hand. */
import assert from "node:assert/strict";
import { Scene } from "../js/core/scene.js";
import { History } from "../js/core/history.js";
import { createElement, applySize, geometryChanged, pathData, toScene } from "../js/core/elements.js";
import { parseProject, encodeProject } from "../js/core/projects.js";
import { sceneToStaticSVG, sceneToSVG } from "../js/core/svg-export.js";
import { NumberSlots, slotKey, cleanBindings } from "../js/core/slots.js";
import { compoundPreview, mirrorSelection } from "../js/core/compound.js";
import { forwardPoint, inversePoint, applyMatrixToPoint, toMatrix } from "../js/core/transform.js";
import { contoursData, parseContours, pointOnSegment } from "../js/core/curves.js";
import { guideTargets, snapGuide, groupSelection } from "../js/core/arrange.js";
import { sampleTrack } from "../js/core/anim.js";
import { FIGURES, figureGeometry, recipe, updateFigure, matchingRecipe } from "../js/core/figures.js";
import {
  PALETTES,
  figureLayer,
  ramp,
  applyPalette,
  captureStyle,
  applyStyle,
  repeatCopies,
  repeatPlan,
  cutout,
  selectionBounds,
  alignCanvas,
  ComponentShelf,
  addGuides,
  namedMarker,
  validateInsert,
} from "../js/core/atelier.js";
import { TEMPLATES, template } from "../js/core/templates.js";
import { MOTIONS, planMotion, applyMotion, retime, motionPath } from "../js/core/motion.js";
import { documentInks, replaceInks, commitInks, contrastRatio } from "../js/core/inks.js";
import { atlasPlan, cellAt } from "../js/core/atlas.js";

function near(a, b, tol = 1e-5) {
  assert.ok(Math.abs(a - b) < tol, `${a} differs from ${b} by ${Math.abs(a - b)}`);
}
function fixture(...kinds) {
  const s = new Scene(),
    hist = new History(s);
  s.addMany(
    (kinds.length ? kinds : ["gear"]).map((name, i) =>
      figureLayer(name, { x: 100 + 190 * i, y: 140, size: 72 }),
    ),
  );
  hist.clear();
  return { s, hist };
}
const key = (t, v, e = "linear") => ({ t, v, e });
function db() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i],
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}
function extrema(spec, edge) {
  return Object.fromEntries(spec.params.map((p) => [p.key, p[edge]]));
}

export function creativeTests(test) {
  test("figures: 40 generators at default, min, max; closed/open and v3 round-trip", () => {
    assert.equal(FIGURES.length, 40);
    assert.equal(new Set(FIGURES.map((s) => s.kind)).size, 40);
    for (const spec of FIGURES)
      for (const edge of ["value", "min", "max"]) {
        const el = figureLayer(spec.kind, { params: extrema(spec, edge) });
        assert.equal(el.closed, !spec.open, spec.kind);
        const d = pathData(el);
        assert.ok(/^M/.test(d) && !/(NaN|Infinity|undefined)/.test(d), spec.kind);
        assert.ok(
          el.contours.every((c) => c.nodes.length >= 2),
          spec.kind,
        );
        assert.equal(parseContours(d).length, el.contours.length);
        const restored = parseProject(JSON.stringify({ elements: [el] })).elements[0];
        assert.deepEqual(restored.figure, el.figure);
        assert.equal(pathData(restored), d);
        assert.deepEqual(matchingRecipe(JSON.stringify(el.figure), d)?.figure, el.figure);
        const xml = sceneToStaticSVG({
          canvas: { width: 320, height: 160, fps: 30, duration: 3 },
          elements: [el],
        });
        assert.match(xml, /data-svgen-figure=/);
        assert.ok(!/NaN|Infinity|undefined/.test(xml), spec.kind);
      }
  });
  test("figures: per-parameter extremes keep all independent combinations finite", () => {
    for (const spec of FIGURES) {
      const grid = spec.params.reduce(
        (all, p) => all.flatMap((v) => [p.min, p.max].map((n) => ({ ...v, [p.key]: n }))),
        [{}],
      );
      for (const params of grid) {
        const r = figureGeometry(recipe(spec.kind, params, 104.8, 207.21));
        assert.ok(Number.isFinite(r.w + r.h) && r.w >= 1 && r.h >= 1, spec.kind);
        assert.ok(!/NaN|Infinity/.test(contoursData(r.contours)));
      }
    }
  });
  test("figures: geometry wins over forged, invalid and stale recipes", () => {
    const f = figureLayer("gear");
    assert.equal(matchingRecipe(JSON.stringify(f.figure), "M0 0L4 4"), undefined);
    assert.equal(matchingRecipe("not JSON", pathData(f)), undefined);
    assert.throws(() => recipe("constructor", {}));
    assert.throws(() => recipe("gear", { count: Infinity }));
    assert.throws(() => recipe("gear", {}, 1e8, 1));
    assert.equal(recipe("gear", { count: 1e6 }).params.count, 32);
    assert.throws(() => parseProject({ elements: [{ ...f, figure: { ...f.figure, kind: "unknown" } }] }));
  });
  test("figures: scale from canonical geometry, then detach and undo a node edit", () => {
    const { s, hist } = fixture("crescent"),
      el = s.primary();
    applySize(el, 224, 350);
    const base = pathData(el);
    updateFigure(el, { phase: 50 });
    updateFigure(el, { phase: 20 });
    assert.equal(pathData(el), base);
    s.mutate("node", () => {
      el.contours[0].nodes[0].x += 15;
      geometryChanged(el);
    });
    assert.equal(s.primary().figure, undefined);
    hist.undo();
    assert.equal(s.primary().figure.kind, "crescent");
    assert.equal(pathData(s.primary()), base);
    hist.redo();
    assert.ok(!s.primary().figure);
  });
  test("templates: eight bilingual source documents, independent tracks and real SVG", () => {
    assert.deepEqual(TEMPLATES.map(t=>t.kind),["beacon","tide","pulse","tickets","luma","marks","loader","eclipse"]);
    for (const t of TEMPLATES)
      for (const locale of ["zh", "en"]) {
        const doc = template(t.kind, locale),
          copy = template(t.kind, locale);
        assert.equal(doc.canvas.width, t.width);
        assert.equal(doc.canvas.height, t.height);
        assert.ok(doc.elements.length >= 3);
        assert.ok(
          doc.elements.some((el) => Object.keys(el.keys).length),
          t.kind,
        );
        const xml = sceneToSVG(parseProject(JSON.stringify(doc)));
        assert.match(xml, /<animate/);
        assert.ok(!/NaN|Infinity/.test(xml));
        const name = copy.elements[0].name;
        doc.elements[0].name = "test";
        assert.equal(copy.elements[0].name, name);
      }
  });
  test("palettes: 16 ramps work for fill, stroke, reverse and cycling by paint order", () => {
    const { s } = fixture("gear", "ring", "spark");
    s.select(s.selection.slice().reverse());
    assert.equal(PALETTES.length, 16);
    for (const p of PALETTES) {
      applyPalette(s, p, "linear", "fill", true);
      applyPalette(s, p, "radial", "stroke");
      const [a, b] = s.elements;
      assert.notEqual(a.gradient, b.gradient);
      assert.equal(a.gradient.stops[0].color, p.colors.at(-1));
      assert.equal(a.strokeGradient.type, "radial");
      assert.equal(a.strokeGradient.stops.at(-1).offset, 1);
      applyPalette(s, p, "sequence");
      assert.equal(a.gradient, null);
      assert.equal(a.fill, p.colors[0]);
      assert.equal(b.fill, p.colors[1]);
    }
  });
  test("style clipboard: preserves keyed widths and separates mutable gradients", () => {
    const { s, hist } = fixture("gear", "ring", "starburst");
    const [a, b, c] = s.elements;
    c.locked = true;
    a.stroke = "#666";
    a.gradient = ramp(["#abc", "#fff"]);
    a.strokeWidth = 22;
    b.strokeWidth = 8;
    b.keys.strokeWidth = [key(0, 17)];
    s.select([b.id, c.id]);
    applyStyle(s, captureStyle(a));
    a.gradient.stops[0].color = "#000";
    assert.equal(b.gradient.stops[0].color, "#abc");
    assert.equal(c.gradient, null);
    assert.equal(b.strokeWidth, 8);
    assert.equal(b.keys.strokeWidth[0].v, 17);
    hist.undo();
    assert.equal(s.elements[1].gradient, null);
  });
  test("document ink: matches equivalent RGB, keeps alpha and skips hidden/locked layers", () => {
    const { s, hist } = fixture("gear", "pin", "tag", "ring");
    const [a, b, c, d] = s.elements;
    a.fill = "#abc";
    a.stroke = "rgba(170,187,204,0.5)";
    b.gradient = ramp(["#aabbcc", "#aaaaaa", "#abc"]);
    b.gradient.stops[2].opacity = 0.25;
    c.fill = d.fill = "#abc";
    c.visible = false;
    d.locked = true;
    assert.deepEqual(documentInks(s.doc), [
      ["#aabbcc", 4],
      ["#aaaaaa", 1],
    ]);
    const patches = replaceInks(s.doc, "#abc", "#4477aa");
    assert.equal(patches.size, 2);
    assert.equal(a.fill, "#abc");
    assert.equal(b.gradient.stops[0].color, "#aabbcc");
    commitInks(s, patches);
    assert.equal(a.fill, "#4477aa");
    assert.match(a.stroke, /0\.5/);
    assert.equal(b.gradient.stops[2].opacity, 0.25);
    assert.equal(c.fill, "#abc");
    assert.equal(d.fill, "#abc");
    assert.equal(hist.depth, 1);
    hist.undo();
    assert.equal(s.elements[0].fill, "#abc");
    near(contrastRatio("#fff", "#000"), 21);
    near(contrastRatio("#556677", "#556677"), 1);
    s.select(s.elements[0].id);
    assert.equal(replaceInks(s.doc, "#abc", "#445566", true).size, 1);
  });
  test("repeat: grids isolate groups, reuse keyed offsets and undo once", () => {
    const { s, hist } = fixture("spark", "gear");
    groupSelection(s, "family");
    const [a, b] = s.elements;
    a.keys.x = [key(0, 42), key(2, 120)];
    s.setTime(1);
    hist.clear();
    const bounds = selectionBounds(s);
    const copies = repeatCopies(s, { mode: "grid", columns: 3, rows: 2, gap: 8 });
    assert.equal(copies.length, 10);
    assert.equal(s.selection.length, 10);
    assert.equal(new Set(copies.map((c) => c.group)).size, 5);
    assert.ok(!copies.some((el) => el.group === b.group));
    near(copies[0].keys.x[0].v, 42 + bounds.w + 8);
    near(copies[0].keys.x[1].v, 120 + bounds.w + 8);
    assert.equal(hist.depth, 1);
    hist.undo();
    assert.equal(s.elements.length, 2);
  });
  test("repeat: radial and stepped copies respect multi-layer pivot and rotation keys", () => {
    const { s } = fixture("gear", "heart");
    s.elements[0].keys.rotation = [key(0, 5), key(2, 10)];
    const before = selectionBounds(s);
    const clones = repeatCopies(s, { mode: "radial", count: 4, radius: 120 });
    const first = selectionBounds(s, clones.slice(0, 2));
    near(first.x + first.w / 2, before.x + before.w / 2 + 120);
    near(first.y + first.h / 2, before.y + before.h / 2 + 120);
    near(clones[0].keys.rotation[1].v, 100);
    s.select(s.elements[0].id);
    const extra = repeatCopies(s, { mode: "step", count: 4, dx: 15, dy: -20, angle: 10 });
    near(extra.at(-1).keys.rotation[0].v, 35);
    near(extra.at(-1).x, s.elements[0].x + 45);
  });
  test("repeat: invalid inputs cannot create partial or oversized jobs", () => {
    const { s, hist } = fixture("gear");
    const before = s.snapshot();
    for (const args of [
      { rows: 1, columns: 1 },
      { columns: 2.5 },
      { rows: 17, columns: 16 },
      { dx: Infinity },
      { radius: -1 },
      { mode: "bogus" },
    ])
      assert.throws(() => repeatPlan(s, args));
    assert.throws(() => validateInsert(s, [s.primary()]));
    assert.equal(s.snapshot(), before);
    assert.equal(hist.depth, 0);
  });
  test("alignment: an animated group is a single subject on all seven anchors", () => {
    for (const [mode, coord] of [
      ["left", "x"],
      ["right", "x"],
      ["middle", "x"],
      ["top", "y"],
      ["bottom", "y"],
      ["vertical", "y"],
      ["center", "xy"],
    ]) {
      const { s } = fixture("heart", "wave");
      s.primary().keys.x = [key(0, 0), key(1, 50)];
      s.setTime(0.5);
      alignCanvas(s, mode);
      const b = selectionBounds(s);
      if (coord.includes("x"))
        near(b.x, mode === "left" ? 0 : (s.canvas.width - b.w) / (mode === "right" ? 1 : 2));
      if (coord.includes("y"))
        near(b.y, mode === "top" ? 0 : (s.canvas.height - b.h) / (mode === "bottom" ? 1 : 2));
      near(s.primary().keys.x[1].v - s.primary().keys.x[0].v, 50);
    }
  });
  test("guides: subpixel deduplication, hidden guide exclusion and rejection atomically", () => {
    const { s, hist } = fixture("gear");
    addGuides(s, [
      { axis: "x", at: 123.12344 },
      { axis: "x", at: 123.12345 },
      { axis: "y", at: 122 },
    ]);
    assert.equal(s.doc.guideLines.length, 2);
    assert.ok(guideTargets(s, s.elements).x.stationary.includes(123.123));
    const g = guideTargets(s, s.elements).x;
    near(snapGuide(g, 123.123 - g.moving[1] + 0.2, 1).line, 123.123);
    s.doc.showGuides = false;
    assert.ok(!guideTargets(s, s.elements).x.stationary.includes(123.123));
    assert.throws(() => addGuides(s, [{ axis: "z", at: 34 }]));
    assert.throws(() =>
      addGuides(
        s,
        Array.from({ length: 129 }, (_, at) => ({ axis: "y", at })),
      ),
    );
    assert.equal(hist.depth, 1);
  });
  test("timeline cues: ordered, unique and immutable on invalid input; project round-trip", () => {
    const { s, hist } = fixture();
    namedMarker(s, "test-cue-7D6", 1.75);
    namedMarker(s, "early", 0.5);
    namedMarker(s, "new", 0.50003);
    assert.deepEqual(s.doc.markers, [
      { name: "new", at: 0.5 },
      { name: "test-cue-7D6", at: 1.75 },
    ]);
    assert.throws(() => namedMarker(s, "   ", 1));
    assert.throws(() => namedMarker(s, "outside", 20));
    assert.equal(hist.depth, 3);
    addGuides(s, [{ axis: "x", at: 54 }]);
    const doc = parseProject(s.snapshot());
    assert.deepEqual(doc.markers, s.doc.markers);
    assert.deepEqual(doc.guideLines, s.doc.guideLines);
    const xml = sceneToStaticSVG(s);
    assert.ok(!xml.includes("guideLines") && !xml.includes("test-cue-7D6"));
    assert.throws(() => parseProject({ ...doc, markers: [{ name: "invalid", at: "n/a" }] }));
  });
  test("components: independent editable copies and group IDs; failed storage is not a success", () => {
    const { s } = fixture("gear", "spark");
    groupSelection(s, "motif");
    s.primary().keys.y = [key(0, 9), key(1, 24)];
    const storage = db(),
      shelf = new ComponentShelf(storage),
      k = shelf.save(s, "齿轮与亮星");
    const doc = shelf.list()[0].doc;
    assert.equal(doc.name, "齿轮与亮星");
    shelf.insert(s, doc);
    shelf.insert(s, doc);
    assert.equal(new Set(s.elements.map((e) => e.group)).size, 3);
    const b = selectionBounds(s);
    near(b.x + b.w / 2, s.canvas.width / 2);
    assert.equal(s.primary().keys.y.length, 2);
    shelf.remove("not-a-component");
    assert.equal(storage.length, 1);
    storage.setItem("svgen.shelf.v1:broken", "{");
    assert.ok(shelf.list().some((r) => r.error));
    shelf.remove(k);
    assert.equal(storage.length, 1);
    storage.setItem = () => {
      throw new Error("quota");
    };
    assert.throws(() => shelf.save(s, "new"), /quota/);
  });
  test("cutout: frozen pose, transparent padded box, excludes hidden art and editor metadata", () => {
    const { s } = fixture("gear", "spark");
    const [a, b] = s.elements;
    a.keys.rotation = [key(0, 0), key(2, 120)];
    a.stroke = "#000";
    a.strokeWidth = 10;
    a.scaleX = 2;
    a.skew = 0.4;
    b.visible = false;
    s.setTime(1);
    const original = s.snapshot(),
      part = cutout(s);
    assert.equal(s.snapshot(), original);
    assert.equal(part.elements.length, 1);
    assert.equal(part.canvas.background, null);
    assert.equal(part.elements[0].rotation, 60);
    assert.deepEqual(part.elements[0].keys, {});
    assert.ok(part.canvas.width > 120);
    assert.ok(!sceneToStaticSVG(part).includes("<animate"));
    s.clearSelection();
    assert.throws(() => cutout(s));
  });
  test("duplicate: handles reverse click order, names, keyed position and logical grouping", () => {
    const { s } = fixture("spark", "gear");
    groupSelection(s, "pair");
    const [a, b] = s.elements;
    a.name = b.name = "part";
    a.keys.x = [key(0, 8)];
    const clones = s.duplicate([b.id, a.id]);
    assert.deepEqual(
      clones.map((e) => e.figure.kind),
      ["spark", "gear"],
    );
    assert.notEqual(clones[0].name, clones[1].name);
    assert.equal(clones[0].keys.x[0].v, 32);
    assert.notEqual(clones[0].group, a.group);
    assert.equal(clones[0].group, clones[1].group);
  });
  test("motion: preview, 15 real keyframe presets, project reload, SVG output and undo", () => {
    assert.equal(MOTIONS.length, 15);
    for (const { kind } of MOTIONS) {
      const { s, hist } = fixture("gear", "curve-arrow");
      const [el, guide] = s.elements;
      s.select(el.id);
      const before = s.snapshot(),
        opt = { guide: guide.id, start: 0.12, duration: 1.3, amount: 48 };
      const plan = planMotion(s, kind, opt);
      assert.equal(s.snapshot(), before);
      const applied = applyMotion(s, kind, opt);
      assert.deepEqual(applied, plan);
      const restored = parseProject(s.snapshot()).elements[0];
      const tracks = plan.items[0].tracks;
      assert.deepEqual(Object.keys(restored.keys).sort(), Object.keys(tracks).sort());
      for (const [prop, track] of Object.entries(tracks)) {
        assert.ok(track.length > 1 && track.at(-1).t > track[0].t, kind);
        assert.ok(track.every((k, i) => Number.isFinite(k.v) && (!i || k.t > track[i - 1].t)));
        near(sampleTrack(restored.keys[prop], 0.64), sampleTrack(track, 0.64), 1e-3);
      }
      assert.match(sceneToSVG(s), /<animate/);
      assert.equal(hist.depth, 1);
      hist.undo();
      assert.equal(Object.keys(s.primary().keys).length, 0);
    }
  });
  test("motion: collision opt-in, interval isolation, timing and lock safeguards", () => {
    const { s, hist } = fixture("ring", "sun", "tag");
    const [a, b, c] = s.elements;
    c.locked = true;
    a.keys.opacity = [key(0, 0.8), key(0.8, 0.3), key(2, 0.9)];
    const opt = { start: 0.5, duration: 1, delay: 0.3 };
    assert.throws(() => applyMotion(s, "fade", opt));
    assert.equal(hist.depth, 0);
    const plan = applyMotion(s, "fade", { ...opt, replace: true });
    assert.equal(plan.conflicts, 1);
    assert.equal(plan.items.length, 2);
    near(b.keys.opacity[0].t, 0.8);
    assert.equal(a.keys.opacity.at(-1).t, 2);
    assert.deepEqual(c.keys, {});
    for (const bad of [{ start: -1 }, { duration: 4 }, { delay: -1 }, { duration: 0 }, { amount: NaN }])
      assert.throws(() => planMotion(s, "pop", bad));
  });
  test("motion path: transformed cubic endpoints, constant speed on a bent polyline", () => {
    const el = createElement("path", {
      x: 34,
      y: 72,
      rotation: 23,
      scaleX: 0.8,
      scaleY: 2,
      skew: 0.22,
      contours: parseContours("M0 0 C10 40 40 40 80 20 M0 0 L20 0 L20 90"),
    });
    const path = motionPath(el);
    for (const [p, q] of [
      [path(0), toScene(el, 0, 0)],
      [path(1), toScene(el, 80, 20)],
    ]) {
      near(p[0], q[0]);
      near(p[1], q[1]);
    }
    const plain = createElement("path", { x: 0, y: 0, contours: parseContours("M0 0 L10 0 L10 30") });
    assert.deepEqual(motionPath(plain)(0.5), [10, 10]);
    assert.throws(() => motionPath(plain, 5));
  });
  test("motion: reapplying a conflicting preset never erases the target pose", () => {
    for (const kind of ["rise", "slide", "pop", "flash", "turn", "fade"]) {
      const { s } = fixture();
      const opt = { start: 0.2, duration: 0.84, amount: 21 };
      const first = applyMotion(s, kind, opt);
      const retry = applyMotion(s, kind, { ...opt, replace: true });
      assert.deepEqual(retry.items, first.items);
    }
  });
  test("project: download remains reloadable, including larger UTF-8 documents", () => {
    const { s } = fixture("gear");
    s.primary().name = "测试".repeat(560000);
    const bytes = encodeProject(s.toJSON());
    assert.equal(parseProject(bytes).elements[0].name, s.primary().name);
    assert.throws(() => encodeProject({ ...s.toJSON(), canvas: { width: -1 } }));
  });
  test("retime: reverse continuous curves, including implicit and explicit Béziers", () => {
    for (const ease of ["in", "out", "inout", "linear", "bezier", "default-bezier"]) {
      const { s } = fixture();
      const f = key(0.1, 12, ease === "default-bezier" ? "bezier" : ease);
      if (ease === "bezier") f.b = [0.2, -0.8, 0.6, 1.1];
      s.primary().keys.x = [f, key(1.2, 62), key(1.9, 72)];
      const original = s.primary().keys.x.map((x) => ({ ...x }));
      retime(s, { reverse: true, factor: 2 });
      const reversed = s.primary().keys.x;
      for (let i = 0; i <= 40; i++) {
        const u = i / 40;
        near(sampleTrack(reversed, 0.1 + 0.9 * u), sampleTrack(original, 1.9 - 1.8 * u), 0.001);
      }
    }
  });
  test("retime: hold reversal, collisions and time overflow preserve every existing track", () => {
    const { s, hist } = fixture();
    const el = s.primary();
    el.keys.x = [key(0, 0), key(1, 22)];
    el.keys.y = [key(0, 0), key(0.0001, 11), key(0.5, 20)];
    const saved = s.snapshot();
    assert.throws(() => retime(s, { factor: 3 }));
    assert.equal(s.snapshot(), saved);
    assert.equal(hist.depth, 0);
    s.primary().keys.x[0].e = "hold";
    assert.throws(() => retime(s, { reverse: true }));
    assert.throws(() => retime(s, { factor: 0.2 }));
  });
  test("atlas: exact slots, no duplicate end pose, registration, work area and reverse", () => {
    const { s } = fixture();
    Object.assign(s.canvas, { width: 1280, height: 720, duration: 3, background: "#abc" });
    const { manifest: m } = atlasPlan(s.doc);
    assert.deepEqual([m.width, m.height, m.frames.length], [1030, 436, 12]);
    assert.equal(m.frames.at(-1).time, 2.75);
    for (const f of m.frames)
      assert.equal(cellAt(m, (f.x + f.w / 2) / m.width, (f.y + f.h / 2) / m.height), f);
    assert.equal(cellAt(m, 257 / m.width, 4 / m.height), undefined);
    s.doc.range = [1, 2];
    const part = atlasPlan(s.doc, { reverse: true, selectionOnly: true, samples: 4, work: true });
    assert.deepEqual(
      part.manifest.frames.map((f) => f.time),
      [1.75, 1.5, 1.25, 1],
    );
    assert.equal(part.manifest.background, null);
    s.clearSelection();
    assert.throws(() => atlasPlan(s.doc, { selectionOnly: true }));
  });
  test("atlas: refuse huge, invalid, fractional or empty jobs before allocating a canvas", () => {
    const { s } = fixture();
    for (const args of [
      { columns: 1, samples: 120, edge: 512 },
      { gap: -1 },
      { samples: 1.2 },
      { edge: 4000 },
      { samples: 121 },
      { edge: NaN },
    ])
      assert.throws(() => atlasPlan(s.doc, args));
    s.primary().visible = false;
    assert.throws(() => atlasPlan(s.doc));
  });
  test("history: preview and jump multiple steps; redo remains until a new edit", () => {
    const { s, hist } = fixture();
    for (const v of [1, 2, 3, 4]) s.update({ x: v });
    assert.equal(hist.depth, 4);
    assert.equal(JSON.parse(hist.snapshotAt(1)).elements[0].x, 1);
    hist.jump(1);
    assert.equal(s.primary().x, 1);
    assert.equal(hist.future.length, 3);
    hist.jump(3);
    assert.equal(s.primary().x, 3);
    assert.equal(hist.future.length, 1);
    hist.redo();
    assert.equal(s.primary().x, 4);
    hist.jump(0);
    assert.equal(s.primary().x, 100);
    assert.throws(() => hist.jump(9));
    s.update({ x: 77 });
    assert.equal(hist.future.length, 0);
  });

  test("compound: world-space controls, winding, top stacking and undo", () => {
    const { s, hist } = fixture("heart", "spark", "gear");
    const [a, b, c] = s.elements;
    Object.assign(a, { rotation: 39, scaleX: -1.3, scaleY: 0.85, skew: 0.52 });
    Object.assign(c, { rotation: -23, scaleY: 2, fill: "#793458", gradient: null });
    s.select([c.id, a.id]);
    const before = s.snapshot(),
      p = compoundPreview(s);
    assert.equal(s.snapshot(), before);
    p.commit();
    const path = s.primary();
    assert.ok(!path.figure && path.fillRule === "evenodd" && path.fill === "#793458");
    assert.equal(s.elements[0].id, b.id);
    assert.equal(hist.depth, 1);
    assert.equal(path.contours.length, 3);
    assert.ok(sceneToStaticSVG(s).includes('fill-rule="evenodd"'));
    const old = [...a.contours.map((c) => [a, c]), ...c.contours.map((t) => [c, t])];
    const check = (x, y) => {
      near(x[0], y[0]);
      near(x[1], y[1]);
    };
    old.forEach(([src, curve], i) => {
      curve.nodes.forEach((n, j) => {
        const v = path.contours[i].nodes[j];
        check(toScene(src, n.x, n.y), toScene(path, v.x, v.y));
        for (const which of ["in", "out"])
          if (n[which]) check(toScene(src, ...n[which]), toScene(path, ...v[which]));
      });
    });
    const saved = parseProject(encodeProject(s.doc));
    assert.equal(saved.elements[1].contours.length, 3);
    compoundPreview(s, "separate").commit();
    assert.equal(s.selection.length, 3);
    assert.equal(s.elements[0].id, b.id);
    assert.ok(s.selectedElements().every((l) => l.contours.length === 1));
    hist.undo();
    hist.undo();
    assert.equal(s.snapshot(), before);
    hist.redo();
    assert.equal(s.primary().fillRule, "evenodd");
  });
  test("compound: ellipses, capsules and rounded rectangles retain cubic handles", () => {
    const s = new Scene();
    s.addMany([
      createElement("ellipse", { w: 240, h: 80 }),
      createElement("rect", { w: 240, h: 80, rx: 40 }),
      createElement("rect", { w: 190, h: 100, rx: 18 }),
    ]);
    const preview = compoundPreview(s);
    preview.commit();
    const path = s.primary();
    assert.deepEqual(
      path.contours.map((c) => c.nodes.length),
      [8, 10, 12],
    );
    for (const c of path.contours) {
      assert.equal(c.nodes.filter((n) => n.out != null).length, 8);
      assert.equal(c.nodes.filter((n) => n.in != null).length, 8);
    }
    let worst = 0;
    for (let i = 0; i < 8; i++)
      for (let k = 0; k <= 80; k++) {
        const [x, y] = pointOnSegment(path.contours[0], i, k / 80);
        worst = Math.max(worst, Math.abs(Math.hypot(x / 120, y / 40) - 1));
      }
    assert.ok(worst < 5e-6, worst);
  });
  test("compound: no loss for open, grouped, locked, animated or stale inputs", () => {
    for (const immutable of [
      (e) => (e.locked = true),
      (e) => (e.visible = false),
      (e) => (e.group = "a"),
      (e) => (e.type = "text"),
      (e) => (e.keys.x = [key(0, 10)]),
      (e) => (e.contours[0].closed = false),
    ]) {
      const { s, hist } = fixture("gear", "heart");
      immutable(s.primary());
      const before = s.snapshot();
      assert.throws(() => compoundPreview(s));
      assert.equal(s.snapshot(), before);
      assert.equal(hist.depth, 0);
    }
    const { s } = fixture("gear", "heart");
    const preview = compoundPreview(s);
    s.update({ x: 45 });
    const after = s.snapshot();
    assert.throws(preview.commit);
    assert.equal(s.snapshot(), after);
    const single = fixture("heart").s;
    assert.throws(() => compoundPreview(single, "separate"));
  });
  test("whole-set reflection: keyed scale, skew, positions and rotation at 31 instants", () => {
    for (const axis of ["x", "y"]) {
      const { s, hist } = fixture("gear", "heart");
      const el = s.elements[0];
      Object.assign(el, { skew: 0.31, scaleY: -1.5 });
      for (const [prop, u, v] of [
        ["x", 22, 210],
        ["y", 42, 82],
        ["scaleX", 1.8, 1.2],
        ["scaleY", -1, -0.7],
        ["rotation", -34, 335],
      ]) {
        el.keys[prop] = [key(0, u, "inout"), key(3, v)];
      }
      groupSelection(s, "symbol");
      s.setTime(1.2);
      hist.clear();
      const before = s.snapshot(),
        b = selectionBounds(s);
      const sample = () =>
        Array.from({ length: 31 }, (_, i) => s.elements.map((e) => toScene(s.resolve(e, i / 10), 12, -15)));
      const ref = sample();
      mirrorSelection(s, axis);
      const result = sample();
      for (let i = 0; i < 31; i++)
        for (let j = 0; j < 2; j++) {
          const [x, y] = ref[i][j];
          near(result[i][j][0], axis === "x" ? 2 * b.x + b.w - x : x);
          near(result[i][j][1], axis === "y" ? 2 * b.y + b.h - y : y);
        }
      assert.equal(hist.depth, 1);
      hist.undo();
      assert.equal(s.snapshot(), before);
    }
  });
  test("transform: all point helpers agree under a skewed, reflected rotation", () => {
    const e = { x: 30, y: 40, rotation: 83, skew: -0.72, scaleX: -0.8, scaleY: 1.3 };
    for (const p of [
      [0, 0],
      [28, -80],
      [-0.4, 38],
    ]) {
      const q = toScene(e, ...p);
      const fwd = forwardPoint(e, ...p),
        inv = inversePoint(e, ...q),
        m = applyMatrixToPoint(toMatrix(e), ...p);
      for (let i = 0; i < 2; i++) {
        near(q[i], fwd[i]);
        near(q[i], m[i]);
        near(inv[i], p[i]);
      }
    }
  });
  test("duplicate: repeated base names skip existing suffixes, preserving order", () => {
    const s = new Scene();
    s.addMany(
      Array.from({ length: 200 }, (_, i) =>
        createElement("rect", { x: i, name: i === 0 ? "Logo 99" : "Logo" }),
      ),
    );
    const copies = s.duplicate(s.selection.slice().reverse());
    assert.equal(new Set(copies.map((c) => c.name)).size, 200);
    assert.deepEqual(
      copies.slice(96, 99).map((c) => c.name),
      ["Logo 98", "Logo 100", "Logo 101"],
    );
    assert.deepEqual(
      copies.map((c) => c.x),
      Array.from({ length: 200 }, (_, i) => i + 24),
    );
  });

  test("number keys: malformed storage, collisions and reserved combinations", () => {
    const local = db();
    local.setItem(
      slotKey,
      JSON.stringify([
        "figure.gear",
        "figure.gear",
        "file.open",
        "edit.delete",
        "https://x",
        "studio.slots",
        "__proto__",
        "view.zoomFit",
        "tl.play",
        "figure.heart",
      ]),
    );
    const slots = new NumberSlots(local);
    assert.deepEqual(slots.values, ["figure.gear", "", "", "", "", "", "", "view.zoomFit", "tl.play"]);
    assert.equal(slots.resolve({ key: "1" }), "figure.gear");
    for (const flag of ["isComposing", "ctrlKey", "altKey", "shiftKey", "metaKey"])
      assert.equal(slots.resolve({ key: "1", [flag]: true }), undefined);
    assert.equal(slots.resolve({ key: "1", keyCode: 229 }), undefined);
    assert.equal(slots.resolve({ key: "1", getModifierState: (k) => k === "AltGraph" }), undefined);
    assert.equal(slots.resolve({ key: "0" }), undefined);
    const old = local.getItem(slotKey);
    assert.throws(() => slots.edit(Array(9).fill("tool.pen")));
    assert.equal(local.getItem(slotKey), old);
    assert.equal(slots.edit(cleanBindings(["tool.pen", "figure.ring"])), true);
    assert.equal(new NumberSlots(local).resolve({ key: "2" }), "figure.ring");
    local.setItem(slotKey, "{]");
    assert.ok(!new NumberSlots(local).values.some(Boolean));
  });
  test("number keys: blocked persistence keeps a session-only binding", () => {
    const fail = () => {
      throw new Error("privacy policy");
    };
    const slots = new NumberSlots({ getItem: fail, setItem: fail });
    assert.equal(slots.edit(cleanBindings(["studio.motion"])), false);
    assert.equal(slots.resolve({ key: "1" }), "studio.motion");
  });
  test("large selection: lookup preserves reverse order, skips absent IDs", () => {
    const s = new Scene();
    s.addMany(Array.from({ length: 1024 }, (_, i) => createElement("rect", { x: i })));
    s.doc.selection.reverse();
    s.doc.selection.push("missing");
    assert.deepEqual(
      s.selectedElements().map((e) => e.x),
      s.elements.map((e) => e.x).reverse(),
    );
  });
}
