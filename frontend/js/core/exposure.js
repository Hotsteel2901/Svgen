/** Exposure sheets use zero-based indices internally and one-based labels in
 * the UI. Events are stored in seconds, just like existing property keys. A
 * blank is a separate visibility channel, never an opacity key: fading shapes
 * can be hidden and revealed without erasing their animation. */
import { INK_TWEENS, inkTween } from "./ink-tween.js";
import { putKey, sampleTrack, keyAt } from "./anim.js";
import { ANIMATABLE } from "./elements.js";
import { clamp, deepClone } from "./util.js";

const EPS = 1e-7;
const bad = (message) => {
  throw new RangeError(message);
};
export const frameCount = (c) => Math.max(1, Math.round(c.fps * c.duration));
export const frameIndex = (d) => clamp(Math.round(d.time * d.canvas.fps), 0, frameCount(d.canvas) - 1);
export const atFrame = (c, i) => clamp(Math.round(i), 0, frameCount(c) - 1) / c.fps;
export const FRAME_STYLES = [
  "hold",
  "linear",
  "in",
  "out",
  "inout",
  "sine",
  "soft",
  "snap",
  "back",
  "bounce",
  "elastic",
  "snapIn",
  "backIn",
  "bounceIn",
  "elasticIn",
];

export function exposed(el, t) {
  const cels = el.cels;
  if (!cels?.length) return true;
  let lo = 0,
    hi = cels.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cels[mid].t <= t + EPS) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 || !cels[lo - 1].blank;
}
export const onStage = (el, t) => el.visible && exposed(el, t);

function mark(el, t, blank) {
  const cels = (el.cels ||= []);
  const old = keyAt(cels, t);
  if (old) {
    old.blank = !!blank;
    old.t = t;
    return;
  }
  if (cels.length >= 72001) bad("Too many exposures / 曝光标记过多");
  cels.push({ t, blank: !!blank });
  cels.sort((a, b) => a.t - b.t);
}

export function limitDrawing(el, doc, span) {
  if (!span) return;
  const i = frameIndex(doc),
    fps = doc.canvas.fps;
  el.cels = i ? [{ t: 0, blank: true }] : [];
  el.cels.push({ t: i / fps, blank: false });
  // Store the off edge even at the last displayed frame: extending the
  // document must not stretch an ink drawing into the newly opened space.
  el.cels.push({ t: Math.min(600, (i + span) / fps), blank: true });
}

export function pose(el, t) {
  return Object.fromEntries(ANIMATABLE.map((p) => [p, sampleTrack(el.keys[p], t, el[p])]));
}
export function actors(scene) {
  const els = scene.selectedElements().filter((e) => e.visible && !e.locked);
  if (!els.length) bad("Select an unlocked visible layer / 先选择未锁定的可见图层");
  return els;
}
function install(el, t, values, style) {
  for (const [prop, v] of Object.entries(values)) {
    const keys = (el.keys[prop] ||= []);
    if (!keys.length && t > EPS) keys.push({ t: 0, v: el[prop], e: "hold" });
    if (keys.length >= 72001 && !keyAt(keys, t)) bad("Track limit / 关键帧过多");
    const k = putKey(keys, t, v, style || "hold");
    if (style) {
      k.e = style;
      delete k.b;
    }
  }
}

export function copyPose(scene) {
  const t = atFrame(scene.canvas, frameIndex(scene.doc));
  return actors(scene).map((el) => ({ values: pose(el, t), blank: !exposed(el, t) }));
}

function ripple(el, t, step, remove) {
  const edge = remove ? t + step : t;
  const shown = exposed(el, edge);
  const values = pose(el, edge);
  const props = Object.keys(el.keys).filter((k) => ANIMATABLE.includes(k) && el.keys[k]?.length);
  const change = (list) => {
    if (!list?.length) return;
    if (remove) {
      let n = 0;
      for (const item of list) {
        if (item.t < t - EPS) list[n++] = item;
        else if (item.t >= edge - EPS) {
          item.t = Math.max(0, item.t - step);
          list[n++] = item;
        }
      }
      list.length = n;
    } else {
      for (const item of list)
        if (item.t > t + EPS) {
          if (item.t + step > 600 + EPS) bad("600 s limit / 工程最长 600 秒");
          item.t = Math.min(600, item.t + step);
        }
    }
  };
  for (const keys of Object.values(el.keys)) change(keys);
  if (el.cels?.length) {
    change(el.cels);
    mark(el, t, !shown);
  }
  for (const key of props) {
    const track = el.keys[key];
    const old = keyAt(track, t);
    if (remove) {
      if (!old) putKey(track, t, values[key], track.findLast((k) => k.t < t)?.e || "hold");
    } else {
      // Hold the current pose for one extra frame and then resume the curve.
      const left = track.findLast((k) => k.t <= t + EPS);
      const resume = { t: t + step, v: values[key], e: left?.e || "hold" };
      if (left?.b) resume.b = left.b.slice();
      if (resume.t > 600 + EPS) bad("600 s limit / 工程最长 600 秒");
      if (track.length > 71999) bad("Track limit / 关键帧过多");
      const point = putKey(track, t, values[key], "hold");
      point.e = "hold";
      delete point.b;
      track.push(resume);
      track.sort((a, b) => a.t - b.t);
    }
  }
}

