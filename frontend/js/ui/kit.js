/** The command palette and the kit share the same actions at every breakpoint. */
import { icon, hasIcon } from "./icons.js";
import { h, attachTooltip, modal, promptDialog, confirmDialog, toast } from "./shell.js";
import { t, bi, lang } from "../i18n/index.js";
import { dispatch, keys, SHORTCUTS, TOOL_GROUPS } from "../core/shortcuts.js";
import { figureByKind, FIGURES, updateFigure } from "../core/figures.js";
import { TEMPLATES, template } from "../core/templates.js";
import {
  editable,
  figureLayer,
  applyPalette,
  PALETTES,
  ComponentShelf,
  captureStyle,
  applyStyle,
  validateInsert,
  selectionBounds,
  cutout,
  alignCanvas,
} from "../core/atelier.js";
import { compoundPreview, mirrorSelection } from "../core/compound.js";
import { sceneToStaticSVG } from "../core/svg-export.js";
import { safeName, downloadBlob, clamp } from "../core/util.js";
import { StageRenderer } from "../core/render.js";
import { section } from "./controls.js";
import { NumberSlots, choices as slotChoices } from "../core/slots.js";
import { openSlots } from "./slots.js";
import { openHistory, openAtlas } from "./prints.js";
import { openArray, openGuides, openMarkers, openMotion } from "./studios.js";

const label = (desc) => bi(desc.zh, desc.en);
const sym = (name, size = 16) =>
  h("span", { class: "kit-symbol", html: icon(hasIcon(name) ? name : "sparkle", size) });
const btn = (action, title, fn, ic, cls = "btn outline") => {
  const b = h("button", { type: "button", class: cls, dataset: { action }, onclick: fn }, [
    ic && sym(ic),
    title,
  ]);
  attachTooltip(b, title, keys[action]);
  return b;
};
function whenever(fn) {
  try {
    return fn();
  } catch (error) {
    toast(error.message, { kind: "err" });
  }
}
function tileTitle(obj) {
  return h("strong", { text: label(obj) });
}

// These are ordinary Canvas renders; no untrusted markup is inserted into HTML.
export function thumbnail(doc, { max = 380, crop = false } = {}) {
  const canvas = h("canvas");
  const renderer = new StageRenderer(canvas);
  const scene = {
    elements: doc.elements,
    selection: doc.elements.map((el) => el.id),
    time: doc.time,
    resolve: (e, time) => renderer.resolve(e, time),
  };
  const box = crop
    ? selectionBounds(scene, doc.elements)
    : { x: 0, y: 0, w: doc.canvas.width, h: doc.canvas.height };
  if (!box) return canvas;
  const k = max / Math.max(1, box.w, box.h);
  canvas.width = Math.max(1, Math.round(box.w * k));
  canvas.height = Math.max(1, Math.round(box.h * k));
  const c = renderer.ctx;
  if (!crop && doc.canvas.background) {
    c.fillStyle = doc.canvas.background;
    c.fillRect(0, 0, canvas.width, canvas.height);
  }
  c.scale(k, k);
  c.translate(-box.x, -box.y);
  renderer._drawElements(c, doc.elements, doc.time || 0, 1);
  return canvas;
}

function vectorThumb(spec) {
  const canvas = h("canvas", { width: 150, height: 116 });
  const el = figureLayer(spec.kind, { size: 100 });
  const b = selectionBounds({ time: 0, resolve: (o) => o }, [el]);
  const c = canvas.getContext("2d");
  const k = Math.min(124 / b.w, 94 / b.h);
  c.translate(75, 58);
  c.scale(k, k);
  c.translate(-b.x - b.w / 2, -b.y - b.h / 2);
  const paint = "#cbff4d";
  // A monochrome mask lets the gallery follow light/dark themes via CSS.
  el.fill = spec.open ? null : paint;
  el.stroke = spec.open ? paint : null;
  el.strokeWidth = 4;
  new StageRenderer(canvas)._paint(c, el, 1);
  const thumb = h("span", { class: "kit-geometry" });
  const url = "url(" + canvas.toDataURL() + ")";
  thumb.style.setProperty("--silhouette", url);
  return thumb;
}
const galleryCache = new Map();
export function silhouette(spec) {
  if (!galleryCache.has(spec.kind)) galleryCache.set(spec.kind, vectorThumb(spec));
  return galleryCache.get(spec.kind).cloneNode(true);
}

