import { keys as bindings } from "../core/shortcuts.js";
/** Layers pane: reorderable list with visibility, lock and inline rename. */

import { h, attachTooltip, menu } from "./shell.js";
import { icon } from "./icons.js";
import { selectLayer } from "../core/arrange.js";
import { drag } from "./drag.js";
import { t,bi } from "../i18n/index.js";
import { iconButton } from "./controls.js";
import { elementColors, paintLabel } from "./palette.js";

const TYPE_ICON = {
  rect: "rect",
  ellipse: "ellipse",
  polygon: "polygon",
  star: "star",
  line: "line",
  arrow: "arrow",
  path: "path",
  text: "text",
};

export class LayersPane {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.el = h("div", { class: "pane" });
    root.appendChild(this.el);
    this.build();
    app.on("change", e => this.refresh(["cancel","restore","replace","reset"].includes(e.kind)));
    app.on("selection", () => this.refresh());
  }

  get scene() {
    return this.app.scene;
  }

  build() {
    this.el.innerHTML = "";
    this.toolbar = h("div", { class: "layer-tools" }, [
      iconButton("chevronUp", t("layers.up"), () => this.app.reorderSelection(1)),
      iconButton("chevronDown", t("layers.down"), () => this.app.reorderSelection(-1)),
      iconButton("duplicate", t("layers.duplicate"), () => this.app.duplicateSelection()),
      h("div", { class: "grow" }),
      iconButton("trash", t("layers.delete"), () => this.app.deleteSelection(), { className: "btn icon sm ghost-danger" }),
    ]);
    this.list = h("div", { class: "layer-list" });
    this.search=h("input",{type:"search",placeholder:bi("搜索图层或组…","Search layers or groups…"),
      "aria-label":bi("搜索图层或组","Search layers or groups"),oninput:()=>this.refresh(true)});
    this.el.append(h("div",{class:"layer-search"},[this.search]),this.toolbar,
      h("div",{class:"layer-actions"},[
        h("button",{type:"button",class:"btn outline",text:bi("成组","Group"),title:bindings["edit.group"],onclick:()=>this.app.groupSelection()}),
        h("button",{type:"button",class:"btn outline",text:bi("解组","Ungroup"),title:bindings["edit.ungroup"],onclick:()=>this.app.groupSelection(true)}),
        h("button",{type:"button",class:"btn outline",text:bi("多选","Multi"),"aria-pressed":"false",
          onclick:e=>{this.multi=!this.multi;e.currentTarget.setAttribute("aria-pressed",String(this.multi));}}),
        h("span",{text:bi("双击进入组","Double-click inside")})
      ]),this.list);
    this.refresh(true);
  }

  refresh(force = false) {
    const query=this.search.value.toLocaleLowerCase().trim();
    const elements = this.scene.doc.elements.filter(e=>!query ||
      [e.name,e.type,e.groupName].some(s=>s?.toLocaleLowerCase().includes(query)));
    const signature = elements.map((e) => `${e.id}:${e.visible}:${e.locked}:${e.name}:${e.group}:${e.type}:${e.fill}:${e.stroke}:${Object.values(e.keys).map(t=>t.length)}`).join("|");
    if (!force && signature === this._signature) {
      this.syncSelection();
      return;
    }
    this._signature = signature;
    this.list.innerHTML = "";

    if (!elements.length && query) {
      this.list.append(h("div",{class:"empty",text:bi("没有匹配项","No layers found")}));
      return;
    }
    if (!elements.length) {
      this.list.appendChild(
        h("div", { class: "empty" }, [
          h("span", { html: icon("layers", 26) }),
          h("div", { text: t("layers.empty") }),
          h("div", { text: t("layers.emptyHint") }),
        ])
      );
      return;
    }

    // Top of the list is the topmost layer, so iterate in reverse.
    for (let i = elements.length - 1; i >= 0; i--) {
      const el = elements[i];
      const row = h("div", {
        class: "layer",
        dataset: { id: el.id },
        draggable: "false",
        role: "listitem",
        tabindex: "0",
      });

      const grip = h("span", { class: "grip", html: icon("grip", 10) });
      const ic = h("span", { class: "ic", html: icon(TYPE_ICON[el.type] || "box", 13) });

      // The artwork's own colour, so a layer can be found by looking at it
      // rather than by reading its name.
      const colors = elementColors(el);
      const chip = h("span", { class: "chip", title: paintLabel(el) });
      chip.style.setProperty("--chip-fill", colors.fill);
      chip.style.setProperty("--chip-stroke", colors.stroke);
      if (el.type === "line" || el.type === "arrow" || !colors.hasFill) chip.classList.add("stroke-only");

      const title=(el.group ? el.groupName+" / " : "")+(el.name||el.type);
      const nm = h("span", { class: "nm truncate", title,text:title });
      if(el.group) row.classList.add("in-group");

      const keyCount = Object.values(el.keys).reduce((sum, arr) => sum + (arr?.length || 0), 0);
      const kf = keyCount ? h("span", { class: "kfcount", text: String(keyCount) }) : null;

      const flags = h("span", { class: "flags" });
      const lockBtn = h("button", {
        class: `btn icon sm${el.locked ? " on" : ""}`,
        type: "button",
        html: icon(el.locked ? "lock" : "unlock", 13),
      });
      attachTooltip(lockBtn, el.locked ? t("layers.unlock") : t("layers.lock"));
      lockBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.scene.mutate("lock", () => {
          el.locked = !el.locked;
        });
        this.app.requestRender();
        this.refresh(true);
      });
      const eyeBtn = h("button", {
        class: `btn icon sm${el.visible ? " on" : ""}`,
        type: "button",
        html: icon(el.visible ? "eye" : "eyeOff", 13),
      });
      attachTooltip(eyeBtn, el.visible ? t("layers.hide") : t("layers.show"));
      eyeBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.scene.mutate("visibility", () => {
          el.visible = !el.visible;
        });
        this.app.requestRender();
        this.refresh(true);
      });
      flags.append(lockBtn, eyeBtn);

      row.append(grip, chip, ic, nm);
      if (kf) row.appendChild(kf);
      row.appendChild(flags);

      row.addEventListener("pointerdown", (evt) => {
        if (evt.button !== 0 || evt.target.closest("button,input")) return;
        selectLayer(this.scene,el,{add:this.multi||evt.shiftKey,inner:evt.ctrlKey||evt.metaKey});
        this.app.onSelectionChanged();
      });
      row.addEventListener("dblclick", evt=>{
        if(evt.target.closest("input,button"))return;
        if(el.group && !evt.altKey) this.scene.select(el.id);
        else this._rename(el,nm);
      });
      row.addEventListener("contextmenu", (evt) => {
        evt.preventDefault();
        evt.__svgenHandled = true;
        this.scene.select(el.id);
        this.app.onSelectionChanged();
        this._rowMenu(evt, el);
      });
      row.addEventListener("keydown", (evt) => {
        if(evt.target!==row || evt.isComposing)return;
        if (![" ","Enter","F2","Delete"].includes(evt.key)) return;
        evt.preventDefault();evt.stopPropagation();
        if(evt.key==="F2") this._rename(el,nm);
        else if(evt.key==="Delete")this.app.deleteSelection();
        else selectLayer(this.scene,el,{add:this.multi||evt.shiftKey,inner:evt.ctrlKey||evt.metaKey});
      });

      this._enableDrag(row, el);
      this.list.appendChild(row);
    }
    this.syncSelection();
  }

  syncSelection() {
    const selected = new Set(this.scene.doc.selection);
    for (const row of this.list.querySelectorAll(".layer")) {
      row.classList.toggle("selected", selected.has(row.dataset.id));
    }
  }

  _rename(el, node) {
    if(el.locked || !node?.isConnected) return;
    const input = h("input", { type: "text", value: el.name || "" });
    node.replaceWith(input);
    input.focus();
    input.select();
    const commit = () => {
      const value = input.value.trim() || el.type;
      this.scene.updateElement(el.id, { name: value }, { label: "rename" });
      this.app.markDirty();
      this._signature = "";
      this.refresh(true);
      this.app.timeline?.refresh();
    };
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (evt) => {
      evt.stopPropagation();
      if (evt.key === "Enter" && !evt.isComposing) input.blur();
      if (evt.key === "Escape") {
        input.value = el.name || "";
        input.blur();
      }
    });
  }

  _rowMenu(evt, el) {
    menu(
      [
        { header: true, label: el.name || el.type },
        { label: t("layers.rename"), icon: "edit", onClick: () => {
          const row = this.list.querySelector(`.layer[data-id="${CSS.escape(el.id)}"]`);
          if (row) this._rename(el, row.querySelector(".nm"));
        } },
        { label: t("layers.duplicate"), icon: "duplicate", onClick: () => this.app.duplicateSelection() },
        { separator: true },
        { label: t("edit.bringFront"), icon: "bringFront", onClick: () => this.app.reorderSelection(Infinity) },
        { label: t("edit.raise"), icon: "chevronUp", onClick: () => this.app.reorderSelection(1) },
        { label: t("edit.lower"), icon: "chevronDown", onClick: () => this.app.reorderSelection(-1) },
        { label: t("edit.sendBack"), icon: "sendBack", onClick: () => this.app.reorderSelection(-Infinity) },
        { separator: true },
        {
          label: el.visible ? t("layers.hide") : t("layers.show"),
          icon: el.visible ? "eyeOff" : "eye",
          onClick: () => {
            this.scene.mutate("visibility", () => {
              el.visible = !el.visible;
            });
            this.app.requestRender();
            this.refresh(true);
          },
        },
        {
          label: el.locked ? t("layers.unlock") : t("layers.lock"),
          icon: el.locked ? "unlock" : "lock",
          onClick: () => {
            this.scene.mutate("lock", () => {
              el.locked = !el.locked;
            });
            this.refresh(true);
          },
        },
        { separator: true },
        {
          label: t("layers.delete"),
          icon: "trash",
          danger: true,
          onClick: () => {
            this.scene.select(el.id);
            this.app.deleteSelection();
          },
        },
      ],
      { x: evt.clientX, y: evt.clientY }
    );
  }

  /** Drag a row to restack it. */
  _enableDrag(row, el) {
    let dragging = false;
    let indicator = null;

    row.addEventListener("pointerdown", (evt) => {
      const grip = evt.target.closest(".grip");
      if (!grip || el.locked || evt.button!==0) return;
      evt.preventDefault();
      dragging = true;
      row.classList.add("dragging");
      const onMove = (e) => {
        const target = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".layer");
        this.list.querySelectorAll(".layer").forEach((r) => r.classList.remove("drop-above", "drop-below"));
        indicator = null;
        if (!target || target === row) return;
        const rect = target.getBoundingClientRect();
        const above = e.clientY < rect.top + rect.height / 2;
        target.classList.add(above ? "drop-above" : "drop-below");
        indicator = { target, above };
      };
      const onUp = () => {

        row.classList.remove("dragging");
        if (!dragging) return;
        dragging = false;
        this.list.querySelectorAll(".layer").forEach((r) => r.classList.remove("drop-above", "drop-below"));
        if (!indicator) return;
        const targetId = indicator.target.dataset.id;
        const doc = this.scene.doc;
        const from = doc.elements.findIndex((e) => e.id === el.id);
        let to = doc.elements.findIndex((e) => e.id === targetId);
        if (from < 0 || to < 0) return;
        // The list is drawn top-down but the array is bottom-up.
        const targetIsAbove = indicator.above;
        if (from < to) to -= targetIsAbove ? 0 : 1;
        else to += targetIsAbove ? 1 : 0;
        this.scene.reorder(el.id, Math.max(0, Math.min(doc.elements.length - 1, to)), "reorder");
        this.app.markDirty();
        this.app.requestRender();
        this._signature = "";
        this.refresh(true);
      };
      drag(evt,{move:onMove,commit:onUp,cancel:()=>{indicator=null;onUp();}});
    });
  }
}
