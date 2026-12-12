/** Focus-contained editing dialogs. Preview math is shared with the commit path;
 * dismissals never need to roll back a speculative scene mutation. */
import { h, modal, toast } from "./shell.js";
import { bi, lang } from "../i18n/index.js";
import { MOTIONS, planMotion, applyMotion, poseFor, retime, mergeTrack } from "../core/motion.js";
import { addGuides, namedMarker, editable, repeatPlan, repeatCopies } from "../core/atelier.js";
import { StageRenderer } from "../core/render.js";
import { hasIcon, icon } from "./icons.js";

const row = (...items) => h("div", { class: "studio-row" }, items);
const btn = (id, text, onclick, primary = false) =>
  h("button", {
    type: "button",
    class: primary ? "btn brand" : "btn outline",
    dataset: { action: id },
    text,
    onclick,
  });
const label = (title, ctl) => h("label", { class: "studio-field" }, [h("span", { text: title }), ctl]);
const field = (id, value, min, max, step = "any") =>
  h("input", { type: "number", inputmode: "decimal", min, max, value, step, dataset: { option: id } });
const option = (id, items) =>
  h(
    "select",
    { dataset: { option: id } },
    items.map(([value, text]) => h("option", { value, text })),
  );
const check = (id, text, checked = false) => {
  const input = h("input", { type: "checkbox", checked, dataset: { option: id } });
  return { input, el: h("label", { class: "check-label" }, [input, h("span", { text })]) };
};
function begin(app) {
  app.stop();
  app.tools.cancelGesture();
  if (!editable(app.scene).length) {
    toast(bi("选中可编辑的图层后再试。", "Select an editable layer first."), { kind: "warn" });
    return false;
  }
  return true;
}

function studio(title, body, init) {
  const status = h("p", { class: "studio-note", role: "status" });
  const footer = h("div", { class: "studio-footer" });
  const content = h("div", { class: "studio-form" }, [body, status, footer]);
  return modal({
    title,
    body: content,
    actions: null,
    confirmOnEnter: false,
    wide: true,
    onMount: (d, done) => {
      d.classList.add("studio-dialog");
      const note = (text, problem = false) => {
        status.textContent = text;
        status.classList.toggle("problem", problem);
      };
      const attempt = (fn, exit = false) => {
        try {
          fn();
          if (exit) done();
        } catch (e) {
          note(e.message, true);
        }
      };
      const submit = (id, text, fn) => {
        const b = btn(id, text, () => attempt(fn, true), true);
        footer.append(b);
        return b;
      };
      footer.append(btn("close-studio", bi("关闭", "Close"), () => done()));
      init({ d, note, attempt, submit, done, footer });
    },
  });
}

function previewBoard(app, max = 550, height = 216) {
  const { width: w, height: hgt, background } = app.scene.canvas;
  const scale = Math.min(max / w, height / hgt);
  const canvas = h("canvas", {
    class: "studio-preview",
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(hgt * scale)),
    "aria-label": bi("当前画板预览", "Artboard preview"),
  });
  const renderer = new StageRenderer(canvas),
    ctx = renderer.ctx;
  const draw = (fn) => {
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, w, hgt);
    }
    try {
      fn(renderer, ctx, scale);
    } finally {
      ctx.restore();
    }
  };
  return { canvas, draw };
}