function restoreCanvas(a) {
  a.setTool("select");
  a.openDock("inspector");
  a.dock.body.scrollTop = 0;
  a.stage.canvas.focus({ preventScroll: true });
  a.requestRender();
}
export function insertFigure(a, kind, point) {
  const def = figureByKind.get(kind),
    c = a.scene.canvas;
  const size = Math.max(4, Math.min(c.width, c.height) * 0.3);
  const el = figureLayer(kind, {
    name: label(def),
    size,
    fill: def.open ? null : a.paint.fill || "#cbff4d",
    stroke: def.open ? a.paint.stroke || a.paint.fill || "#cbff4d" : null,
  });
  const b = selectionBounds(a.scene, [el]);
  el.x = (point?.x ?? c.width / 2) - b.w / 2 - b.x;
  el.y = (point?.y ?? c.height / 2) - b.h / 2 - b.y;
  validateInsert(a.scene, [el]);
  a.stop();
  a.tools.cancelGesture();
  a.scene.add(el, { label: "figure:" + kind });
  restoreCanvas(a);
}

const tabs = () => [
  ["shapes", bi("图形", "Shapes"), "shapes"],
  ["templates", bi("模板", "Templates"), "image"],
  ["colors", bi("色彩", "Colour"), "palette"],
  ["tools", bi("工具", "Tools"), "pen"],
  ["shelf", bi("我的部件", "My parts"), "box"],
];

