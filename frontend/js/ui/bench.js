/**
 * The modeless design tray and the modal kit reuse the same recipes and
 * insertion transaction. The navigator is a view onto the actual scene.
 */
import { h, attachTooltip, toast, modal } from "./shell.js";
import { t, bi, lang } from "../i18n/index.js";
import { icon } from "./icons.js";
import { insertFigure, silhouette, thumbnail } from "./kit.js";
import { FIGURES } from "../core/figures.js";
import { TEMPLATES, template } from "../core/templates.js";
import { PALETTES, applyPalette, editable } from "../core/atelier.js";
import { documentInks, replaceInks, commitInks, contrastRatio } from "../core/inks.js";
import { StageRenderer } from "../core/render.js";
import { drag } from "./drag.js";
import { keys } from "../core/shortcuts.js";

const button = (action, text, onclick, style = "btn outline") =>
  h("button", { type: "button", class: style, dataset: { action }, text, onclick });
const mini = (action, ic, text, onclick) => {
  const b = button(action, null, onclick, "btn icon sm");
  b.innerHTML = icon(ic, 15);
  attachTooltip(b, text, keys[action]);
  return b;
};
function drawArt(canvas, doc, elements = doc.elements) {
  const { width, height, background } = doc.canvas;
  const factor = Math.min(640 / width, 380 / height);
  canvas.width = Math.max(1, Math.round(width * factor));
  canvas.height = Math.max(1, Math.round(height * factor));
  const renderer = new StageRenderer(canvas),
    c = renderer.ctx;
  if (background) {
    c.fillStyle = background;
    c.fillRect(0, 0, canvas.width, canvas.height);
  }
  c.scale(factor, factor);
  renderer._drawElements(c, elements, doc.time, 1);
}
export class DesignBench {
  constructor(app, shell) {
    this.app = app;
    this.closed = false;
    this.tab = "shapes";
    this.root = h("aside", { class: "design-bench", hidden: true });
    shell.append(this.root);
    this.shell = shell;
    this.rebuild();
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(() => this.invalidate());
      this.resize.observe(this.root);
    }
    for (const event of ["change", "time", "playing", "selection"]) app.on(event, () => this.invalidate());
  }
  recolour() {
    return openInks(this.app);
  }
  rebuild() {
    const a = this.app;
    this.root.setAttribute("aria-label", bi("设计素材架", "Design shelf"));
    this.navCanvas = h("canvas", { "aria-hidden": "true" });
    this.viewfinder = h("i");
    this.nav = h("button", { type: "button", class: "design-map", dataset: { action: "pan-navigator" } }, [
      this.navCanvas,
      this.viewfinder,
    ]);
    const n = bi("点击或拖动平移，方向键步进", "Click or drag to pan. Arrow keys step.");
    this.nav.setAttribute("aria-label", n);
    this.nav.title = n;
    this.nav.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const r = this.nav.getBoundingClientRect(),
        stage = a.stage;
      const before = { ...stage.view },
        fit = stage.autoFit;
      const go = (p) => {
        const x = ((p.clientX - r.left) / r.width) * a.doc.canvas.width,
          y = ((p.clientY - r.top) / r.height) * a.doc.canvas.height;
        const { w, h } = stage.viewport();
        const pt = stage.toScreen(x, y);
        stage.panBy(w / 2 - pt.x, (h - stage.strip.offsetHeight) / 2 - pt.y);
      };
      go(e);
      drag(e, {
        move: go,
        cancel: () => {
          Object.assign(stage.view, before);
          stage.autoFit = fit;
          stage.invalidate();
        },
      });
    };
    this.nav.onkeydown = (e) => {
      const dir = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!dir) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 160 : 32;
      a.stage.panBy(step * dir[0], step * dir[1]);
    };
    this.nav.onclick = (e) => {
      if (!e.detail) a.stage.fit();
    };
    this.zoom = h("span", { class: "design-zoom" });
    this.tabs = h("div", { class: "bench-tabs", role: "group", "aria-label": bi("素材类型", "Assets") });
    for (const [id, cn, en] of [
      ["shapes", "图形", "Shapes"],
      ["colors", "配色", "Ink"],
      ["templates", "模板", "Designs"],
    ]) {
      this.tabs.append(
        button(
          "tray-" + id,
          bi(cn, en),
          () => {
            this.tab = id;
            this.search.value = "";
            this.populate();
          },
          "bench-tab",
        ),
      );
    }
    this.search = h("input", {
      type: "search",
      class: "kit-search",
      "aria-label": bi("筛选素材", "Find assets"),
      placeholder: bi("筛选素材…", "Find an asset…"),
    });
    this.search.oninput = () => this.populate();
    this.search.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        this.items.querySelector("button")?.click();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.search.value = "";
        this.populate();
        a.stage.canvas.focus();
      }
    };
    this.items = h("div", { class: "bench-items" });
    this.hint = h("small", { class: "bench-note" });
    this.root.replaceChildren(
      h("div", { class: "bench-head" }, [
        h("strong", { text: bi("导航", "Navigator") }),
        this.zoom,
        mini("view.zoomFit", "fit", t("view.zoomFit"), () => a.stage.fit()),
        mini("close-bench", "x", bi("收起素材架", "Hide shelf"), () => {
          this.closed = true;
          this.update(true);
        }),
      ]),
      h("div", { class: "bench-map" }, [this.nav]),
      this.tabs,
      this.search,
      this.items,
      this.hint,
    );
    if (!this.root.hidden) {
      this.populate();
      this.invalidate();
    }
  }
  update(fit = false) {
    const layout = this.app.layout;
    const design = layout?.mode === "desk" && !layout.time && !layout.focused;
    const visible = design && !this.closed;
    this.root.hidden = !visible;
    this.shell.classList.toggle("with-bench", !!visible);
    if (visible) {
      if (!this.items.childElementCount) this.populate();
      this.invalidate();
    }
    if (fit) requestAnimationFrame(() => this.app.stage.fit());
  }
  invalidate() {
    if (this.root.hidden || this.pending) return;
    this.pending = setTimeout(
      () => {
        this.pending = 0;
        if (this.root.hidden) return;
        drawArt(this.navCanvas, this.app.doc);
        // Put the viewport rectangle on the pixels, not any object-fit bars.
        const rect = this.nav.parentElement.getBoundingClientRect();
        const scale = Math.min(rect.width / this.navCanvas.width, rect.height / this.navCanvas.height);
        this.nav.style.width = this.navCanvas.width * scale + "px";
        this.nav.style.height = this.navCanvas.height * scale + "px";
        this.syncView(true);
      },
      this.app.playing ? 140 : 20,
    );
  }
  syncView(force = false) {
    if (this.root.hidden) return;
    const stage = this.app.stage;
    const { width, height } = this.app.scene.canvas,
      { panX, panY, zoom } = stage.view;
    const w = stage.renderer.width,
      h = stage.renderer.height;
    const signature = [panX, panY, zoom, width, height, w, h].join(":");
    if (!force && signature === this.signature) return;
    this.signature = signature;
    this.zoom.textContent = Math.round(zoom * 100) + "%";
    const px = (x) => (x / (width * zoom)) * 100 + "%",
      py = (y) => (y / (height * zoom)) * 100 + "%";
    Object.assign(this.viewfinder.style, {
      left: px(-panX),
      top: py(-panY),
      width: px(w),
      height: py(h - stage.strip.offsetHeight),
    });
  }
  populate() {
    const a = this.app,
      panel = this.items;
    panel.replaceChildren();
    panel.dataset.kind = this.tab;
    for (const b of this.tabs.children)
      b.setAttribute("aria-pressed", String(b.dataset.action === "tray-" + this.tab));
    const term = this.search.value.trim().toLowerCase();
    const fits = (o) =>
      [o.zh, o.en, o.kind, ...(o.colors || [])].some((s) => s?.toLowerCase().includes(term));
    if (this.tab === "shapes") {
      this.hint.textContent = bi(
        "拖到画板定位 · 单击居中插入",
        "Drag onto the artboard, or click to centre.",
      );
      for (const spec of FIGURES.filter(fits)) {
        let ignoreClick = false;
        const add = (point) => {
          try {
            insertFigure(a, spec.kind, point);
          } catch (e) {
            toast(e.message, { kind: "err" });
          }
        };
        const b = button(
          "tray-figure",
          null,
          (e) => {
            if (!ignoreClick || e.detail === 0) add();
          },
          "kit-tile",
        );
        b.dataset.source = spec.kind;
        const name = bi(spec.zh, spec.en);
        b.append(silhouette(spec), h("span", { text: name }));
        b.title = name;
        b.onpointerdown = (e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          ignoreClick = false;
          let ghost;
          function move(p) {
            if (!ghost && Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) > 5) {
              ignoreClick = true;
              ghost = silhouette(spec);
              ghost.classList.add("lifted-asset");
              document.body.append(ghost);
            }
            if (ghost)
              ghost.style.transform = `translate(${p.clientX}px,${p.clientY}px) translate(-50%,-50%)`;
          }
          drag(e, {
            move,
            cancel: () => {
              ignoreClick = true;
              ghost?.remove();
            },
            commit: (p) => {
              if (!ghost) return;
              ghost.remove();
              const q = a.stage.toScene(p.clientX, p.clientY);
              if (
                document.elementFromPoint(p.clientX, p.clientY) !== a.stage.canvas ||
                q.x < 0 ||
                q.y < 0 ||
                q.x > a.doc.canvas.width ||
                q.y > a.doc.canvas.height
              )
                return;
              add(q);
            },
          });
        };
        panel.append(b);
      }
    } else if (this.tab === "colors") {
      this.hint.textContent = bi(
        "选区应用渐变 · 空选则取首色",
        "Apply a gradient, or take the first colour if nothing is selected.",
      );
      const edit = button("bench-remap", t("studio.recolour"), () => openInks(a), "btn outline");
      panel.append(edit);
      for (const p of PALETTES.filter(fits)) {
        const b = button(
          "bench-palette",
          bi(p.zh, p.en),
          () => {
            if (editable(a.scene).length) applyPalette(a.scene, p, "linear");
            else {
              a.paint.fill = p.colors[0];
              a.rail.syncPaint();
              a.status(bi("已设填充色 ", "Fill set: ") + a.paint.fill);
            }
          },
          "bench-palette",
        );
        const ramp = h("i");
        ramp.style.background = "linear-gradient(115deg," + p.colors.join(",") + ")";
        b.prepend(ramp);
        panel.append(b);
      }
    } else {
      this.hint.textContent = bi(
        "打开独立副本，保留当前草稿。",
        "Open a separate project, keeping the current draft.",
      );
      for (const item of TEMPLATES.filter(fits)) {
        const doc = template(item.kind, lang());
        const b = button(
          "tray-template",
          bi(item.zh, item.en),
          async () => {
            try {
              if (await a.loadDocument(doc, doc.name, { fresh: true })) {
                a.setTool("select");
                a.stage.fit();
              }
            } catch (e) {
              toast(e.message, { kind: "err" });
            }
          },
          "kit-tile project",
        );
        b.dataset.source = item.kind;
        b.prepend(h("span", { class: "art-preview" }, [thumbnail(doc)]));
        panel.append(b);
      }
    }
    if (!panel.children.length)
      panel.append(h("small", { class: "kit-none", text: bi("没有匹配的素材", "No matching assets") }));
    panel.scrollTop = 0;
  }
}

