import { onStage } from "./exposure.js";
/** Non-destructive authoring utilities shared by compact and desktop layouts. */
import { createElement, sceneBounds } from "./elements.js";
import { isolateGroups, translate, unionBounds } from "./arrange.js";
import { figureByKind, recipe, figureGeometry } from "./figures.js";
import { toPlain, blankDocument } from "./scene.js";
import { parseProject } from "./projects.js";
import { newGradient } from "./gradient.js";
import { uid, deepClone, clamp } from "./util.js";

export const PALETTES = [
  ["电荷", "Charge", "#eaffcf", "#cbff4d", "#00a86b"],
  ["石英", "Quartz", "#a3fffb", "#37adff", "#4642cf"],
  ["光谱", "Spectral", "#87eeff", "#9770ff", "#ff89e4"],
  ["熔岩", "Lava", "#fff2a7", "#ff7e45", "#bd1c50"],
  ["海盐", "Sea glass", "#defef3", "#51d9c5", "#16496a"],
  ["银幕", "Silver", "#ffffff", "#a5b3c3", "#334054"],
  ["日冕", "Corona", "#fffbd5", "#ffcd77", "#f75b48", "#792697"],
  ["浮冰", "Glacier", "#f5f6ff", "#81bbfc", "#384178"],
  ["午夜", "Midnight", "#6951aa", "#262456", "#0d1127"],
  ["玫瑰", "Rose", "#fff0ee", "#ff9cbe", "#d63664"],
  ["鳄梨", "Avocado", "#f5ffd9", "#83cc52", "#244831"],
  ["沙丘", "Dunes", "#fff2ca", "#d3a275", "#774047"],
  ["极光", "Aurora", "#fff36f", "#43dfd7", "#235fc8"],
  ["墨玉", "Jade", "#abffe0", "#146652", "#091c37"],
  ["暮色", "Twilight", "#ffdcbb", "#d699ed", "#4956bb"],
  ["钢琴", "Piano", "#ffffff", "#636571", "#111216"],
].map(([zh, en, ...colors]) => ({ zh, en, colors }));

export function ramp(colors, mode = "linear") {
  const g = newGradient(mode);
  if (mode === "linear") Object.assign(g, { x1: 0.04, y1: 0.1, x2: 0.94, y2: 0.9 });
  else Object.assign(g, { x1: 0.32, y1: 0.29, x2: 1.08, y2: 0.29 });
  g.stops = colors.map((color, i) => ({ color, offset: i / (colors.length - 1), opacity: 1 }));
  return g;
}

export function figureLayer(kind, { size = 180, params = {}, ...options } = {}) {
  const desc = figureByKind.get(kind);
  if (!desc) throw new TypeError("Unknown figure / 图形不可用");
  const w = size * Math.sqrt(desc.aspect),
    height = size / Math.sqrt(desc.aspect);
  const data = recipe(kind, params, w, height);
  return createElement("path", {
    ...figureGeometry(data),
    name: desc.en,
    fillRule: "evenodd",
    fill: desc.open ? null : "#cbff4d",
    stroke: desc.open ? "#cbff4d" : null,
    strokeWidth: desc.open ? Math.max(2, size / 30) : 3,
    ...options,
  });
}

export function editable(scene) {
  const ids = new Set(scene.selection);
  return scene.elements.filter((e) => e.visible && !e.locked && ids.has(e.id));
}

const fail = (msg) => {
  throw new RangeError(msg);
};
const styleKeys = [
  "fill",
  "stroke",
  "strokeWidth",
  "strokeCap",
  "strokeJoin",
  "dash",
  "dashArray",
  "gradient",
  "strokeGradient",
  "fillOpacity",
  "strokeOpacity",
];
export function captureStyle(el) {
  const result = {};
  for (const key of styleKeys) if (el[key] != null) result[key] = deepClone(el[key]);
  return result;
}

export function applyStyle(scene, style) {
  if (!style) fail("Copy a style first / 请先复制样式");
  const list = editable(scene);
  if (!list.length) fail("Select editable artwork / 请选可编辑图层");
  scene.mutate("paste-style", () => {
    for (const el of list) {
      // Preserve existing animation and geometry; an explicit null means no ink.
      for (const key of styleKeys) {
        if (key === "strokeWidth" && el.keys.strokeWidth?.length) continue;
        if (key === "dashArray" && !style[key]) delete el[key];
        else el[key] = style[key] == null ? null : deepClone(style[key]);
      }
    }
  });
}

export function applyPalette(scene, palette, mode, channel = "fill", reverse = false) {
  const list = editable(scene);
  if (!list.length) fail("Select editable artwork / 请选可编辑图层");
  const colors = reverse ? [...palette.colors].reverse() : palette.colors;
  const attr = channel === "stroke" ? "strokeGradient" : "gradient";
  const gradient = mode === "linear" || mode === "radial";
  scene.mutate("palette", () => {
    for (const [i, el] of list.entries()) {
      el[channel] = colors[mode === "sequence" ? i % colors.length : 0];
      el[attr] = gradient ? ramp(colors, mode) : null;
      el[channel + "Opacity"] = 1;
      if (channel === "stroke" && !(el.strokeWidth > 0) && !el.keys.strokeWidth?.length) el.strokeWidth = 3;
    }
  });
}