export function openMotion(app) {
  if (!begin(app)) return;
  const scene = app.scene,
    total = scene.canvas.duration,
    list = editable(scene);
  const kindControls = h("div", { class: "motion-list" });
  const a = scene.time > total - 0.05 ? 0 : scene.time;
  const start = field("start", +a.toFixed(4), 0, total);
  const duration = field("duration", +Math.min(1, total - a).toFixed(4), 0.05, total);
  const delay = field("delay", 0, 0, total);
  const amount = field(
    "distance",
    Math.round(Math.min(scene.canvas.width, scene.canvas.height) * 0.15),
    0,
    100000,
  );
  const reverse = check("reverse", bi("反向播放", "Reverse"));
  const replace = check("replace", bi("替换区间内冲突的关键帧", "Replace conflicting keys in interval"));
  const chosen = new Set(scene.selection);
  const candidates = scene.elements.filter(
    (el) => el.type !== "text" && (list.length > 1 || el.id !== list[0].id),
  );
  candidates.sort((a, b) => Number(chosen.has(a.id)) - Number(chosen.has(b.id)));
  const guide = option(
    "guide",
    candidates.map((el) => [el.id, el.name || el.type]),
  );
  const contour = option("contour", []);
  const pathHint = h("small", {
    text: bi(
      "按当前时刻轨迹取样，烘焙成 X / Y 关键帧；后续不会联动。",
      "Bakes the current contour to X/Y keys. No live link.",
    ),
  });
  const pathLine = row(label(bi("轨迹图层", "Guide layer"), guide), label(bi("轮廓", "Contour"), contour));
  const amountLine = label(bi("距离 px", "Travel px"), amount);
  const { canvas, draw } = previewBoard(app, 500, 176);
  const scrub = h("input", {
    type: "range",
    min: 0,
    max: 100,
    value: 40,
    dataset: { option: "sample" },
    "aria-label": bi("预览相位", "Preview progress"),
  });
  const readout = h("output");
  const speed = field("speed", 1, 0.05, 20);
  const retimeBox = h("details", { class: "studio-retime" }, [
    h("summary", { text: bi("现有关键帧：倒放与变速", "Existing keys: reverse & retime") }),
  ]);
  const body = h("div", { class: "motion-studio" }, [
    kindControls,
    h("div", { class: "motion-controls" }, [
      h("div", { class: "preview-stage" }, [canvas]),
      row(scrub, readout),
      row(
        label(bi("开始 s", "Start s"), start),
        label(bi("时长 s", "Duration s"), duration),
        label(bi("错开 s", "Stagger s"), delay),
      ),
      row(amountLine, reverse.el),
      pathLine,
      pathHint,
      replace.el,
      retimeBox,
    ]),
  ]);
  let kind = "rise",
    plan = null,
    preview;
  function contours() {
    const count = scene.element(guide.value)?.contours?.length || 1;
    contour.replaceChildren(
      ...Array.from({ length: count }, (_, i) => h("option", { text: "#" + (i + 1), value: i })),
    );
  }
  contours();
  const request = () => ({
    start: start.valueAsNumber,
    duration: duration.valueAsNumber,
    delay: delay.valueAsNumber,
    amount: amountLine.hidden ? 0 : amount.valueAsNumber,
    reverse: reverse.input.checked,
    replace: replace.input.checked,
    guide: guide.value,
    contour: +contour.value,
  });
  function paint() {
    const time = plan ? plan.start + ((plan.end - plan.start) * scrub.valueAsNumber) / 100 : scene.time;
    readout.textContent = time.toFixed(2) + " s";
    draw((r, c) => {
      const touched = new Map(plan?.items.map((item) => [item.id, item]) || []);
      for (const el of scene.elements) {
        if (!el.visible) continue;
        const pose = r.resolve(el, time),
          item = touched.get(el.id);
        if (item) {
          const tracks = {};
          for (const [prop, values] of Object.entries(item.tracks))
            tracks[prop] = mergeTrack(el.keys[prop], item, values);
          const sample = poseFor(el, tracks, time);
          for (const prop of Object.keys(el.keys))
            if (!Object.hasOwn(item.tracks, prop)) sample[prop] = pose[prop];
          r._paint(c, sample, 1);
        } else r._paint(c, pose, 1);
      }
    });
  }
  return studio(bi("动效工作室", "Motion studio"), body, ({ note, attempt, submit }) => {
    const apply = submit("motion-apply", bi("写入关键帧", "Apply keys"), () => {
      const applied = applyMotion(scene, kind, request());
      app.setTime(applied.start);
      app.timeline.clearSelection();
      if (!app.layout.time || app.layout.focused) app.layout.toggleTime();
      toast(bi("已写入 ", "Wrote ") + applied.total + bi(" 个关键帧", " keys"), { kind: "ok" });
    });
    preview = () => {
      for (const b of kindControls.children)
        b.setAttribute("aria-pressed", String(b.dataset.motion === kind));
      pathLine.hidden = pathHint.hidden = kind !== "trace";
      amountLine.hidden = !["rise", "slide", "float", "bounce", "jitter", "orbit"].includes(kind);
      plan = null;
      apply.disabled = true;
      replace.el.hidden = true;
      attempt(() => {
        plan = planMotion(scene, kind, request());
        replace.el.hidden = !plan.conflicts;
        apply.disabled = !!plan.conflicts && !replace.input.checked;
        note(
          plan.items.length +
            bi(" 个图层  ·  ", plan.items.length === 1 ? " layer  ·  " : " layers  ·  ") +
            plan.total +
            bi(" 个关键帧", " keys") +
            (plan.conflicts
              ? bi("  ·  将替换 ", "  ·  Replaces ") +
                plan.conflicts +
                bi(" 个帧点", plan.conflicts === 1 ? " key" : " keys")
              : ""),
          !!plan.conflicts && !replace.input.checked,
        );
      });
      paint();
    };
    for (const m of MOTIONS) {
      const b = btn("motion-" + m.kind, m[lang()], () => {
        kind = m.kind;
        replace.input.checked = false;
        preview();
      });
      b.dataset.motion = m.kind;
      b.insertAdjacentHTML("afterbegin", icon(hasIcon(m.icon) ? m.icon : "sparkle", 16));
      kindControls.append(b);
    }
    for (const el of [start, duration, amount, delay, guide, contour, reverse.input])
      el.oninput = () => {
        if (el === guide) contours();
        replace.input.checked = false;
        preview();
      };
    replace.input.oninput = preview;
    scrub.oninput = paint;
    const adjust = (back) =>
      attempt(() => {
        retime(scene, { reverse: back, factor: speed.valueAsNumber });
        app.timeline.clearSelection();
      }, true);
    retimeBox.append(
      row(
        label(bi("倍速", "Speed"), speed),
        btn("retime", bi("变速", "Retime"), () => adjust(false)),
        btn("retrograde", bi("倒放", "Reverse keys"), () => adjust(true)),
      ),
    );
    preview();
  });
}