function gallery(a, initial = "shapes") {
  a.stop();
  a.tools.cancelGesture();
  let current = initial,
    close,
    category = "all";
  const body = h("div", { class: "kit-browser" });
  const nav = h("div", { class: "kit-tabs", role: "group", "aria-label": bi("资源分类", "Kit sections") });
  const settings = h("div", { class: "kit-settings" });
  const results = h("div", { class: "kit-grid" });
  const notice = h("p", { class: "kit-note", role: "status" });
  const search = h("input", {
    type: "search",
    class: "kit-search",
    placeholder: bi("搜索名称或关键词", "Search this collection"),
    "aria-label": bi("搜索创作库", "Search the library"),
    maxlength: 70,
  });
  const empty = () =>
    results.append(
      h("div", {
        class: "kit-none",
        text: bi("没有匹配项。试试更短的关键词。", "No matches. Try a shorter search."),
      }),
    );
  const matches = (...terms) =>
    terms.join(" ").toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase());
  const mode = h(
    "select",
    { "aria-label": bi("配色方式", "Colour mode"), dataset: { option: "mode" } },
    [
      ["linear", bi("线性渐变", "Linear")],
      ["radial", bi("径向渐变", "Radial")],
      ["sequence", bi("依次着色", "By layer")],
    ].map(([value, text]) => h("option", { value, text })),
  );
  const paint = h("select", { "aria-label": bi("作用于", "Channel"), dataset: { option: "channel" } }, [
    h("option", { value: "fill", text: bi("填充", "Fill") }),
    h("option", { value: "stroke", text: bi("描边", "Stroke") }),
  ]);
  let reverse = false;
  const apply = (fn) => {
    close();
    whenever(fn);
  };
  const shapes = () => {
    const cats = [
      ["all", bi("全部", "All")],
      ["geometry", bi("几何", "Geometry")],
      ["symbol", bi("符号", "Symbols")],
      ["flow", bi("指向与线条", "Flow")],
    ];
    for (const [id, title] of cats) {
      const tab = btn("filter-" + id, title, () => {
        category = id;
        render();
      });
      tab.setAttribute("aria-pressed", String(id === category));
      settings.append(tab);
    }
    const visible = FIGURES.filter(
      (f) => (category === "all" || category === f.cat) && matches(f.zh, f.en, f.kind),
    );
    notice.textContent = bi(
      "插入到画板中央后，可在属性中调节参数。",
      "Choose to insert at the artboard centre. Tune in Inspector.",
    );
    for (const f of visible) {
      results.append(
        h(
          "button",
          {
            class: "kit-tile",
            dataset: { figure: f.kind },
            type: "button",
            onclick: () => apply(() => insertFigure(a, f.kind)),
          },
          [silhouette(f), tileTitle(f)],
        ),
      );
    }
  };
  const tools = () => {
    notice.textContent = bi(
      "选择工具后在画板上操作。形状工具按 Enter 可居中放置。",
      "Choose a tool, then draw on the artboard. Press Enter to centre a shape.",
    );
    for (const tool of TOOL_GROUPS.flatMap((g) => g.tools)) {
      const id = "tool." + tool.id;
      if (!matches(t(id), t(id, null, "en"), t(id, null, "zh"), tool.key, tool.id)) continue;
      const choose = btn(
        "switch-" + tool.id,
        t(id),
        () =>
          apply(() => {
            a.setTool(tool.id);
            if (a.layout.mode === "phone" && a.layout.dock) a.layout.hideDock();
            a.stage.canvas.focus({ preventScroll: true });
          }),
        tool.icon,
        "kit-tile kit-implement",
      );
      choose.setAttribute("aria-pressed", String(a.tools.tool === tool.id));
      choose.append(h("kbd", { text: tool.key }));
      results.append(choose);
    }
  };
  const templates = () => {
    notice.textContent = bi(
      "在新工程打开。切换前会保留当前草稿。",
      "Opens a new project. Your current draft is preserved.",
    );
    for (const item of TEMPLATES.filter((o) => matches(o.zh, o.en, o.kind))) {
      const doc = template(item.kind, lang());
      const text = item.width + " × " + item.height + "  ·  " + doc.canvas.duration + " s";
      const b = h(
        "button",
        {
          type: "button",
          class: "kit-tile project",
          dataset: { template: item.kind },
          onclick: async () => {
            close();
            try {
              if (await a.loadDocument(doc, doc.name, { fresh: true })) {
                a.setTool("select");
                a.stage.fit();
              }
            } catch (e) {
              toast(e.message, { kind: "err" });
            }
          },
        },
        [h("span", { class: "art-preview" }, [thumbnail(doc)]), tileTitle(item), h("small", { text })],
      );
      results.append(b);
    }
  };
  const colors = () => {
    const flip = btn(
      "palette-flip",
      bi("反向", "Reverse"),
      () => {
        reverse = !reverse;
        render();
      },
      "swap",
    );
    flip.setAttribute("aria-pressed", String(reverse));
    settings.append(paint, mode, flip);
    const remap = btn(
      "recolour",
      bi("批量换色", "Replace ink"),
      () => {
        close();
        a.layout.bench.recolour();
      },
      "palette",
    );
    settings.append(remap);
    const ready = editable(a.scene).length > 0;
    notice.textContent = ready
      ? bi(
          "点色带应用渐变或依次着色；点单色，将其应用到整个选区。",
          "Choose a ramp or a single colour for all selected layers.",
        )
      : bi(
          "未选择可编辑图层。可点单色作为下一笔的颜色。",
          "Select artwork for gradients, or set the next paint colour here.",
        );
    for (const [i, p] of PALETTES.entries()) {
      if (!matches(p.zh, p.en, ...p.colors)) continue;
      const colors = reverse ? p.colors.slice().reverse() : p.colors;
      const ramp = btn(
        "palette-" + i,
        label(p),
        () => apply(() => applyPalette(a.scene, p, mode.value, paint.value, reverse)),
        null,
        "kit-palette",
      );
      ramp.disabled = !ready;
      const stops = h("span", { class: "colour-strip" });
      const fill = h("i", { class: "colour-ramp" });
      fill.style.background =
        mode.value === "radial"
          ? "radial-gradient(circle at 32% 29%," + colors.join(",") + ")"
          : "linear-gradient(115deg," + colors.join(",") + ")";
      ramp.prepend(fill);
      for (const color of colors) {
        const swatch = h("button", {
          type: "button",
          "aria-label": color,
          title: color,
          dataset: { color },
          onclick: () =>
            apply(() => {
              if (ready) applyPalette(a.scene, { colors: [color] }, "solid", paint.value);
              else {
                a.paint[paint.value] = color;
                a.rail.syncPaint();
              }
            }),
        });
        swatch.style.background = color;
        stops.append(swatch);
      }
      results.append(h("div", { class: "kit-paints" }, [ramp, stops]));
    }
    mode.onchange = render;
  };
  const shelf = () => {
    const save = btn(
      "save-part",
      bi("收藏选区", "Save selection"),
      () => {
        close();
        a.kit.savePart();
      },
      "plus",
    );
    save.disabled = !editable(a.scene).length;
    settings.append(save);
    notice.textContent = bi(
      "仅保存在本机浏览器。插入的是独立副本，包含原关键帧。",
      "Stored in this browser. Inserts independent copies with their keyframes.",
    );
    const parts = a.kit.shelf.list();
    if (!parts.length) {
      results.append(
        h("p", {
          class: "kit-none",
          text: bi(
            "选择图形、组合或动画，再收藏为常用部件。",
            "Select artwork, groups or animation to start a personal collection.",
          ),
        }),
      );
      return;
    }
    for (const { key, doc, error } of parts) {
      const name = error ? bi("损坏的部件", "Damaged part") : doc.name;
      if (!matches(name)) continue;
      const load = btn(
        "insert-part",
        name,
        () =>
          apply(() => {
            a.kit.shelf.insert(a.scene, doc);
            restoreCanvas(a);
          }),
        null,
        "kit-tile part",
      );
      if (!error)
        load.prepend(h("span", { class: "art-preview" }, [thumbnail(doc, { crop: true, max: 220 })]));
      load.disabled = error;
      const del = btn(
        "delete-part",
        bi("移除", "Remove"),
        async () => {
          close();
          if (
            await confirmDialog({
              title: bi("移除部件", "Remove part"),
              body: name + " · " + bi("不会影响已插入的副本。", "Inserted copies are unaffected."),
              danger: true,
            })
          )
            whenever(() => a.kit.shelf.remove(key));
          gallery(a, "shelf");
        },
        "trash",
      );
      results.append(h("div", { class: "shelf-card" }, [load, del]));
    }
  };
  function render() {
    for (const node of nav.children)
      node.setAttribute("aria-pressed", String(node.dataset.kit === current));
    settings.replaceChildren();
    results.replaceChildren();
    results.dataset.kind = current;
    try {
      ({ shapes, templates, colors, shelf, tools })[current]();
      if (!results.childElementCount) empty();
    } catch (e) {
      results.replaceChildren(h("p", { class: "kit-none", text: e.message }));
    }
    results.scrollTop = 0;
  }
  for (const [id, title, ic] of tabs()) {
    const button = btn(
      "library-" + id,
      title,
      () => {
        current = id;
        search.value = "";
        render();
      },
      ic,
    );
    button.dataset.kit = id;
    nav.append(button);
  }
  search.oninput = render;
  search.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (["ArrowDown", "Enter"].includes(e.key)) {
      e.preventDefault();
      const first = results.querySelector("button:enabled");
      if (e.key === "Enter") first?.click();
      else first?.focus();
    }
  };
  results.onkeydown = (e) => {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const items = [...results.querySelectorAll("button:enabled")],
      at = items.indexOf(e.target);
    if (at < 0) return;
    e.preventDefault();
    const width = getComputedStyle(results).gridTemplateColumns.split(" ").length;
    const step = { ArrowUp: -width, ArrowDown: width, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (at + step < 0) search.focus();
    else items[clamp(at + step, 0, items.length - 1)]?.focus();
  };
  body.append(nav, search, settings, notice, results);
  return modal({
    title: bi("创作库", "Studio library"),
    body,
    wide: true,
    actions: null,
    confirmOnEnter: false,
    onMount: (dialog, done) => {
      close = done;
      dialog.classList.add("kit-dialog");
      render();
      if (!matchMedia("(pointer:coarse)").matches) search.focus({ preventScroll: true });
    },
  });
}

