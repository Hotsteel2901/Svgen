/** Gradient coordinates live in the object's normalized, untransformed box.
 * The matrix maps gradient space to that box, so duplicated objects don't
 * share a paint server or lose placement when rotated or resized. */
import { clamp, num } from "./util.js";
import { parseColor, mixColor, toHex, toCss } from "./color.js";
import { multiplyMatrices, applyMatrixToPoint, invertMatrix } from "./transform.js";

const identity = [1, 0, 0, 1, 0, 0];
export function newGradient(type = "linear", color = "#cbff4d") {
  const rgba = parseColor(color) || [203, 255, 77, 1];
  return {
    type,
    x1: type === "radial" ? 0.5 : 0,
    y1: 0.5,
    x2: 1,
    y2: 0.5,
    matrix: identity.slice(),
    spread: "pad",
    stops: [
      { color: toHex(rgba), opacity: rgba[3], offset: 0 },
      { color: "#6744ed", opacity: 1, offset: 1 },
    ],
  };
}

export function insertStop(g, offset) {
  const list = g.stops;
  const right = list.find((s) => s.offset >= offset) || list.at(-1);
  const left = list[Math.max(0, list.indexOf(right) - 1)];
  const t = clamp((offset - left.offset) / (right.offset - left.offset || 1), 0, 1);
  const stop = {
    offset: clamp(offset, 0, 1),
    color: toHex(mixColor(left.color, right.color, t)),
    opacity: left.opacity + (right.opacity - left.opacity) * t,
  };
  list.push(stop);
  list.sort((a, b) => a.offset - b.offset);
  return list.indexOf(stop);
}

export function stopCss(stop) {
  const c = parseColor(stop.color);
  return toCss([c[0], c[1], c[2], stop.opacity]);
}

export function gradientMatrix(g, b) {
  return multiplyMatrices([b.w || 1, 0, 0, b.h || 1, b.x, b.y], g.matrix || identity);
}

export function handles(g, b) {
  const mat = gradientMatrix(g, b);
  return [applyMatrixToPoint(mat, g.x1, g.y1), applyMatrixToPoint(mat, g.x2, g.y2)];
}

export function adjustGradient(g, b, index, point) {
  const [x, y] = applyMatrixToPoint(invertMatrix(gradientMatrix(g, b)), ...point);
  if (!index) {
    if (g.type === "radial") {
      g.x2 += x - g.x1;
      g.y2 += y - g.y1;
    }
    g.x1 = x;
    g.y1 = y;
  } else if (Math.hypot(x - g.x1, y - g.y1) > 1e-5) {
    g.x2 = x;
    g.y2 = y;
  }
}

export function gradientDefinition(id, g) {
  const f = (v) => num(v, 9),
    linear = g.type === "linear";
  const name = linear ? "linearGradient" : "radialGradient";
  const coords = linear
    ? `x1="${f(g.x1)}" y1="${f(g.y1)}" x2="${f(g.x2)}" y2="${f(g.y2)}"`
    : `cx="${f(g.x1)}" cy="${f(g.y1)}" r="${f(Math.hypot(g.x2 - g.x1, g.y2 - g.y1))}"`;
  const stops = g.stops
    .map((s) => `<stop offset="${f(s.offset)}" stop-color="${s.color}" stop-opacity="${f(s.opacity)}"/>`)
    .join("");
  return (
    `<${name} id="${id}" gradientUnits="objectBoundingBox" ${coords} ` +
    `gradientTransform="matrix(${(g.matrix || identity).map(f).join(" ")})" spreadMethod="${g.spread || "pad"}">${stops}</${name}>`
  );
}

function brush(ctx, g, bounds) {
  const { x1, y1, x2, y2 } = g,
    dx = x2 - x1,
    dy = y2 - y1;
  const radius = Math.hypot(dx, dy);
  if (radius < 1e-10) return stopCss(g.stops.at(-1));
  const linear = g.type === "linear";
  let from = 0,
    to = 1;
  if (g.spread !== "pad") {
    const projections = bounds.map(([x, y]) =>
      linear ? ((x - x1) * dx + (y - y1) * dy) / (radius * radius) : Math.hypot(x - x1, y - y1) / radius,
    );
    if (linear) from = Math.max(-128, Math.floor(Math.min(0, ...projections)));
    to = Math.min(128, Math.ceil(Math.max(1, ...projections)));
  }
  const paint = linear
    ? ctx.createLinearGradient(x1 + dx * from, y1 + dy * from, x1 + dx * to, y1 + dy * to)
    : ctx.createRadialGradient(x1, y1, 0, x1, y1, radius * to);
  for (let step = from; step < to; step++) {
    const reflect = g.spread === "reflect" && step % 2 !== 0;
    const list = reflect ? g.stops.slice().reverse() : g.stops;
    for (const stop of list) {
      const t = reflect ? 1 - stop.offset : stop.offset;
      paint.addColorStop(clamp((step - from + t) / (to - from), 0, 1), stopCss(stop));
    }
  }
  return paint;
}

/** Clip before changing the current transform. Canvas gradients are evaluated
 * in the paint-time coordinate system, not the creation-time system. */
export function fillGradient(ctx, g, b, path, rule) {
  const mat = gradientMatrix(g, b);
  const inv = invertMatrix(mat);
  const points = [
    [b.x, b.y],
    [b.x + b.w, b.y],
    [b.x, b.y + b.h],
    [b.x + b.w, b.y + b.h],
  ].map((p) => applyMatrixToPoint(inv, ...p));
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    top = Math.min(...ys);
  ctx.save();
  ctx.clip(path, rule);
  ctx.transform(...mat);
  ctx.fillStyle = brush(ctx, g, points);
  ctx.fillRect(left - 1, top - 1, Math.max(...xs) - left + 2, Math.max(...ys) - top + 2);
  ctx.restore();
}

// Stroke and font masks cannot be passed to clip(). Paint the same field
// once into a bounded tile and let the native stroke/glyph mask sample it.
const tiles = new WeakMap();
export function gradientTexture(ctx, g, b, pad = 1) {
  const w = b.w + 2 * pad,
    h = b.h + 2 * pad;
  const signature = JSON.stringify([g, b, pad]);
  let cached = tiles.get(g);
  if (!cached || cached.signature !== signature) {
    const tile = document.createElement("canvas");
    tile.width = clamp(Math.ceil(w * 1.5), 16, 768);
    tile.height = clamp(Math.ceil(h * 1.5), 16, 768);
    const c = tile.getContext("2d");
    c.scale(tile.width / w, tile.height / h);
    c.translate(pad - b.x, pad - b.y);
    const rect = new Path2D();
    rect.rect(b.x - pad, b.y - pad, w, h);
    fillGradient(c, g, b, rect, "nonzero");
    cached = { tile, signature };
    tiles.set(g, cached);
  }
  const field = ctx.createPattern(cached.tile, "no-repeat");
  field.setTransform(
    new DOMMatrix([w / cached.tile.width, 0, 0, h / cached.tile.height, b.x - pad, b.y - pad]),
  );
  return field;
}
