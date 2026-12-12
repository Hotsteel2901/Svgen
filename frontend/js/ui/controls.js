import { drag } from "./drag.js";
/**
 * Reusable panel controls: labelled rows, scrubbers, colour pickers, selects.
 *
 * Every control returns an element with `_sync(value)` so panels can refresh
 * without rebuilding the DOM — which keeps focus, keeps sliders mid-drag, and
 * stops the inspector flickering while you type.
 */

import { h, attachTooltip, menu, toast } from "./shell.js";
import { icon } from "./icons.js";
import { t } from "../i18n/index.js";
import { clamp, num } from "../core/util.js";
import { parseColor, toHex, toOpaqueHex, DEFAULT_SWATCHES } from "../core/color.js";
import { openColorPopover, closeColorPopover } from "./colorpopover.js";

/* ---------------------------------------------------------------- rows */

export function section(title, { actions = [] } = {}) {
  const head = h("div", { class: "sec-head" }, [h("span", { class: "micro", text: title })]);
  if (actions.length) {
    const box = h("div", { class: "acts" });
    for (const a of actions) box.appendChild(a);
    head.appendChild(box);
  }
  const body = h("div");
  const sec = h("div", { class: "sec" }, [head, body]);
  return { el: sec, body, head };
}

/**
 * A labelled control row. `accent` tints the label with a property colour so
 * the inspector, the timeline tracks and the keyframe diamonds all agree.
 */
export function row(label, control, { accent = null, title = "" } = {}) {
  const labelEl = h("span", { class: "label", text: label });
  if (accent) {
    labelEl.classList.add("accented");
    labelEl.style.setProperty("--accent-prop", accent);
    labelEl.prepend(h("i", { class: "pdot" }));
  }
  if (title) attachTooltip(labelEl, title);
  return h("div", { class: "prop" }, [
    labelEl,
    h("div", { class: "ctl" }, Array.isArray(control) ? control : [control]),
  ]);
}

/* ---------------------------------------------------------------- number */

/**
 * A number field with drag-to-scrub, keyboard stepping and clamping.
 * `onInput(value, { live })` fires continuously while dragging or typing;
 * `onCommit(value)` fires once on release / blur / Enter.
 */
export function numberField({
  value = 0,
  min = -1e6,
  max = 1e6,
  step = 1,
  precision = 2,
  suffix = "",
  onInput,
  onCommit,
  onCancel,
  width = null,
  title = "",
} = {}) {
  const input = h("input", {
    type: "text",
    inputmode: "decimal",
    value: num(value, precision),
    spellcheck: "false",
  });
  const wrap = h("span", { class: "field" }, [input]);
  if (width) wrap.style.width = width;
  if (title) attachTooltip(wrap, title);

  let current = value;
  const display = () => { input.value = num(current, precision); };
  const update = (value, live = false) => {
    if (!Number.isFinite(value)) return display();
    current = clamp(value, min, max);
    display();
    if (live || !onCommit) onInput?.(current, {live});
    else onCommit(current);
  };

  input.addEventListener("focus", () => input.select());
  input.addEventListener("keydown", (evt) => {
    evt.stopPropagation();
    if (evt.isComposing || evt.keyCode === 229) return;
    if (evt.key === "Enter" || evt.key === "Escape") {
      evt.preventDefault();
      if (evt.key === "Escape") display();
      input.blur();
    } else if (evt.key === "ArrowUp" || evt.key === "ArrowDown") {
      evt.preventDefault();
      const mult = evt.shiftKey ? 10 : 1;
      const dir = evt.key === "ArrowUp" ? 1 : -1;
      update(current + dir * step * mult);
    }
  });
  input.addEventListener("blur", () => {
    const raw = input.value.trim();
    if (raw && raw !== num(current, precision)) update(Number(raw));
    else display();
  });

  wrap.addEventListener("pointerdown", (evt) => {
    if (evt.button !== 0 || (evt.target === input && document.activeElement === input)) return;
    evt.preventDefault();
    const startValue = current;
    let moved = false;
    drag(evt, {
      move: (e) => {
        const dx = e.clientX - evt.clientX;
        if (!moved && Math.abs(dx) < 3) return;
        moved = true;
        update(startValue + dx * step * (e.shiftKey ? 0.1 : 1), true);
      },
      commit: () => {
        if (moved) update(current);
        else { input.focus(); input.select(); }
      },
      cancel: () => {
        current = startValue;
        display();
        if (moved) onCancel?.(current);
      },
    });
  });

  return {
    el: wrap,
    input,
    get value() {
      return current;
    },
    set(v) {
      current = clamp(v, min, max);
      if (document.activeElement !== input) input.value = num(current, precision);
    },
    _sync(v) {
      this.set(v);
    },
  };
}

