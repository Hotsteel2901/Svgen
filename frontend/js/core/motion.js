/** Presets are authoring tools, not runtime effects. The output is a set of
 * ordinary tracks. A dry run reports destination collisions before any edits. */
import { sampleTrack, mirroredEase } from "./anim.js";
import { pathData, toScene } from "./elements.js";
import { parseContours, pointOnSegment } from "./curves.js";
import { parseProject, projectFile } from "./projects.js";
import { round } from "./util.js";

export const MOTIONS = [
  ["rise", "向上浮现", "Rise", "arrowUp"],
  ["fade", "淡入", "Fade in", "sun"],
  ["away", "淡出", "Fade out", "moon"],
  ["swing", "摇摆", "Swing", "clock"],
  ["pulse", "脉冲", "Pulse", "radio"],
  ["pop", "弹入", "Pop", "sparkle"],
  ["turn", "旋转", "Spin", "refresh"],
  ["bounce", "弹跳", "Bounce", "arrowDown"],
  ["slide", "横向滑入", "Slide in", "arrow"],
  ["jitter", "横向摇晃", "Shake", "move"],
  ["float", "漂浮", "Float", "cloud"],
  ["shrink", "缩小离场", "Shrink", "minus"],
  ["flash", "闪烁", "Blink", "eye"],
  ["orbit", "圆周运动", "Orbit", "ellipse"],
  ["trace", "沿路径运动", "Follow path", "path"],
].map(([kind, zh, en, icon]) => ({ kind, zh, en, icon }));

const EPS = 1e-4;
const fail = (message) => {
  throw new RangeError(message);
};

// Map a frozen, transformed contour to cumulative arc length. Interpolating
// by cubic t alone would accelerate at corners and even along straight lines.
export function motionPath(el, contour = 0) {
  const shape = (el.contours || parseContours(pathData(el)))[contour];
  if (!shape || shape.nodes.length < 2) fail("Select a path / 请选择有长度的轨迹");
  if (shape.nodes.length > 12000) fail("Simplify this path / 轨迹超过 12000 节点");
  const points = [],
    lengths = [];
  let length = 0;
  function add(point) {
    const p = toScene(el, ...point),
      prev = points.at(-1);
    const d = prev ? Math.hypot(p[0] - prev[0], p[1] - prev[1]) : 0;
    if (prev && d < 1e-8) return;
    points.push(p);
    lengths.push((length += d));
  }
  const n = shape.nodes.length;
  add([shape.nodes[0].x, shape.nodes[0].y]);
  for (let i = 0; i < n - Number(!shape.closed); i++) {
    const next = shape.nodes[(i + 1) % n];
    if (!shape.nodes[i].out && !next.in) {
      add([next.x, next.y]);
      continue;
    }
    // Subdivide in local space using a fixed deterministic sample budget.
    for (let j = 1; j <= 24; j++) add(pointOnSegment(shape, i, j / 24));
  }
  if (length < 1e-5 || !Number.isFinite(length)) fail("Empty path / 轨迹长度为零");
  return (u) => {
    const t = length * Math.min(1, Math.max(0, u));
    let a = 0,
      b = lengths.length - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (lengths[mid] < t) a = mid;
      else b = mid;
    }
    const k = (t - lengths[a]) / (lengths[b] - lengths[a]);
    return points[a].map((v, i) => v + k * (points[b][i] - v));
  };
}

