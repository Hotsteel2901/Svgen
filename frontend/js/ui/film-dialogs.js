/** Direct manipulation commands for the exposure sheet. All visual previews
 * use throwaway local objects. Confirmation emits a single history event. */
import { h, modal, toast, confirmDialog, promptDialog } from "./shell.js";
import { bi, t } from "../i18n/index.js";
import { StageRenderer } from "../core/render.js";
import { localBounds, createElement, sceneBounds } from "../core/elements.js";
import { shapePlan, bakeShapeTween } from "../core/shape-tween.js";
import { easeProgress } from "../core/anim.js";
import {
  frameCount,
  frameIndex,
  actors,
  selectedSpan,
  FRAME_STYLES,
  editSpan,
  spanConflicts,
  copySpan,
  pasteSpan,
  skinOptions,
  SKIN_DEFAULTS,
} from "../core/exposure.js";
import {
  members,
  createSymbol,
  placeSymbol,
  renameSymbol,
  swapSymbol,
  breakApart,
  duplicateSymbol,
  removeSymbol,
} from "../core/symbols.js";

const act = (id, text, run, cls = "outline") =>
  h("button", { type: "button", class: "btn " + cls, text, dataset: { operation: id }, onclick: run });
const field = (text, control) => h("label", { class: "film-field" }, [h("span", { text }), control]);
const number = (id, v, min, max) =>
  h("input", { type: "number", value: v, min, max, step: 1, inputmode: "decimal", dataset: { film: id } });
const list = (key, options, selected) => {
  const el = h(
    "select",
    { dataset: { film: key } },
    options.map(([value, text]) => h("option", { value, text })),
  );
  el.value = selected;
  return el;
};
const note = (text) => h("p", { class: "film-note", text });
const guard = (fn) => {
  try {
    return fn();
  } catch (err) {
    toast(err.message, { kind: "err" });
  }
};
function finish(sheet) {
  sheet.a.stage.canvas.focus({ preventScroll: true });
  sheet.update(true);
  sheet.a.requestRender();
}
function curvePreview(canvas, style, step, start, end, mode) {
  const ctx = canvas.getContext("2d"),
    w = canvas.width,
    h = canvas.height;
  const css = getComputedStyle(canvas);
  const brand = css.getPropertyValue("--brand").trim();
  ctx.fillStyle = css.getPropertyValue("--surface-2").trim();
  ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 1;
  for (let i = 0; i <= 16; i++) {
    ctx.fillStyle = css.getPropertyValue("--line").trim();
    ctx.fillRect(20 + (i * (w - 40)) / 16, 8, 1, h - 16);
  }
  const a = 18,
    b = w - 18;
  const fn = (v) => {
    if (["tween", "between", "draw", "erase", "march"].includes(mode)) return easeProgress(v, style);
    if (mode === "reverse" || mode === "bake") {
      const n = Math.max(1, end - start);
      const q = v === 1 ? 1 : (Math.floor((v * n) / step) * step) / n;
      return mode === "bake" ? q : 1 - q;
    }
    return mode === "blank" ? 0.15 : 0.75;
  };
  ctx.strokeStyle = brand;
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i <= 256; i++) {
    const p = i / 256;
    ctx.lineTo(a + (b - a) * p, h - 24 - fn(p) * (h - 55));
  }
  ctx.stroke();
  const dots = Math.max(1, Math.min(32, end - start));
  for (let i = 0; i <= dots; i++) {
    const x = ((b - a) * i) / dots + a;
    ctx.beginPath();
    ctx.arc(x, h - 24 - fn(i / dots) * (h - 55), i === 0 || i === dots ? 6 : 3, 0, 2 * Math.PI);
    ctx.fillStyle = css.getPropertyValue("--text").trim();
    ctx.fill();
  }
}

function shapePreview(canvas, plan) {
  const r = new StageRenderer(canvas),
    ctx = r.ctx,
    w = canvas.width,
    h = canvas.height;
  ctx.fillStyle = "#141920";
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i <= 4; i++) {
    const item = plan.at(i / 4);
    item.x = item.y = 0;
    const b = sceneBounds(item);
    const k = Math.min((w / 5 - 26) / Math.max(1, b.w), (h - 24) / Math.max(1, b.h));
    ctx.save();
    ctx.translate((w * (i + 0.5)) / 5, h / 2);
    ctx.scale(k, k);
    ctx.translate(-b.x - b.w / 2, -b.y - b.h / 2);
    r._paint(ctx, item, 1);
    ctx.restore();
  }
}

