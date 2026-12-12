/** Match visible ink, not a gradient's dormant fallback colour. Independent
 * fill/stroke alpha and individual stop opacity must survive a palette change. */
import { parseColor, toHex, toCss, luminance } from "./color.js";

function channels(el, visit) {
  for (const [channel, gradient] of [
    ["fill", "gradient"],
    ["stroke", "strokeGradient"],
  ]) {
    if (el[gradient]?.stops?.length) {
      el[gradient].stops.forEach((stop, i) => visit(stop.color, channel, gradient, i));
    } else if (el[channel]) visit(el[channel], channel, null, null);
  }
}
function token(value) {
  const rgb = parseColor(value);
  return rgb && rgb[3] !== 0 ? toHex(rgb) : null;
}
export function documentInks(doc, selection = false) {
  const selected = new Set(doc.selection),
    map = new Map();
  for (const el of doc.elements) {
    if (!el.visible || el.locked || (selection && !selected.has(el.id))) continue;
    channels(el, (value) => {
      const key = token(value);
      if (key) map.set(key, (map.get(key) || 0) + 1);
    });
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Return sparse patches. Never replace identities or mutate inputs during a preview. */
export function replaceInks(doc, from, to, selection = false) {
  const source = token(from),
    dest = token(to);
  if (!source || !dest) throw new RangeError("RGB / 请输入有效色值");
  const chosen = new Set(doc.selection);
  const changes = new Map();
  if (source === dest) return changes;
  const next = parseColor(dest);
  for (const el of doc.elements) {
    if (!el.visible || el.locked || (selection && !chosen.has(el.id))) continue;
    const attrs = {};
    channels(el, (value, channel, gradient, index) => {
      if (token(value) !== source) return;
      const alpha = parseColor(value)[3];
      const colour = alpha < 1 ? toCss([...next.slice(0, 3), alpha]) : dest;
      if (!gradient) attrs[channel] = colour;
      else {
        if (!attrs[gradient]) attrs[gradient] = { ...el[gradient], stops: el[gradient].stops.slice() };
        attrs[gradient].stops[index] = { ...el[gradient].stops[index], color: colour };
        if (index === 0 && token(el[channel]) === source) attrs[channel] = colour;
      }
    });
    if (Object.keys(attrs).length) changes.set(el.id, attrs);
  }
  return changes;
}
export function commitInks(scene, changes) {
  if (!changes.size) return;
  scene.mutate("recolour", () => {
    for (const el of scene.elements) {
      if (el.visible && !el.locked && changes.has(el.id)) Object.assign(el, changes.get(el.id));
    }
  });
}
export function contrastRatio(a, b) {
  const x = luminance(parseColor(a)),
    y = luminance(parseColor(b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