/* ---------------------------------------------------------------- slider */

export function slider({value = 0, min = 0, max = 1, step = .01, onInput, onCommit, onCancel} = {}) {
  const input = h("input", { class:"slider", type:"range", min, max, step, value });
  let live = false;
  input.addEventListener("pointerdown", (e) => {
    const before = input.value;
    live = true;
    drag(e, {
      commit: () => {
        live = false;
        if (input.value !== before) onCommit?.(input.valueAsNumber);
        else onCancel?.(Number(before));
      },
      cancel: () => {
        live = false;
        input.value = before;
        onCancel?.(Number(before));
      },
    });
  });
  input.addEventListener("input", () => {
    if (live) onInput?.(input.valueAsNumber, {live:true});
    else onCommit?.(input.valueAsNumber);
  });
  return {
    el: input,
    get value() {
      return parseFloat(input.value);
    },
    set(v) {
      if (!live) input.value = String(v);
    },
    _sync(v) {
      this.set(v);
    },
  };
}

/* ---------------------------------------------------------------- colour */

export function colorField({ value = "#000000", allowNone = true, onInput, onCommit, onCancel, label = "" } = {}) {
  const chip = h("button", { type:"button", class:"swatch", "aria-label":label || t("color.title") }, [h("i")]);
  const rowEl = h("div", { class: "swatch-row" }, [chip]);
  if (allowNone) {
    const none = h("button", { class: "btn icon sm", type: "button", html: icon("x", 12) });
    attachTooltip(none, t("exp.transparent"));
    none.addEventListener("click", () => {
      set(null);
      onInput?.(null);
      if (onCommit) onCommit(null);
    });
    rowEl.appendChild(none);
  }

  let current = value;
  const paint = () => {
    const rgba = parseColor(current);
    chip.querySelector("i").style.background = rgba ? toHex(rgba, true) : "transparent";
    chip.classList.toggle("none", !rgba);
  };

  function set(v) {
    current = v;
    paint();
  }

  const open = evt => {
    evt.preventDefault();
    if (evt.type === "contextmenu") evt.__svgenHandled = true;
    closeColorPopover();
    openColorPopover({
      anchor: chip,
      value: current,
      allowNone,
      title: label || t("color.title"),
      onInput: v => {set(v); onInput?.(v, {live:true});},
      onCommit: v => {set(v); onCommit?.(v);},
      onCancel: v => {set(v); onCancel?.(v);},
    });
  };
  chip.addEventListener("click",open);
  chip.addEventListener("contextmenu",open);

  paint();
  return {
    el: rowEl,
    get value() {
      return current;
    },
    set,
    _sync(v) {
      if (document.activeElement?.closest?.(".menu")) return;
      set(v);
    },
  };
}

/* ---------------------------------------------------------------- select */

