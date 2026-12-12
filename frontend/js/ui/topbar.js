/** Compact document controls. The canvas owns zoom; the dock owns export settings. */
import { icon } from "./icons.js";
import { h, attachTooltip, menu, theme, toast } from "./shell.js";
import { t, lang, toggleLang, bi } from "../i18n/index.js";
import { keys, dispatch } from "../core/shortcuts.js";

export class TopBar {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.render();
    app.on("dirty", () => this.syncDirty());
    app.on("history", () => this.syncHistory());
    app.on("title", () => this.syncTitle());
  }

  render() {
    const a = this.app;
    const button = (action, ic, name, click, extra = "") => {
      const btn = h("button", {
        type: "button",
        class: "btn icon " + extra,
        dataset: { action },
        html: icon(ic, 17),
        onclick: click || (() => dispatch(a, action)),
      });
      attachTooltip(btn, name || t(action), keys[action]);
      return btn;
    };
    const sep = () => h("div", { class: "top-sep" });
    const brand = h(
      "button",
      {
        class: "brand studio-menu",
        type: "button",
        "aria-haspopup": "menu",
        dataset: { action: "menu" },
        onclick: (e) => this.openMenu(e.currentTarget),
      },
      [
        h("span", { class: "mark", html: icon("studio", 22) }),
        h("span", { class: "name" }, [h("b", { text: t("app.name") }), h("span", { text: t("app.tagline") })]),
        h("span", { html: icon("chevronDown", 12) }),
      ],
    );
    attachTooltip(brand, t("file.menu"), keys["file.menu"]);
    const newBtn = button("file.new", "filePlus");
    this.titleInput = h("input", {
      type: "text",
      spellcheck: "false",
      "aria-label": bi("工程名", "Project name"),
      maxlength: 160,
      placeholder: t("file.untitled"),
      onchange: () => {
        const name = this.titleInput.value.trim() || t("file.untitled");
        a.scene.mutate("rename-doc", (doc) => {
          doc.name = name;
        });
        this.titleInput.value = name;
      },
      onkeydown: (e) => {
        if (!e.isComposing && e.key === "Escape") {
          this.titleInput.value = a.doc.name;
          this.titleInput.blur();
        }
        if (!e.isComposing && e.key === "Enter") this.titleInput.blur();
        e.stopPropagation();
      },
    });
    this.saveState = h("button", {
      class: "save-state",
      type: "button",
      dataset: { action: "recent" },
      onclick: () => a.recentProjects(),
    });
    attachTooltip(this.saveState, bi("最近工程与恢复", "Recent & recovery"));
    const title = h("div", { class: "doc-name" }, [this.titleInput, this.saveState]);
    this.undoBtn = button("edit.undo", "undo");
    this.redoBtn = button("edit.redo", "redo");
    this.gridBtn = button("view.grid", "grid");
    this.snapBtn = button("snap", "magnet", t("view.snap"), () => this.snap());
    this.focusBtn = button("view.focus", "fit");
    const langBtn = button("lang", "globe", t("about.language"), () => this.language());
    langBtn.className = "btn locale";
    langBtn.innerHTML = icon("globe", 14);
    langBtn.append(lang() === "zh" ? "EN" : "中文");
    this.themeBtn = button("theme", theme.current === "dark" ? "moon" : "sun", t("view.theme"), () =>
      this.theme(),
    );
    const save = button("file.save", "save");
    const exp = button("dock.export", "download");
    exp.className = "btn brand export-command";
    exp.append(h("span", { text: t("dock.export") }));
    const command=button("studio.palette","search");
    command.classList.add("command-trigger");
    command.append(h("span",{text:bi("命令","Find")}),h("kbd",{text:"Ctrl K"}));
    const modes=h("div",{class:"workspace-modes",role:"group","aria-label":bi("工作区","Workspace")});
    for(const [key,title,ic] of [["design",bi("设计","Design"),"vector"],["animate",bi("动画","Animate"),"film"],["focus",bi("专注","Focus"),"fit"]]){
      const mode=h("button",{type:"button",dataset:{workspace:key},onclick:()=>a.layout.workspace(key)},
        [h("span",{html:icon(ic,15)}),h("span",{text:title})]);
      attachTooltip(mode,title,key==="focus"?"F":null);
      modes.append(mode);
    }
    this.modes=modes;
    this.root.replaceChildren(
      brand,
      sep(),
      newBtn,
      title,
      sep(),
      this.undoBtn,
      this.redoBtn,
      button("studio.history","history"),
      h("div", { class: "grow" }),
      modes,
      h("div", { class: "grow" }),
      command,
      h("div", { class: "view-tools" }, [
        this.gridBtn,
        this.snapBtn,
        this.focusBtn,
        sep(),
        langBtn,
        this.themeBtn,
      ]),
      sep(),
      save,
      exp,
    );
    this.syncAll();
  }

  theme() {
    const next = theme.toggle();
    this.themeBtn.innerHTML = icon(next === "dark" ? "moon" : "sun", 17);
    this.app.stage.onThemeChange();
    this.app.timeline?.onThemeChange?.();
  }

  language() {
    toggleLang();
    this.app.rebuildUI();
  }

  snap() {
    this.app.scene.mutate("snap", (d) => {
      d.snap = !d.snap;
    });
  }

  openMenu(anchor) {
    const a = this.app,
      rect = anchor.getBoundingClientRect();
    const command = (id, ic, extra = {}) => ({
      label: t(id),
      icon: ic,
      shortcut: keys[id],
      action: id,
      onClick: () => dispatch(a, id),
      ...extra,
    });
    const sep = { separator: true };
    menu(
      [
        command("file.new", "filePlus"),
        command("file.open", "folder"),
        {
          label: bi("最近工程与恢复", "Recent & recovery"),
          action: "recent",
          icon: "clock",
          onClick: () => a.recentProjects(),
        },
        {
          label: bi("打开示例 · 日蚀轨道", "Example · Eclipse"),
          action: "example",
          icon: "sparkle",
          onClick: () => a.openExample(),
        },
        command("studio.palette","search"),
        command("studio.slots","grid"),
        command("studio.shapes","shapes"),
        command("studio.templates","image"),
        command("studio.colors","palette"),
        command("studio.recolour","palette"),
        command("studio.shelf","box"),
        command("studio.sheet","film"),
        command("studio.tween","wand"),
        command("studio.symbols","box"),
        command("studio.onion","onion"),
        command("studio.motion","wand"),
        command("studio.repeat","grid"),
        command("studio.markers","flag"),
        command("studio.atlas","film"),
        command("studio.history","history"),
        command("studio.guides","ruler"),
        command("layers.search", "search"),
        command("file.importSvg", "upload"),
        command("file.save", "save"),
        command("file.saveAs", "copy"),
        sep,
        command("view.zoomFit", "fit"),
        command("view.focusSelection", "target", { disabled: !a.doc.selection.length }),
        command("view.focus", "monitor", { checked: a.layout.focused }),
        { label: t("view.timeline"), icon: "film", action: "timeline", onClick: () => a.layout.toggleTime() },
        { label: t("view.panel"), icon: "sliders", action: "dock", onClick: () => a.layout.toggleDock() },
        {
          label: bi("恢复默认布局", "Reset workspace"),
          action: "reset-layout",
          icon: "refresh",
          onClick: () => a.layout.reset(),
        },
        sep,
        command("view.grid", "grid", { checked: a.doc.showGrid }),
        { label: t("view.snap"), action: "snap", checked: a.doc.snap, onClick: () => this.snap() },
        command("view.onion", "onion", { checked: a.doc.onion }),
        sep,
        {
          label: lang() === "zh" ? "English" : "简体中文",
          action: "lang",
          icon: "globe",
          onClick: () => this.language(),
        },
        { label: t("view.theme"), action: "theme", icon: "moon", onClick: () => this.theme() },
        command("about.shortcuts", "help"),
      ],
      { x: rect.left, y: rect.bottom + 4 },
    );
  }

  syncTitle() {
    if (document.activeElement !== this.titleInput) this.titleInput.value = this.app.doc.name || "";
    this.titleInput.title = this.app.doc.name || t("file.untitled");
  }

  syncAll() {
    this.syncTitle();
    this.syncHistory();
    this.syncDirty();
    this.syncToggles();
  }

  syncDirty() {
    const state = this.app.drafts.state;
    this.saveState.dataset.state = state;
    this.saveState.textContent = {
      saved: bi("草稿已存", "Draft saved"),
      failed: bi("保存失败", "Save failed"),
      damaged: bi("恢复草稿", "Recover"),
      waiting: bi("保存中…", "Saving…"),
      idle: bi("最近工程", "Recent"),
    }[state];
  }

  syncHistory() {
    this.undoBtn.disabled = !this.app.history.canUndo;
    this.redoBtn.disabled = !this.app.history.canRedo;
  }

  syncToggles() {
    const layout=this.app.layout;
    const mode=layout?.focused?"focus":layout?.time?"animate":"design";
    for(const b of this.modes.children)b.setAttribute("aria-pressed",String(b.dataset.workspace===mode));
    for (const [btn, active] of [
      [this.gridBtn, this.app.doc.showGrid],
      [this.snapBtn, this.app.doc.snap],
      [this.focusBtn, this.app.layout?.focused],
    ])
      btn.setAttribute("aria-pressed", String(!!active));
  }
}

export { toast };
