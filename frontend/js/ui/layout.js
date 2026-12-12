/** One shell, not a second mobile editor. Media changes keep project and
 * playback state intact. Compact sheets consume grid space, never canvas input. */
import { h, attachTooltip } from "./shell.js";
import { DesignBench } from "./bench.js";
import { drag } from "./drag.js";
import { clamp } from "../core/util.js";
import { t, bi } from "../i18n/index.js";
import { icon } from "./icons.js";

const styles = document.documentElement.style;
const W = "svgen.panel.w",
  H = "svgen.panel.h";
const read = (key) => {
  try {
    return Number(localStorage.getItem(key));
  } catch {
    return 0;
  }
};
const put = (key, n) => {
  try {
    if (n) localStorage.setItem(key, n);
    else localStorage.removeItem(key);
  } catch {
    /* session only */
  }
};
const axis = (attr, n) => (n ? styles.setProperty(attr, Math.round(n) + "px") : styles.removeProperty(attr));
const mode = () =>
  matchMedia("(max-width:640px), (max-height:500px)").matches
    ? "phone"
    : matchMedia("(max-width:1020px)").matches
      ? "tablet"
      : "desk";

export class Workspace {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById("shell");
    this.nav = h("nav", { class: "compact-nav" });
    this.root.append(this.nav);
    this.bench = new DesignBench(app, this.root);
    this.focused = false;
    this.resize = () => {
      // Mobile keyboards typically resize the visual viewport only.
      const vv = window.visualViewport;
      const low = vv && vv.scale === 1 && innerHeight - vv.height > 100;
      this.root.classList.toggle("keyboard", !!low);
      axis("--usable-height", low ? vv.height : 0);
      if (this.mode !== mode()) this.defaults();
    };
    window.addEventListener("resize", this.resize);
    window.visualViewport?.addEventListener("resize", this.resize);
    this.app.on("playing", () => this.sync());
    this.restore();
    this.defaults();
    this.rebuild();
    this.resize();
  }

  restore() {
    const w = read(W),
      h = read(H);
    axis("--w-dock", w ? clamp(w, 278, 520) : 0);
    axis("--h-timeline", h ? clamp(h, 112, innerHeight * 0.66) : 0);
  }

  defaults() {
    this.mode = mode();
    this.dock = this.mode === "desk";
    this.time = this.mode !== "phone" || innerHeight >= 740;
    this.focused = false;
    this.sync();
  }

  reset() {
    put(W, null);
    put(H, null);
    this.restore();
    this.defaults();
    requestAnimationFrame(() => this.app.stage.fit());
  }

  rebuild() {
    const a = this.app;
    if(this.buttons)this.bench.rebuild();
    this.buttons = {};
    const item = (id, ic, name, fn) => {
      const btn = h("button", { type: "button", dataset: { panel: id }, onclick: fn }, [
        h("span", { html: icon(ic, 18) }),
        h("span", { text: name }),
      ]);
      this.buttons[id] = btn;
      return btn;
    };
    this.nav.setAttribute("aria-label", bi("工作区", "Workspace"));
    this.nav.replaceChildren(
      item("layers", "layers", t("dock.layers"), () => this.toggleDock("layers")),
      item("inspector", "sliders", t("dock.inspector"), () => this.toggleDock("inspector")),
      item("play", "play", t("tl.play"), () => a.togglePlay()),
      item("time", "film", bi("时间轴", "Timeline"), () => this.toggleTime()),
      item("export", "download", t("dock.export"), () => this.toggleDock("export")),
    );
    const dock = a.dock.root;
    dock.querySelector(".dock-grip")?.remove();
    const name = bi("调整侧栏宽度（双击重置）", "Panel width (double-click to reset)");
    const grip = h("div", {
      class: "dock-grip",
      role: "separator",
      tabindex: 0,
      title: name,
      "aria-label": name,
      "aria-orientation": "vertical",
      "aria-valuemin": 278,
      "aria-valuemax": 520,
    });
    dock.append(grip);
    const write = (n) => {
      n = Math.round(clamp(n, 278, Math.max(278, Math.min(520, innerWidth * 0.47))));
      axis("--w-dock", n);
      grip.setAttribute("aria-valuenow", String(n));
    };
    grip.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const start = dock.offsetWidth;
      drag(e, {
        move: (p) => write(start + e.clientX - p.clientX),
        cancel: () => write(start),
        commit: () => put(W, dock.offsetWidth),
      });
    };
    grip.onkeydown = (e) => {
      if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      write(dock.offsetWidth + (e.key === "ArrowLeft" ? 12 : -12));
      put(W, dock.offsetWidth);
    };
    grip.ondblclick = () => {
      put(W, null);
      axis("--w-dock", 0);
    };
    const close = h("button", {
      class: "close-panel btn icon",
      type: "button",
      html: icon("x", 15),
      dataset: { action: "close-panel" },
      onclick: () => this.hideDock(),
    });
    attachTooltip(close, bi("收起侧栏", "Close panel"), "Esc");
    dock.querySelector(".dock-tabs").append(close);
    const tg = a.timeline.root.querySelector(".time-grip");
    tg.setAttribute("role", "separator");
    tg.tabIndex = 0;
    tg.title = bi("调整时间轴高度（双击重置）", "Timeline height (double-click to reset)");
    tg.setAttribute("aria-label", tg.title);
    tg.ondblclick = () => {
      put(H, null);
      axis("--h-timeline", 0);
    };
    tg.onkeydown = (e) => {
      if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const h = clamp(a.timeline.root.offsetHeight + (e.key === "ArrowUp" ? 12 : -12), 112, innerHeight * 0.66);
      axis("--h-timeline", h);
      put(H, Math.round(h));
    };
    this.sync();
  }

  workspace(mode){
    if(mode==="focus")return this.focus();
    this.focused=false;
    this.time=mode==="animate";
    if(!this.time)this.bench.closed=false;
    this.dock=this.mode==="desk"||!this.time;
    if(!this.time)this.app.dock.open("inspector");
    this.sync();
    requestAnimationFrame(()=>{this.app.stage.fit();this.app.timeline.refresh()});
  }

  focus(on = !this.focused) {
    this.focused = on;
    this.sync();
  }

  hideDock() {
    this.dock = false;
    this.sync();
  }

  toggleDock(id) {
    if (this.dock && (!id || this.app.dock.tab === id) && !this.focused) this.hideDock();
    else this.app.openDock(id || this.app.dock.tab);
  }

  reveal() {
    this.focused = false;
    this.dock = true;
    if (this.mode === "phone") this.time = false;
    this.sync();
  }

  toggleTime() {
    this.time = this.focused || !this.time;
    this.focused = false;
    if (this.mode === "phone" && this.time) this.dock = false;
    this.sync();
  }

  escape() {
    if (this.focused) this.focus(false);
    else if (this.mode !== "desk" && this.dock) this.hideDock();
    else if (this.mode === "phone" && this.time) this.toggleTime();
  }

  sync() {
    const a = this.app;
    this.root.dataset.mode = this.mode;
    this.root.classList.toggle("focused", this.focused);
    this.root.classList.toggle("with-dock", this.dock && !this.focused);
    this.root.classList.toggle("with-time", this.time && !this.focused);
    this.bench.update();
    a.topbar?.syncToggles();
    a.stage?.invalidate();
    if (!this.buttons) return;
    for (const [key, btn] of Object.entries(this.buttons)) {
      const active = key === "play" ? a.playing : key === "time" ? this.time : this.dock && a.dock.tab === key;
      btn.setAttribute("aria-pressed", String(active));
    }
    this.buttons.play.firstChild.innerHTML = icon(a.playing ? "pause" : "play", 18);
    this.buttons.play.lastChild.textContent = a.playing ? bi("暂停", "Pause") : t("tl.play");
  }
}