function palette(a) {
  a.stop();
  a.tools.cancelGesture();
  const search = h("input", {
    type: "search",
    role: "combobox",
    autocomplete: "off",
    maxlength: 88,
    "aria-expanded": "true",
    "aria-label": bi("查找命令、图形或图层", "Search commands, shapes or layers"),
    "aria-controls": "palette-options",
    placeholder: bi("查找命令、图形或图层…", "Find a command, shape or layer…"),
    "data-autofocus": true,
  });
  const list = h("div", { class: "action-list", role: "listbox", id: "palette-options" });
  const results = h("div", { class: "action-palette" }, [
    h("label", {}, [sym("search", 19), search]),
    list,
  ]);
  const choices = [];
  const add = (name, alias, icon, run, shortcut) => choices.push({ name, icon, run, shortcut, alias });
  const commandIcon = {
    "studio.templates": "image",
    "studio.shapes": "shapes",
    "studio.colors": "palette",
    "studio.shelf": "box",
    "studio.slots": "grid",
    "studio.sheet":"film", "studio.tween":"wand","studio.symbols":"box","studio.onion":"onion",
    "cel.pose":"key","cel.blank":"ellipse","cel.insert":"plus","cel.remove":"minus","cel.clear":"x",
    "studio.motion": "wand",
    "studio.history": "history",
    "studio.atlas": "film",
    "studio.repeat": "grid",
    "studio.copyStyle": "copy",
    "studio.pasteStyle": "brush",
    "studio.part": "download",
    "studio.guides": "ruler",
    "studio.markers": "flag",
    "tool.select": "cursor",
    "tool.swapColors": "swap",
    "file.new": "filePlus",
    "file.save": "save",
  };
  for (const [key, action] of SHORTCUTS.flatMap((a) => a[1])) {
    if (action === "studio.palette") continue;
    add(
      t(action),
      [action, key, t(action, null, "en"), t(action, null, "zh")],
      commandIcon[action] || action.split(".").pop(),
      () => dispatch(a, action),
      key,
    );
  }
  for (const [name, id, cn, en, ic, run] of geometricActions(a)) {
    add(name, [cn, en, id], ic, run);
  }
  for (const row of FIGURES)
    add(bi("插入 · ", "Insert · ") + label(row), [row.kind, row.zh, row.en], "shapes", () =>
      insertFigure(a, row.kind),
    );
  for (const el of a.doc.elements.slice().reverse()) {
    const name = el.name || el.type;
    add(bi("图层 · ", "Layer · ") + name, [name, el.type], "layers", () => {
      a.scene.select(el.id);
      a.openDock("layers");
      if (el.visible) a.stage.fitSelection();
    });
  }
  let visible = [],
    index = 0,
    close;
  const setIndex = (next) => {
    if (!visible.length) {
      search.removeAttribute("aria-activedescendant");
      return;
    }
    index = (next + visible.length) % visible.length;
    [...list.children].forEach((e, i) => e.setAttribute("aria-selected", String(i === index)));
    search.setAttribute("aria-activedescendant", list.children[index].id);
    list.children[index].scrollIntoView({ block: "nearest" });
  };
  const choose = (i) => {
    if (!visible[i]) return;
    const run = visible[i].run;
    close();
    whenever(run);
  };
  const update = () => {
    const terms = search.value.toLocaleLowerCase().trim().split(/\s+/);
    visible = choices
      .filter((c) =>
        terms.every((term) => [c.name, ...c.alias].some((s) => s.toLocaleLowerCase().includes(term))),
      )
      .slice(0, 70);
    list.replaceChildren(
      ...visible.map((c, i) =>
        h(
          "button",
          {
            class: "action-result",
            type: "button",
            tabindex: -1,
            role: "option",
            title: c.name,
            id: "act-" + i,
            onclick: () => choose(i),
          },
          [sym(c.icon), h("span", { text: c.name }), c.shortcut && h("kbd", { text: c.shortcut })],
        ),
      ),
    );
    if (!visible.length)
      list.append(h("p", { class: "kit-none", text: bi("没有匹配的命令", "No matching actions") }));
    setIndex(0);
  };
  search.oninput = update;
  search.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex(index + (e.key === "ArrowDown" ? 1 : -1));
    }
    if (e.key === "Enter") {
      e.preventDefault();
      choose(index);
    }
  };
  return modal({
    title: bi("快速命令", "Quick actions"),
    body: results,
    actions: null,
    confirmOnEnter: false,
    onMount: (d, done) => {
      close = done;
      d.classList.add("action-dialog");
      update();
    },
  });
}