/** Property keys are preserved by clearing exposure markers. */
export function editFrame(scene, op, clip = null) {
  const list = actors(scene);
  const { canvas: c } = scene.doc,
    i = frameIndex(scene.doc),
    t = i / c.fps;
  const dt = 1 / c.fps;
  if (op === "paste" && (!clip?.length || (clip.length !== 1 && clip.length !== list.length)))
    bad("Copy one pose or match the layer count / 请复制单个姿势，或让图层数量一致");
  if (op === "remove" && i >= frameCount(c) - 1) bad("No following frame / 已是最后一帧");
  if (!["pose", "blank", "reveal", "clear", "insert", "remove", "paste"].includes(op))
    bad("Invalid frame edit");
  scene.mutate("cel-" + op, (doc) => {
    doc.time = t;
    if (op === "insert") {
      // Do not silently discard a tail key or a terminal exposure.
      let needed = frameCount(c) - 1 === i;
      for (const el of list)
        for (const track of [el.cels, ...Object.values(el.keys)])
          if (track?.length && track.at(-1).t > t + EPS && track.at(-1).t >= c.duration - dt - EPS)
            needed = true;
      if (needed) {
        if (c.duration + dt > 600 + EPS) bad("600 s limit / 工程最长 600 秒");
        c.duration = Math.min(600, c.duration + dt);
      }
    }
    for (const [index, el] of list.entries()) {
      if (op === "clear") {
        if (el.cels) el.cels = el.cels.filter((k) => Math.abs(k.t - t) > 1e-4);
      } else if (op === "insert" || op === "remove") ripple(el, t, dt, op === "remove");
      else if (op === "paste") {
        const entry = clip.length === 1 ? clip[0] : clip[index];
        install(el, t, entry.values, "hold");
        mark(el, t, entry.blank);
      } else {
        if (op === "pose") install(el, t, pose(el, t));
        mark(el, t, op === "blank");
      }
    }
  });
  scene.emit("time", t);
  return list.length;
}

export function selectedSpan(doc, span) {
  const max = frameCount(doc.canvas) - 1;
  if (
    span?.every(Number.isInteger) &&
    span.length === 2 &&
    Math.min(...span) >= 0 &&
    Math.max(...span) <= max &&
    span[0] !== span[1]
  )
    return span.slice().sort((a, b) => a - b);
  const start = Math.min(frameIndex(doc), Math.max(0, max - 1));
  return [start, Math.min(max, start + Math.max(1, Math.round(doc.canvas.fps / 2)))];
}

function replaceRange(track, values, a, b) {
  const kept = (track || []).filter((k) => k.t < a - 1e-4 || k.t > b + 1e-4);
  if (kept.length + values.length > 72001) bad("Track limit / 关键帧过多");
  return [...kept, ...values].sort((x, y) => x.t - y.t);
}

