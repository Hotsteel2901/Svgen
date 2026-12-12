/**
 * Numeric quick slots are aliases, never replacements for browser, IME or
 * accessibility shortcuts. Only whitelisted, non-destructive editor actions
 * and named in-process shape generators can be invoked, never user code.
 */
import { FIGURES } from "./figures.js";
import { SHORTCUTS } from "./shortcuts.js";

export const slotGroups = SHORTCUTS.map(([group, rows]) => [
  group,
  rows.filter(
    ([, name]) =>
      (/^(tool\.|studio\.|tl\.|view\.)/.test(name) && !["studio.slots", "studio.part"].includes(name)) ||
      [
        "layers.search",
        "dock.export",
        "insp.addKey",
        "about.shortcuts",
        "edit.group",
        "edit.ungroup",
        "edit.selectAll",
        "edit.duplicate",
      ].includes(name),
  ),
]).filter(([, items]) => items.length);
export const choices = new Set([
  ...FIGURES.map((f) => "figure." + f.kind),
  ...slotGroups.flatMap(([, rows]) => rows.map(([, name]) => name)),
]);

export const slotKey = "svgen.slots.v1";

export function cleanBindings(input) {
  const seen = new Set();
  return Array.from({ length: 9 }, (_, i) => {
    const v = Array.isArray(input) ? input[i] : null;
    if (!choices.has(v) || seen.has(v)) return "";
    seen.add(v);
    return v;
  });
}

export class NumberSlots {
  constructor(store) {
    this.store = store;
    this.values = cleanBindings([]);
    try {
      const text = (store ?? globalThis.localStorage).getItem(slotKey);
      if (text && text.length < 2048) this.values = cleanBindings(JSON.parse(text));
    } catch {
      /* storage may be unavailable in a privacy-restricted context */
    }
  }
  edit(aliases) {
    const result = cleanBindings(aliases);
    if (aliases.length !== 9 || result.some((s, i) => s !== aliases[i]))
      throw new Error("Duplicate or invalid binding");
    this.values = result;
    try {
      (this.store ?? globalThis.localStorage).setItem(slotKey, JSON.stringify(result));
      return true;
    } catch {
      return false;
    }
  }
  resolve(e) {
    if (
      e.isComposing ||
      e.keyCode === 229 ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.altKey ||
      e.getModifierState?.("AltGraph") ||
      !/^[1-9]$/.test(e.key)
    )
      return;
    return this.values[Number(e.key) - 1] || undefined;
  }
}
