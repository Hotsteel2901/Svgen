import { h, modal, toast } from "./shell.js";
import { t, bi } from "../i18n/index.js";
import { drag } from "./drag.js";
import { keyAt, cubicBezier } from "../core/anim.js";
import { num, clamp } from "../core/util.js";

const defaults = [0.4, 0, 0.2, 1];
export async function easingDialog(scene, ref) {
  const el = scene.element(ref?.id),
    list = el?.keys?.[ref?.prop];
  const key = keyAt(list, ref?.t),
    next = key && list[list.indexOf(key) + 1];
  if (!next || el.locked) {
    toast(bi("请选中一段运动的起始帧。", "Select the starting key of a segment."), { kind: "warn" });
    return;
  }
  const values = (key.b || defaults).slice();
  const body = h("div", { class: "ease-editor" });
  body.append(
    h("div", {
      class: "info-block",
      text: `${el.name || el.type} · ${t("prop." + ref.prop)} · ${num(key.t, 4)}s → ${num(next.t, 4)}s`,
    }),
  );
  const pad = h("div", { class: "curve-pad" });
  const canvas = h("canvas", { width: 720, height: 460, "aria-label": bi("缓动曲线", "Timing curve") });
  const line = h("div", { class: "ease-preview" }, [h("i")]);
  const fields = h("div", { class: "ease-fields" });
  const presets = h("div", { class: "ease-presets" });
  const controls = [];
  pad.append(canvas);
  body.append(pad, line, fields, presets);
  const cx = (x) => 50 + 620 * x,
    cy = (y) => 380 - 300 * y;
  function draw() {
    const ctx = canvas.getContext("2d");
    const css = getComputedStyle(document.documentElement);
    ctx.clearRect(0, 0, 720, 460);
    ctx.strokeStyle = css.getPropertyValue("--line-strong");
    ctx.lineWidth = 2;
    for (let n = 0; n <= 4; n++) {
      ctx.beginPath();
      ctx.moveTo(cx(n / 4), cy(0));
      ctx.lineTo(cx(n / 4), cy(1));
      ctx.moveTo(cx(0), cy(n / 4));
      ctx.lineTo(cx(1), cy(n / 4));
      ctx.stroke();
    }
    const [x1, y1, x2, y2] = values;
    ctx.strokeStyle = css.getPropertyValue("--text-mute");
    ctx.beginPath();
    ctx.moveTo(cx(0), cy(0));
    ctx.lineTo(cx(x1), cy(y1));
    ctx.moveTo(cx(1), cy(1));
    ctx.lineTo(cx(x2), cy(y2));
    ctx.stroke();
    ctx.strokeStyle = css.getPropertyValue("--brand");
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx(0), cy(0));
    ctx.bezierCurveTo(cx(x1), cy(y1), cx(x2), cy(y2), cx(1), cy(1));
    ctx.stroke();
    controls.forEach(({ field, handle }, i) => {
      if (document.activeElement !== field) field.value = num(values[i], 4);
      if (handle) {
        handle.style.left = (cx(values[i]) / 720) * 100 + "%";
        handle.style.top = (cy(values[i + 1]) / 460) * 100 + "%";
      }
    });
    const frames = Array.from({ length: 61 }, (_, n) => ({
      left: clamp(cubicBezier(n / 60, ...values) * 100, 0, 100) + "%",
    }));
    line.firstChild.getAnimations().forEach((a) => a.cancel());
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      line.firstChild.animate(frames, {
        duration: clamp((next.t - key.t) * 1000, 600, 2500),
        iterations: Infinity,
        direction: "alternate",
      });
    } else line.firstChild.style.left = frames[30].left;
  }
  for (let i = 0; i < 4; i++) {
    const label = ["X₁", "Y₁", "X₂", "Y₂"][i];
    const min = i % 2 ? -0.24 : 0,
      max = i % 2 ? 1.24 : 1;
    const field = h("input", { type: "number", min, max, step: 0.01, "aria-label": label });
    fields.append(h("label", {}, [label, h("span", { class: "field" }, [field])]));
    field.oninput = () => {
      if (Number.isFinite(field.valueAsNumber)) {
        values[i] = clamp(field.valueAsNumber, min, max);
        draw();
      }
    };
    field.onblur = () => {
      field.value = num(values[i], 4);
    };
    let handle;
    if (!(i % 2)) {
      handle = h("button", {
        type: "button",
        class: "curve-handle",
        text: String(i / 2 + 1),
        "aria-label": bi("控制点 ", "Control ") + (i / 2 + 1),
      });
      handle.onpointerdown = (e) => {
        e.preventDefault();
        const prev = values.slice();
        const r = pad.getBoundingClientRect();
        drag(e, {
          move: (p) => {
            values[i] = clamp((((p.clientX - r.left) / r.width) * 720 - 50) / 620, 0, 1);
            values[i + 1] = clamp((380 - ((p.clientY - r.top) / r.height) * 460) / 300, -0.24, 1.24);
            draw();
          },
          cancel: () => {
            values.splice(0, 4, ...prev);
            draw();
          },
        });
      };
      handle.onkeydown = (e) => {
        if (!e.key.startsWith("Arrow")) return;
        e.preventDefault();
        const j = i + (["ArrowUp", "ArrowDown"].includes(e.key) ? 1 : 0);
        values[j] = clamp(
          values[j] + (["ArrowUp", "ArrowRight"].includes(e.key) ? 0.01 : -0.01),
          j % 2 ? -0.24 : 0,
          j % 2 ? 1.24 : 1,
        );
        draw();
      };
      pad.append(handle);
    }
    controls.push({ field, handle });
  }
  for (const [label, params] of [
    [t("ease.linear"), [0, 0, 1, 1]],
    [t("ease.in"), [0.42, 0, 1, 1]],
    [t("ease.out"), [0, 0, 0.58, 1]],
    [t("ease.inout"), [0.42, 0, 0.58, 1]],
    [bi("重置", "Reset"), defaults],
  ]) {
    const btn = h("button", { type: "button", class: "btn sm outline", text: label });
    btn.onclick = () => {
      values.splice(0, 4, ...params);
      draw();
    };
    presets.append(btn);
  }
  const result = await modal({ title: bi("缓动曲线 · 出帧", "Outgoing easing"), body, onMount: draw });
  line.firstChild.getAnimations().forEach((a) => a.cancel());
  if (result) scene.setKeyEase(ref.id, ref.prop, ref.t, "bezier", values);
}