function geometricActions(a) {
  return [
    ["combine-paths", "复合镂空", "Combine paths", "layers", () => a.kit.compound("combine")],
    ["separate-paths", "拆分轮廓", "Split paths", "ungroup", () => a.kit.compound("separate")],
    ["mirror-x", "左右对映", "Mirror set X", "swap", () => a.kit.mirror("x")],
    ["mirror-y", "上下对映", "Mirror set Y", "refresh", () => a.kit.mirror("y")],
  ].map(([id, cn, en, ic, run]) => [bi(cn, en), id, cn, en, ic, run]);
}

export class StudioKit {
  constructor(app) {
    this.app = app;
    this.shelf = new ComponentShelf();
    this.slots = new NumberSlots();
  }
  numberSlots() {
    this.app.stop();
    this.app.tools.cancelGesture();
    return openSlots(this);
  }
  runSlot(id) {
    if (!slotChoices.has(id)) return;
    whenever(() =>
      id.startsWith("figure.") ? insertFigure(this.app, id.slice(7)) : dispatch(this.app, id),
    );
  }
  gallery(tab) {
    return gallery(this.app, tab);
  }
  palette() {
    return palette(this.app);
  }
  motion() {
    return openMotion(this.app);
  }
  history() {
    return openHistory(this.app);
  }
  atlas() {
    return openAtlas(this.app);
  }
  repeat() {
    return openArray(this.app);
  }
  guides() {
    return openGuides(this.app);
  }
  markers() {
    return openMarkers(this.app);
  }
  align(mode) {
    whenever(() => alignCanvas(this.app.scene, mode));
  }
  mirror(axis) {
    this.app.stop();
    this.app.tools.cancelGesture();
    whenever(() => mirrorSelection(this.app.scene, axis));
  }
  async compound(mode) {
    const a = this.app;
    a.stop();
    a.tools.cancelGesture();
    const preview = whenever(() => compoundPreview(a.scene, mode));
    if (!preview) return;
    const combine = mode === "combine",
      title = combine ? bi("复合镂空", "Combine paths") : bi("拆分轮廓", "Split paths");
    const canvas = thumbnail(preview.doc, { max: 620 });
    canvas.className = "studio-preview";
    const body = h("div", { class: "studio-form" }, [
      h("div", { class: "preview-stage" }, [canvas]),
      h("p", {
        class: "studio-note",
        text: combine
          ? bi(
              "创建可编辑的奇偶填充路径。重叠部分镂空；采用最上层的样式和层级。",
              "Make an editable even-odd path. Overlaps become holes. Uses the top layer’s paint and stacking position.",
            )
          : bi(
              "每条闭合轮廓变为独立路径。原本镂空的部分也会填充。",
              "Each closed outline becomes a path. Holes will also be painted.",
            ),
      }),
      h("small", {
        text: bi(
          "转为节点后不再保留图形参数，渐变与描边重新适配。可撤销。",
          "Converts recipes into nodes and refits gradients and strokes. Undo restores all originals.",
        ),
      }),
    ]);
    if (
      await modal({
        title,
        body,
        actions: [
          { label: t("dlg.cancel"), value: false, variant: "outline" },
          { label: title, value: true, variant: "brand" },
        ],
      })
    ) {
      whenever(preview.commit);
    }
  }
  async savePart() {
    const el = editable(this.app.scene)[0];
    if (!el) return;
    const value = await promptDialog({
      title: bi("收藏选区", "Save a component"),
      label: bi("本机部件名称", "Local name"),
      value: el.name || el.type,
    });
    if (value == null) return;
    whenever(() => {
      this.shelf.save(this.app.scene, value);
      toast(bi("已收藏到「我的部件」", "Saved to My parts"), { kind: "ok" });
    });
  }
  copyStyle() {
    const el = this.app.scene.primary();
    if (!el) return toast(bi("先选择图层", "Select a layer first"), { kind: "warn" });
    this.style = captureStyle(el);
    toast(bi("样式已复制", "Style copied"), { kind: "ok" });
  }
  pasteStyle() {
    whenever(() => applyStyle(this.app.scene, this.style));
  }
  exportPart(format = "svg") {
    const a = this.app;
    whenever(() => {
      const doc = cutout(a.scene);
      const name = safeName(a.scene.primary()?.name || a.doc.name, "selection") + "-selection." + format;
      if (format === "svg") {
        downloadBlob(new Blob([sceneToStaticSVG(doc)], { type: "image/svg+xml" }), name);
      } else {
        const { width, height } = doc.canvas;
        if (width * height > 16 * 1024 * 1024 || Math.max(width, height) > 8192)
          throw new RangeError(bi("选区过大，请导出 SVG。", "Selection too large. Use SVG."));
        const image = thumbnail(doc, { max: Math.max(width, height) });
        image.toBlob((blob) => {
          if (blob) downloadBlob(blob, name);
          else toast(bi("无法生成 PNG", "PNG failed"), { kind: "err" });
        });
      }
    });
  }
}