export async function spanStudio(sheet) {
  const scene = sheet.scene;
  const selection = actors(scene),
    doc = scene.doc;
  const n = frameCount(doc.canvas),
    [from, to] = selectedSpan(doc, sheet.span);
  const mode = list(
    "mode",
    [
      ["tween", bi("运动补间 · 相对终点", "Motion tween · by delta")],
      ["shape", bi("形状补间 · 两层间生成逐帧", "Shape tween · bake two outlines")],
      ["draw", bi("描线动画 · 绘制轮廓", "Stroke tween · draw on")],
      ["erase", bi("描线动画 · 擦除轮廓", "Stroke tween · erase")],
      ["march", bi("虚线流动 · 四个周期", "Marching dashes · four cycles")],
      ["between", bi("传统补间 · 连接首尾姿势", "Classic tween · connect endpoints")],
      ["bake", bi("逐帧化 · 间隔采样", "Bake to held keys")],
      ["reverse", bi("倒放 · 间隔采样", "Reverse to held keys")],
      ["offset", bi("多帧编辑 · 平移已有键", "Edit multiple frames · offset keys")],
      ["expose", bi("显示帧段", "Expose inside range")],
      ["blank", bi("区间留空", "Blank inside range")],
      ["isolate", bi("仅显示此段", "Expose only this range")],
      ["copy", bi("复制逐帧片段", "Copy sampled poses")],
      ["stamp", bi("循环粘贴 · 由起始帧覆盖", "Paste loops · overwrite from In")],
      ["work", bi("设为工作区间", "Set work area")],
    ],
    "tween",
  );
  const first = number("first", from + 1, 1, n),
    last = number("last", to + 1, 1, n);
  const style = list(
    "easing",
    FRAME_STYLES.map((x) => [x, t("ease." + x)]),
    "inout",
  );
  const dx = number("dx", Math.round(doc.canvas.width * 0.15), -100000, 100000),
    dy = number("dy", 0, -100000, 100000);
  const turn = number("degrees", 0, -36000, 36000),
    scale = number("scale", 100, 1, 10000),
    fade = number("opacity", 100, 0, 100);
  const stride = number("stride", 1, 1, 12),
    loops = number("loops", 1, 1, 40);
  const reverse = h("input", { type: "checkbox", dataset: { film: "reverse" } });
  const flip = h("input", { type: "checkbox", dataset: { film: "flip" } });
  const direction = h("label", { class: "film-check" }, [
    flip,
    bi("互换起止图层", "Swap source and destination"),
  ]);
  const canvas = h("canvas", { width: 720, height: 134, class: "film-curve" });
  const details = note("");
  const risk = h("input", { type: "checkbox", dataset: { film: "replace" } });
  const warning = h("span");
  const confirm = h("label", { class: "film-check" }, [risk, warning]);
  const error = h("div", { class: "film-error", role: "alert" });
  const timing = h("div", { class: "film-fields" }, [
    field(bi("入点 · 帧", "In · frame"), first),
    field(bi("出点 · 含此帧", "Out · inclusive"), last),
  ]);
  const coords = h("div", { class: "film-fields" }, [field("Δ X · px", dx), field("Δ Y · px", dy)]);
  const motion = h("div", { class: "film-fields" }, [
    field(bi("旋转 °", "Turn °"), turn),
    field(bi("相对缩放 %", "Scale %"), scale),
    field(bi("相对不透明度 %", "Opacity %"), fade),
  ]);
  const paste = h("div", { class: "film-fields" }, [
    field(bi("重复次数", "Repeat"), loops),
    field(bi("反向粘贴", "Reverse clip"), reverse),
  ]);
  const opts = () => ({
    mode: mode.value,
    flip: flip.checked,
    first: first.valueAsNumber - 1,
    last: last.valueAsNumber - 1,
    dx: dx.valueAsNumber,
    dy: dy.valueAsNumber,
    turn: turn.valueAsNumber,
    scale: scale.valueAsNumber / 100,
    fade: fade.valueAsNumber / 100,
    stride: stride.valueAsNumber,
    style: style.value,
  });
  let close;
  const apply = act(
    "span-apply",
    bi("应用", "Apply"),
    () => {
      try {
        refresh();
        if (apply.disabled) return;
        const settings = opts();
        if (mode.value === "shape") bakeShapeTween(scene, settings);
        else if (mode.value === "copy") sheet.tl.spanClip = copySpan(scene, settings.first, settings.last);
        else if (mode.value === "work") {
          scene.mutate("range", (d) => {
            d.range = [
              settings.first / d.canvas.fps,
              Math.min(d.canvas.duration, (settings.last + 1) / d.canvas.fps),
            ];
          });
          scene.setTime(settings.first / doc.canvas.fps);
        } else if (mode.value === "stamp") {
          pasteSpan(scene, sheet.tl.spanClip, settings.first, {
            reverse: reverse.checked,
            loops: loops.valueAsNumber,
          });
          scene.setTime(settings.first / doc.canvas.fps);
        } else editSpan(scene, settings);
        sheet.span = [settings.first, settings.last];
        close(true);
      } catch (err) {
        error.textContent = err.message;
      }
    },
    "brand",
  );
  const body = h("div", { class: "film-form" }, [
    field(bi("帧段操作", "Operation"), mode),
    timing,
    canvas,
    field(bi("缓动曲线", "Easing"), style),
    coords,
    motion,
    field(bi("间隔 · 帧", "Sampling step · frames"), stride),
    direction,
    paste,
    details,
    confirm,
    error,
    h("div", { class: "film-foot" }, [act("cancel", t("dlg.cancel"), () => close(null)), apply]),
  ]);
  function refresh() {
    const m = mode.value,
      anim = ["shape", "tween", "between", "draw", "erase", "march"].includes(m),
      sampling = m === "bake" || m === "reverse" || m === "shape";
    direction.hidden = m !== "shape";
    coords.hidden = m !== "tween" && m !== "offset";
    motion.hidden = m !== "tween";
    paste.hidden = m !== "stamp";
    style.parentElement.hidden = !anim;
    stride.parentElement.hidden = !sampling;
    canvas.hidden = !anim && !sampling;
    last.disabled = m === "stamp";
    if (m === "stamp") {
      const count = sheet.tl.spanClip?.[0]?.length || 0;
      last.value = String(first.valueAsNumber + count * loops.valueAsNumber - 1);
    }
    const settings = opts();
    const valid = [...body.querySelectorAll('input[type="number"]')]
      .filter((x) => !x.closest("[hidden]"))
      .every(
        (el) =>
          Number.isInteger(el.valueAsNumber) && el.valueAsNumber >= +el.min && el.valueAsNumber <= +el.max,
      );
    const ok =
      valid &&
      settings.first <= settings.last &&
      (!(anim || m === "reverse") || settings.last > settings.first);
    const hits =
      ok && !["shape", "copy", "work", "offset"].includes(m) ? spanConflicts(scene, settings) : 0;
    const resetDash =
      (m === "draw" || m === "erase") && selection.some((el) => el.dash > 0 || el.dashArray?.length);
    const extra = m === "isolate" && selection.some((el) => el.cels?.length);
    confirm.hidden = m !== "shape" && !hits && !extra && !resetDash;
    warning.textContent =
      m === "shape"
        ? bi(
            "隐藏两张原图，生成可编辑图层（可撤销）",
            "Hide both originals and add editable layers (undoable)",
          )
        : resetDash
          ? bi("替换整层的虚线样式和相交的偏移键", "Replace the layer dash pattern and overlapping offsets")
          : extra
            ? bi("替换所选图层的整条曝光轨", "Replace the entire exposure track")
            : bi("允许覆盖区间内重合的键或曝光标记", "Allow replacing affected keys or exposures");
    apply.disabled = !ok || (!confirm.hidden && !risk.checked);
    const notes = {
      tween: bi(
        "只写发生变化的属性。终点相对于起始姿势。",
        "Only changed properties are keyed. Values are relative to the first pose.",
      ),
      shape: bi(
        "按选中顺序连接两个纯色单轮廓图形。中间帧用等距采样的 128 点近似。",
        "Connect two solid outlines in selection order. Intermediate shapes use 128 arc-length samples.",
      ),
      draw: bi(
        "需单轮廓描边。仅改变轮廓，保留填充；用无填充图形可实现签名效果。",
        "Single stroked outline. Keeps the fill; use no fill for a signature effect.",
      ),
      erase: bi(
        "需单轮廓描边。使用虚线偏移逐渐收起描边，保留填充。",
        "Retract a single stroke with dash offset. Keeps the fill.",
      ),
      march: bi(
        "需已有虚线描边。改变虚线偏移，沿轮廓移动四个周期。",
        "Move the existing dash pattern by four periods.",
      ),
      between: bi(
        "按首尾的现有姿势重建属性补间，保留曝光事件。",
        "Rebuild animated tracks from the two existing poses. Exposure events remain.",
      ),
      bake: bi(
        "按间隔采样成保持键，保留最后一帧。",
        "Sample to held poses, always including the last frame.",
      ),
      reverse: bi("翻转姿势与曝光顺序，生成保持帧。", "Reverse poses and exposure into held keys."),
      offset: bi("只平移此范围内已有的位置键。", "Move existing position keys within the range."),
      expose: bi("区间结束后恢复原本的曝光状态。", "Restore original exposure after this range."),
      blank: bi("只改变曝光，不清除姿势与动画。", "Hide without deleting poses or animation."),
      isolate: bi("区间外全部留空，不删除属性动画。", "Hide all other frames without deleting animation."),
      copy: bi(
        "按每帧采样姿势与曝光，仅保留到切换工程。",
        "Copy poses and exposure frame by frame until switching documents.",
      ),
      stamp: bi("粘贴至入点，按选择顺序对应图层。", "Paste from In, matching layers in selection order."),
      work: bi(
        "空格按区间播放，导出时可选工作区间。",
        "Space previews this range. Choose Work area during export.",
      ),
    };
    details.textContent = selection.length + bi(" 个图层 · ", " layers · ") + notes[m];
    error.textContent =
      m === "stamp" && !sheet.tl.spanClip
        ? bi("请先复制逐帧片段", "Copy a frame clip first")
        : !ok
          ? bi("帧段、数值或长度超出范围", "Invalid frame interval or value")
          : "";
    if (m === "shape") {
      canvas.hidden = true;
      if (ok) {
        try {
          const plan = shapePlan(scene, settings);
          shapePreview(canvas, plan);
          details.textContent = plan.steps + bi(" 张 · ", " drawings · ") + notes.shape;
          canvas.hidden = false;
        } catch (err) {
          error.textContent = err.message;
          apply.disabled = true;
        }
      }
    } else if (!canvas.hidden)
      curvePreview(
        canvas,
        style.value,
        Math.max(1, settings.stride || 1),
        settings.first || 0,
        settings.last || 0,
        m,
      );
  }
  body.addEventListener("input", (e) => {
    if (e.target !== risk) risk.checked = false;
    refresh();
  });
  body.addEventListener("change", refresh);
  await modal({
    title: bi("补间与帧段", "Tween & span"),
    body,
    actions: null,
    confirmOnEnter: false,
    onMount: (dlg, done) => {
      close = done;
      refresh();
      mode.focus();
    },
  });
  finish(sheet);
}

