/** Document-local graphic symbols. Materialised instances preserve the ordinary
 * SVG draw path and old project readers (no hidden object or external link).
 * Changes to geometry + paint propagate on commit. Each instance retains its
 * own transform, opacity, layer identity, exposure and animation channels. */
import { uid, deepClone } from "./util.js";
import { createElement } from "./elements.js";

const fields = [
  "type",
  "w",
  "h",
  "rx",
  "sides",
  "innerRatio",
  "points",
  "closed",
  "smooth",
  "contours",
  "figure",
  "fill",
  "stroke",
  "fillRule",
  "fillOpacity",
  "strokeOpacity",
  "strokeWidth",
  "strokeCap",
  "strokeJoin",
  "dashArray",
  "dash",
  "strokeGradient",
  "gradient",
  "text",
  "fontSize",
  "fontWeight",
  "fontFamily",
  "align",
];
const bad = (message) => {
  throw new Error(message);
};
const own = (el) => Object.fromEntries(fields.filter((k) => el[k] !== undefined).map((k) => [k, el[k]]));
const signature = (el) => JSON.stringify(own(el));
export const artwork = (el) => deepClone(own(el));
export const members = (doc, id) => doc.elements.filter((el) => el.symbolId === id);
const library = (doc) => new Map((doc.symbols || []).map((def) => [def.id, def]));
function nameOf(s) {
  const name = String(s || "").trim();
  if (!name || name.length > 80) bad("Use a symbol name with 1 to 80 characters / 元件名须为 1–80 字");
  return name;
}

function applyArt(instance, art) {
  const copy = artwork(art);
  for (const k of fields) {
    if (copy[k] !== undefined) instance[k] = copy[k];
    else delete instance[k];
  }
}

export function normalizeLibrary(doc, raw, normalize) {
  if (!raw.symbols?.length) return;
  doc.symbols = raw.symbols.map((item) => ({
    id: item.id,
    name: nameOf(item.name),
    art: artwork(normalize(item.art)),
  }));
  const defs = library(doc);
  const stamps = new Map(doc.symbols.map((def) => [def.id, signature(def.art)]));
  for (const el of doc.elements) {
    if (!el.symbolId) continue;
    if (!defs.has(el.symbolId)) {
      delete el.symbolId;
      continue;
    }
    if (stamps.get(el.symbolId) !== signature(el))
      bad("Inconsistent graphic symbol / 元件与实例外观不一致");
  }
}

export function reconcileSymbols(doc) {
  if (!doc.symbols?.length) return;
  const defs = library(doc),
    registry = new Map();
  for (const el of doc.elements) {
    if (!el.symbolId) continue;
    const def = defs.get(el.symbolId);
    if (!def) {
      delete el.symbolId;
      continue;
    }
    let group = registry.get(def);
    if (!group) {
      group = { original: signature(def.art), all: [] };
      registry.set(def, group);
    }
    group.all.push(el);
    if (signature(el) !== group.original && (!group.changed || doc.selection[0] === el.id))
      group.changed = el;
  }
  for (const [def, group] of registry) {
    if (!group.changed) continue;
    const updated = artwork(group.changed);
    if (JSON.stringify(updated).length * (group.all.length + 1) > 24 * 1024 ** 2)
      bad("Linked artwork exceeds 24 MiB / 元件总量过大，请先解除部分链接");
    def.art = updated;
    for (const el of group.all) if (el !== group.changed) applyArt(el, updated);
  }
}

function one(scene) {
  const el = scene.primary();
  if (scene.selection.length !== 1 || !el || !el.visible || el.locked)
    bad("Select one unlocked layer / 仅选一个未锁定图层");
  return el;
}
function entry(doc, id) {
  const def = library(doc).get(id);
  if (!def) bad("No such symbol / 该元件不存在");
  return def;
}

export function createSymbol(scene, name) {
  const el = one(scene);
  if (el.symbolId) bad("Detach this instance first / 请先解除实例链接");
  if ((scene.doc.symbols?.length || 0) >= 256) bad("256 symbol limit / 元件最多 256 个");
  const def = { id: uid("sym"), name: nameOf(name), art: artwork(el) };
  scene.mutate("symbol-create", (d) => {
    (d.symbols ||= []).push(def);
    el.symbolId = def.id;
  });
  return def.id;
}

export function placeSymbol(scene, id, point) {
  const def = entry(scene.doc, id);
  if (scene.elements.length >= 20000) bad("Layer limit / 图层过多");
  const el = createElement(def.art.type, {
    ...artwork(def.art),
    symbolId: id,
    name: def.name,
    x: point?.x ?? scene.canvas.width / 2,
    y: point?.y ?? scene.canvas.height / 2,
  });
  if (!Number.isFinite(el.x) || !Number.isFinite(el.y)) bad("Invalid position / 位置无效");
  if ((members(scene.doc, id).length + 2) * JSON.stringify(def.art).length > 24 * 1024 ** 2)
    bad("Linked artwork exceeds 24 MiB / 元件总量过大");
  return scene.add(el, { label: "symbol-place" });
}

export function swapSymbol(scene, id) {
  const def = entry(scene.doc, id);
  const sel = scene.selectedElements().filter((e) => e.symbolId && !e.locked);
  if (!sel.length) bad("Select an unlocked instance / 请选择未锁定的实例");
  if (
    (members(scene.doc, id).length + 1 + sel.filter((el) => el.symbolId !== id).length) *
      JSON.stringify(def.art).length >
    24 * 1024 ** 2
  )
    bad("Linked artwork exceeds 24 MiB / 元件总量过大");
  scene.mutate("symbol-swap", () => {
    for (const el of sel) {
      applyArt(el, def.art);
      el.symbolId = id;
    }
  });
}

export function breakApart(scene) {
  const sel = scene.selectedElements().filter((e) => e.symbolId && !e.locked);
  if (!sel.length) bad("Select an unlocked instance / 请选择未锁定的实例");
  scene.mutate("symbol-detach", () => {
    for (const el of sel) delete el.symbolId;
  });
}
export function renameSymbol(scene, id, name) {
  const def = entry(scene.doc, id);
  scene.mutate("symbol-name", () => {
    def.name = nameOf(name);
  });
}
export function duplicateSymbol(scene, id) {
  const def = entry(scene.doc, id);
  if (scene.doc.symbols.length >= 256) bad("256 symbol limit / 元件最多 256 个");
  const copy = { id: uid("sym"), name: def.name.slice(0, 75) + " · 2", art: artwork(def.art) };
  scene.mutate("symbol-copy", (d) => d.symbols.push(copy));
  return copy.id;
}
export function removeSymbol(scene, id) {
  entry(scene.doc, id);
  scene.mutate("symbol-remove", (d) => {
    for (const el of members(d, id)) delete el.symbolId;
    d.symbols = d.symbols.filter((s) => s.id !== id);
  });
}