export function figurePanel(app, el) {
  const desc = figureByKind.get(el.figure.kind);
  const panel = section(label(desc)),
    body = panel.body;
  body.className = "figure-props";
  function set(key, value, live = false) {
    const target = app.scene.element(el.id);
    if (!target || !target.figure || target.locked || !target.visible || !Number.isFinite(value)) return;
    const change = () => updateFigure(target, { [key]: value });
    if (live) app.scene.live(change);
    else app.scene.mutate("figure:" + key, change);
  }
  for (const spec of desc.params) {
    const text = label(spec);
    const value = el.figure.params[spec.key],
      attrs = { min: spec.min, max: spec.max, step: spec.step, value, "aria-label": text };
    const slider = h("input", { type: "range", ...attrs, dataset: { slider: spec.key } });
    const n = h("input", { type: "number", ...attrs, inputmode: "decimal", dataset: { param: spec.key } });
    slider.oninput = () => {
      n.value = slider.value;
      set(spec.key, slider.valueAsNumber, true);
    };
    slider.onchange = () => app.scene.commit("figure:" + spec.key);
    slider.onblur = () => {
      if (app.scene._liveSnapshot) app.scene.commit("figure:" + spec.key);
    };
    slider.onpointercancel = () => app.scene.cancel();
    slider.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        app.scene.cancel();
      }
    };
    n.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter") n.blur();
      if (e.key === "Escape") {
        n.value = value;
        n.blur();
      }
    };
    n.onchange = () => {
      if (!Number.isFinite(n.valueAsNumber)) {
        n.value = slider.value;
        return;
      }
      slider.value = n.value;
      n.value = slider.value;
      if (n.valueAsNumber !== value) set(spec.key, n.valueAsNumber);
    };
    body.append(h("label", {}, [h("span", { text }), slider, n]));
  }
  const reset = btn(
    "reset-figure",
    bi("恢复默认参数", "Reset parameters"),
    () => {
      app.scene.mutate("figure:reset", () =>
        updateFigure(el, Object.fromEntries(desc.params.map((p) => [p.key, p.value]))),
      );
    },
    "refresh",
  );
  body.append(
    reset,
    h("small", {
      text: bi("编辑节点后转为自由路径，可撤销。", "Editing nodes detaches parameters. Undo to restore."),
    }),
  );
  return panel.el;
}