function ghostPreview(canvas, config) {
  const ctx = canvas.getContext("2d"),
    w = canvas.width,
    h = canvas.height;
  ctx.fillStyle = "#141920";
  ctx.fillRect(0, 0, w, h);
  const x0 = w / 2;
  for (const dir of [-1, 1]) {
    const count = dir < 0 ? config.before : config.after;
    for (let i = count; i >= 1; i--) {
      ctx.globalAlpha = config.alpha * (1 - (i - 1) / (count + 0.25));
      ctx.fillStyle = ctx.strokeStyle =
        config.mode === "original" ? "#d4ff6d" : dir < 0 ? config.past : config.future;
      const step = (w / 2 - 48) / Math.max(5, config.before, config.after);
      ctx.beginPath();
      ctx.arc(
        x0 + dir * step * i,
        h * 0.36 + 37 * Math.sin(i * config.step * 0.32) ** 2,
        27,
        0,
        2 * Math.PI,
      );
      ctx.lineWidth = 3;
      config.mode === "outline" ? ctx.stroke() : ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#d4ff6d";
  ctx.beginPath();
  ctx.arc(x0, h * 0.36, 27, 0, Math.PI * 2);
  ctx.fill();
}
export async function onionStudio(sheet) {
  const doc = sheet.d,
    config = doc.skin || SKIN_DEFAULTS;
  const preview = h("canvas", { width: 720, height: 132, class: "film-curve" });
  const before = number("past", config.before, 0, 8),
    after = number("future", config.after, 0, 8);
  const step = number("step", config.step, 1, 12),
    alpha = number("alpha", Math.round(config.alpha * 100), 5, 100);
  const left = h("input", { type: "color", value: config.past, dataset: { film: "past-colour" } });
  const right = h("input", { type: "color", value: config.future, dataset: { film: "future-colour" } });
  const style = list(
    "style",
    [
      ["tint", bi("分色", "Tint")],
      ["outline", bi("轮廓", "Outlines")],
      ["original", bi("原色", "Original")],
    ],
    config.mode,
  );
  const selected = h("input", {
    type: "checkbox",
    checked: config.selection,
    dataset: { film: "selected" },
  });
  const enabled = h("input", { type: "checkbox", checked: true, dataset: { film: "ghosts" } });
  const trail = h("input", { type: "checkbox", checked: doc.motionTrail, dataset: { film: "trail" } });
  const read = () =>
    skinOptions({
      before: before.valueAsNumber,
      after: after.valueAsNumber,
      step: step.valueAsNumber,
      alpha: alpha.valueAsNumber / 100,
      past: left.value,
      future: right.value,
      mode: style.value,
      selection: selected.checked,
    });
  const body = h("div", { class: "film-form" }, [
    preview,
    h("div", { class: "film-fields" }, [
      field(bi("前帧 · 0–8", "Past · 0–8"), before),
      field(bi("后帧 · 0–8", "Future · 0–8"), after),
    ]),
    h("div", { class: "film-fields" }, [
      field(bi("前帧颜色", "Past tint"), left),
      field(bi("后帧颜色", "Future tint"), right),
    ]),
    h("div", { class: "film-fields" }, [
      field(bi("间隔 · 1–12", "Step · 1–12"), step),
      field(bi("浓度 %", "Opacity %"), alpha),
    ]),
    field(bi("显示方式", "Look"), style),
    h("div", { class: "film-checks" }, [
      field(bi("开启洋葱皮", "Enable onion"), enabled),
      field(bi("仅选区", "Selected only"), selected),
      field(bi("运动路径", "Motion path"), trail),
    ]),
    note(
      bi(
        "仅叠显未锁定的动画或曝光图层。参考图和运动路径不参与导出。",
        "Ghosts show unlocked animated layers or cels. Paths and ghosts never export.",
      ),
    ),
  ]);
  const refresh = () => {
    try {
      ghostPreview(preview, read());
      return true;
    } catch {
      return false;
    }
  };
  const ok = await modal({
    title: bi("洋葱皮与运动路径", "Onion skin & motion path"),
    body,
    confirmOnEnter: false,
    onMount: (dlg) => {
      const accept = dlg.querySelector(".modal-foot button:last-child");
      body.oninput = () => {
        accept.disabled = !refresh();
      };
      refresh();
    },
  });
  if (ok)
    guard(() => {
      const next = read();
      sheet.scene.mutate("onion-options", (d) => {
        d.skin = next;
        d.onion = enabled.checked;
        d.motionTrail = trail.checked;
      });
    });
  finish(sheet);
}

function symbolIcon(def) {
  const el = createElement(def.art.type, { ...def.art, x: 0, y: 0 });
  const box = localBounds(el),
    canvas = h("canvas", { width: 150, height: 102 });
  const r = new StageRenderer(canvas),
    ctx = r.ctx;
  const pad = el.stroke || el.strokeGradient ? el.strokeWidth : 0;
  const k = Math.min(124 / Math.max(1, box.w + pad), 82 / Math.max(1, box.h + pad));
  ctx.translate(75, 51);
  ctx.scale(k, k);
  ctx.translate(-box.x - box.w / 2, -box.y - box.h / 2);
  r._paint(ctx, el, 1);
  return canvas;
}
export async function symbolStudio(sheet) {
  const scene = sheet.scene;
  let current = scene.primary()?.symbolId || scene.doc.symbols?.[0]?.id;
  const cards = h("div", { class: "film-symbols" });
  const summary = note("");
  const search = h("input", {
    type: "search",
    class: "kit-search",
    dataset: { film: "search" },
    placeholder: bi("搜索项目元件", "Find project symbols"),
    "aria-label": bi("搜索元件", "Search symbols"),
  });
  const label = bi("创建元件", "Make symbol");
  let close;
  const create = act(
    "create",
    label,
    async () => {
      const el = scene.primary();
      const name = await promptDialog({
        title: label,
        label: bi("元件名", "Symbol name"),
        value: (el?.name || bi("新元件", "Symbol")).slice(0, 80),
      });
      if (name)
        guard(() => {
          current = createSymbol(scene, name);
          search.value = "";
          refresh();
        });
    },
    "brand",
  );
  const place = act(
    "place",
    bi("置入实例", "Place"),
    () =>
      guard(() => {
        placeSymbol(scene, current);
        sheet.a.setTool("select");
        close(true);
      }),
    "brand",
  );
  const swap = act("swap", bi("交换元件", "Swap"), () =>
    guard(() => {
      swapSymbol(scene, current);
      close(true);
    }),
  );
  const select = act("select", bi("选择实例", "Select all"), () =>
    guard(() => {
      scene.select(members(scene.doc, current).map((e) => e.id));
      close(true);
    }),
  );
  const unlink = act("detach", bi("解除链接", "Detach"), () =>
    guard(() => {
      breakApart(scene);
      close(true);
    }),
  );
  const rename = act("rename", bi("重命名", "Rename"), async () => {
    const label = scene.doc.symbols?.find((e) => e.id === current)?.name;
    const name = await promptDialog({
      title: bi("重命名元件", "Rename symbol"),
      label: bi("元件名", "Name"),
      value: label || "",
    });
    if (name)
      guard(() => {
        renameSymbol(scene, current, name);
        search.value = "";
        refresh();
      });
  });
  const copy = act("duplicate", bi("复制定义", "Duplicate"), () =>
    guard(() => {
      current = duplicateSymbol(scene, current);
      search.value = "";
      refresh();
    }),
  );
  const remove = act("remove", bi("删除定义", "Delete"), async () => {
    if (
      await confirmDialog({
        title: bi("删除元件？", "Delete symbol?"),
        body: bi("实例保留为独立图层，链接将解除。", "Instances remain as independent layers."),
        danger: true,
      })
    )
      guard(() => {
        removeSymbol(scene, current);
        current = null;
        refresh();
      });
  });
  const body = h("div", { class: "film-form" }, [
    h("div", { class: "film-actions" }, [search, create]),
    cards,
    summary,
    h("div", { class: "film-actions" }, [place, swap, select, unlink, rename, copy, remove]),
    note(
      bi(
        "单图层元件。编辑任一实例的几何或外观会同步到全部实例（包括锁定层）；位置、旋转、缩放、透明度、曝光和关键帧独立。解除链接后可单独改色。",
        "One drawing per symbol. Geometry and paint edits update all instances, even locked ones. Transforms, opacity, cels and tracks stay independent. Detach for unique paint.",
      ),
    ),
    h("div", { class: "film-foot" }, [act("done", bi("完成", "Done"), () => close(true))]),
  ]);
  function refresh() {
    const all = scene.doc.symbols || [],
      rows = all.filter((s) => s.name.toLowerCase().includes(search.value.trim().toLowerCase()));
    const el = scene.primary();
    create.disabled = !el || scene.selection.length !== 1 || !el.visible || el.locked || !!el.symbolId;
    const active = scene.selectedElements().some((e) => e.symbolId && !e.locked);
    if (!rows.some((r) => r.id === current)) current = rows[0]?.id;
    const count = current ? members(scene.doc, current).length : 0;
    for (const b of [place, rename, copy, remove]) b.disabled = !current;
    unlink.disabled = !active;
    swap.disabled = !active || !current;
    select.disabled = !count;
    summary.textContent = rows.length
      ? all.length + bi(" 个元件 · 当前 ", " symbols · ") + count + bi(" 个实例", " linked instances")
      : all.length
        ? bi("没有匹配项", "No symbols match")
        : bi(
            "选中一个可见、未锁定图层，然后创建元件。",
            "Select one visible, unlocked layer to make a symbol.",
          );
    cards.replaceChildren(
      ...rows.map((def) => {
        const b = h(
          "button",
          {
            type: "button",
            "aria-pressed": String(def.id === current),
            dataset: { symbol: def.id },
            onclick: () => {
              current = def.id;
              refresh();
              [...cards.children].find((x) => x.dataset.symbol === current)?.focus({ preventScroll: true });
            },
          },
          [symbolIcon(def), h("span", { text: def.name })],
        );
        return b;
      }),
    );
  }
  search.oninput = refresh;
  await modal({
    title: bi("图形元件库", "Graphic symbols"),
    body,
    wide: true,
    actions: null,
    confirmOnEnter: false,
    onMount: (d, done) => {
      close = done;
      refresh();
    },
  });
  finish(sheet);
}
