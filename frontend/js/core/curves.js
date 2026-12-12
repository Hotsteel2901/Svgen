/** Editable contours. A node owns its incoming and outgoing cubic controls.
 * Coordinates are local, absolute and full-precision; never edit a flattened
 * display path. Lines stay lines and each M keeps its own winding. */
import { flattenArc, tokenizePath } from "./svg-path.js";
import { num } from "./util.js";

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const xy = (n) => [n.x, n.y];
const make = ([x, y]) => ({ x, y, smooth: false });
const mirror = (p, c) => [2 * p[0] - c[0], 2 * p[1] - c[1]];
const arity = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };

export function parseContours(data) {
  const contours = [];
  let path,
    pos = [0, 0],
    lastQuad,
    lastCubic;
  function begin(p) {
    path = { closed: false, nodes: [make(p)] };
    contours.push(path);
    pos = p;
  }
  function line(x, y) {
    pos = [x, y];
    path.nodes.push(make(pos));
  }
  function cubic(c1, c2, end) {
    path.nodes.at(-1).out = c1;
    path.nodes.push({ ...make(end), in: c2 });
    pos = end;
  }
  for (const [cmd, args] of tokenizePath(data)) {
    const op = cmd.toUpperCase(),
      relative = op !== cmd;
    if (!args.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e7))
      throw new Error("Invalid path coordinates / 路径坐标异常");
    if (op === "Z") {
      if (!path) continue;
      path.closed = true;
      pos = xy(path.nodes[0]);
      const end = path.nodes.at(-1);
      if (path.nodes.length > 2 && end.x === pos[0] && end.y === pos[1]) {
        path.nodes[0].in = end.in;
        path.nodes.pop();
      }
      path = lastQuad = lastCubic = null;
      continue;
    }
    const size = arity[op];
    if (!size || !args.length || args.length % size) throw new Error("Invalid SVG path / 路径参数缺失: " + op);
    for (let i = 0; i < args.length; i += size) {
      if (!path && op !== "M") begin(pos);
      const x = (j) => args[i + j] + (relative ? pos[0] : 0);
      const y = (j) => args[i + j] + (relative ? pos[1] : 0);
      const pt = (j) => [x(j), y(j + 1)];
      let q = null,
        c = null;
      if (op === "M" && i === 0) begin(pt(0));
      else if (op === "L" || op === "M") line(...pt(0));
      else if (op === "H") line(x(0), pos[1]);
      else if (op === "V") line(pos[0], y(0));
      else if (op === "C" || op === "S") {
        const c1 = op === "C" ? pt(0) : lastCubic ? mirror(pos, lastCubic) : pos;
        c = pt(size - 4);
        cubic(c1, c, pt(size - 2));
      } else if (op === "Q" || op === "T") {
        q = op === "Q" ? pt(0) : lastQuad ? mirror(pos, lastQuad) : pos;
        const end = pt(size - 2);
        cubic(mix(pos, q, 2 / 3), mix(end, q, 2 / 3), end);
      } else if (op === "A") {
        flattenArc(
          line,
          ...pos,
          Math.abs(args[i]),
          Math.abs(args[i + 1]),
          args[i + 2],
          !!args[i + 3],
          !!args[i + 4],
          ...pt(5),
          0.35,
          cubic,
        );
      }
      lastQuad = q;
      lastCubic = c;
    }
  }
  return contours.filter((c) => c.nodes.length >= 2);
}

function segment(contour, i) {
  const { nodes, closed } = contour;
  if (!nodes[i] || (!closed && i === nodes.length - 1)) return null;
  const a = nodes[i],
    b = nodes[(i + 1) % nodes.length];
  return [xy(a), a.out || xy(a), b.in || xy(b), xy(b)];
}

export function pointOnSegment(contour, i, t) {
  const points = segment(contour, i);
  if (!points) return null;
  let [a, b, c, d] = points;
  return mix(mix(mix(a, b, t), mix(b, c, t), t), mix(mix(b, c, t), mix(c, d, t), t), t);
}

