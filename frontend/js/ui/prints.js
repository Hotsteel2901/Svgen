/** Local export never queues a server job. Each render has a single owner;
 * switching options, closing or cancelling invalidates it before any download. */
import { atlasPlan, cellAt } from "../core/atlas.js";
import { StageRenderer } from "../core/render.js";
import { safeName, downloadBlob } from "../core/util.js";
import { bi, t } from "../i18n/index.js";
import { h, modal } from "./shell.js";

const row = (...items) => h("div", { class: "studio-row" }, items);
const btn = (id, text, onclick, primary = false) =>
  h("button", {
    type: "button",
    class: primary ? "btn brand" : "btn outline",
    dataset: { action: id },
    text,
    onclick,
  });
const number = (option, value, min, max) =>
  h("input", { type: "number", inputmode: "numeric", min, max, value, step: 1, dataset: { option } });
const field = (label, ctl) => h("label", { class: "studio-field" }, [h("span", { text: label }), ctl]);
const check = (option, label) => {
  const input = h("input", { type: "checkbox", dataset: { option } });
  return { input, el: h("label", { class: "check-label" }, [input, h("span", { text: label })]) };
};

export async function openAtlas(app) {
  app.stop();
  app.tools.cancelGesture();
  const doc = app.doc;
  const edge = number("edge", 256, 8, 2048),
    count = number("samples", 12, 1, 120);
  const cols = number("columns", 4, 1, 20),
    gap = number("gap", 2, 0, 64);
  const work = check("work", bi("仅工作区间", "Work area"));
  const reverse = check("reverse", bi("反向采样", "Reverse"));
  const clear = check("clear", bi("透明背景", "Clear background"));
  const selected = check("selection", bi("仅选区 · 保留画板坐标", "Selection · artboard coordinates"));
  work.input.disabled = !doc.range;
  selected.input.disabled = !app.scene.selectedElements().some((e) => e.visible);
  const controls = h("div", { class: "studio-stack" }, [
    row(
      field(bi("单帧长边 px", "Long edge px"), edge),
      field(bi("均分帧数", "Samples"), count),
      field(bi("每行列数", "Columns"), cols),
      field(bi("间隔 px", "Gap px"), gap),
    ),
    row(work.el, reverse.el, clear.el, selected.el),
  ]);
  const canvas = h("canvas", {
    class: "atlas-map",
    "aria-label": bi("图集预览，点按一帧定位", "Sheet preview. Click a frame to seek."),
  });
  const viewer = h("div", { class: "preview-stage atlas-view" }, [canvas]);
  const status = h("p", { class: "studio-note", role: "status" });
  const note = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle("problem", error);
  };
  const track = h("progress", {
    class: "atlas-progress",
    max: 1,
    value: 0,
    "aria-label": bi("绘制进度", "Progress"),
  });
  let plan = null,
    revision = 0,
    close,
    timer,
    busy = false;
  const name = safeName(doc.name || "svgen") + "-atlas";
  const manifest = btn("atlas-json", bi("下载 JSON", "Save JSON"), () => {
    if (!plan || busy) return;
    const details = { ...plan.manifest, image: name + ".png" };
    downloadBlob(
      new Blob([JSON.stringify(details, null, 2)], { type: "application/json" }),
      name + ".json",
    );
  });
  const png = btn("atlas-png", bi("导出 PNG", "Save PNG"), () => render(true), true);
  const stop = btn("atlas-cancel", bi("取消生成", "Cancel render"), () => {
    revision++;
    clearTimeout(timer);
    setBusy(false);
    if (canvas.dataset.ready !== "true") timer = setTimeout(() => render(false), 0);
    note(bi("已取消，未写入文件。", "Cancelled. No file saved."));
  });
  const footer = h("div", { class: "studio-footer" }, [
    stop,
    btn("atlas-close", bi("关闭", "Close"), () => close()),
    manifest,
    png,
  ]);
  const body = h("div", { class: "studio-form" }, [
    viewer,
    controls,
    h("small", {
      text: bi(
        "点击任一预览帧定位。均分区间，含起点、不含终点；帧表的坐标与时间对应原画板。",
        "Click a frame to seek. Sampled evenly, start inclusive, end exclusive. Frame times in seconds.",
      ),
    }),
    track,
    status,
    footer,
  ]);
  function setBusy(rendering) {
    busy = rendering;
    track.hidden = !busy;
    stop.hidden = !busy;
    png.disabled = manifest.disabled = !plan || busy;
    controls.inert = busy;
  }
  async function render(final = false) {
    // A pending debounced preview must never supersede an explicit export.
    if (final) clearTimeout(timer);
    if (!final && busy) return;
    const run = ++revision;
    const valid = () => run === revision && body.isConnected;
    const output = final ? h("canvas") : canvas;
    const preview = plan;
    if (!preview) return;
    const { layers, manifest: m } = preview;
    const ratio = final ? 1 : Math.min(1, 1120 / m.width, 580 / m.height);
    output.width = Math.max(1, Math.round(m.width * ratio));
    output.height = Math.max(1, Math.round(m.height * ratio));
    track.value = 0;
    if (final) setBusy(true);
    else canvas.dataset.ready = "false";
    try {
      await document.fonts.ready;
      if (!valid()) return;
      const renderer = new StageRenderer(output),
        ctx = renderer.ctx;
      ctx.scale(output.width / m.width, output.height / m.height);
      let last = performance.now();
      for (const f of m.frames) {
        if (!valid()) return;
        const { width, height } = m.artboard;
        const zoom = Math.min(f.w / width, f.h / height);
        ctx.save();
        try {
          ctx.translate(f.x, f.y);
          ctx.beginPath();
          ctx.rect(0, 0, f.w, f.h);
          ctx.clip();
          if (m.background) {
            ctx.fillStyle = m.background;
            ctx.fillRect(0, 0, f.w, f.h);
          }
          ctx.translate((f.w - zoom * width) / 2, (f.h - zoom * height) / 2);
          ctx.scale(zoom, zoom);
          // Do not allow off-artboard marks to bleed into an adjacent frame.
          ctx.beginPath();
          ctx.rect(0, 0, width, height);
          ctx.clip();
          renderer._drawElements(ctx, layers, f.time, 1);
        } finally {
          ctx.restore();
        }
        track.value = (f.index + 1) / m.frames.length;
        if (performance.now() - last > 12 || (final && f.index === 0)) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          last = performance.now();
        }
      }
      if (final) {
        const blob = await new Promise((resolve) => output.toBlob(resolve, "image/png"));
        if (!valid()) return;
        if (!blob) throw Error(bi("PNG 编码失败，请减小图集。", "PNG encoding failed. Reduce the sheet."));
        downloadBlob(blob, name + ".png");
        note(bi("已生成 PNG；可另存 JSON 帧表。", "PNG ready. Save JSON for frame positions."));
      } else if (valid()) canvas.dataset.ready = "true";
    } catch (error) {
      if (valid()) {
        note(error.message, true);
        if (!final) plan = null;
      }
    } finally {
      if (final) {
        output.width = 1;
        output.height = 1;
      }
      if (valid()) {
        setBusy(false);
        if (final && canvas.dataset.ready !== "true") timer = setTimeout(() => render(false), 0);
      }
    }
  }
  function change() {
    revision++;
    clearTimeout(timer);
    canvas.dataset.ready = "false";
    clear.input.disabled = selected.input.checked;
    try {
      plan = atlasPlan(doc, {
        edge: edge.valueAsNumber,
        samples: count.valueAsNumber,
        columns: cols.valueAsNumber,
        gap: gap.valueAsNumber,
        work: work.input.checked,
        reverse: reverse.input.checked,
        selectionOnly: selected.input.checked,
        clear: clear.input.checked,
      });
      const m = plan.manifest;
      const first = m.frames[0];
      note(
        `${m.width} × ${m.height} px · ${m.frames.length} × ${first.w} × ${first.h} px · ${(1 / first.duration).toFixed(2)} fps`,
      );
      timer = setTimeout(() => render(false), 85);
    } catch (e) {
      plan = null;
      canvas.width = 1;
      canvas.height = 1;
      note(e.message, true);
    }
    setBusy(false);
  }
  controls.oninput = change;
  canvas.onclick = (e) => {
    if (!plan || busy || canvas.dataset.ready !== "true") return;
    const r = canvas.getBoundingClientRect();
    const hit = cellAt(plan.manifest, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    if (hit) {
      close();
      app.setTime(hit.time);
      app.stage.canvas.focus({ preventScroll: true });
    }
  };
  await modal({
    title: bi("分镜与精灵图集", "Storyboard & sprite sheet"),
    body,
    wide: true,
    actions: null,
    confirmOnEnter: false,
    onMount: (dialog, done) => {
      dialog.classList.add("studio-dialog", "print-dialog");
      close = done;
      change();
    },
  });
  revision++;
  clearTimeout(timer);
  canvas.width = 1;
  canvas.height = 1;
}