function frames(kind, base, start, duration, options) {
  const { amount, reverse, path, fps } = options;
  const tracks = {};
  const assign = (prop, values, ease = "inout") => {
    tracks[prop] = values.map((v, i) => ({
      t: round(start + (duration * i) / (values.length - 1), 6),
      v: round(reverse ? values[values.length - i - 1] : v, 6),
      e: i === values.length - 1 ? "linear" : reverse && ease === "out" ? "in" : ease,
    }));
  };
  const scale = (values) => {
    for (const prop of ["scaleX", "scaleY"])
      assign(
        prop,
        values.map((v) => v * base[prop]),
      );
  };
  switch (kind) {
    case "fade":
      assign("opacity", [0, base.opacity], "out");
      break;
    case "away":
      assign("opacity", [base.opacity, 0]);
      break;
    case "rise":
      assign("y", [base.y + amount, base.y], "out");
      assign("opacity", [0, base.opacity], "out");
      break;
    case "slide":
      assign("x", [base.x - amount, base.x], "out");
      break;
    case "float":
      assign("y", [base.y, base.y - amount, base.y]);
      break;
    case "bounce":
      assign(
        "y",
        [0, -1, 0, -0.42, 0, -0.14, 0].map((v) => base.y + v * amount),
      );
      break;
    case "turn":
      assign("rotation", [base.rotation, base.rotation + 360], "linear");
      break;
    case "swing":
      assign(
        "rotation",
        [0, -20, 14, -8, 4, 0].map((v) => base.rotation + v),
      );
      break;
    case "jitter":
      assign(
        "x",
        [0, -1, 0.85, -0.7, 0.55, -0.35, 0.15, 0].map((v) => base.x + v * amount),
      );
      break;
    case "pulse":
      scale([1, 1.24, 1]);
      break;
    case "pop":
      scale([0.025, 1.14, 0.94, 1]);
      break;
    case "shrink":
      scale([1, 0.78, 0.02]);
      assign("opacity", [base.opacity, base.opacity, 0]);
      break;
    case "flash":
      assign("opacity", [base.opacity, 0, base.opacity, 0, base.opacity], "linear");
      break;
    case "orbit":
    case "trace": {
      const n = Math.min(1200, Math.max(64, Math.ceil(duration * fps) * 2));
      const route = Array.from({ length: n + 1 }, (_, i) => {
        const phi = (2 * Math.PI * i) / n;
        if (kind === "orbit")
          return [base.x + amount * (Math.cos(phi) - 1), base.y + amount * Math.sin(phi)];
        return path(i / n);
      });
      assign(
        "x",
        route.map((p) => p[0]),
        "linear",
      );
      assign(
        "y",
        route.map((p) => p[1]),
        "linear",
      );
      break;
    }
    default:
      fail("Invalid preset / 动效不存在");
  }
  return tracks;
}

export function planMotion(
  scene,
  kind,
  { start = scene.time, duration = 0.8, delay = 0, amount = 80, reverse = false, guide, contour = 0 } = {},
) {
  const follower = kind === "trace";
  if (
    ![start, duration, delay, amount].every(Number.isFinite) ||
    start < 0 ||
    duration < 0.05 ||
    delay < 0 ||
    amount < 0 ||
    amount > 1e5
  )
    fail("Check timing and distance / 请检查时长与距离");
  const ids = new Set(scene.selection);
  const selected = scene.elements.filter(
    (el) => ids.has(el.id) && el.visible && !el.locked && (!follower || el.id !== guide),
  );
  if (!selected.length) fail("Select an editable layer / 请选可编辑图层");
  if (selected.length > 200) fail("Select up to 200 layers / 一次最多 200 层");
  const end = start + duration + delay * (selected.length - 1);
  if (end > scene.canvas.duration + 1e-7) fail("Beyond the timeline / 超出时长，请前移或缩短");
  const source = follower && scene.element(guide);
  if (follower && (!source || source.type === "text")) fail("Choose a separate path / 请另选轨迹图层");
  const path = follower ? motionPath(scene.resolve(source, scene.time), contour) : null;
  let conflicts = 0,
    total = 0;
  const items = selected.map((el, i) => {
    const a = start + delay * i,
      b = a + duration;
    const base = Object.create(scene.resolve(el, a));
    // Overwriting a preset must not resample its own entry pose (e.g. a
    // second fade would fade from zero to zero, or a slide would drift).
    for (const [prop, track] of Object.entries(el.keys)) {
      if (track.some((k) => k.t >= a - EPS && k.t <= b + EPS)) base[prop] = el[prop];
    }
    const tracks = frames(kind, base, a, duration, { amount, reverse, path, fps: scene.canvas.fps });
    for (const [prop, values] of Object.entries(tracks)) {
      if (values.some((k) => !Number.isFinite(k.v) || Math.abs(k.v) > 1e7))
        fail("Too large / 动效数值过大");
      conflicts += (el.keys[prop] || []).filter((k) => k.t >= a - EPS && k.t <= b + EPS).length;
      total += values.length;
    }
    if (total > 24000) fail("Reduce the number of layers / 请减少图层数（上限 24000 帧点）");
    return { id: el.id, start: a, end: b, tracks };
  });
  return { kind, items, conflicts, total, start, end };
}