/** de Casteljau split keeps both sub-curves exactly on the original shape. */
export function splitSegment(contour, i, t = 0.5) {
  const seg = segment(contour, i);
  if (!seg || !(t > 0 && t < 1)) return null;
  const [a, b, c, d] = seg;
  const left = mix(a, b, t),
    middle = mix(b, c, t),
    right = mix(c, d, t);
  const incoming = mix(left, middle, t),
    outgoing = mix(middle, right, t);
  const prev = contour.nodes[i],
    next = contour.nodes[(i + 1) % contour.nodes.length];
  const added = make(mix(incoming, outgoing, t));
  if (prev.out || next.in) {
    prev.out = left;
    next.in = right;
    added.in = incoming;
    added.out = outgoing;
    added.smooth = true;
  }
  contour.nodes.splice(i + 1, 0, added);
  return added;
}

export function moveNode(node, x, y) {
  for (const handle of [node.in, node.out]) {
    if (handle) {
      handle[0] += x - node.x;
      handle[1] += y - node.y;
    }
  }
  node.x = x;
  node.y = y;
}

export function moveHandle(node, which, p) {
  const opposite = which === "in" ? "out" : "in";
  const dx = p[0] - node.x,
    dy = p[1] - node.y,
    length = Math.hypot(dx, dy);
  if (node.smooth && node[opposite] && length > 1e-8) {
    const factor = Math.hypot(node[opposite][0] - node.x, node[opposite][1] - node.y) / length;
    node[opposite] = [node.x - dx * factor, node.y - dy * factor];
  }
  node[which] = p;
}

export function toggleSmooth(contour, i) {
  const a = contour.nodes,
    n = a[i];
  n.smooth = !n.smooth;
  if (!n.smooth) return; // corner means independent handles, not lost handles
  const before = xy(a[i - 1] || (contour.closed ? a.at(-1) : n));
  const after = xy(a[i + 1] || (contour.closed ? a[0] : n));
  let dx = after[0] - before[0],
    dy = after[1] - before[1];
  if (!dx && !dy) {
    dx = after[0] - n.x;
    dy = after[1] - n.y;
  }
  const norm = Math.hypot(dx, dy) || 1;
  const span = (p) => Math.hypot(p[0] - n.x, p[1] - n.y) / 3 || norm / 3;
  n.in = [n.x - (dx * span(before)) / norm, n.y - (dy * span(before)) / norm];
  n.out = [n.x + (dx * span(after)) / norm, n.y + (dy * span(after)) / norm];
}

export function mapContours(contours, fn) {
  return contours.map((c) => ({
    closed: c.closed,
    nodes: c.nodes.map((n) => {
      const [x, y] = fn(n.x, n.y);
      return { x, y, smooth: n.smooth, in: n.in && fn(...n.in), out: n.out && fn(...n.out) };
    }),
  }));
}

export function contoursData(contours) {
  const format = (p) => num(p[0], 7) + " " + num(p[1], 7);
  const parts = [];
  for (const { closed, nodes } of contours) {
    if (!nodes.length) continue;
    parts.push("M " + format(xy(nodes[0])));
    for (let i = 1; i < nodes.length + (closed ? 1 : 0); i++) {
      const a = nodes[i - 1],
        b = nodes[i % nodes.length];
      if (a.out || b.in) parts.push("C " + [a.out || xy(a), b.in || xy(b), xy(b)].map(format).join(" "));
      else if (i < nodes.length) parts.push("L " + format(xy(b)));
    }
    if (closed) parts.push("Z");
  }
  return parts.join(" ");
}

/** Exact cubic extrema, not the convex hull of the control points. */
export function contourBounds(contours) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const add = ([x, y]) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  };
  for (const contour of contours) {
    contour.nodes.forEach((n, i) => {
      add(xy(n));
      const next = contour.nodes[(i + 1) % contour.nodes.length];
      if (!(n.out || next.in)) return;
      const seg = segment(contour, i);
      if (!seg) return;
      for (const axis of [0, 1]) {
        const [p, q, r, s] = seg.map((point) => point[axis]);
        const a = -p + 3 * q - 3 * r + s,
          b = 2 * (p - 2 * q + r),
          c = q - p,
          d = b * b - 4 * a * c;
        const roots =
          Math.abs(a) < 1e-10
            ? [-c / b]
            : d < 0
              ? []
              : [(-b + Math.sqrt(d)) / (2 * a), (-b - Math.sqrt(d)) / (2 * a)];
        for (const t of roots) if (t > 0 && t < 1) add(pointOnSegment(contour, i, t));
      }
    });
  }
  if (!Number.isFinite(left)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: left, y: top, w: right - left, h: bottom - top };
}
