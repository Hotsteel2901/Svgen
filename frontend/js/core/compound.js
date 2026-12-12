/**
 * Winding-aware composition, not a polygon-union approximation.
 *
 * This is a conversion to editable paths. Static curves are brought into world
 * space exactly (curved primitives are promoted to cubic segments). The new
 * path is then centred on its tight bounds; the highest selected layer owns
 * paint and stacking. A single validated transaction supports preview/cancel.
 */
import { createElement, pathData, toScene } from "./elements.js";
import { mapContours, contourBounds, parseContours } from "./curves.js";
import { captureStyle, editable, selectionBounds } from "./atelier.js";
import { parseProject } from "./projects.js";
import { flipElement } from "./transform.js";
import { isAnimated } from "./anim.js";

const fail = (msg) => {
  throw new RangeError(msg);
};

// Eight cubic arcs keep round primitives editable (including the controls),
// rather than replacing them with potentially hundreds of straight lines.
function curvedPrimitive(el) {
  const dx = el.w / 2,
    dy = el.h / 2;
  let rx = el.type === "ellipse" ? dx : Math.min(el.rx || 0, dx, dy);
  let ry = el.type === "ellipse" ? dy : rx;
  if (rx <= 0 || ry <= 0) return null;
  const step = Math.PI / 4,
    k = (4 / 3) * Math.tan(step / 4),
    nodes = [];
  const anchor = (cx, cy, angle, offset = 0) => [
    cx + rx * (Math.cos(angle) - offset * Math.sin(angle)),
    cy + ry * (Math.sin(angle) + offset * Math.cos(angle)),
  ];
  const same = (a, b) => a && Math.abs(a.x - b[0]) < 1e-7 && Math.abs(a.y - b[1]) < 1e-7;
  for (let corner = 0; corner < 4; corner++) {
    const cx = [1, -1, -1, 1][corner] * (dx - rx),
      cy = [1, 1, -1, -1][corner] * (dy - ry);
    for (let i = 0; i < 2; i++) {
      const a = (corner * 2 + i) * step,
        b = a + step;
      const start = anchor(cx, cy, a),
        end = anchor(cx, cy, b);
      if (!same(nodes.at(-1), start)) nodes.push({ x: start[0], y: start[1] });
      const from = nodes.at(-1);
      from.out = anchor(cx, cy, a, k);
      from.smooth = !!from.in;
      if (corner === 3 && i === 1 && same(nodes[0], end)) {
        nodes[0].in = anchor(cx, cy, b, -k);
        nodes[0].smooth = true;
      } else nodes.push({ x: end[0], y: end[1], in: anchor(cx, cy, b, -k) });
    }
  }
  return [{ closed: true, nodes }];
}

function outlines(el) {
  if (el.group || isAnimated(el.keys) || el.type === "text")
    fail("Select ungrouped, static shapes / 仅限未编组的静态图形");
  const curves =
    el.contours ||
    ((el.type === "ellipse" || el.type === "rect") && curvedPrimitive(el)) ||
    parseContours(pathData(el));
  if (!curves.length || curves.some((c) => !c.closed || c.nodes.length < 2))
    fail("Close all paths first / 请先闭合所有路径");
  return mapContours(curves, (x, y) => toScene(el, x, y));
}

export function compoundPreview(scene, mode = "combine") {
  const list = editable(scene);
  if (
    !["combine", "separate"].includes(mode) ||
    list.length !== scene.selection.length ||
    (mode === "combine" ? list.length < 2 : list.length !== 1)
  )
    fail("Combine two or more shapes; separate one compound / 合成至少两个图形，拆分一个复合路径");
  const source = list.at(-1),
    ids = new Set(list.map((e) => e.id));
  const contours = list.flatMap(outlines);
  if (contours.length < 2) fail("No extra contour / 仅有一条轮廓");
  const groups = mode === "combine" ? [contours] : contours.map((c) => [c]);
  if (groups.length > 1000 || scene.elements.length - ids.size + groups.length > 20000)
    fail("Too many parts / 拆分图层过多");
  const parts = groups.map((curves, i) => {
    const b = contourBounds(curves);
    if (!(b.w > 1e-7 && b.h > 1e-7)) fail("Zero-area outline / 轮廓尺寸无效");
    const x = b.x + b.w / 2,
      y = b.y + b.h / 2;
    const title = source.name || source.type;
    return createElement("path", {
      name: mode === "combine" ? title + " ◇" : title + " · " + (i + 1),
      x,
      y,
      w: b.w,
      h: b.h,
      closed: true,
      points: [],
      smooth: false,
      fill: null,
      stroke: null,
      ...captureStyle(source),
      opacity: source.opacity,
      fillRule: "evenodd",
      contours: mapContours(curves, (u, v) => [u - x, v - y]),
    });
  });
  const elements = scene.elements.flatMap((el) => (el === source ? parts : ids.has(el.id) ? [] : [el]));
  const selection = parts.map((e) => e.id);
  const doc = { ...scene.doc, elements, selection };
  parseProject(JSON.stringify(doc));
  const before = scene.snapshot();
  return {
    doc,
    parts,
    commit() {
      if (before !== scene.snapshot()) fail("Selection changed. Try again. / 选区已改变，请重试。");
      scene.mutate(mode, (d) => {
        d.elements = elements;
        d.selection = selection;
      });
    },
  };
}

/** Reflect a selection in a fixed *scene axis*, not each item's local axis.
 * P R(a) S H = R(-a) P S H, with P the X or Y reflection. The shear stays
 * untouched. Affine reflection commutes with interpolation of every track.
 */
export function mirrorSelection(scene, axis) {
  const layers = editable(scene);
  const b = selectionBounds(scene, layers);
  if (!b || layers.length !== scene.selection.length || !["x", "y"].includes(axis))
    fail("Select editable shapes / 请选择可编辑的图层");
  const twice = axis === "x" ? 2 * b.x + b.w : 2 * b.y + b.h;
  scene.mutate("mirror-" + axis, (doc) => {
    for (const el of layers) {
      el[axis] = twice - el[axis];
      el.rotation = -el.rotation;
      for (const key of el.keys[axis] || []) key.v = twice - key.v;
      for (const key of el.keys.rotation || []) key.v = -key.v;
      flipElement(el, axis);
    }
    parseProject(JSON.stringify(doc));
  });
}