export async function rangeDialog(scene) {
  const { duration, fps } = scene.canvas;
  const body = h("div", { class: "grid2" });
  const current = scene.doc.range || [0, duration];
  const fields = [bi("入点（秒）", "In (s)"), bi("出点（秒）", "Out (s)")].map((text, i) => {
    const input = h("input", {
      type: "number",
      min: 0,
      max: duration,
      step: 1 / fps,
      value: num(current[i], 6),
    });
    body.append(h("label", { class: "pair" }, [text, h("span", { class: "field" }, [input])]));
    return input;
  });
  const choice = await modal({
    title: bi("工作区间 · 循环与导出", "Work area · loop & export"),
    body,
    actions: [
      { label: t("dlg.cancel"), value: null },
      { label: bi("完整动画", "Full duration"), value: "reset" },
      { label: t("dlg.ok"), value: "apply", variant: "brand" },
    ],
  });
  if (!choice) return;
  const [a, b] = fields.map((e) => e.valueAsNumber);
  if (choice === "apply" && !(a >= 0 && b <= duration && b - a >= Math.min(duration, 1 / fps) - 1e-6)) {
    toast(bi("区间需在动画内，至少一帧。", "Choose at least one frame within the timeline."), { kind: "warn" });
    return;
  }
  scene.mutate("work-area", (d) => {
    d.range = choice === "reset" ? null : [a, b];
    d.loop = true;
  });
  scene.setTime(scene.doc.range?.[0] || 0);
}
