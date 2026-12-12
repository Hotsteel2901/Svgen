/** Destructive-looking shape tweens are deliberately baked to editable
 * drawings. The two originals remain in the document, hidden by one history
 * transaction. No opaque runtime effect or alternate export path. */
import { createElement, pathData } from "./elements.js";
import { parseContours } from "./curves.js";
import { motionPath } from "./motion.js";
import { easeProgress } from "./anim.js";
import { mixColor, parseColor, toHex } from "./color.js";
import { frameCount, FRAME_STYLES } from "./exposure.js";
import { validateInsert } from "./atelier.js";
import { uid, round, clamp, deepClone } from "./util.js";

const VERTICES = 128;
const error = (msg) => {
  throw new RangeError(msg);
};
const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
const mix = (a, b, t) => round(a + (b - a) * t, 5);
const signedArea = (points) =>
  points.reduce((sum, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    return sum + x * v - y * u;
  }, 0);

function profile(el) {
  if (el.type === "text" || el.gradient || el.strokeGradient || el.dashArray?.length || el.dash)
    error("Solid paint only; no text, gradients or dashes / 请选择纯色轮廓，暂不含文字、渐变或虚线");
  const shapes = el.contours || parseContours(pathData(el));
  if (shapes.length !== 1) error("One contour per shape / 每个图形只能有一条轮廓");
  const closed = shapes[0].closed;
  // Measure in local space. Rotation, scale and translation are interpolated
  // separately so a half-turn cannot collapse a perfectly good contour.
  const path = motionPath({
    ...el,
    contours: shapes,
    x: 0,
    y: 0,
    rotation: 0,
    skew: 0,
    scaleX: 1,
    scaleY: 1,
  });
  const points = Array.from({ length: VERTICES }, (_, i) => path(i / (VERTICES - Number(!closed))));
  return { closed, points };
}
function match(a, b) {
  if (a.closed !== b.closed) error("Use two open or two closed outlines / 两条轮廓应同时闭合或同时开放");
  const u = a.points,
    v = b.points,
    n = v.length;
  if (!a.closed) {
    if (
      distance(u[0], v.at(-1)) + distance(u.at(-1), v[0]) <
      distance(u[0], v[0]) + distance(u.at(-1), v.at(-1))
    )
      v.reverse();
    return;
  }
  if (signedArea(u) * signedArea(v) < 0) v.reverse();
  let best = Infinity,
    shift = 0;
  for (let j = 0; j < n; j++) {
    let score = 0;
    for (let i = 0; i < n && score < best; i++) score += distance(u[i], v[(i + j) % n]);
    if (score < best) {
      best = score;
      shift = j;
    }
  }
  b.points = v.slice(shift).concat(v.slice(0, shift));
}
function colour(a, b, p) {
  const left = parseColor(a),
    right = parseColor(b);
  if (!left && !right) return null;
  const clear = (c) => [c[0], c[1], c[2], 0];
  return toHex(mixColor(left || clear(right), right || clear(left), p), true);
}
function freeze(scene, source, t) {
  const copy = deepClone({ ...source, ...scene.resolve(source, t) });
  for (const field of ["id", "keys", "symbolId", "cels", "group", "groupName"]) delete copy[field];
  return copy;
}
export function shapePlan(scene, { first, last, style, stride = 1, flip = false }) {
  const [a, b, ...others] = scene.selectedElements(),
    c = scene.canvas;
  if (!a || !b || others.length || a.locked || b.locked || !a.visible || !b.visible)
    error("Select two unlocked layers / 请选择两个可见且未锁定的图层");
  if (
    ![first, last, stride].every(Number.isInteger) ||
    first < 0 ||
    last <= first ||
    last >= frameCount(c) ||
    stride < 1 ||
    stride > 12 ||
    !FRAME_STYLES.includes(style)
  )
    error("Choose a valid range / 请选择有效的帧段");
  const steps = Math.ceil((last - first) / stride) + 1;
  if (steps < 3 || steps > 120)
    error("Choose 3–120 drawings; adjust the sampling step / 需 3–120 张，可调整间隔");
  const left = freeze(scene, flip ? b : a, first / c.fps),
    right = freeze(scene, flip ? a : b, last / c.fps);
  const from = profile(left),
    to = profile(right);
  match(from, to);
  function at(fraction) {
    if (fraction === 0 || fraction === 1) {
      const src = fraction ? right : left;
      return createElement(src.type, deepClone(src));
    }
    const t = easeProgress(fraction, style),
      m = clamp(t, 0, 1);
    const points = from.points.map(([x, y], i) => [mix(x, to.points[i][0], t), mix(y, to.points[i][1], t)]);
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    const el = createElement("path", {
      points,
      closed: from.closed,
      w: Math.max(1, Math.max(...xs) - Math.min(...xs)),
      h: Math.max(...ys) - Math.min(...ys),
      contours: [{ closed: from.closed, nodes: points.map(([x, y]) => ({ x, y, smooth: false })) }],
      fill: colour(left.fill, right.fill, m),
      stroke: colour(left.stroke, right.stroke, m),
      strokeWidth: Math.max(0, mix(left.strokeWidth, right.strokeWidth, t)),
    });
    for (const key of ["x", "y", "rotation", "scaleX", "scaleY", "skew"])
      el[key] = mix(left[key], right[key], t);
    for (const key of ["fillOpacity", "strokeOpacity", "opacity"])
      el[key] = clamp(mix(left[key], right[key], m), 0, 1);
    for (const key of ["strokeCap", "strokeJoin", "fillRule"]) el[key] = (t < 0.5 ? left : right)[key];
    return el;
  }
  return { at, steps };
}
export function bakeShapeTween(scene, options) {
  const { first, last, stride = 1 } = options;
  const { at, steps } = shapePlan(scene, options),
    fps = scene.canvas.fps;
  const source = scene.selectedElements();
  const group = uid("morph");
  const layers = Array.from({ length: steps }, (_, i) => {
    const f = Math.min(last, first + i * stride);
    const next = i === steps - 1 ? last + 1 : Math.min(last, f + stride);
    const el = at((f - first) / (last - first));
    el.name = "Morph · " + String(f + 1).padStart(3, "0");
    el.group = group;
    el.groupName = "Morph";
    el.cels = f ? [{ t: 0, blank: true }] : [];
    el.cels.push({ t: f / fps, blank: false }, { t: Math.min(next / fps, 600), blank: true });
    return el;
  });
  validateInsert(scene, layers);
  scene.mutate("shape-tween", (doc) => {
    for (const src of source) src.visible = false;
    doc.elements.push(...layers);
    doc.time = first / fps;
    doc.selection = [layers[0].id];
  });
  scene.emit("time", scene.time);
  return layers;
}
