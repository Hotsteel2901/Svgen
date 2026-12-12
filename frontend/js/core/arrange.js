import { onStage } from "./exposure.js";
/** Logical groups keep world-space coordinates and keyframes. Grouping never
 * reparents geometry and never reorders non-contiguous layers. */
import { sceneBounds } from "./elements.js";
import { uid } from "./util.js";

export function groupSelection(scene, name, ungroup = false) {
  const selected = scene.selectedElements();
  if (!selected.length) return "empty";
  if (ungroup) {
    const groups = new Set(selected.map((e) => e.group).filter(Boolean));
    if (!groups.size) return "none";
    const members = scene.elements.filter((e) => groups.has(e.group));
    if (members.some((e) => e.locked)) return "locked";
    scene.mutate("ungroup", () => {
      for (const e of members) {
        e.group = null;
        e.groupName = "";
      }
    });
    return;
  }
  if (selected.length < 2) return "few";
  if (selected.some((e) => e.locked)) return "locked";
  if (selected.some((e) => e.group)) return "nested";
  const id = uid("group");
  scene.mutate("group", () => {
    for (const e of selected) {
      e.group = id;
      e.groupName = name;
    }
  });
}

export function selectLayer(scene, el, { inner = false, add = false } = {}) {
  const ids =
    inner || !el.group || el.locked || !el.visible
      ? [el.id]
      : scene.elements.filter((e) => e.group === el.group && onStage(e,scene.time) && !e.locked).map((e) => e.id);
  if (!add) return scene.select(ids);
  const set = new Set(scene.selection);
  const remove = ids.every((id) => set.has(id));
  for (const id of ids) remove ? set.delete(id) : set.add(id);
  scene.select([...set]);
}

export function isolateGroups(copies) {
  const counts = new Map(),
    ids = new Map();
  for (const e of copies) if (e.group) counts.set(e.group, (counts.get(e.group) || 0) + 1);
  for (const e of copies)
    if (e.group) {
      if (counts.get(e.group) === 1) {
        e.group = null;
        e.groupName = "";
        continue;
      }
      if (!ids.has(e.group)) ids.set(e.group, uid("group"));
      e.group = ids.get(e.group);
    }
  return copies;
}

export function unionBounds(boxes) {
  if (!boxes.length) return null;
  let x = Infinity,
    y = Infinity,
    x2 = -Infinity,
    y2 = -Infinity;
  for (const b of boxes) {
    x = Math.min(x, b.x);
    y = Math.min(y, b.y);
    x2 = Math.max(x2, b.x + b.w);
    y2 = Math.max(y2, b.y + b.h);
  }
  return { x, y, w: x2 - x, h: y2 - y };
}

export function translate(el, dx, dy) {
  el.x += dx;
  el.y += dy;
  for (const k of el.keys.x || []) k.v += dx;
  for (const k of el.keys.y || []) k.v += dy;
  el._rev = (el._rev | 0) + 1;
}

/** Equal edge gaps, not equal centres. Preserve the two outer edges and all
 * tracks, including non-uniformly scaled and rotated objects. */
export function distribute(scene, axis) {
  const span = axis === "x" ? "w" : "h";
  const list = scene
    .selectedElements()
    .filter((e) => e.visible && !e.locked)
    .map((el) => ({ el, b: sceneBounds(scene.resolve(el, scene.time)) }))
    .sort((a, b) => a.b[axis] - b.b[axis]);
  if (list.length < 3) return false;
  const first = list[0].b,
    last = list.at(-1).b;
  const extent = last[axis] + last[span] - first[axis];
  const gap = (extent - list.reduce((v, a) => v + a.b[span], 0)) / (list.length - 1);
  let cursor = first[axis] + first[span] + gap;
  scene.mutate("distribute", () => {
    for (const { el, b } of list.slice(1, -1)) {
      const delta = cursor - b[axis];
      translate(el, axis === "x" ? delta : 0, axis === "y" ? delta : 0);
      cursor += b[span] + gap;
    }
  });
  return true;
}

function stops(b, axis) {
  const half = b[axis === "x" ? "w" : "h"] / 2;
  return [b[axis], b[axis] + half, b[axis] + 2 * half];
}

/** Prepare once on pointerdown. Every move does just six binary searches. */
export function guideTargets(scene, selected) {
  const ids = new Set(selected.map((e) => e.id));
  const read = (e) => sceneBounds(scene.resolve(e, scene.time));
  const boxes = scene.elements.filter((e) => onStage(e,scene.time) && !ids.has(e.id)).map(read);
  boxes.push({ x: 0, y: 0, w: scene.canvas.width, h: scene.canvas.height });
  const subject = unionBounds(selected.map(read));
  const axis = (name) => ({
    moving: stops(subject, name),
    stationary: [...new Set([
      ...boxes.flatMap((b) => stops(b, name)),
      ...(scene.doc.showGuides ? scene.doc.guideLines.filter(g=>g.axis===name).map(g=>g.at) : []),
    ])].sort((a, b) => a - b),
  });
  return { x: axis("x"), y: axis("y") };
}

export function snapGuide({ moving, stationary }, delta, threshold) {
  let best = null;
  for (const n of moving) {
    const target = n + delta;
    let lo = 0,
      hi = stationary.length;
    while (lo < hi) {
      const i = (lo + hi) >> 1;
      if (stationary[i] < target) lo = i + 1;
      else hi = i;
    }
    for (const v of [stationary[lo - 1], stationary[lo]]) {
      const dist = Math.abs(v - target);
      if (dist <= threshold && (!best || dist < best.dist)) best = { dist, line: v, delta: v - n };
    }
  }
  return best;
}