const labels = {
  add: ["新建图层", "Add layer"],
  remove: ["移除图层", "Remove"],
  duplicate: ["复制图层", "Duplicate"],
  move: ["移动", "Move"],
  resize: ["尺寸", "Resize"],
  rotate: ["旋转", "Rotate"],
  fill: ["填充", "Fill"],
  stroke: ["描边", "Stroke"],
  group: ["组合", "Group"],
  figure: ["参数图形", "Figure"],
  motion: ["动效", "Motion"],
  repeat: ["阵列", "Repeat"],
  "align-canvas": ["画板对齐", "Align"],
  guides: ["参考线", "Guides"],
  marker: ["时间标记", "Cue"],
  combine: ["复合镂空", "Combine paths"],
  separate: ["拆分轮廓", "Split paths"],
  "mirror-x": ["左右对映", "Mirror set X"],
  "mirror-y": ["上下对映", "Mirror set Y"],
  array: ["阵列", "Array"],
  recolour: ["替换颜色", "Replace ink"],
  "paste-style": ["粘贴样式", "Paste style"],
  palette: ["配色", "Colour"],
};
function labelFor(id) {
  const [kind, detail] = String(id || "").split(":");
  const title = labels[kind];
  return title ? bi(...title) + (detail ? " · " + detail : "") : id || bi("编辑", "Edit");
}