export function openArray(app) {
  if (!begin(app)) return;
  const scene = app.scene;
  const mode = option("mode", [
    ["grid", bi("网格", "Grid")],
    ["radial", bi("环形", "Radial")],
    ["step", bi("步进", "Step")],
  ]);
  const specs = [
    ["columns", bi("列", "Columns"), 3, 1, 128],
    ["rows", bi("行", "Rows"), 2, 1, 128],
    ["gap", bi("间隔 px", "Gap px"), 18, -20000, 20000],
    ["count", bi("总份数", "Instances"), 8, 2, 128],
    ["radius", bi("半径 px", "Radius px"), Math.round(scene.canvas.height / 6), 1, 20000],
    ["dx", "X", 50, -20000, 20000],
    ["dy", "Y", 24, -20000, 20000],
    ["angle", bi("每步旋转 °", "Turn °"), 12, -360, 360],
  ];
  const inputs = Object.fromEntries(
    specs.map(([key, title, value, min, max]) => [
      key,
      field(key, value, min, max, key === "columns" || key === "rows" || key === "count" ? 1 : "any"),
    ]),
  );
  const fields = Object.fromEntries(specs.map(([key, title]) => [key, label(title, inputs[key])]));
  const rotate = check("rotate", bi("跟随旋转", "Rotate copies"), true);
  const { draw, canvas } = previewBoard(app, 660, 258);
  const body = h("div", { class: "studio-stack" }, [
    h("div", { class: "preview-stage" }, [canvas]),
    row(label(bi("阵列类型", "Repeat"), mode), ...Object.values(fields), rotate.el),
    h("small", {
      text: bi(
        "份数包含原图。环形从顶部开始；复制时保留各对象的运动方向，可撤销整个阵列。",
        "Count includes the original. Radial begins at twelve o’clock. Copied motion keeps its direction.",
      ),
    }),
  ]);
  const request = () => ({
    mode: mode.value,
    rotate: rotate.input.checked,
    ...Object.fromEntries(
      Object.entries(inputs)
        .filter(([k]) => !fields[k].hidden)
        .map(([key, node]) => [key, node.valueAsNumber]),
    ),
  });
  return studio(bi("阵列复制", "Repeat selection"), body, ({ note, attempt, submit }) => {
    const apply = submit("array-apply", bi("生成副本", "Create copies"), () =>
      repeatCopies(scene, request()),
    );
    function preview() {
      const allowed = {
        grid: ["columns", "rows", "gap"],
        radial: ["count", "radius"],
        step: ["count", "dx", "dy", "angle"],
      }[mode.value];
      for (const [key, el] of Object.entries(fields)) el.hidden = !allowed.includes(key);
      rotate.el.hidden = mode.value !== "radial";
      apply.disabled = true;
      draw((r, ctx) => {
        r._drawElements(ctx, scene.elements, scene.time, 1);
        attempt(() => {
          const { transforms, b, els } = repeatPlan(scene, request());
          const cx = b.x + b.w / 2,
            cy = b.y + b.h / 2;
          for (const { x, y, deg } of transforms) {
            ctx.save();
            ctx.translate(cx + x, cy + y);
            ctx.rotate((deg * Math.PI) / 180);
            ctx.translate(-cx, -cy);
            r._drawElements(ctx, els, scene.time, 1);
            ctx.restore();
          }
          apply.disabled = false;
          note(
            bi("将新增 ", "Adds ") +
              els.length * transforms.length +
              bi(
                " 个图层。超出画板的区域不导出。",
                (els.length * transforms.length === 1 ? " layer." : " layers.") +
                  " Off-board regions will be clipped.",
              ),
          );
        });
      });
    }
    body.oninput = preview;
    preview();
  });
}

