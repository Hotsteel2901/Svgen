/** R3 invariants at the same scene, editing, persistence and SVG boundaries
 * used by the workbench. No DOM or test-only editor implementations. */
import assert from "node:assert/strict";
import { Scene } from "../js/core/scene.js";
import { History } from "../js/core/history.js";
import { createElement, ANIMATABLE } from "../js/core/elements.js";
import { parseProject, encodeProject } from "../js/core/projects.js";
import { sceneToSVG, sceneToStaticSVG } from "../js/core/svg-export.js";
import { easeProgress, mirroredEase } from "../js/core/anim.js";
import { figureLayer } from "../js/core/atelier.js";
import { defaults, outputPlan, exportRequest } from "../js/core/output.js";
import { shapePlan, bakeShapeTween } from "../js/core/shape-tween.js";
import { outlineLength } from "../js/core/ink-tween.js";
import {
  editFrame,
  copyPose,
  copySpan,
  pasteSpan,
  editSpan,
  frameCount,
  frameIndex,
  atFrame,
  pose,
  exposed,
  onStage,
  limitDrawing,
  skinOptions,
  selectedSpan,
  FRAME_STYLES,
} from "../js/core/exposure.js";
import {
  createSymbol,
  placeSymbol,
  swapSymbol,
  breakApart,
  renameSymbol,
  duplicateSymbol,
  removeSymbol,
  members,
} from "../js/core/symbols.js";

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);
function fixture(kind = "rect") {
  const s = new Scene(),
    h = new History(s);
  Object.assign(s.canvas, { fps: 10, duration: 3 });
  const layer =
    kind === "gear"
      ? figureLayer("gear", { x: 100, y: 180, size: 92 })
      : createElement(kind, {
          x: 100,
          y: 180,
          w: 200,
          h: 80,
          fill: "#5bd0b7",
          stroke: "#121212",
          strokeWidth: 3,
        });
  s.add(layer);
  h.clear();
  return { s, h, l: layer };
}
const reopen = (s) => parseProject(encodeProject(s.toJSON()));
const step = (s, i) => s.setTime(i / s.canvas.fps);
const span = (s, mode, opts = {}) => editSpan(s, { first: 0, last: 10, style: "linear", mode, ...opts });
export function filmTests(test) {
  test("film: clamped one-based UI and exact seconds", () => {
    for (const fps of [1, 12, 24, 30, 60, 120]) {
      const canvas = { fps, duration: 600 };
      assert.equal(frameCount(canvas), fps * 600);
      assert.equal(frameIndex({ canvas, time: 600 }), fps * 600 - 1);
      for (let i = 0; i < 5; i++) assert.equal(frameIndex({ canvas, time: atFrame(canvas, i) }), i);
      assert.deepEqual(selectedSpan({ canvas, time: 0 }, [9, 2]), [2, 9]);
    }
  });
  test("film: F6 F7 restore without overwriting opacity + undo", () => {
    const { s, h, l } = fixture();
    l.opacity = 0.43;
    step(s, 2);
    editFrame(s, "pose");
    assert.deepEqual(Object.keys(l.keys), ANIMATABLE);
    step(s, 4);
    editFrame(s, "blank");
    step(s, 7);
    editFrame(s, "reveal");
    assert.deepEqual(
      [0, 0.2, 0.4, 0.6, 0.7].map((t) => exposed(l, t)),
      [true, true, false, false, true],
    );
    assert.equal(pose(l, 0.5).opacity, 0.43);
    const json = s.snapshot();
    editFrame(s, "clear");
    assert.equal(exposed(l, 0.76), false);
    h.undo();
    assert.equal(s.snapshot(), json);
    h.redo();
    assert.equal(exposed(s.primary(), 0.76), false);
    assert.equal(reopen(s).elements[0].keys.opacity.length, 2);
  });
  test("film: hold insertion and ripple removal preserve adjacent cells", () => {
    const { s, l } = fixture();
    span(s, "tween", { dx: 100 });
    step(s, 8);
    editFrame(s, "blank");
    step(s, 4);
    editFrame(s, "insert");
    near(pose(l, 0.5).x, 140);
    near(pose(l, 0.7).x, 160);
    assert.ok(exposed(l, 0.8));
    assert.ok(!exposed(l, 0.9));
    editFrame(s, "remove");
    near(pose(l, 0.7).x, 170);
    assert.ok(!exposed(l, 0.8));
    step(s, 29);
    editFrame(s, "insert");
    near(s.canvas.duration, 3.1);
  });
  test("film: insert at 600 s rolls back all selected tracks", () => {
    const { s, h, l } = fixture();
    s.canvas.duration = 600;
    step(s, 5999);
    l.keys.y = [{ t: 600, v: 22, e: "linear" }];
    const before = s.snapshot();
    assert.throws(() => editFrame(s, "insert"), /600/);
    assert.equal(before, s.snapshot());
    assert.equal(h.depth, 0);
  });
  test("film: copy one pose with blank status and independent tracks", () => {
    const { s, l } = fixture();
    step(s, 2);
    editFrame(s, "blank");
    const clip = copyPose(s);
    const b = createElement("ellipse", { x: 702 });
    s.add(b);
    step(s, 5);
    editFrame(s, "paste", clip);
    near(pose(b, 0).x, 702);
    near(pose(b, 0.5).x, 100);
    assert.notEqual(l.keys, b.keys);
    assert.ok(!exposed(b, 0.5));
    b.locked = true;
    assert.throws(() => editFrame(s, "paste", clip));
  });
  test("film: expose only / blank / range restore survive round trip", () => {
    const { s, l } = fixture();
    span(s, "isolate", { first: 3, last: 14 });
    span(s, "blank", { first: 7, last: 9 });
    span(s, "expose", { first: 8, last: 8 });
    const el = reopen(s).elements[0];
    assert.deepEqual(
      [0, 0.3, 0.7, 0.8, 0.9, 1, 1.4, 1.5].map((t) => onStage(el, t)),
      [false, true, false, true, false, true, true, false],
    );
    assert.deepEqual(l.keys, {});
  });
  test("film: cadence on ones, twos, threes and fours; terminal edge", () => {
    for (const n of [1, 2, 3, 4]) {
      const { s, l } = fixture();
      step(s, 29);
      limitDrawing(l, s.doc, n);
      assert.deepEqual(
        [28, 29, 29 + n - 1, 29 + n].map((i) => exposed(l, i / 10)),
        [false, true, true, false],
      );
      const ink = createElement("rect");
      s.inkSpan = n;
      step(s, 4);
      s.add(ink, { label: "draw" });
      assert.equal(ink.cels.at(-1).t, (4 + n) / 10);
      assert.ok(reopen(s).elements[1].cels.length);
    }
  });
  test("film: relative tween, key offsets and classical reconnection", () => {
    const { s, l } = fixture();
    span(s, "tween", { dx: 120, dy: 80, scale: 1.5, turn: 180, fade: 0.4 });
    near(pose(l, 0.5).x, 160);
    near(pose(l, 0.5).y, 220);
    near(pose(l, 0.5).scaleY, 1.25);
    near(pose(l, 1).rotation, 180);
    near(pose(l, 1).opacity, 0.4);
    assert.ok(!l.keys.strokeWidth);
    span(s, "offset", { dx: 35, dy: -12, first: 9 });
    near(pose(l, 1).x, 255);
    near(pose(l, 1).y, 248);
    span(s, "between", { style: "in" });
    near(pose(l, 0.5).x, 100 + 155 / 4);
  });
  test("film: every timing function reverses and reaches both endpoints", () => {
    for (const e of FRAME_STYLES.filter((x) => x !== "hold")) {
      near(easeProgress(0, e), 0);
      near(easeProgress(1, e), 1);
      for (let i = 0; i <= 100; i++)
        near(easeProgress(i / 100, e), 1 - easeProgress(1 - i / 100, mirroredEase(e)));
    }
    assert.equal(mirroredEase("snap"), "snapIn");
  });
  test("film: bake uneven stride, preserve last pose, reverse and copy a loop", () => {
    const { s, l } = fixture();
    span(s, "tween", { dx: 100 });
    span(s, "blank", { first: 2, last: 3 });
    span(s, "bake", { stride: 3 });
    assert.deepEqual(
      l.keys.x.map((k) => k.t),
      [0, 0.3, 0.6, 0.9, 1],
    );
    near(pose(l, 0.2).x, 100);
    near(pose(l, 1).x, 200);
    span(s, "reverse");
    near(pose(l, 0).x, 200);
    near(pose(l, 1).x, 100);
    assert.equal(exposed(l, 0.7), false);
    const clip = copySpan(s, 0, 4);
    assert.equal(pasteSpan(s, clip, 12, { loops: 3, reverse: true }), 26);
    for (let i = 0; i < 15; i++) near(pose(l, (12 + i) / 10).x, clip[0][4 - (i % 5)].values.x);
    const before = s.snapshot();
    assert.throws(() => pasteSpan(s, clip, 27));
    assert.equal(s.snapshot(), before);
    reopen(s);
  });
  test("film: animated and still SVG use the same clipped display channel", () => {
    const { s } = fixture();
    span(s, "isolate", { first: 5, last: 7 });
    const svg = sceneToSVG(s, { start: 0.3, duration: 1 });
    assert.match(svg, /attributeName="display" calcMode="discrete"/);
    assert.match(svg, /values="none;inline;none" keyTimes="0;0.2;0.5"/);
    assert.doesNotMatch(sceneToStaticSVG(s, 0.1), /<path /);
    assert.match(sceneToStaticSVG(s, 0.55), /<path /);
    assert.doesNotMatch(sceneToStaticSVG(s, 0.8), /<path /);
    s.doc.onion = true;
    s.doc.motionTrail = true;
    s.doc.skin = skinOptions({ past: "#ab3528" });
    assert.equal(sceneToSVG(s, { start: 0.3, duration: 1 }), svg);
  });
  test("film: three stroke tweens produce stored offsets and valid SVG", () => {
    const { s, l } = fixture();
    near(outlineLength(l), 560);
    span(s, "draw");
    const d = l.keys.dashOffset;
    assert.ok(d[0].v > 560);
    near(d[1].v, 0);
    assert.match(sceneToSVG(s), /attributeName="stroke-dashoffset"/);
    assert.match(sceneToStaticSVG(s, 0.5), /stroke-dashoffset="/);
    span(s, "erase");
    near(pose(l, 0).dashOffset, 0);
    assert.ok(pose(l, 1).dashOffset > 560);
    l.dashArray = [4, 2, 3];
    span(s, "march");
    near(pose(l, 1).dashOffset, -72);
    assert.deepEqual(reopen(s).elements[0].keys.dashOffset, l.keys.dashOffset);
    const e = fixture("ellipse");
    assert.ok(outlineLength(e.l) > 450);
  });
  test("film: invalid strokes and linked artwork never partially modify a batch", () => {
    const { s, l } = fixture();
    const b = createElement("rect", { stroke: null });
    s.add(b);
    s.select([l.id, b.id]);
    const before = s.snapshot();
    assert.throws(() => span(s, "draw"));
    assert.equal(s.snapshot(), before);
    s.select(l.id);
    createSymbol(s, "Test");
    assert.throws(() => span(s, "erase"), /Detach/);
    assert.throws(() => span(s, "march"));
  });
  test("film: linked path art updates across locked siblings, transforms remain independent", () => {
    const { s, l, h } = fixture("gear");
    const id = createSymbol(s, "轮轴");
    const copy = placeSymbol(s, id, { x: 610, y: 399 });
    assert.equal(members(s.doc, id).length, 2);
    assert.equal(copy.symbolId, id);
    l.locked = true;
    s.live(() => {
      copy.fill = "#cc2034";
      copy.rotation = 23;
      copy.opacity = 0.7;
    });
    s.commit("paint");
    assert.equal(l.fill, "#cc2034");
    assert.equal(l.rotation, 0);
    assert.equal(l.opacity, 1);
    assert.equal(l.x, 100);
    assert.equal(copy.x, 610);
    assert.notEqual(copy.contours, l.contours);
    const doc = reopen(s);
    assert.equal(doc.symbols[0].art.fill, "#cc2034");
    assert.equal(doc.elements[1].figure.kind, "gear");
    breakApart(s);
    assert.equal(copy.symbolId, undefined);
    h.undo();
    assert.equal(s.primary().symbolId, id);
    h.redo();
    assert.equal(s.primary().symbolId, undefined);
  });
  test("film: rename, duplicate definition, swap, duplicate instance, release artwork", () => {
    const { s } = fixture();
    const a = createSymbol(s, "One");
    const b = duplicateSymbol(s, a);
    renameSymbol(s, b, "Two");
    swapSymbol(s, b);
    s.duplicate(s.selection);
    assert.equal(members(s.doc, b).length, 2);
    assert.equal(reopen(s).symbols[1].name, "Two");
    removeSymbol(s, b);
    assert.equal(s.elements.length, 2);
    assert.equal(s.doc.symbols.length, 1);
    assert.ok(s.elements.every((el) => !el.symbolId));
    assert.throws(() => renameSymbol(s, a, "  "));
    assert.throws(() => placeSymbol(s, b));
  });
  test("film: older projects, bad exposures and malformed libraries", () => {
    assert.equal(parseProject({ version: 1, layers: [{ type: "ellipse" }] }).elements.length, 1);
    const { s, l } = fixture();
    createSymbol(s, "Shape");
    const doc = s.toJSON();
    for (const invalid of [
      [{ t: 0, blank: 1 }],
      [
        { t: 1, blank: true },
        { t: 1, blank: false },
      ],
      [{ t: -1, blank: false }],
    ]) {
      l.cels = invalid;
      assert.throws(() => parseProject(s.toJSON()));
    }
    doc.elements[0].fill = "#031248";
    assert.throws(() => parseProject(doc), /Inconsistent/);
    doc.symbols.push(doc.symbols[0]);
    assert.throws(() => parseProject(doc), /symbol/);
    assert.throws(() => parseProject({ version: 999, elements: [] }));
  });
  test("film: onion configuration and simultaneous clip shift", () => {
    const { s, l } = fixture();
    s.doc.skin = skinOptions({
      before: 8,
      after: 0,
      step: 6,
      alpha: 0.6,
      past: "#fffabc",
      mode: "outline",
      selection: true,
    });
    assert.deepEqual(reopen(s).skin, s.doc.skin);
    for (const invalid of [{ before: 9 }, { mode: "svg" }, { past: "url(x)" }, { alpha: NaN }, { step: 0 }])
      assert.throws(() => skinOptions(invalid));
    span(s, "isolate", { first: 3, last: 5 });
    s.shiftAllKeys(-0.35);
    assert.equal(l.cels[0].blank, false);
    reopen(s);
  });
  test("film: shape tween, unequal topology, preserved sources and exact exposure", () => {
    const { s, h, l } = fixture("ellipse");
    const b = createElement("star", { w: 190, h: 170, x: 720, y: 480, fill: "#ff5529", rotation: 120 });
    s.add(b);
    s.select([l.id, b.id]);
    const initial = s.snapshot();
    const settings = { first: 3, last: 14, style: "linear", stride: 3 };
    const plan = shapePlan(s, settings);
    assert.equal(plan.steps, 5);
    assert.equal(plan.at(0.5).points.length, 128);
    near(plan.at(0.5).x, 410);
    near(plan.at(0.5).rotation, 60);
    const generated = bakeShapeTween(s, settings);
    assert.equal(generated[0].type, "ellipse");
    assert.equal(generated.at(-1).type, "star");
    assert.ok(!s.elements[0].visible && !s.elements[1].visible);
    const restored = reopen(s);
    assert.equal(restored.elements.length, 7);
    for (let i = 0; i < 30; i++) {
      const visible = restored.elements.filter((el) => onStage(el, i / 10));
      assert.equal(visible.length, Number(i >= 3 && i <= 14));
    }
    h.undo();
    assert.equal(s.snapshot(), initial);
    h.redo();
    assert.equal(s.elements.length, 7);
  });
  test("film: shape tween rejects bad pairs without mutation", () => {
    const { s, l } = fixture();
    const b = createElement("line");
    s.add(b);
    s.select([l.id, b.id]);
    const before = s.snapshot();
    assert.throws(() => bakeShapeTween(s, { first: 0, last: 10, style: "linear" }), /two open/);
    assert.equal(before, s.snapshot());
    Object.assign(s.canvas, { duration: 600 });
    assert.throws(() => bakeShapeTween(s, { first: 0, last: 2000, style: "linear" }), /120/);
  });
  test("film: large spans reject cleanly before allocation", () => {
    const { s } = fixture();
    Object.assign(s.canvas, { fps: 120, duration: 600 });
    assert.throws(() => span(s, "bake", { last: 72000 }));
    assert.throws(() => span(s, "bake", { last: 71999 }), /36,000/);
    assert.throws(() => copySpan(s, 0, 71999), /36,000/);
  });
  test("film: native supersample travels into the job request", () => {
    const { s } = fixture();
    const opt = { ...defaults(s.canvas), format: "png", engine: "rust", supersample: 3 };
    const plan = outputPlan(s.doc, opt, { rust: true, raster: true });
    assert.equal(plan.supersample, 3);
    assert.equal(exportRequest(s, plan).supersample, 3);
  });
}