// Selection order may differ from painter order. Always clone in painter order,
// remap group ids as a unit and offset every authored position key.
export function selectionBounds(scene, elements = editable(scene)) {
  return unionBounds(elements.map((el) => sceneBounds(scene.resolve(el, scene.time))));
}
export function alignCanvas(scene, align) {
  const els = editable(scene),
    b = selectionBounds(scene, els);
  if (!b) fail("Select editable artwork / 请先选择图层");
  const centerX = (scene.canvas.width - b.w) / 2 - b.x,
    centerY = (scene.canvas.height - b.h) / 2 - b.y;
  const dx =
    { left: -b.x, right: scene.canvas.width - b.x - b.w, center: centerX, middle: centerX }[align] || 0;
  const dy =
    { top: -b.y, bottom: scene.canvas.height - b.y - b.h, center: centerY, vertical: centerY }[align] || 0;
  scene.mutate("align-canvas", () => els.forEach((el) => translate(el, dx, dy)));
}

export function repeatPlan(
  scene,
  {
    mode = "grid",
    columns = 3,
    rows = 2,
    gap = 18,
    count = 8,
    radius = 120,
    rotate = true,
    dx = 48,
    dy = 48,
    angle = 0,
  } = {},
) {
  const els = editable(scene),
    b = selectionBounds(scene, els);
  if (!b) fail("Select editable artwork / 请先选择图层");
  if (
    ![columns, rows, gap, count, radius, dx, dy, angle].every(
      (v) => Number.isFinite(v) && Math.abs(v) <= 20000,
    ) ||
    ![columns, rows, count].every((v) => Number.isInteger(v) && v >= 1 && v <= 128) ||
    radius < 0
  )
    fail("Check values / 检查数量与间距");
  if (!["grid", "radial", "step"].includes(mode)) fail("Repeat mode / 阵列模式无效");
  const n = mode === "grid" ? columns * rows : count;
  if (
    n <= 1 ||
    n > 256 ||
    els.length * (n - 1) > 1000 ||
    scene.elements.length + els.length * (n - 1) > 20000
  )
    fail("2–256 instances, up to 1000 new layers / 2–256 份，新增不超过 1000 层");
  const transforms = [];
  for (let i = 1; i < n; i++) {
    if (mode === "grid") {
      transforms.push({ x: (i % columns) * (b.w + gap), y: Math.floor(i / columns) * (b.h + gap), deg: 0 });
    } else if (mode === "radial") {
      const a = (i * Math.PI * 2) / n;
      transforms.push({
        x: Math.sin(a) * radius,
        y: (1 - Math.cos(a)) * radius,
        deg: rotate ? (360 * i) / n : 0,
      });
    } else transforms.push({ x: i * dx, y: i * dy, deg: i * angle });
  }
  return { els, b, transforms };
}
export function repeatCopies(scene, options) {
  const { els, b, transforms } = repeatPlan(scene, options);
  const cx = b.x + b.w / 2,
    cy = b.y + b.h / 2;
  if (JSON.stringify(els).length * transforms.length > 16 * 1024 ** 2)
    fail("Reduce iterations / 请减少阵列数量");
  const clones = transforms.flatMap(({ x, y, deg }, i) => {
    const c = Math.cos((deg * Math.PI) / 180),
      s = Math.sin((deg * Math.PI) / 180);
    return isolateGroups(
      els.map((el) => {
        const copy = toPlain(el);
        copy.id = uid(el.type);
        copy.name = (el.name || el.type) + " · " + (i + 2);
        const r = scene.resolve(el, scene.time),
          a = r.x - cx,
          d = r.y - cy;
        translate(copy, x + (c - 1) * a - s * d, y + s * a + (c - 1) * d);
        copy.rotation += deg;
        for (const key of copy.keys.rotation || []) key.v += deg;
        return copy;
      }),
    );
  });
  validateInsert(scene, clones);
  scene.addMany(clones, { label: "array" });
  return clones;
}

export function validateInsert(scene, elements) {
  if (scene.elements.length + elements.length > 20000) fail("20000 layer limit / 最多 20000 层");
  // The actual saved file must stay loadable, including composition with the
  // current scene. Do not rely solely on per-component limits.
  const doc = {
    ...scene.doc,
    elements: [...scene.elements, ...elements],
    selection: elements.map((e) => e.id),
  };
  parseProject(JSON.stringify(doc));
}