export function openGuides(app) {
  app.stop();
  app.tools.cancelGesture();
  const scene = app.scene;
  const axis = option("axis", [
    ["x", bi("竖线 · X", "Vertical · X")],
    ["y", bi("横线 · Y", "Horizontal · Y")],
  ]);
  const at = field("at", scene.canvas.width / 2, -1e7, 1e7);
  const rulers = check("rulers", bi("画布标尺", "Rulers"), app.stage.rulers);
  const show = check("visible", bi("显示并参与吸附", "Show & snap"), scene.doc.showGuides);
  const list = h("div", { class: "studio-list" });
  const presets = h("div", { class: "studio-row" });
  const form = h("div", { class: "studio-stack" }, [
    row(rulers.el, show.el),
    presets,
    row(label(bi("方向", "Orientation"), axis), label(bi("位置 px", "Position px"), at)),
    list,
  ]);
  axis.onchange = () => (at.value = (axis.value === "x" ? scene.canvas.width : scene.canvas.height) / 2);
  return studio(bi("标尺与参考线", "Rulers & guides"), form, ({ attempt, note }) => {
    function update() {
      list.replaceChildren();
      show.input.checked = scene.doc.showGuides;
      const guides = scene.doc.guideLines;
      for (const [i, g] of guides.entries()) {
        const coord = field("line-" + i, g.at, -1e7, 1e7);
        const updateLine = () =>
          commit(
            guides.map((v) => (v === g ? { ...g, at: coord.valueAsNumber } : v)),
            true,
          );
        const remove = () =>
          commit(
            guides.filter((v) => v !== g),
            true,
          );
        coord.onkeydown = (e) => {
          if (e.key === "Enter" && !e.isComposing) updateLine();
        };
        list.append(
          row(
            label(g.axis.toUpperCase() + " · " + (i + 1), coord),
            btn("line-edit-" + i, bi("更新", "Update"), updateLine),
            btn("line-delete-" + i, bi("移除", "Remove"), remove),
          ),
        );
      }
      note(
        guides.length +
          " / 128 · " +
          bi("只辅助编辑，不会导出。按 Alt 拖动可忽略吸附。", "Editor only. Hold Alt to bypass snapping."),
      );
    }
    const commit = (lines, replace = false) =>
      attempt(() => {
        addGuides(scene, lines, replace);
        update();
      });
    rulers.input.onchange = () => app.stage.setRulers(rulers.input.checked);
    show.input.onchange = () =>
      scene.mutate("toggle-guides", (d) => {
        d.showGuides = show.input.checked;
      });
    const insert = () => commit([{ axis: axis.value, at: at.valueAsNumber }]);
    at.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) insert();
    };
    at.parentElement.parentElement.append(btn("guide-add", bi("添加", "Add"), insert, true));
    for (const [id, name, values] of [
      ["center", bi("中线", "Centres"), [0.5]],
      ["thirds", bi("三分线", "Thirds"), [1 / 3, 2 / 3]],
      ["margin", bi("安全区 10%", "Safe area 10%"), [0.1, 0.9]],
    ]) {
      presets.append(
        btn("guide-" + id, name, () =>
          commit(
            values.flatMap((t) => [
              { axis: "x", at: t * scene.canvas.width },
              { axis: "y", at: t * scene.canvas.height },
            ]),
          ),
        ),
      );
    }
    presets.append(btn("guide-clear", bi("清空", "Clear"), () => commit([], true)));
    update();
  });
}