export function shortcutsPanel(a, selected) {
  const container = h("div", { class: "kit-actions" });
  const entries = selected
    ? [
        ["shapes", bi("图形", "Shapes"), "shapes"],
        ["colors", bi("配色", "Colour"), "palette"],
        ["motion", bi("动效", "Motion"), "wand"],
        ["repeat", bi("阵列", "Repeat"), "grid"],
      ]
    : [
        ["shapes", bi("图形", "Shapes"), "shapes"],
        ["templates", bi("模板", "Templates"), "image"],
        ["tools", bi("工具", "Tools"), "pen"],
        ["shelf", bi("部件", "Parts"), "box"],
        ["guides", bi("参考线", "Guides"), "ruler"],
        ["numberSlots", bi("数字键", "Shortcuts"), "grid"],
      ];
  for (const [id, name, ic] of entries) {
    const action = ["repeat", "motion", "guides", "numberSlots"].includes(id)
      ? () => a.kit[id]()
      : () => a.kit.gallery(id);
    container.append(btn("kit-" + id, name, action, ic, "kit-action"));
  }
  return container;
}

export function actionsPanel(a) {
  const panel = section(bi("快捷操作", "Quick edits"));
  const compact = (id, title, ic, fn) => {
    const b = btn(id, title, fn, ic, "btn outline");
    return b;
  };
  const align = h("div", { class: "kit-align" });
  for (const [id, ic, title] of [
    ["left", "alignLeft", bi("画板左边", "Left")],
    ["middle", "alignCenterH", bi("水平居中", "Horizontal centre")],
    ["right", "alignRight", bi("画板右边", "Right")],
    ["top", "alignTop", bi("画板顶部", "Top")],
    ["vertical", "alignMiddleV", bi("垂直居中", "Vertical centre")],
    ["bottom", "alignBottom", bi("画板底部", "Bottom")],
    ["center", "target", bi("画板居中", "Centre in board")],
  ]) {
    const b = compact("board-" + id, title, ic, () => a.kit.align(id));
    b.lastChild.remove();
    b.title = title;
    align.append(b);
  }
  panel.body.append(
    h("small", { text: bi("将整个选区对齐到画板", "Align selection to artboard") }),
    align,
    h("div", { class: "kit-pairs" }, [
      compact("copy-style", bi("复制样式", "Copy style"), "copy", () => a.kit.copyStyle()),
      compact("paste-style", bi("粘贴样式", "Paste style"), "brush", () => a.kit.pasteStyle()),
      ...geometricActions(a).map(([title, id, , , ic, run]) => compact(id, title, ic, run)),
      compact("save-part", bi("收藏部件", "Save part"), "box", () => a.kit.savePart()),
      compact("open-parts", bi("我的部件", "My parts"), "folder", () => a.kit.gallery("shelf")),
      compact("part-svg", bi("选区 SVG", "Selection SVG"), "download", () => a.kit.exportPart()),
      compact("part-png", bi("选区 PNG", "Selection PNG"), "download", () => a.kit.exportPart("png")),
    ]),
  );
  return panel.el;
}
