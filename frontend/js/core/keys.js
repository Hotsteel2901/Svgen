/** Immutable key movement plan. No track is modified while a pointer is down. */
import { clamp, round } from "./util.js";
import { keyAt, removeKeyAt } from "./anim.js";

const equal = (a, b) => a.id === b.id && a.prop === b.prop && Math.abs(a.t - b.t) < 1e-4;
export const includesKey = (list, item) => list.some((ref) => equal(ref, item));
export const dedupe = (refs) => [
  ...new Map(refs.map((k) => [JSON.stringify([k.id, k.prop, k.t]), k])).values(),
];

export function captureKeys(scene, refs) {
  const snapshots = [];
  for (const { id, prop, t } of dedupe(refs)) {
    const el = scene.element(id);
    if (!el || el.locked) continue;
    const key = keyAt(el.keys[prop], t);
    if (key) snapshots.push({ id, prop, t: key.t, key: { ...key, b: key.b?.slice() } });
  }
  return snapshots;
}

export function planKeys(
  scene,
  source,
  delta,
  { copy = false, anchor = source[0]?.t, snap = scene.doc.timeSnap } = {},
) {
  if (!source.length) return { changes: [], conflicts: [], delta: 0 };
  const { fps, duration } = scene.canvas;
  const times = source.map((item) => item.t);
  if (snap) delta = Math.round((anchor + delta) * fps) / fps - anchor;
  // Clamp the entire block; never squash distinct frames onto a range edge.
  const first = times.reduce((a, b) => Math.min(a, b)),
    last = times.reduce((a, b) => Math.max(a, b));
  if (last - first > duration + 1e-6) return { changes: [], conflicts: [], delta: 0 };
  delta = clamp(delta, -first, duration - last);
  const conflicts = [],
    changes = [];
  for (const old of source) {
    const el = scene.element(old.id);
    if (!el || el.locked) continue;
    const t = round(old.t + delta, 6);
    const ref = { id: old.id, prop: old.prop, t };
    if (keyAt(el.keys[old.prop], t) && (copy || !includesKey(source, ref))) conflicts.push(ref);
    changes.push({ old, ref });
  }
  return { changes, conflicts, delta, copy };
}

export function commitKeys(scene, plan) {
  const { changes, copy } = plan;
  if (!changes.length) return [];
  scene.mutate(copy ? "keys-paste" : "keys-move", () => {
    if (!copy)
      for (const { old } of changes) {
        const el = scene.element(old.id);
        if (el && !el.locked) removeKeyAt(el.keys[old.prop], old.t);
      }
    const tracks = new Set();
    for (const { old, ref } of changes) {
      const el = scene.element(ref.id);
      if (!el || el.locked) continue;
      const track = (el.keys[ref.prop] ||= []);
      removeKeyAt(track, ref.t); // Only the destination on this property wins.
      track.push({ ...old.key, t: ref.t, b: old.key.b?.slice() });
      tracks.add(track);
    }
    for (const track of tracks) track.sort((a, b) => a.t - b.t);
  });
  return changes.map(({ ref }) => ref);
}

export function deleteKeys(scene, refs) {
  const items = captureKeys(scene, refs);
  if (!items.length) return false;
  scene.mutate("keys-delete", () => {
    for (const item of items) removeKeyAt(scene.element(item.id).keys[item.prop], item.t);
  });
  return true;
}