function tween(el, a, b, opts) {
  const { dx = 0, dy = 0, turn = 0, scale = 1, fade = 1, style = "inout" } = opts;
  if (
    !FRAME_STYLES.includes(style) ||
    ![dx, dy, turn, scale, fade].every(Number.isFinite) ||
    Math.abs(dx) > 100000 ||
    Math.abs(dy) > 100000 ||
    Math.abs(turn) > 36000 ||
    scale <= 0 ||
    scale > 100 ||
    fade < 0 ||
    fade > 1
  )
    bad("Invalid tween / 补间参数无效");
  const from = pose(el, a);
  const dest = {
    x: from.x + dx,
    y: from.y + dy,
    rotation: from.rotation + turn,
    scaleX: from.scaleX * scale,
    scaleY: from.scaleY * scale,
    opacity: from.opacity * fade,
  };
  const changed = Object.keys(dest).filter((p) => Math.abs(dest[p] - from[p]) > EPS);
  if (!changed.length) bad("Choose motion or a different end pose / 请设置不同的终点姿势");
  for (const prop of changed) {
    if (Math.abs(dest[prop]) > 1e7) bad("End pose out of range / 终点超出范围");
    const key = keyAt(el.keys[prop], b);
    el.keys[prop] = replaceRange(
      el.keys[prop],
      [
        { t: a, v: from[prop], e: style },
        { ...key, t: b, v: dest[prop], e: key?.e || "hold" },
      ],
      a,
      b,
    );
  }
  mark(el, a, false);
  mark(el, b, false);
}

function samples(el, first, last, fps, stride, reverse) {
  const a = first / fps,
    b = last / fps;
  const frames = [];
  for (let f = first; f <= last; f += stride) frames.push(f);
  if (frames.at(-1) !== last) frames.push(last);
  const values = frames.map((f) => {
    const src = (reverse ? last - (f - first) : f) / fps;
    return { t: f / fps, v: pose(el, src), blank: !exposed(el, src) };
  });
  for (const p of ANIMATABLE)
    if (el.keys[p]?.length) {
      el.keys[p] = replaceRange(
        el.keys[p],
        values.map((k) => ({ t: k.t, v: k.v[p], e: "hold" })),
        a,
        b,
      );
    }
  el.cels = replaceRange(
    el.cels,
    values.map((k) => ({ t: k.t, blank: k.blank })),
    a,
    b,
  );
}

export function spanConflicts(scene, { first, last, mode }) {
  const a = first / scene.canvas.fps,
    b = last / scene.canvas.fps;
  return actors(scene).reduce(
    (n, el) =>
      n +
      [
        el.cels || [],
        ...(["expose", "blank", "isolate"].includes(mode) ? [] : Object.values(el.keys)),
      ].reduce((count, track) => count + track.filter((k) => k.t >= a - EPS && k.t <= b + EPS).length, 0),
    0,
  );
}

/** Frame-range operations run as one undoable edit. Sampling reads all old
 * values before replacing a single track, so reversed clips cannot alias. */
export function editSpan(scene, opts) {
  const list = actors(scene),
    { first, last, mode } = opts;
  const c = scene.canvas,
    fps = c.fps;
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 0 ||
    last < first ||
    last >= frameCount(c)
  )
    bad("Choose an in-range frame interval / 请检查起止帧");
  if (
    ![
      ...INK_TWEENS,
      "tween",
      "between",
      "bake",
      "reverse",
      "expose",
      "blank",
      "isolate",
      "offset",
    ].includes(mode)
  )
    bad("Invalid operation");
  const a = first / fps,
    b = last / fps;
  const step = opts.stride ?? 1;
  if (!Number.isInteger(step) || step < 1 || step > 12) bad("Step must be 1–12 / 间隔应为 1–12 帧");
  if ([...INK_TWEENS, "tween", "between", "reverse"].includes(mode) && first === last)
    bad("Select at least two frames / 至少选两帧");
  if (["bake", "reverse"].includes(mode) && list.length * (Math.ceil((last - first) / step) + 1) > 36000)
    bad("36,000 pose limit / 一次至多重采样 36000 个姿势");
  scene.mutate("span-" + mode, (doc) => {
    for (const el of list) {
      switch (mode) {
        case "draw":
        case "erase":
        case "march":
          if (!FRAME_STYLES.includes(opts.style)) bad("Choose easing / 请选择缓动");
          inkTween(el, mode, a, b, opts.style, replaceRange);
          break;
        case "tween":
          tween(el, a, b, opts);
          break;
        case "between": {
          if (!FRAME_STYLES.includes(opts.style)) bad("Choose easing / 请选择缓动");
          const from = pose(el, a),
            to = pose(el, b);
          for (const prop of ANIMATABLE) {
            if (!el.keys[prop]?.length) continue;
            const lastKey = keyAt(el.keys[prop], b);
            el.keys[prop] = replaceRange(
              el.keys[prop],
              [
                { t: a, v: from[prop], e: opts.style },
                { ...lastKey, t: b, v: to[prop], e: lastKey?.e || "hold" },
              ],
              a,
              b,
            );
          }
          break;
        }
        case "bake":
        case "reverse":
          samples(el, first, last, fps, step, mode === "reverse");
          break;
        case "offset": {
          if (![opts.dx, opts.dy].every((v) => Number.isFinite(v) && Math.abs(v) <= 100000))
            bad("Invalid offset / 偏移无效");
          for (const [p, delta] of [
            ["x", opts.dx],
            ["y", opts.dy],
          ])
            for (const k of el.keys[p] || []) {
              if (k.t >= a - EPS && k.t <= b + EPS) {
                if (Math.abs(k.v + delta) > 1e7) bad("Key out of range / 位置键超出范围");
                k.v += delta;
              }
            }
          break;
        }
        default: {
          const isolate = mode === "isolate",
            end = (last + 1) / fps;
          const before = exposed(el, end);
          if (isolate) el.cels = a > EPS ? [{ t: 0, blank: true }] : [];
          else el.cels = (el.cels || []).filter((k) => k.t < a - EPS || k.t >= end - EPS);
          mark(el, a, mode === "blank");
          if (end <= 600 && (isolate || !keyAt(el.cels, end))) mark(el, end, isolate || !before);
        }
      }
    }
    doc.time = a;
  });
  scene.emit("time", a);
  return list.length;
}