export function mergeTrack(existing, item, values) {
  const keep = (existing || []).filter((k) => k.t < item.start - EPS || k.t > item.end + EPS);
  return [...keep, ...values].sort((a, b) => a.t - b.t);
}

export function applyMotion(scene, kind, options = {}) {
  // Never commit a stale preview after a modal or selection change.
  const plan = planMotion(scene, kind, options);
  if (plan.conflicts && !options.replace) fail("Confirm replacing keys / 请先确认覆盖目标关键帧");
  const staged = new Map();
  for (const item of plan.items) {
    const el = scene.element(item.id),
      keys = { ...el.keys };
    for (const [prop, values] of Object.entries(item.tracks)) {
      keys[prop] = mergeTrack(el.keys[prop], item, values);
    }
    staged.set(el.id, keys);
  }
  const check = scene.toJSON();
  for (const el of check.elements) if (staged.has(el.id)) el.keys = staged.get(el.id);
  parseProject(JSON.stringify(projectFile(check)));
  scene.mutate("motion:" + kind, () => {
    for (const item of plan.items) {
      const el = scene.element(item.id);
      el.keys = staged.get(item.id);
    }
  });
  return plan;
}

/** Mirror a complete track preserving custom Bézier tangents. A hold is not
 * time-symmetric, so decline it instead of silently generating a wrong tween.
 * Warp the whole authored span of a layer, not each property's individual span. */
export function retime(scene, { reverse = false, factor = 1 } = {}) {
  if (!Number.isFinite(factor) || factor < 0.05 || factor > 20) fail("Speed / 倍速 0.05–20");
  const targets = scene.selectedElements().filter((e) => !e.locked && e.visible);
  const list = targets.flatMap((el) => Object.values(el.keys)).filter((track) => track.length);
  if (!list.length) fail("No keys / 选区中没有关键帧");
  let first = Infinity,
    last = -Infinity;
  for (const track of list) {
    first = Math.min(first, track[0].t);
    last = Math.max(last, track.at(-1).t);
    if (reverse && track.slice(0, -1).some((k) => k.e === "hold"))
      fail("Hold cannot be reversed / 保持帧不可反转");
  }
  if (last === first) fail("Only one time / 需要至少两个不同时刻");
  if (first + (last - first) / factor > scene.canvas.duration + 1e-7) fail("Beyond timeline / 超出时长");
  scene.mutate(reverse ? "reverse-keys" : "retime", () => {
    for (const track of list) {
      const next = track.map((k, i) => {
        const item = { ...k, t: round(first + (reverse ? last - k.t : k.t - first) / factor, 6) };
        if (reverse) {
          delete item.b;
          const prev = track[i - 1];
          item.e = mirroredEase(prev?.e || "linear");
          if (prev?.e === "bezier") {
            const [x1, y1, x2, y2] = prev.b || [0.4, 0, 0.2, 1];
            item.b = [1 - x2, 1 - y2, 1 - x1, 1 - y1].map((v) => round(v, 8));
          }
        }
        return item;
      });
      if (reverse) next.reverse();
      if (next.some((key, i) => i && key.t - next[i - 1].t < EPS - 1e-9))
        fail("Adjacent keys too close / 关键帧间距过小");
      // Preserve the array identity without spreading an unbounded track.
      track.length = 0;
      for (const key of next) track.push(key);
    }
  });
}

/** Evaluate any baked clip on top of an element for the preset browser. */
export function poseFor(base, tracks, time) {
  const resolved = { ...base };
  for (const [prop, keys] of Object.entries(tracks)) resolved[prop] = sampleTrack(keys, time, base[prop]);
  return resolved;
}
