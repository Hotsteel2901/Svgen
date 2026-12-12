import { CelSheet } from "./cel-sheet.js";
import { keys as bindings } from "../core/shortcuts.js";
import { drag } from "./drag.js";
import { easingDialog, rangeDialog } from "./easing.js";
import { captureKeys, commitKeys, deleteKeys, planKeys, dedupe, includesKey } from "../core/keys.js";
/**
 * Timeline: transport, ruler, per-property keyframe tracks.
 *
 * Performance note: the DOM structure is rebuilt only when the document's shape
 * changes. Scrubbing and playback move a single transform on the playhead node,
 * which is what keeps dragging smooth on a large scene.
 */

import { icon } from "./icons.js";
import { h, attachTooltip, menu, confirmDialog, toast } from "./shell.js";
import { t, bi } from "../i18n/index.js";
import { ANIMATABLE } from "../core/elements.js";
import { EASING_LABEL, EASINGS, keyAt, nextKeyTime, prevKeyTime } from "../core/anim.js";
import { PROP_COLOR, elementColors } from "./palette.js";
import { clamp, timecode } from "../core/util.js";

const ROW_H = 26;
const SUB_H = 22;

export class Timeline {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.expanded = new Set();
    this.selectedKeys = [];
    this.scale = 1;
    this.active = false;
    this.clipboard = [];
    this.root.tabIndex = 0;
    const activate = (e) => {
      if (e.target.closest?.(".scrim,.menu")) return;
      this.active = this.root.contains(e.target);
      if (!this.active && this.selectedKeys.length) this.clearSelection();
    };
    document.addEventListener("pointerdown", activate, true);
    document.addEventListener("focusin", activate);
    this.root.addEventListener("keydown", (e) => {
      const node = e.target.closest(".tl-key");
      if (!node || !["Enter", " "].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const { id, prop, t: time } = node.dataset;
      const el = this.scene.element(id);
      if (!el || el.locked) return;
      const refs = prop ? [{ id, prop, t: +time }] : this._keysAtTime(el, +time);
      if (e.shiftKey || e.ctrlKey || e.metaKey || this.multi) {
        this.selectedKeys = refs.every((k) => includesKey(this.selectedKeys, k))
          ? this.selectedKeys.filter((k) => !includesKey(refs, k))
          : dedupe([...this.selectedKeys, ...refs]);
      } else this.selectedKeys = refs;
      this.scene.select(id);
      this.app.setTime(+time);
      this.syncKeys();
      this.root.focus({ preventScroll: true });
    });
    this._rowIndex = new Map();
    this._structure = "";
    this.render();
    app.on("change", () => this.refresh());
    app.on("selection", () => this.refresh());
    app.on("time", () => this.syncPlayhead());
    app.on("playing", () => this.syncTransport());
  }

  get scene() {
    return this.app.scene;
  }

  get doc() {
    return this.scene.doc;
  }

  /* ------------------------------------------------------------ shell */

  render() {
    this.resizeObserver?.disconnect();
    this.sheet?.destroy();
    this._structure = null;
    this.root.innerHTML = "";
    this.root.appendChild(this._renderBar());

    this.labelWrap = h("div", { class: "tl-labels" });
    this.labelHead = h("div", { class: "tl-labels-head" }, [h("span", { text: t("dock.layers") })]);
    this.labelHead.append(this.zoomControls);
    const marker=h("button",{type:"button",class:"btn icon cue-trigger",dataset:{action:"markers"},
      html:icon("flag",15),onclick:()=>this.app.kit.markers()});
    attachTooltip(marker,t("studio.markers"),bindings["studio.markers"]);
    this.zoomControls.prepend(marker);
    this.zoomControls.prepend(this._sheetButton());
    this.labelScroll = h("div", { class: "tl-labels-scroll" });
    this.labelInner = h("div", { class: "tl-labels-inner" });
    this.labelScroll.appendChild(this.labelInner);
    this.labelWrap.append(this.labelHead, this.labelScroll);

    this.ruler = h("canvas", { class: "tl-ruler" });
    this.rowsEl = h("div", { class: "tl-rows" });
    this.playhead = h("div", { class: "tl-playhead" });
    this.scroll = h("div", { class: "tl-scroll" }, [this.ruler, this.rowsEl, this.playhead]);

    this.root.appendChild(h("div", { class: "time-body" }, [this.labelWrap, this.scroll]));
    this.root.appendChild(h("div", { class: "time-grip", title: "resize" }));

    this.sheet=new CelSheet(this);
    this.root.append(this.sheet.el);
    this._bindShell();
    this.resizeObserver = new ResizeObserver(() => {
      this.drawRuler();
      this.syncPlayhead();
    });
    this.resizeObserver.observe(this.scroll);
    this.refresh();
  }

  _sheetButton(){
    const name=bi("逐帧表","X-sheet");
    const btn=h("button",{type:"button",class:"btn sm xs-open",dataset:{action:"studio.sheet"},"aria-label":name,onclick:()=>this.sheet.toggle(true)},
     [h("i",{html:icon("film",14)}),h("span",{text:name})]);
    attachTooltip(btn,name,"Shift+F");
    return btn;
  }