export function copySpan(scene, first, last) {
  const c = scene.canvas,
    n = last - first + 1;
  const list = actors(scene);
  if (
    first < 0 ||
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    n < 1 ||
    last >= frameCount(c) ||
    list.length * n > 36000
  )
    bad("Choose ≤36,000 poses / 请选择不超过 36000 个姿势");
  return list.map((el) =>
    Array.from({ length: n }, (_, i) => {
      const t = (first + i) / c.fps;
      return { values: pose(el, t), blank: !exposed(el, t) };
    }),
  );
}

export function pasteSpan(scene, clip, start, { reverse = false, loops = 1 } = {}) {
  const list = actors(scene),
    c = scene.canvas;
  if (!clip?.[0]?.length || (clip.length !== 1 && clip.length !== list.length))
    bad("Copy a matching range first / 请先复制匹配的帧区间");
  const n = clip[0].length,
    end = start + n * loops - 1;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(loops) ||
    loops < 1 ||
    loops > 40 ||
    start < 0 ||
    end >= frameCount(c) ||
    list.length * n * loops > 36000
  )
    bad("Clip exceeds duration or pose limit / 片段超出时长或姿势上限");
  scene.mutate("span-stamp", () => {
    for (const [i, el] of list.entries()) {
      const data = clip.length === 1 ? clip[0] : clip[i];
      const block = Array.from({ length: n * loops }, (_, j) => ({
        ...deepClone(data[reverse ? n - 1 - (j % n) : j % n]),
        t: (start + j) / c.fps,
      }));
      const a = start / c.fps,
        b = end / c.fps;
      for (const p of ANIMATABLE) {
        const values = block.map((item) => ({ t: item.t, v: item.values[p], e: "hold" }));
        if (!el.keys[p]?.length && a > EPS) values.unshift({ t: 0, v: el[p], e: "hold" });
        el.keys[p] = replaceRange(el.keys[p], values, a, b);
      }
      el.cels = replaceRange(
        el.cels,
        block.map((k) => ({ t: k.t, blank: k.blank })),
        a,
        b,
      );
    }
  });
  return end;
}

export const SKIN_DEFAULTS = Object.freeze({
  before: 2,
  after: 2,
  step: 1,
  alpha: 0.42,
  past: "#51beff",
  future: "#ff8369",
  mode: "tint",
  selection: false,
});
export function skinOptions(input = {}) {
  const config = { ...SKIN_DEFAULTS, ...input };
  if (
    ![config.before, config.after, config.step].every(Number.isInteger) ||
    config.before < 0 ||
    config.before > 8 ||
    config.after < 0 ||
    config.after > 8 ||
    config.step < 1 ||
    config.step > 12 ||
    !Number.isFinite(config.alpha) ||
    config.alpha < 0.05 ||
    config.alpha > 1 ||
    ![config.past, config.future].every((v) => typeof v === "string" && /^#[a-f0-9]{6}$/i.test(v)) ||
    !["tint", "outline", "original"].includes(config.mode) ||
    typeof config.selection !== "boolean"
  )
    bad("Invalid onion skin / 洋葱皮配置无效");
  return Object.fromEntries(Object.keys(SKIN_DEFAULTS).map((k) => [k, config[k]]));
}