export function namedMarker(scene, name, at = scene.time) {
  name = name.trim().slice(0, 120);
  if (!name || !Number.isFinite(at) || at < 0 || at > scene.canvas.duration)
    fail("Name and time required / 请填写名称和时间");
  const same = scene.doc.markers.find((m) => Math.abs(m.at - at) < 1e-4);
  if (!same && scene.doc.markers.length >= 128) fail("128 marker limit / 最多 128 个标记");
  scene.mutate("marker", (d) => {
    if (same) same.name = name;
    else d.markers.push({ name, at });
    d.markers.sort((a, b) => a.at - b.at);
  });
}
export function addGuides(scene, lines, replace = false) {
  const seen = new Set(),
    merged = [];
  for (const g of [...(replace ? [] : scene.doc.guideLines), ...lines]) {
    if (!Number.isFinite(g.at) || Math.abs(g.at) > 1e7 || !["x", "y"].includes(g.axis))
      fail("Invalid guide / 参考线坐标无效");
    const item = { at: +g.at.toFixed(3), axis: g.axis };
    const id = item.axis + ":" + item.at;
    if (!seen.has(id)) merged.push(item);
    seen.add(id);
  }
  if (merged.length > 128) fail("128 guide limit / 最多 128 条参考线");
  scene.mutate("guide-lines", (d) => {
    d.guideLines = merged;
    d.showGuides = true;
  });
}

const SLOT = "svgen.shelf.v1:";
export class ComponentShelf {
  constructor(store) {
    this.store = store;
  }
  get db() {
    return this.store ?? globalThis.localStorage;
  }
  list() {
    const out = [],
      db = this.db;
    for (let i = 0; i < db.length; i++) {
      const key = db.key(i);
      if (!key?.startsWith(SLOT)) continue;
      try {
        const obj = JSON.parse(db.getItem(key));
        const doc = parseProject(obj);
        out.push({ key, doc });
      } catch {
        out.push({ key, error: true });
      }
    }
    return out;
  }
  save(scene, name) {
    const els = editable(scene);
    if (!els.length) fail("Select editable artwork / 请先选择图层");
    if (this.list().length >= 24) fail("Remove a saved component first / 上限 24 个，请先清理部件");
    const doc = {
      ...blankDocument(),
      elements: els.map(toPlain),
      name: name.trim().slice(0, 80) || "Component",
      time: scene.time,
      canvas: { ...scene.canvas, background: null },
    };
    const data = JSON.stringify(doc);
    if (data.length > 256 * 1024) fail("Component too large / 部件超过 512 KiB");
    parseProject(data);
    const key = SLOT + uid("part");
    this.db.setItem(key, data);
    return key;
  }
  remove(key) {
    if (key.startsWith(SLOT)) this.db.removeItem(key);
  }
  insert(scene, doc) {
    const source = parseProject(doc);
    if (!source.elements.length) fail("Empty component / 此部件为空");
    const copies = isolateGroups(source.elements.map((el) => ({ ...el, id: uid(el.type) })));
    const box = selectionBounds(scene, copies);
    const dx = (scene.canvas.width - box.w) / 2 - box.x,
      dy = (scene.canvas.height - box.h) / 2 - box.y;
    for (const el of copies) translate(el, dx, dy);
    validateInsert(scene, copies);
    scene.addMany(copies, { label: "insert-component" });
  }
}

/** Current-pose object export. Padding accounts for scale and affine skew.
 * The scene isn't mutated and guides/selection/hidden objects never leak. */
export function cutout(scene, padding = 8) {
  const ids = new Set(scene.selection);
  const selected = scene.elements.filter((e) => onStage(e,scene.time) && ids.has(e.id));
  if (!selected.length) fail("Select visible artwork / 请先选可见图层");
  const els = selected.map((el) => {
    const p = scene.resolve(el, scene.time);
    const clone = toPlain(el);
    for (const prop of Object.keys(el.keys)) {
      if (typeof p[prop] === "number") clone[prop] = p[prop];
    }
    clone.keys = {};
    delete clone.cels;
    delete clone.symbolId;
    return clone;
  });
  const box = unionBounds(
    els.map((el) => {
      const b = sceneBounds(el),
        stroke = el.stroke || el.strokeGradient ? el.strokeWidth : 0;
      const r =
        Math.max(0, stroke) *
        0.5 *
        (el.strokeJoin === "miter" ? 4 : 1.42) *
        Math.max(Math.abs(el.scaleX), Math.abs(el.scaleY)) *
        (1 + Math.abs(el.skew || 0));
      return { x: b.x - r, y: b.y - r, w: b.w + 2 * r, h: b.h + 2 * r };
    }),
  );
  const pad = clamp(padding, 0, 200);
  const x = Math.floor(box.x - pad),
    y = Math.floor(box.y - pad);
  const w = Math.max(1, Math.ceil(box.x + box.w + pad) - x),
    h = Math.max(1, Math.ceil(box.y + box.h + pad) - y);
  if (!Number.isFinite(w + h) || Math.max(w, h) > 20000) fail("Selection too large / 选区超过 20000 像素");
  for (const el of els) translate(el, -x, -y);
  const doc = blankDocument();
  doc.canvas = { ...doc.canvas, width: w, height: h, background: null };
  doc.elements = els;
  return doc;
}