  _renderBar() {
    const bar = h("div", { class: "time-bar" });

    this.playBtn = h("button", { class: "play", type: "button", html: icon("play", 13) });
    attachTooltip(this.playBtn, t("tl.play"), "Space");
    this.playBtn.addEventListener("click", () => this.app.togglePlay());

    const toStart = h("button", { type: "button", html: icon("toStart", 13) });
    const prev = h("button", { type: "button", html: icon("skipBack", 13) });
    const next = h("button", { type: "button", html: icon("skipForward", 13) });
    const toEnd = h("button", { type: "button", html: icon("toEnd", 13) });
    const stop = h("button", { type: "button", html: icon("stop", 12) });
    attachTooltip(toStart, t("tl.toStart"), "Home");
    attachTooltip(prev, t("tl.prevKey"), "[");
    attachTooltip(next, t("tl.nextKey"), "]");
    attachTooltip(toEnd, t("tl.toEnd"), "End");
    attachTooltip(stop, t("tl.stop"));
    toStart.addEventListener("click", () => this.app.setTime(0));
    prev.addEventListener("click", () => this.jumpKey(-1));
    next.addEventListener("click", () => this.jumpKey(1));
    toEnd.addEventListener("click", () => this.app.setTime(this.doc.canvas.duration));
    stop.addEventListener("click", () => this.app.stop());

    const transport = h("div", { class: "transport" }, [toStart, prev, this.playBtn, next, toEnd, stop]);
    bar.appendChild(transport);
    bar.append(this._sheetButton());

    this.timeField = h("input", { type: "text", value: "0.00", spellcheck: "false" });
    this.timeField.addEventListener("change", () => {
      const v = parseFloat(this.timeField.value);
      if (Number.isFinite(v)) this.app.setTime(clamp(v, 0, this.doc.canvas.duration));
    });
    this.timeField.dataset.action = "playhead";
    this.timeField.setAttribute("aria-label", bi("播放头时间（秒）", "Playhead (s)"));
    this.timeField.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.isComposing) this.timeField.blur();
      if (e.key === "Escape") {
        this.timeField.value = String(this.doc.time);
        this.timeField.blur();
      }
    });

    this.durationField = h("input", {
      type: "number",
      min: "0.05",
      step: "0.1",
      value: String(this.doc.canvas.duration),
    });
    this.durationField.addEventListener("change", () => {
      const v = parseFloat(this.durationField.value);
      if (Number.isFinite(v) && v > 0.02) {
        this.scene.setCanvas({ duration: clamp(v, 0.05, 600) }, "duration");
        this.refresh();
      }
    });
    this.durationField.setAttribute("aria-label", t("doc.duration"));
    this.durationField.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") this.durationField.blur();
    });

    this.fpsSelect = h("select", {});
    for (const fps of [12, 15, 24, 25, 30, 50, 60, 120]) {
      this.fpsSelect.appendChild(h("option", { value: String(fps), text: `${fps} fps` }));
    }
    this.fpsSelect.value = String(this.doc.canvas.fps);
    this.fpsSelect.addEventListener("change", () => {
      this.scene.mutate("fps", (doc) => {
        doc.canvas.fps = parseInt(this.fpsSelect.value, 10) || 30;
      });
    });

    bar.appendChild(
      h("div", { class: "timecode" }, [
        h("span", { class: "field" }, [this.timeField]),
        h("span", { class: "slash", text: "/" }),
        h("span", { class: "field dur" }, [this.durationField]),
        h("span", { class: "field dur" }, [this.fpsSelect]),
      ]),
    );

    bar.appendChild(h("div", { class: "spacer" }));

    const tools = h("div", { class: "tools" });
    this.propSelect = h("select", {});
    for (const prop of ANIMATABLE) {
      this.propSelect.appendChild(h("option", { value: prop, text: t(`prop.${prop}`) }));
    }
    const propField = h("span", { class: "field" }, [this.propSelect]);
    attachTooltip(propField, t("tl.addKey"));
    tools.appendChild(propField);

    this.easeSelect = h("select", {});
    for (const ease of EASINGS) {
      this.easeSelect.appendChild(h("option", { value: ease, text: t(`ease.${ease}`) }));
    }
    this.easeSelect.addEventListener("change", () => this._applyEase(this.easeSelect.value));
    const easeField = h("span", { class: "field" }, [this.easeSelect]);
    attachTooltip(easeField, t("tl.easeFor"));
    tools.appendChild(easeField);

    const keyBtn = h("button", { class: "btn sm solid", type: "button" }, [
      h("span", { html: icon("key", 12) }),
      h("span", { text: t("tl.addKey") }),
    ]);
    attachTooltip(keyBtn, t("tl.addKey"), "K");
    keyBtn.addEventListener("click", () => this.toggleKeyAtPlayhead());
    tools.appendChild(keyBtn);

    this.onionBtn = h("button", { class: "btn sm icon", type: "button", html: icon("onion", 14) });
    attachTooltip(this.onionBtn, t("view.onion"), bindings["view.onion"]);
    this.onionBtn.addEventListener("click", () => {
      this.scene.mutate("onion", (doc) => {
        doc.onion = !doc.onion;
      });
      this.app.requestRender();
      this.refresh();
    });
    tools.appendChild(this.onionBtn);

    this.loopBtn = h("button", { class: "btn sm icon", type: "button", html: icon("loop", 14) });
    attachTooltip(this.loopBtn, t("tl.loop"), bindings["tl.loop"]);
    this.loopBtn.addEventListener("click", () => {
      this.scene.mutate("loop", (doc) => {
        doc.loop = !doc.loop;
      });
      this.refresh();
    });
    tools.appendChild(this.loopBtn);

    const control = (name, ic, label, fn, key) => {
      const button = h("button", {
        type: "button",
        class: "btn icon sm",
        html: icon(ic, 14),
        dataset: { action: name },
      });
      attachTooltip(button, label, key);
      button.onclick = fn;
      return button;
    };
    this.snapBtn = control("time-snap", "magnet", bi("时间吸附到帧", "Snap time to frames"), () =>
      this.scene.mutate("time-snap", (d) => {
        d.timeSnap = !d.timeSnap;
      }),
    );
    this.rangeBtn = control("range", "fit", bi("工作区间", "Work area"), async () => {
      await rangeDialog(this.scene);
      this.root.focus({ preventScroll: true });
    });
    this.easeBtn = control("bezier", "path", bi("编辑出帧曲线", "Edit outgoing easing"), () =>
      this.editCurve(),
    );
    const back = control("frame-back", "chevronLeft", bi("上一帧", "Previous frame"), () => this.step(-1), ",");
    const forward = control("frame-next", "chevronRight", bi("下一帧", "Next frame"), () => this.step(1), ".");
    transport.insertBefore(back, this.playBtn);
    transport.insertBefore(forward, next);
    tools.prepend(this.snapBtn, this.rangeBtn, this.easeBtn);
    this.scaleBtn = h("button", {
      class: "btn sm tl-zoom",
      type: "button",
      text: "1×",
      dataset: { action: "zoom-reset" },
    });
    this.scaleBtn.onclick = () => this.zoom(1);
    attachTooltip(this.scaleBtn, bi("适应时间轴", "Fit timeline"));
    this.zoomControls = h("div", { class: "time-zoom" }, [
      control("zoom-out", "minus", bi("缩短时间刻度", "Zoom out timeline"), () => this.zoom(this.scale / 1.5)),
      this.scaleBtn,
      control("zoom-in", "plus", bi("放大时间刻度", "Zoom in timeline"), () => this.zoom(this.scale * 1.5)),
    ]);
    this.hint = h("span", { class: "tl-hint", role: "status" });
    this.propSelect.setAttribute("aria-label", t("tl.addKey"));
    this.fpsSelect.setAttribute("aria-label", t("doc.fps"));
    this.easeSelect.setAttribute("aria-label", t("tl.easeFor"));
    const details = h(
      "button",
      {
        type: "button",
        class: "btn tl-detail",
        dataset: { action: "timeline-tools" },
        "aria-expanded": "false",
        "aria-label": bi("时间轴工具", "Timeline tools"),
      },
      [
        h("span", { html: icon("sliders", 15) }),
        h("span", { text: bi("工具", "Tools") }),
        h("span", { html: icon("chevronDown", 12) }),
      ],
    );
    details.onclick = () => {
      const on = this.root.classList.toggle("show-tools");
      details.setAttribute("aria-expanded", String(on));
    };
    details.setAttribute("aria-expanded", String(this.root.classList.contains("show-tools")));
    for (const b of [toStart, prev, next, toEnd, stop]) b.classList.add("jump");
    keyBtn.dataset.action = "add-key";
    this.loopBtn.dataset.action = "loop";
    this.onionBtn.dataset.action = "onion";
    this.multiBtn = control("select-keys", "group", bi("连续多选关键帧", "Multi-select keys"), () => {
      this.multi = !this.multi;
      this.multiBtn.setAttribute("aria-pressed", String(this.multi));
    });
    this.multiBtn.setAttribute("aria-pressed", String(!!this.multi));
    tools.append(this.multiBtn);
    bar.append(this.hint, details, tools);
    return bar;
  }

  _bindShell() {
    this.ruler.addEventListener("dblclick",()=>this.app.kit.markers());
    this.ruler.addEventListener("pointermove",evt=>{
      const m=this.doc.markers.find(m=>Math.abs((m.at-this.atX(evt.clientX))*this.trackWidth/this.doc.canvas.duration)<7);
      this.ruler.title=m?.name||bi("双击设置时间标记","Double-click to add a cue");
    });
    this.ruler.addEventListener("pointerdown", (evt) => {
      if (evt.button !== 0) return;
      evt.preventDefault();
      this.app.stop();
      const prior = this.doc.time;
      const scrub = (e) => this.app.setTime(this.atX(e.clientX));
      scrub(evt);
      drag(evt, { move: scrub, cancel: () => this.app.setTime(prior) });
    });
    this.scroll.addEventListener("scroll", () => {
      this.labelInner.style.transform = `translateY(${-this.scroll.scrollTop}px)`;
      this.playhead.style.top = this.scroll.scrollTop + "px";
    });
    this.labelScroll.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.scroll.scrollTop += e.deltaY;
      },
      { passive: false },
    );
    this.scroll.addEventListener(
      "wheel",
      (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        this.zoom(this.scale * Math.exp(-e.deltaY * 0.005), e.clientX);
      },
      { passive: false },
    );
    const grip = this.root.querySelector(".time-grip");
    grip.addEventListener("pointerdown", (evt) => {
      evt.preventDefault();
      const height = this.root.getBoundingClientRect().height;
      const write = (px) => document.documentElement.style.setProperty("--h-timeline", px + "px");
      drag(evt, {
        move: (e) => write(clamp(height + evt.clientY - e.clientY, 100, innerHeight * 0.66)),
        commit: () => {
          try {
            localStorage.setItem("svgen.panel.h", this.root.offsetHeight);
          } catch {}
        },
        cancel: () => write(height),
      });
    });
  }

  get trackWidth() {
    return Math.min(12000, Math.max(1, Math.floor(this.scroll.clientWidth * this.scale) - 24));
  }

  zoom(scale, clientX) {
    const r = this.rowsEl.getBoundingClientRect();
    const anchor = clientX ?? this.scroll.getBoundingClientRect().left + this.scroll.clientWidth / 2;
    const pos = (anchor - r.left) / Math.max(1, r.width);
    this.scale = clamp(scale, 1, Math.min(24, 12000 / Math.max(1, this.scroll.clientWidth)));
    this.drawRuler();
    this.scroll.scrollLeft += (this.trackWidth - r.width) * pos;
    this.syncPlayhead();
  }

  atX(x) {
    const rect = this.rowsEl.getBoundingClientRect();
    const t = ((x - rect.left) / Math.max(1, rect.width)) * this.doc.canvas.duration;
    const fps = this.doc.canvas.fps;
    return clamp(this.doc.timeSnap ? Math.round(t * fps) / fps : t, 0, this.doc.canvas.duration);
  }

  step(dir) {
    this.app.stop();
    const fps = this.doc.canvas.fps;
    this.app.setTime((Math.round(this.doc.time * fps) + dir) / fps);
  }

  async editCurve(ref) {
    const el = this.scene.primary(),
      prop = this.propSelect.value;
    const key = el?.keys[prop]?.filter((k) => k.t <= this.doc.time + 1e-4).at(-1);
    const fallback = key && { id: el.id, prop, t: key.t };
    await easingDialog(this.scene, ref || this.selectedKeys[0] || fallback);
    // Focus the timeline, not the launch button. Space should preview the
    // curve/work area rather than reopen the dialog we just confirmed.
    this.root.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------ structure */

  _structureKey() {
    return this.doc.elements
      .map(
        (el) =>
          `${el.id}:${this.expanded.has(el.id) ? 1 : 0}:${el.name}:${el.visible}:${el.locked}:${el.fill}:${el.stroke}:${Object.keys(
            el.keys,
          )
            .sort()
            .map((k) => k + el.keys[k].length)
            .join(",")}`,
      )
      .join("|");
  }

  refresh() {
    if(this.sheetOpen){
      this.sheet.update();
      this.syncTransport();
      return;
    }
    const key = this._structureKey();
    this.selectedKeys = this.selectedKeys.filter(
      (k) => this._currentTime(k) != null && !this.scene.element(k.id)?.locked,
    );
    if (key !== this._structure) {
      this._structure = key;
      this.rebuildRows();
    }
    this.syncLabels();
    this.syncKeys();
    this.drawRuler();
    this.syncPlayhead();
    this.syncTransport();
  }

  rebuildRows() {
    this.rowsEl.innerHTML = "";
    this.labelInner.innerHTML = "";
    this._rowIndex.clear();

    if (!this.doc.elements.length) {
      this.rowsEl.appendChild(h("div", { class: "tl-empty", text: t("tl.empty") }));
      return;
    }

    for (const el of this.doc.elements) {
      const expanded = this.expanded.has(el.id);
      const label = h("div", {
        class: `tl-label${el.id === this.doc.selection[0] ? " selected" : ""}${expanded ? " open" : ""}`,
        dataset: { id: el.id },
      });
      const tw = h("button", { class: "tw", type: "button", html: icon("chevronRight", 11) });
      tw.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.toggleExpand(el.id);
      });
      const eye = h("button", {
        class: `eye${el.visible ? "" : " off"}`,
        type: "button",
        html: icon(el.visible ? "eye" : "eyeOff", 12),
      });
      eye.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.scene.mutate("visibility", () => {
          const live = this.scene.element(el.id);
          live.visible = !live.visible;
        });
        this.app.requestRender();
        this.refresh();
      });
      attachTooltip(tw, t("insp.animation"));
      attachTooltip(eye, el.visible ? t("layers.hide") : t("layers.show"));
      const nm = h("span", { class: "nm truncate", text: el.name || el.type, title: el.name || el.type });
      if (el.locked) label.append(h("span", { html: icon("lock", 10) }));
      const colors = elementColors(el);
      const chip = h("span", { class: "chip" });
      chip.style.setProperty("--chip-fill", colors.fill);
      chip.style.setProperty("--chip-stroke", colors.stroke);
      if (el.type === "line" || el.type === "arrow" || !colors.hasFill) chip.classList.add("stroke-only");
      label.append(tw, chip, eye, nm);
      label.addEventListener("click", () => {
        this.scene.select(el.id);
        this.app.onSelectionChanged();
      });
      this.labelInner.appendChild(label);

      const row = h("div", {
        class: `tl-row${el.id === this.doc.selection[0] ? " selected" : ""}`,
        dataset: { id: el.id },
      });
      row.addEventListener("pointerdown", (evt) => this._marquee(evt, el.id, null));
      row.addEventListener("contextmenu", (evt) => {
        evt.preventDefault();
        evt.__svgenHandled = true;
        this.scene.select(el.id);
        this.app.onSelectionChanged();
        this._rowMenu(evt, el);
      });
      this.rowsEl.appendChild(row);
      this._rowIndex.set(el.id, { row, label, height: ROW_H });

      for (const prop of ANIMATABLE) {
        if (!expanded) break;
        const subLabel = h("div", { class: "tl-label sub" });
        const dot = h("span", { class: "pdot" });
        dot.style.background = PROP_COLOR[prop];
        subLabel.append(dot, h("span", { class: "nm truncate", text: t(`prop.${prop}`) }));
        const count = (el.keys[prop] || []).length;
        if (count) subLabel.appendChild(h("span", { class: "count", text: String(count) }));
        subLabel.addEventListener("click", () => {
          this.propSelect.value = prop;
          this.scene.select(el.id);
          this.app.onSelectionChanged();
        });
        this.labelInner.appendChild(subLabel);

        const subRow = h("div", { class: "tl-row sub", dataset: { id: el.id, prop } });
        subRow.addEventListener("pointerdown", (evt) => this._marquee(evt, el.id, prop));
        this.rowsEl.appendChild(subRow);
        this._rowIndex.set(`${el.id}::${prop}`, { row: subRow, label: subLabel, height: SUB_H });
      }
    }
  }

  toggleExpand(id) {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    this._structure = "";
    this.refresh();
  }

  /* ------------------------------------------------------------ keyframes */

  syncKeys() {
    const duration = Math.max(0.02, this.doc.canvas.duration);
    for (const el of this.doc.elements) {
      const entry = this._rowIndex.get(el.id);
      if (!entry) continue;
      entry.row.innerHTML = "";

      const summary = new Set();
      for (const prop of ANIMATABLE) {
        for (const k of el.keys[prop] || []) summary.add(k.t);
      }
      for (const time of Array.from(summary).sort((a, b) => a - b)) {
        const key = h("div", {
          class:
            "tl-key" +
            (this.selectedKeys.some((k) => k.id === el.id && Math.abs(k.t - time) < 1e-4) ? " sel" : ""),
          tabindex: "0",
          role: "button",
          "aria-label": (el.name || el.type) + " " + time.toFixed(3) + "s",
          dataset: { id: el.id, t: String(time) },
          title: `${time.toFixed(2)}s`,
        });
        key.style.left = `${(time / duration) * 100}%`;
        key.style.color = "var(--c-x)";
        key.addEventListener("pointerdown", (evt) => this._keyDrag(evt, el, null, time));
        entry.row.appendChild(key);
      }

      if (!this.expanded.has(el.id)) continue;

      for (const prop of ANIMATABLE) {
        const sub = this._rowIndex.get(`${el.id}::${prop}`);
        if (!sub) continue;
        sub.row.innerHTML = "";
        const keys = (el.keys[prop] || []).slice().sort((a, b) => a.t - b.t);
        if (keys.length > 1) {
          const bar = h("div", { class: "tl-bar" });
          bar.style.left = `${(keys[0].t / duration) * 100}%`;
          bar.style.width = `${((keys[keys.length - 1].t - keys[0].t) / duration) * 100}%`;
          bar.style.color = PROP_COLOR[prop];
          sub.row.appendChild(bar);
        }
        for (const k of keys) {
          const node = h("div", {
            dataset: { id: el.id, prop, t: String(k.t) },
            role: "button",
            tabindex: "0",
            "aria-label": t("prop." + prop) + " " + k.t.toFixed(3) + "s",
            class: `tl-key${k.e === "hold" ? " ease" : ""}${this._isKeySelected(el.id, prop, k.t) ? " sel" : ""}`,
            title: `${t(`prop.${prop}`)} @ ${k.t.toFixed(2)}s = ${Math.round(k.v * 1000) / 1000} · ${t(`ease.${k.e || "linear"}`)}`,
          });
          node.style.left = `${(k.t / duration) * 100}%`;
          node.style.color = PROP_COLOR[prop];
          node.addEventListener("pointerdown", (evt) => this._keyDrag(evt, el, prop, k.t));
          node.addEventListener("dblclick", () => this.editCurve({ id: el.id, prop, t: k.t }));
          node.addEventListener("contextmenu", (evt) => {
            evt.preventDefault();
            evt.__svgenHandled = true;
            evt.stopPropagation();
            this._keyMenu(evt, el, prop, k.t);
          });
          sub.row.appendChild(node);
        }
      }
    }
  }

  _isKeySelected(id, prop, time) {
    return this.selectedKeys.some((k) => k.id === id && k.prop === prop && Math.abs(k.t - time) < 1e-4);
  }

  _marquee(evt, id, prop) {
    if (evt.button !== 0 || evt.target !== evt.currentTarget || evt.pointerType === "touch") {
      if (evt.pointerType === "touch" && evt.target === evt.currentTarget) {
        this.scene.select(id);
        this.app.setTime(this.atX(evt.clientX));
      }
      return;
    }
    evt.preventDefault();
    const orig = this.selectedKeys.slice();
    const rect = this.rowsEl.getBoundingClientRect();
    const box = h("div", { class: "tl-marquee" });
    let moved = false;
    drag(evt, {
      move: (e) => {
        const dx = e.clientX - evt.clientX,
          dy = e.clientY - evt.clientY;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        if (!moved) this.rowsEl.append(box);
        moved = true;
        const left = Math.min(evt.clientX, e.clientX),
          top = Math.min(evt.clientY, e.clientY);
        Object.assign(box.style, {
          left: left - rect.left + "px",
          top: top - rect.top + "px",
          width: Math.abs(dx) + "px",
          height: Math.abs(dy) + "px",
        });
        const found = evt.shiftKey ? orig.slice() : [];
        for (const node of this.rowsEl.querySelectorAll(".tl-key")) {
          const r = node.getBoundingClientRect(),
            x = r.left + r.width / 2,
            y = r.top + r.height / 2;
          if (x < left || y < top || x > left + Math.abs(dx) || y > top + Math.abs(dy)) continue;
          const el = this.scene.element(node.dataset.id);
          if (!el || el.locked) continue;
          const time = +node.dataset.t;
          if (node.dataset.prop) found.push({ id: el.id, prop: node.dataset.prop, t: time });
          else found.push(...this._keysAtTime(el, time));
        }
        this.selectedKeys = dedupe(found);
        this.syncKeys();
      },
      commit: () => {
        box.remove();
        if (!moved) {
          this.clearSelection();
          if (prop) this.propSelect.value = prop;
          this.scene.select(id);
          this.app.setTime(this.atX(evt.clientX));
          if (evt.altKey) this.toggleKeyAtPlayhead();
        } else {
          const ids = [...new Set(this.selectedKeys.map((k) => k.id))];
          if (ids.length) this.scene.select(ids);
          this.syncKeys();
        }
      },
      cancel: () => {
        box.remove();
        this.selectedKeys = orig;
        this.syncKeys();
      },
    });
  }

  _keyDrag(evt, el, prop, time) {
    if (evt.button !== 0 || el.locked) return;
    evt.preventDefault();
    evt.stopPropagation();
    this.app.stop();
    const prior = { sel: this.selectedKeys.slice(), time: this.doc.time, ids: this.doc.selection.slice() };
    const targets = prop ? [{ id: el.id, prop, t: time }] : this._keysAtTime(el, time);
    const selected = targets.every((ref) => includesKey(this.selectedKeys, ref));
    if (this.multi || evt.shiftKey || evt.ctrlKey || evt.metaKey) {
      this.selectedKeys = selected
        ? this.selectedKeys.filter((ref) => !includesKey(targets, ref))
        : dedupe([...this.selectedKeys, ...targets]);
    } else if (!selected) this.selectedKeys = targets;
    if (prop) this.propSelect.value = prop;
    this.scene.select(el.id);
    this.app.setTime(time);
    this.syncKeys();
    const source = captureKeys(this.scene, this.selectedKeys),
      rect = this.rowsEl.getBoundingClientRect();
    if (!source.length) return;
    const ghosts = [];
    let plan;
    const remove = () => {
      for (const node of ghosts.splice(0)) node.remove();
      this.hint.textContent = "";
    };
    drag(evt, {
      capture: false,
      move: (e) => {
        if (!plan && Math.abs(e.clientX - evt.clientX) < 3) return;
        const dx = ((e.clientX - evt.clientX) * this.doc.canvas.duration) / rect.width;
        plan = planKeys(this.scene, source, dx, { anchor: time });
        remove();
        for (const { ref } of plan.changes) {
          const row = (this._rowIndex.get(ref.id + "::" + ref.prop) || this._rowIndex.get(ref.id))?.row;
          if (!row) continue;
          const ghost = h("i", {
            class: "tl-key key-ghost" + (includesKey(plan.conflicts, ref) ? " clash" : ""),
          });
          ghost.style.left = (ref.t / this.doc.canvas.duration) * 100 + "%";
          row.append(ghost);
          ghosts.push(ghost);
        }
        this.hint.textContent = plan.conflicts.length
          ? bi("释放替换 ", "Replace ") + plan.conflicts.length
          : (time + plan.delta).toFixed(3) + "s";
      },
      commit: () => {
        remove();
        if (plan?.delta) {
          this.selectedKeys = commitKeys(this.scene, plan);
          this.app.setTime(time + plan.delta);
        }
        this.syncKeys();
      },
      cancel: () => {
        remove();
        this.selectedKeys = prior.sel;
        this.scene.select(prior.ids);
        this.app.setTime(prior.time);
        this.syncKeys();
      },
    });
  }

  clearSelection() {
    this.selectedKeys = [];
    this.syncKeys();
  }

  handleKey(evt) {
    if (!this.active) return false;
    const mod = evt.ctrlKey || evt.metaKey,
      key = evt.key.toLowerCase();
    if (key === "escape" && this.selectedKeys.length) {
      this.clearSelection();
      return true;
    }
    if (mod && key === "c" && this.selectedKeys.length) {
      this.clipboard = captureKeys(this.scene, this.selectedKeys);
      this.app.status(bi("已复制关键帧：", "Keys copied: ") + this.clipboard.length);
      return true;
    }
    if (mod && key === "v" && this.clipboard.length) {
      const first = this.clipboard.reduce((m, k) => Math.min(m, k.t), Infinity);
      const plan = planKeys(this.scene, this.clipboard, this.doc.time - first, { copy: true, anchor: first });
      this.selectedKeys = commitKeys(this.scene, plan);
      if (!this.selectedKeys.length)
        toast(bi("原图层已锁定、移除或区间不足。", "Source locked, missing or too long."), { kind: "warn" });
      else this.app.status(bi("已粘贴，替换目标帧：", "Pasted · replaced ") + plan.conflicts.length);
      this.syncKeys();
      return true;
    }
    if (["delete", "backspace"].includes(key) && this.selectedKeys.length) {
      deleteKeys(this.scene, this.selectedKeys);
      this.clearSelection();
      return true;
    }
    if (key === "arrowleft" || key === "arrowright") {
      const direction = key === "arrowleft" ? -1 : 1;
      if (evt.shiftKey && this.selectedKeys.length) {
        const source = captureKeys(this.scene, this.selectedKeys);
        const plan = planKeys(this.scene, source, direction / this.doc.canvas.fps, { snap: false });
        if (Math.abs(plan.delta) > 1e-6) {
          this.selectedKeys = commitKeys(this.scene, plan);
          this.app.setTime(this.doc.time + plan.delta);
          this.syncKeys();
          if (plan.conflicts.length)
            this.app.status(bi("已替换目标帧：", "Replaced destination keys: ") + plan.conflicts.length);
        }
      } else this.step(direction);
      return true;
    }
    return false;
  }

  _currentTime(item) {
    const el = this.scene.element(item.id);
    if (!el || !el.keys[item.prop]) return null;
    // The stored key object keeps its identity, so the dragged key is whichever
    // currently sits at our last known time.
    const found = keyAt(el.keys[item.prop], item.t);
    return found ? found.t : null;
  }

  _keysAtTime(el, time) {
    const out = [];
    for (const prop of ANIMATABLE) {
      if (keyAt(el.keys[prop], time)) out.push({ id: el.id, prop, t: time });
    }
    return out;
  }

  _keyMenu(evt, el, prop, time) {
    const key = keyAt(el.keys[prop], time);
    if (!key || el.locked) return;
    menu(
      [
        { header: true, label: `${t(`prop.${prop}`)} @ ${time.toFixed(2)}s` },
        {
          label: bi("编辑出帧曲线", "Edit outgoing easing"),
          icon: "path",
          onClick: () => this.editCurve({ id: el.id, prop, t: time }),
        },
        ...EASINGS.filter((e) => e !== "bezier").map((ease) => ({
          label: t(`ease.${ease}`),
          icon: key.e === ease ? "check" : "ease",
          onClick: () => {
            this.scene.setKeyEase(el.id, prop, time, ease);
            this.refresh();
            this.app.markDirty();
          },
        })),
        { separator: true },
        {
          label: t("tl.delKey"),
          icon: "trash",
          danger: true,
          onClick: () => {
            this.scene.removeKey(el.id, prop, time);
            this._structure = "";
            this.refresh();
            this.app.markDirty();
          },
        },
      ],
      { x: evt.clientX, y: evt.clientY },
    );
  }

  _rowMenu(evt, el) {
    const props = ANIMATABLE.filter((p) => (el.keys[p] || []).length);
    const items = [{ header: true, label: el.name || el.type }];
    items.push({
      label: t("insp.addKey"),
      icon: "key",
      onClick: () => {
        this.scene.select(el.id);
        this.toggleKeyAtPlayhead();
      },
    });
    if (props.length) {
      items.push({ separator: true });
      items.push({ header: true, label: t("insp.animation") });
      for (const prop of props) {
        items.push({
          label: `${t(`prop.${prop}`)} (${el.keys[prop].length})`,
          icon: "trash",
          danger: true,
          onClick: () => {
            this.scene.clearKeys(el.id, prop);
            this._structure = "";
            this.refresh();
            this.app.markDirty();
          },
        });
      }
    }
    menu(items, { x: evt.clientX, y: evt.clientY });
  }

  _applyEase(ease) {
    const sel = this.selectedKeys;
    const el = this.scene.primary();
    if (ease === "bezier") return this.editCurve();
    if (sel.length) {
      this.scene.mutate("keys-ease", () => {
        for (const ref of sel) {
          const entry = this.scene.element(ref.id),
            key = keyAt(entry?.keys[ref.prop], ref.t);
          if (key && !entry.locked) {
            key.e = ease;
            delete key.b;
          }
        }
      });
    } else if (el) {
      const prop = this.propSelect.value;
      if (!(el.keys[prop] || []).length) {
        toast(t("tl.noKeys"), { kind: "warn" });
        return;
      }
      this.scene.setTrackEase(el.id, prop, ease);
    } else {
      toast(t("tl.selectFirst"), { kind: "warn" });
      return;
    }
    this.refresh();
    this.app.markDirty();
  }

  toggleKeyAtPlayhead() {
    const el = this.scene.primary();
    if (!el || el.locked) {
      toast(t("tl.selectFirst"), { kind: "warn" });
      return;
    }
    const prop = this.propSelect.value;
    const t0 = this.doc.time;
    const added = this.scene.toggleKey(el.id, prop, t0);
    if (added && !this.expanded.has(el.id)) this.expanded.add(el.id);
    this._structure = "";
    this.refresh();
    this.app.markDirty();
    this.app.requestRender();
    toast(added ? t("tl.keyAdded") : t("tl.keyRemoved"), { kind: "ok", timeout: 1500 });
  }

  jumpKey(dir) {
    const el = this.scene.primary();
    const t0 = this.doc.time;
    if (el) {
      const next = dir > 0 ? nextKeyTime(el.keys, t0) : prevKeyTime(el.keys, t0);
      if (next !== null) {
        this.app.setTime(next);
        return;
      }
    }
    // Fall back to scene-wide key times.
    const all = new Set();
    for (const e of this.doc.elements) {
      for (const prop of ANIMATABLE) for (const k of e.keys[prop] || []) all.add(Math.round(k.t * 1000));
    }
    const times = Array.from(all)
      .map((v) => v / 1000)
      .sort((a, b) => a - b);
    if (!times.length) return;
    const target =
      dir > 0
        ? (times.find((x) => x > t0 + 1e-4) ?? times[times.length - 1])
        : ([...times].reverse().find((x) => x < t0 - 1e-4) ?? times[0]);
    this.app.setTime(target);
  }

  /* ------------------------------------------------------------ sync */

  syncLabels() {
    const selected = this.doc.selection[0] || null;
    for (const el of this.doc.elements) {
      const entry = this._rowIndex.get(el.id);
      if (!entry) continue;
      entry.label.classList.toggle("selected", el.id === selected);
      entry.row.classList.toggle("selected", el.id === selected);
    }
  }

  syncPlayhead() {
    if(this.sheetOpen){this.sheet.sync();return;}
    const duration = Math.max(0.02, this.doc.canvas.duration);
    const width = this._trackWidth || this.trackWidth;
    const x = 12 + (this.doc.time / duration) * width;
    this.playhead.style.transform = `translateX(${x}px)`;
    if (document.activeElement !== this.timeField) {
      this.timeField.value = this.doc.time.toFixed(2);
    }
  }

  syncTransport() {
    if(this.sheetOpen)this.sheet.update();
    const playing = this.app.playing;
    this.playBtn.innerHTML = icon(playing ? "pause" : "play", 13);
    this.playBtn.dataset.playing = String(playing);
    this.loopBtn.classList.toggle("is-active", !!this.doc.loop);
    this.onionBtn.classList.toggle("is-active", !!this.doc.onion);
    this.snapBtn.classList.toggle("is-active", this.doc.timeSnap);
    this.rangeBtn.classList.toggle("is-active", !!this.doc.range);
    if (![...this.fpsSelect.options].some((o) => +o.value === this.doc.canvas.fps)) {
      this.fpsSelect.append(h("option", { value: this.doc.canvas.fps, text: this.doc.canvas.fps + " fps" }));
    }
    this.durationField.value = String(this.doc.canvas.duration);
    this.fpsSelect.value = String(this.doc.canvas.fps);
  }

  drawRuler() {
    const width = this.trackWidth;
    this.scaleBtn.textContent = Number(this.scale.toFixed(1)) + "×";
    this.rowsEl.style.width = width + "px";
    this._trackWidth = width;
    const height = 22;
    if (!width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (this.ruler.width !== Math.round(width * dpr) || this.ruler.height !== Math.round(height * dpr)) {
      this.ruler.width = Math.round(width * dpr);
      this.ruler.height = Math.round(height * dpr);
    }
    this.ruler.style.width = `${width}px`;
    this.ruler.style.height = `${height}px`;

    const ctx = this.ruler.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const styles = getComputedStyle(document.documentElement);
    const line = styles.getPropertyValue("--line-strong").trim() || "#333";
    const text = styles.getPropertyValue("--text-mute").trim() || "#888";
    const accent = styles.getPropertyValue("--brand").trim() || "#cbff4d";

    const duration = Math.max(0.02, this.doc.canvas.duration);
    const pxPerSecond = width / duration;
    if (this.doc.range) {
      const [a, b] = this.doc.range;
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.16;
      ctx.fillRect(a * pxPerSecond, 0, (b - a) * pxPerSecond, height);
      ctx.globalAlpha = 1;
    }

    let step = 0.1;
    for (const candidate of [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 30, 60]) {
      if (candidate * pxPerSecond >= 64) {
        step = candidate;
        break;
      }
      step = candidate;
    }

    ctx.font = "10px " + (styles.getPropertyValue("--font-num").trim() || "monospace");
    ctx.textBaseline = "top";

    // frame ticks when they are far enough apart to read
    const frameStep = 1 / this.doc.canvas.fps;
    if (frameStep * pxPerSecond > 7) {
      ctx.strokeStyle = line;
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      for (let t = 0; t <= duration + 1e-9; t += frameStep) {
        const x = Math.round(t * pxPerSecond) + 0.5;
        ctx.moveTo(x, height - 4);
        ctx.lineTo(x, height);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.strokeStyle = line;
    ctx.fillStyle = text;
    ctx.beginPath();
    for (let t = 0; t <= duration + 1e-9; t += step) {
      const x = Math.round(t * pxPerSecond) + 0.5;
      ctx.moveTo(x, height - 8);
      ctx.lineTo(x, height);
      const label = step < 1 ? t.toFixed(2) : String(Math.round(t));
      ctx.fillText(label, x + 3, 3);
    }
    ctx.stroke();

    ctx.fillStyle=styles.getPropertyValue("--c-opacity").trim()||"#6fc7ff";
    for(const marker of this.doc.markers){
      if(marker.at>duration)continue;
      const x=Math.round(marker.at*pxPerSecond);
      ctx.beginPath();ctx.moveTo(x-4,height-7);ctx.lineTo(x+4,height-7);ctx.lineTo(x,height-1);ctx.fill();
      ctx.fillRect(x-4,height-10,8,4);
    }
    this.rowsEl.style.setProperty("--tl-step", step * pxPerSecond + "px");
  }

  onThemeChange() {
    this.sheet?.request();
    this.drawRuler();
  }
}

export { confirmDialog };
