/** Left tool rail: tools, paint swatches and the canvas reset. */

import { icon } from "./icons.js";
import { h, attachTooltip, menu, theme } from "./shell.js";
import { openBrushMenu } from "./contextmenu.js";
import { openColorPopover } from "./colorpopover.js";
import { RAIL_GROUP_COLOR } from "./palette.js";
import { t,bi } from "../i18n/index.js";
import { toHex, parseColor } from "../core/color.js";

import { TOOL_GROUPS, keys } from "../core/shortcuts.js";

export class Rail {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.buttons = new Map();
    this.render();
    app.on("tool", () => this.syncActive());
  }

  render() {
    this.root.innerHTML = "";
    this.buttons.clear();
    const add=h("button",{type:"button",class:"tool kit-add",dataset:{action:"open-library"},onclick:()=>this.app.kit.gallery()},[
      h("span",{html:icon("shapes",21)}),h("span",{text:bi("插入","Insert")}),
    ]);
    attachTooltip(add,t("studio.shapes"),keys["studio.shapes"]);
    this.root.append(add);

    for (const group of TOOL_GROUPS) {
      const wrap = h("div", { class: "rail-group" });
      wrap.style.setProperty("--group-color", RAIL_GROUP_COLOR[group.id] || "var(--text-mute)");
      wrap.dataset.group = group.id;
      for (const tool of group.tools) {
        const btn = h("button", {
          class: "tool",
          type: "button",
          dataset: { tool: tool.id },
          "aria-pressed": String(this.app.tools.tool === tool.id),
          html: icon(tool.icon, 17),
        });
        attachTooltip(btn, t(`tool.${tool.id}`), tool.key);
        btn.addEventListener("click", () => this.app.setTool(tool.id));
        wrap.appendChild(btn);
        this.buttons.set(tool.id, btn);
      }
      this.root.appendChild(wrap);
    }

    // paint swatches
    const swatchGroup = h("div", { class: "rail-group" });
    swatchGroup.style.setProperty("--group-color", RAIL_GROUP_COLOR.style);
    swatchGroup.dataset.group = "style";
    const stack = h("div", { class: "swatch-stack" });
    this.fillSwatch = this._swatch("fg", "fill");
    this.strokeSwatch = this._swatch("bg", "stroke");
    const swap = h("button", { class: "swap", type: "button", html: icon("swap", 10) });
    attachTooltip(swap, t("tool.swapColors"), "X");
    swap.addEventListener("click", () => this.app.swapColors());
    stack.append(this.fillSwatch, this.strokeSwatch, swap);
    swatchGroup.appendChild(stack);

    const widthBtn = h("button", {
      class: "tool",
      type: "button",
      dataset: { tool: "brush" },
      html: icon("sliders", 16),
    });
    attachTooltip(widthBtn, t("brush.settings"));
    widthBtn.addEventListener("click", (evt) => openBrushMenu(this.app, evt.currentTarget));
    swatchGroup.appendChild(widthBtn);

    this.root.appendChild(swatchGroup);

    // A dedicated freehand pen lives next to the brush settings so the two
    // read as one tool group.
    const paintGroup = h("div", { class: "rail-group" });
    paintGroup.style.setProperty("--group-color", RAIL_GROUP_COLOR.action);
    paintGroup.dataset.group = "action";
    const paintBtn = h("button", { class: "tool", type: "button", dataset: { tool: "paint" }, html: icon("brush", 16) });
    attachTooltip(paintBtn, t("doc.pickBackground"), keys["doc.pickBackground"]);
    paintBtn.addEventListener("click", () => this.app.fillCanvas());
    paintGroup.appendChild(paintBtn);
    this.root.appendChild(paintGroup);

    this.root.appendChild(h("div", { class: "rail-spacer" }));

    const bottom = h("div", { class: "rail-group" });
    bottom.style.setProperty("--group-color", RAIL_GROUP_COLOR.action);
    bottom.dataset.group = "action";
    const gridBtn = h("button", {
      class: "tool",
      type: "button",
      html: icon("grid", 16),
      "aria-pressed": String(!!this.app.scene.doc.showGrid),
    });
    attachTooltip(gridBtn, t("view.grid"), keys["view.grid"]);
    gridBtn.addEventListener("click", () => {
      this.app.toggleGrid();
      gridBtn.setAttribute("aria-pressed", String(!!this.app.scene.doc.showGrid));
    });
    this.gridBtn = gridBtn;
    bottom.appendChild(gridBtn);

    const clearBtn = h("button", { class: "tool", type: "button", html: icon("trash", 16) });
    attachTooltip(clearBtn, t("doc.clearCanvas"));
    clearBtn.addEventListener("click", () => this.app.clearCanvas());
    bottom.appendChild(clearBtn);
    this.root.appendChild(bottom);

    this.syncPaint();
  }

  _swatch(kind, channel) {
    const get = () => this.app.paint[channel];
    const el = h("button", { class: `swatch ${kind}`, type: "button" }, [h("i")]);
    attachTooltip(el, kind === "fg" ? t("tool.fill") : t("tool.stroke"));
    el.addEventListener("click", (evt) => {
      evt.preventDefault();
      openColorPopover({
        anchor: el,
        value: get(),
        title: kind === "fg" ? t("tool.fill") : t("tool.stroke"),
        ...this.app.paintSession(channel),
      });
    });
    el._refresh = () => {
      const color = get();
      const rgba = parseColor(color);
      el.querySelector("i").style.background = rgba ? toHex(rgba, true) : "transparent";
      el.classList.toggle("none", !rgba);
    };
    return el;
  }

  syncPaint() {
    this.fillSwatch?._refresh?.();
    this.strokeSwatch?._refresh?.();
    if (this.gridBtn) this.gridBtn.setAttribute("aria-pressed", String(!!this.app.scene.doc.showGrid));
  }

  syncActive() {
    for (const [id, btn] of this.buttons) {
      btn.setAttribute("aria-pressed", String(id === this.app.tools.tool));
    }
    this.app.tools.updateCursor(this.app.stage.pointer);
  }

}

export { theme };