export function selectField({ value, options, onChange, title = "" } = {}) {
  const sel = h("select");
  for (const opt of options) {
    sel.appendChild(h("option", { value: String(opt.value), text: opt.label }));
  }
  sel.value = String(value);
  sel.addEventListener("change", () => onChange(sel.value));
  const wrap = h("span", { class: "field" }, [sel]);
  if (title) attachTooltip(wrap, title);
  return {
    el: wrap,
    get value() {
      return sel.value;
    },
    set(v) {
      sel.value = String(v);
    },
    _sync(v) {
      this.set(v);
    },
  };
}

export function toggle({ checked = false, onChange, label = "" } = {}) {
  const btn = h("button", {
    class: `btn sm${checked ? " is-active" : ""}`,
    type: "button",
    text: label,
  });
  btn.setAttribute("aria-pressed", String(checked));
  btn.addEventListener("click", () => {
    const next = btn.getAttribute("aria-pressed") !== "true";
    btn.setAttribute("aria-pressed", String(next));
    btn.classList.toggle("is-active", next);
    onChange(next);
  });
  return {
    el: btn,
    get value() {
      return btn.getAttribute("aria-pressed") === "true";
    },
    set(v) {
      btn.setAttribute("aria-pressed", String(v));
      btn.classList.toggle("is-active", v);
    },
    _sync(v) {
      this.set(v);
    },
  };
}

export function iconButton(name, title, onClick, { shortcut = "", className = "btn icon sm" } = {}) {
  const btn = h("button", { class: className, type: "button", html: icon(name, 13) });
  attachTooltip(btn, title, shortcut);
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
}

export function textArea({ value = "", rows = 3, onInput, onCommit, placeholder = "" } = {}) {
  const input = h("textarea", { rows: String(rows), placeholder, spellcheck: "false" });
  input.value = value;
  input.addEventListener("input", () => {
    if (onInput) onInput(input.value, { live: true });
  });
  input.addEventListener("blur", () => {
    if (onCommit) onCommit(input.value);
  });
  input.addEventListener("keydown", (evt) => evt.stopPropagation());
  const wrap = h("span", { class: "field" }, [input]);
  wrap.style.height = "auto";
  wrap.style.padding = "5px 7px";
  return {
    el: wrap,
    input,
    get value() {
      return input.value;
    },
    set(v) {
      if (document.activeElement !== input) input.value = v;
    },
    _sync(v) {
      this.set(v);
    },
    focus() {
      input.focus();
      input.select();
    },
  };
}

export function textField({ value = "", onInput, onCommit, placeholder = "" } = {}) {
  const input = h("input", { type: "text", value, spellcheck: "false", placeholder });
  input.addEventListener("input", () => {
    if (onInput) onInput(input.value, { live: true });
  });
  input.addEventListener("change", () => {
    if (onCommit) onCommit(input.value);
  });
  input.addEventListener("blur", () => {
    if (onCommit) onCommit(input.value);
  });
  input.addEventListener("keydown", (evt) => evt.stopPropagation());
  const wrap = h("span", { class: "field" }, [input]);
  return {
    el: wrap,
    input,
    get value() {
      return input.value;
    },
    set(v) {
      if (document.activeElement !== input) input.value = v;
    },
    _sync(v) {
      this.set(v);
    },
    focus() {
      input.focus();
      input.select();
    },
  };
}

/* ---------------------------------------------------------------- misc */

export function keyframeButton({ animated = false, onKey = false, onClick, title = "" } = {}) {
  const btn = h("button", {
    class: `kf-btn${onKey ? " on" : ""}${animated ? " animated" : ""}`,
    type: "button",
    html: icon("diamond", 9),
  });
  attachTooltip(btn, title || t("insp.addKey"), "K");
  btn.addEventListener("click", onClick);
  return {
    el: btn,
    set({ onKey: on, animated: anim }) {
      if (on !== undefined) btn.classList.toggle("on", on);
      if (anim !== undefined) btn.classList.toggle("animated", anim);
    },
  };
}

export function warn(message) {
  toast(message, { kind: "warn" });
}

export { icon, h, menu };