export function openMarkers(app) {
  app.stop();
  app.tools.cancelGesture();
  const scene = app.scene,
    name = h("input", {
      type: "text",
      maxlength: 120,
      "data-autofocus": true,
      dataset: { option: "marker-name" },
      value: bi("标记 ", "Cue ") + (scene.doc.markers.length + 1),
    });
  const at = field("at", +scene.time.toFixed(6), 0, scene.canvas.duration);
  const list = h("div", { class: "studio-list" });
  const form = h("div", { class: "studio-stack" }, [
    row(label(bi("名称", "Cue name"), name), label(bi("时间 s", "Time s"), at)),
    list,
  ]);
  return studio(bi("时间标记", "Timeline cues"), form, ({ attempt, note, done }) => {
    const update = () => {
      list.replaceChildren();
      for (const [i, m] of scene.doc.markers.entries()) {
        const jump = btn("cue-jump-" + i, m.at.toFixed(3) + " s   ·   " + m.name, () => {
          app.setTime(m.at);
          done();
        });
        jump.disabled = m.at > scene.canvas.duration;
        jump.title = m.name;
        list.append(
          row(
            jump,
            btn("cue-delete-" + i, bi("移除", "Remove"), () => {
              scene.mutate("remove-marker", (d) => {
                d.markers = d.markers.filter((v) => v !== m);
              });
              update();
            }),
          ),
        );
      }
      note(
        bi(
          "同一时刻再次添加会重命名。点名称跳转。",
          "Adding at the same instant renames a cue. Choose a cue to jump.",
        ),
      );
    };
    const save = () =>
      attempt(() => {
        namedMarker(scene, name.value, at.valueAsNumber);
        update();
      });
    name.onkeydown = at.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) save();
    };
    name.parentElement.parentElement.append(btn("cue-save", bi("添加", "Add"), save, true));
    update();
    name.select();
  });
}