/** Recolour matching layer inks, with a non-mutating before/after preview. */
export function openInks(app) {
  app.stop();
  app.tools.cancelGesture();
  const doc = app.doc;
  const list = h("div", { class: "motion-list ink-list" });
  const filter = h("input", {
    type: "search",
    class: "kit-search",
    placeholder: bi("筛选原色 · HEX", "Find ink · HEX"),
    "aria-label": bi("筛选原色", "Filter inks"),
    dataset: { option: "filter-inks" },
  });
  const prev = button("previous-inks", "‹", () => show(start - 96));
  const next = button("next-inks", "›", () => show(start + 96));
  prev.setAttribute("aria-label", bi("上一页", "Previous page"));
  next.setAttribute("aria-label", bi("下一页", "Next page"));
  const count = h("span");
  const pager = h("div", { class: "studio-row ink-pager" }, [prev, count, next]);
  const collection = h("div", { class: "ink-collection" }, [filter, list, pager]);
  const canvas = h("canvas", { class: "studio-preview" });
  const old = h("input", { type: "checkbox", dataset: { option: "compare" } });
  const only = h("input", {
    type: "checkbox",
    dataset: { option: "only" },
    disabled: !doc.selection.length,
  });
  const picker = h("input", {
    type: "color",
    value: "#cbff4d",
    "aria-label": bi("新颜色", "New ink"),
    dataset: { option: "colour" },
  });
  const value = h("input", {
    type: "text",
    value: "#cbff4d",
    "aria-label": bi("目标色值", "Target hex"),
    maxlength: 7,
    dataset: { option: "hex" },
  });
  const status = h("p", { class: "studio-note", role: "status" });
  let close,
    source,
    changes = new Map();
  const apply = button(
    "replace-ink",
    bi("替换颜色", "Replace ink"),
    () => {
      commitInks(app.scene, changes);
      close();
    },
    "btn brand",
  );
  const view = h("div", { class: "motion-controls" }, [
    h("div", { class: "preview-stage" }, [canvas]),
    h("div", { class: "studio-row" }, [
      h("label", { class: "check-label" }, [only, bi("仅选区", "Selection only")]),
      h("label", { class: "check-label" }, [old, bi("查看原图", "Show original")]),
    ]),
    h("div", { class: "studio-row" }, [
      picker,
      h("label", { class: "studio-field" }, [
        h("span", { text: bi("新颜色 · HEX", "New ink · HEX") }),
        value,
      ]),
    ]),
    h("small", {
      text: bi(
        "匹配纯色与渐变色标，保留透明度。跳过隐藏和锁定图层；不替换画板背景。",
        "Matches solids and gradient stops. Keeps alpha. Skips hidden and locked layers and the artboard background.",
      ),
    }),
  ]);
  const body = h("div", { class: "studio-form" }, [
    h("div", { class: "motion-studio version-browser" }, [collection, view]),
    status,
    h("div", { class: "studio-footer" }, [button("close-inks", t("dlg.cancel"), () => close()), apply]),
  ]);
  function preview() {
    const hex = value.value.trim();
    const valid = /^#[0-9a-f]{6}$/i.test(hex);
    if (valid) picker.value = hex;
    changes = source && valid ? replaceInks(doc, source, hex, only.checked) : new Map();
    apply.disabled = !changes.size;
    const message = bi(
      "个图层 · 新色与纯黑 / 纯白对比度",
      (changes.size === 1 ? "layer" : "layers") + " · Contrast with black / white",
    );
    status.textContent = !source
      ? bi("没有可编辑的色彩。", "No editable inks.")
      : !valid
        ? bi("请输入 #RRGGBB。", "Use #RRGGBB.")
        : `${source} → ${hex} · ${changes.size} ${message}: ${contrastRatio(hex, "#000").toFixed(2)} / ${contrastRatio(hex, "#fff").toFixed(2)}`;
    drawArt(
      canvas,
      doc,
      old.checked
        ? doc.elements
        : doc.elements.map((el) => (changes.has(el.id) ? { ...el, ...changes.get(el.id) } : el)),
    );
  }
  let inks = [],
    start = 0;
  function choose(colour) {
    source = colour;
    for (const item of list.children)
      item.setAttribute("aria-pressed", String(item.dataset.ink === source));
    preview();
  }
  function show(at = 0) {
    const term = filter.value.trim().toLowerCase();
    const subset = term ? inks.filter(([hex]) => hex.includes(term)) : inks;
    start = Math.min(Math.max(0, at), Math.max(0, Math.floor((subset.length - 1) / 96) * 96));
    prev.disabled = start === 0;
    next.disabled = start + 96 >= subset.length;
    pager.hidden = subset.length <= 96;
    count.textContent = `${start / 96 + 1} / ${Math.ceil(subset.length / 96)}`;
    list.replaceChildren();
    for (const [colour, n] of subset.slice(start, start + 96)) {
      const b = button("pick-ink", colour + " × " + n, () => choose(colour));
      b.dataset.ink = colour;
      b.setAttribute("aria-pressed", String(colour === source));
      const mark = h("i");
      mark.style.background = colour;
      b.prepend(mark);
      list.append(b);
    }
    if (!subset.length) list.append(h("small", { text: bi("没有匹配的原色", "No inks match") }));
    list.scrollTop = 0;
  }
  function populate() {
    filter.value = "";
    inks = documentInks(doc, only.checked);
    const index = inks.findIndex(([colour]) => colour === source);
    if (index < 0) source = inks[0]?.[0];
    show(Math.floor(Math.max(0, index) / 96) * 96);
    choose(source);
  }
  filter.oninput = () => show();
  filter.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      list.querySelector("button")?.click();
    }
  };
  picker.oninput = () => {
    value.value = picker.value;
    preview();
  };
  old.onchange = value.oninput = preview;
  only.onchange = populate;
  return modal({
    title: t("studio.recolour"),
    body,
    wide: true,
    actions: null,
    confirmOnEnter: false,
    onMount: (d, done) => {
      d.classList.add("studio-dialog");
      close = done;
      populate();
    },
  });
}