/** Preview an undo state on an isolated canvas. A jump moves stack entries;
 * a second jump forward is possible until a fresh edit creates a new branch. */
export function openHistory(app) {
  app.stop();
  app.tools.cancelGesture();
  const hist = app.history,
    count = hist.past.length + hist.future.length,
    current = hist.depth;
  const list = h("div", { class: "motion-list version-list", "aria-label": bi("历史步骤", "Steps") });
  const canvas = h("canvas", { class: "studio-preview" });
  const stage = h("div", { class: "preview-stage" }, [canvas]);
  const info = h("p", { class: "studio-note", role: "status" });
  let index = current,
    close;
  const status = h("small", {
    text: bi(
      "仅本次会话，恢复后仍能重做。继续编辑时会替换重做分支。",
      "Session only. You can redo after jumping until a new edit replaces the branch.",
    ),
  });
  const jump = btn(
    "restore-step",
    bi("跳到此步", "Go to step"),
    () => {
      if (index === current) return;
      hist.jump(index);
      app.markDirty();
      app.timeline?.refresh();
      app.dock?.refresh();
      app.stage.invalidate();
      app.emit("history");
      close();
    },
    true,
  );
  const controls = row(
    btn("previous-step", bi("上一步", "Previous"), () => show(index - 1)),
    btn("next-step", bi("下一步", "Next"), () => show(index + 1)),
  );
  const details = h("div", { class: "motion-controls" }, [stage, controls, status]);
  const body = h("div", { class: "studio-form" }, [
    h("div", { class: "motion-studio version-browser" }, [list, details]),
    info,
    h("div", { class: "studio-footer" }, [btn("close-history", t("dlg.cancel"), () => close()), jump]),
  ]);
  function show(at) {
    index = Math.max(0, Math.min(count, at));
    jump.disabled = index === current;
    controls.firstChild.disabled = !index;
    controls.lastChild.disabled = index === count;
    for (const b of list.children) b.setAttribute("aria-pressed", String(+b.dataset.step === index));
    list.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest" });
    const doc = index === current ? app.doc : JSON.parse(hist.snapshotAt(index));
    const { width, height, background } = doc.canvas;
    const scale = Math.min(1000 / width, 530 / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const renderer = new StageRenderer(canvas),
      ctx = renderer.ctx;
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.scale(scale, scale);
    renderer._drawElements(ctx, doc.elements, doc.time || 0, 1);
    info.textContent = `${index} / ${count} · ${width} × ${height} px · ${doc.elements.length} ${t("dock.layers")} · ${(doc.time || 0).toFixed(2)} s`;
  }
  const all = hist.past.concat(hist.future.slice().reverse());
  for (let i = count; i >= 0; i--) {
    const label = i === 0 ? bi("最早保留", "Oldest state") : labelFor(all[i - 1].label);
    const b = btn("history-step", `${i === current ? "● " : ""}${i}  ${label}`, () => show(i));
    b.dataset.step = i;
    b.title = b.textContent;
    list.append(b);
  }
  return modal({
    title: bi("编辑历史", "Edit history"),
    body,
    wide: true,
    actions: null,
    confirmOnEnter: false,
    onMount: (d, done) => {
      d.classList.add("studio-dialog");
      close = done;
      show(current);
    },
  });
}
