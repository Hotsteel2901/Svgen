/**
 * The studio application object.
 *
 * Owns the document, the history stack, selection, playback, file I/O and the
 * connection to the backend. Panels read from it and listen to its events; it
 * never reaches into a panel's DOM.
 */

import { eclipse } from "../core/example.js";
import { Emitter } from "../core/emitter.js";
import { validateInsert } from "../core/atelier.js";
import { flipElement } from "../core/transform.js";
import { Drafts, parseProject, encodeProject } from "../core/projects.js";
import { blankDocument, toPlain } from "../core/scene.js";
import { createElement, sceneBounds } from "../core/elements.js";
import { sceneToSVG } from "../core/svg-export.js";
import { parseSVG } from "../core/svg-import.js";
import { distribute, groupSelection, isolateGroups, translate } from "../core/arrange.js";
import { clamp, deepClone, downloadBlob, readFileText, safeName, uid } from "../core/util.js";
import { ExportQueue } from "../net/queue.js";
import { api, Connection } from "../net/api.js";
import { t, bi } from "../i18n/index.js";
import { confirmDialog, modal, toast, promptDialog, h } from "./shell.js";
import { openCanvasMenu } from "./contextmenu.js";

export class App extends Emitter {
  constructor({ scene, history, stage, onEvent, drafts = new Drafts() }) {
    super();
    this.scene = scene;
    this.history = history;
    this.stage = stage;
    this.onEvent = onEvent || (() => {});

    this.paint = { fill: "#cbff4d", stroke: "#edeff3", strokeWidth: 3 };
    /** Freehand brush. `size` drives stroke width; the rest shape the stroke. */
    this.brush = { size: 6, opacity: 1, smoothing: 0.55, stabiliser: 0.35 };
    this.dirty = false;
    this.playing = false;
    this.spaceDown = false;
    this._playRaf = 0;
    this._lastTick = 0;
    this._clipboard = null;
    this.drafts = drafts;

    this.conn = new Connection({ interval: 8000 });
    this.conn.subscribe((online, meta) => this._onConnection(online, meta));
    this.exports = new ExportQueue(this);
  }

  t(key, vars) {
    return t(key, vars);
  }

  get doc() {
    return this.scene.doc;
  }

  start() {
    this.conn.start();
    this.scene.on("change", (event) => {
      this.stage?.invalidate();
      // Keep gestures lightweight: no track, menu or layer DOM rebuild
      // while pointer events are streaming.
      if (event.kind === "live") this.emit("live");
      else {
        this.emit("change", event);
        this.stage?.syncHint();
        if (event.kind === "mutate" || event.kind === "commit") this.markDirty();
      }
    });
    this.scene.on("selection", () => {
      this.stage?.invalidate();
      this.emit("selection");
    });
    this.scene.on("time", () => {
      this.stage?.invalidate();
      this.emit("time");
    });
    this.on("change", () => this.topbar?.syncAll());
    this.scene.on("history", () => {
      this.emit("history");
    });
  }

  /** Panels register themselves here after construction. */
  attach(panels) {
    Object.assign(this, panels);
    this.topbar?.syncAll?.();
  }

  status(message) {
    this.emit("status", message);
    this.onEvent("status", message);
  }

  toastMessage(message, kind = "info") {
    toast(message, { kind });
  }

  markDirty() {
    if (this._loading) return;
    this.dirty = true;
    this.drafts.schedule(() => this.persist());
    this.emit("dirty");
  }

  /* ------------------------------------------------------------ tools/paint */

  setTool(id) {
    this.tools.setTool(id);
    this.emit("tool", id);
  }

  /** The rail and brush can preview paint without one undo step per pixel.
   * Capture the two distinct initial states: default paint vs selected artwork. */
  paintSession(channel, refresh = () => {}) {
    const previous = this.paint[channel];
    const gradient = channel === "fill" ? "gradient" : "strokeGradient";
    const paint = (value) => {
      this.paint[channel] = value;
      this.rail?.syncPaint();
      refresh();
    };
    return {
      onInput: (value) => {
        paint(value);
        if (this.doc.selection.length) {
          this.scene.update({ [channel]: value, [gradient]: null }, { live: true, label: "style" });
        }
      },
      onCommit: () => this.scene.commit("style"),
      onCancel: () => {
        paint(previous);
        this.scene.cancel();
      },
    };
  }

  setFill(color) {
    this.paint.fill = color;
    this.rail?.syncPaint();
    const sel = this.scene.selectedElements();
    if (sel.length) {
      this.scene.update({ fill: color, gradient: null }, { label: "style" });
      this.markDirty();
      this.dock?.refreshTab("inspector");
    }
  }

  setStroke(color) {
    this.paint.stroke = color;
    this.rail?.syncPaint();
    const sel = this.scene.selectedElements();
    if (sel.length) {
      this.scene.update({ stroke: color, strokeGradient: null }, { label: "style" });
      this.markDirty();
      this.dock?.refreshTab("inspector");
    }
  }

  setStrokeWidth(width) {
    this.paint.strokeWidth = width;
    this.rail?.syncPaint();
    const sel = this.scene.selectedElements();
    if (sel.length) {
      this.scene.update({ strokeWidth: width }, { label: "style" });
      this.markDirty();
      this.dock?.refreshTab("inspector");
    }
  }

  swapColors() {
    const selected = this.scene.selectedElements().filter(e=>e.visible && !e.locked);
    if (!this.doc.selection.length) {
      [this.paint.fill,this.paint.stroke]=[this.paint.stroke,this.paint.fill];
    } else if (selected.length) {
      this.scene.mutate("swap-paint",()=>{
        for (const el of selected) {
          [el.fill,el.stroke]=[el.stroke,el.fill];
          [el.gradient,el.strokeGradient]=[el.strokeGradient,el.gradient];
          [el.fillOpacity,el.strokeOpacity]=[el.strokeOpacity,el.fillOpacity];
          el._rev=(el._rev||0)+1;
        }
      });
    }
    this.rail?.syncPaint();
  }

  /* ------------------------------------------------------------ elements */

  /** A fresh element seeded with the current paint settings. */
  newElement(type) {
    const el = createElement(type);
    if (type === "path") {
      // Freehand geometry is described by the brush, not by shape defaults.
      el.fill = null;
      el.stroke = this.paint.stroke;
      el.strokeWidth = this.brush.size;
      el.opacity = this.brush.opacity;
      el.strokeCap = "round";
      el.strokeJoin = "round";
      el.smooth = true;
      return el;
    }
    const stroked = type === "line" || type === "arrow";
    if (stroked) {
      el.fill = null;
      el.stroke = this.paint.stroke;
      el.strokeWidth = this.paint.strokeWidth;
    } else {
      el.fill = this.paint.fill;
      if (type !== "text") {
        el.stroke = this.paint.stroke;
        el.strokeWidth = this.paint.strokeWidth;
      }
    }
    return el;
  }

  /* ------------------------------------------------------------ clipboard */

  hasClipboard() {
    return !!(this._clipboard && this._clipboard.length);
  }

  /* ------------------------------------------------------------ context menu */

  onContextMenu(evt, pointer) {
    const hit = this.tools?.hit(pointer) || null;
    openCanvasMenu(this, evt, pointer, { hit });
  }

  /** Fill the whole artboard with a colour (or clear it back to transparent). */
  setCanvasBackground(color) {
    this.scene.setCanvas({ background: color }, "canvas-background");
    this.markDirty();
    this.requestRender();
    this.dock?.refreshTab("export");
    this.dock?.refreshTab("inspector");
    toast(color ? t("doc.backgroundSet", { color }) : t("doc.fillNone"), { kind: "ok", timeout: 1800 });
  }

  /** One-click "fill the canvas with the current fill colour". */
  fillCanvas() {
    this.setCanvasBackground(this.canvasFillColor());
  }

  /** What "fill the canvas" uses when the paint fill is set to none. */
  canvasFillColor() {
    return this.paint.fill || "#12141a";
  }

  requestRender() {
    this.stage?.invalidate();
  }

  onSelectionChanged() {
    this.emit("selection");
    this.tools?.updateCursor?.(this.stage.pointer);
  }

  focusText() {
    this.openDock("inspector");
    this.dock?.panes?.get("inspector")?.focusText?.();
  }

  openDock(tab) {
    this.dock?.open(tab);
    this.layout?.reveal();
  }

  rebuildUI() {
    this.onEvent("rebuild");
  }

  /* ------------------------------------------------------------ time */

  setTime(time) {
    this.scene.setTime(clamp(time, 0, this.doc.canvas.duration));
  }

  togglePlay() {
    if (this.playing) this.stop();
    else this.play();
  }

  play() {
    if (this.playing) return;
    this.tools.cancelGesture();
    const [start, end] = this.doc.range || [0, this.doc.canvas.duration];
    if (this.doc.time >= end - 1e-4 || this.doc.time < start) this.scene.setTime(start);
    this.playing = true;
    this.stage.editable = false;
    this._lastTick = performance.now();
    this.emit("playing", true);
    const tick = () => {
      if (!this.playing) return;
      const now = performance.now();
      const dt = Math.min(0.2, (now - this._lastTick) / 1000);
      this._lastTick = now;
      let next = this.doc.time + dt;
      if (next >= end) {
        if (this.doc.loop) next = start + ((next - start) % (end - start));
        else {
          this.scene.setTime(end);
          this.stop();
          return;
        }
      }
      this.scene.setTime(next);
      this._playRaf = requestAnimationFrame(tick);
    };
    this._playRaf = requestAnimationFrame(tick);
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this._playRaf);
    this.stage.editable = true;
    this.emit("playing", false);
    this.stage.invalidate();
  }

  /* ------------------------------------------------------------ history */

  undo() {
    this.tools.cancelGesture();
    if (!this.history.canUndo) {
      this.status(t("st.nothingToUndo"));
      return;
    }
    const label = this.history.undo();
    this.markDirty();
    this.status(t("st.undo", { label: label || "" }));
    this.timeline?.refresh();
    this.dock?.refresh();
    this.stage.invalidate();
  }

  redo() {
    this.tools.cancelGesture();
    if (!this.history.canRedo) {
      this.status(t("st.nothingToRedo"));
      return;
    }
    const label = this.history.redo();
    this.markDirty();
    this.status(t("st.redo", { label: label || "" }));
    this.timeline?.refresh();
    this.dock?.refresh();
    this.stage.invalidate();
  }

  /* ------------------------------------------------------------ selection */

  async deleteSelection() {
    const ids = this.scene
      .selectedElements()
      .filter((e) => !e.locked)
      .map((e) => e.id);
    if (!ids.length) return;
    const ok = await confirmDialog({
      title: t("dlg.deleteTitle", { n: ids.length }),
      body: t("dlg.deleteBody"),
      danger: true,
      confirmLabel: t("edit.delete"),
    });
    if (!ok) return;
    this.scene.remove(ids);
    this.markDirty();
    this.status(t("st.deleted"));
    this.timeline?.refresh();
    this.dock?.refresh();
  }

  duplicateSelection() {
    let copies;
    try {
      copies = this.scene.duplicate(this.doc.selection, validateInsert);
    } catch (error) {
      toast(error.message,{kind:"err"});
      return;
    }
    if (!copies.length) return;
    this.markDirty();
    this.status(t("st.duplicated"));
    this.timeline?.refresh();
    this.dock?.refresh();
  }

  copySelection() {
    const sel = this.scene.selectedElements();
    if (!sel.length) return false;
    const ids = new Set(this.doc.selection);
    this._clipboard = this.doc.elements.filter(e=>ids.has(e.id)).map(toPlain);
    return true;
  }

  /**
   * Paste. Falls back to the system clipboard when the studio's own clipboard
   * is empty, so the menu entry never just does nothing — and when there is
   * genuinely nothing to paste it says so instead of looking broken.
   */
  async paste() {
    if (!this.hasClipboard()) {
      const imported = await this._pasteFromSystem();
      if (imported) return;
      toast(t("ctx.nothingToPaste"), { kind: "warn" });
      return;
    }
    const copies = this._clipboard.map((src) => {
      const copy = deepClone(src);
      copy.id = uid(src.type);
      translate(copy, 24, 24);
      return copy;
    });
    try {
      validateInsert(this.scene, copies);
      this.scene.addMany(isolateGroups(copies));
    } catch (error) {
      toast(error.message,{kind:"err"});
      return;
    }
    this.markDirty();
    this.timeline?.refresh();
    this.layers?.refresh(true);
    this.dock?.refresh();
    toast(t("st.duplicated"), { kind: "ok", timeout: 1400 });
  }

  /** Try the OS clipboard: a scene JSON, an SVG document, or nothing. */
  async _pasteFromSystem() {
    if (!navigator.clipboard?.readText) return false;
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return false;
    }
    const trimmed = (text || "").trim();
    if (!trimmed) return false;
    if (new Blob([trimmed]).size > 32 * 1024 ** 2) {
      toast("32 MiB max / 最大 32 MiB", { kind: "err" });
      return true;
    }
    try {
      if (trimmed.startsWith("{")) {
        const parsed = JSON.parse(trimmed);
        if (parsed) {
          await this.loadDocument(parsed, t("ctx.pastedFromClipboard"));
          return true;
        }
      }
      if (trimmed.includes("<svg")) {
        this.importSvgText(trimmed, t("ctx.pastedFromClipboard"));
        return true;
      }
    } catch (error) {
      toast(error.message, { kind: "err" });
      return true;
    }
    return false;
  }

  selectAll() {
    this.scene.selectAll();
    this.timeline?.refresh();
    this.dock?.refresh();
  }

  reorderSelection(direction) {
    const ids = this.scene
      .selectedElements()
      .filter((e) => !e.locked)
      .map((e) => e.id);
    if (!ids.length) return;
    this.scene.reorderMany(ids, direction, "reorder");
    this.markDirty();
    this.timeline?.refresh();
    this.dock?.refreshTab("layers");
    this.dock?.refresh();
  }

  groupSelection(ungroup = false) {
    const groups = new Set(this.doc.elements.map((e) => e.groupName));
    let index = 1;
    while (groups.has(bi("组 ", "Group ") + index)) index++;
    const why = groupSelection(this.scene, bi("组 ", "Group ") + index, ungroup);
    if (why) {
      const reasons = {
        none: bi("请先选中一个组。", "Select a group first."),
        nested: bi("单层分组：请先解组，原组未改变。", "Ungroup first. Existing groups were not changed."),
        locked: bi("组内含锁定图层，请先解锁。原组未改变。", "Unlock group members first. Nothing changed."),
      };
      this.toastMessage(reasons[why] || bi("请至少选择两个图层。", "Select at least two layers."), "warn");
    }
  }

  distribute(axis) {
    if (!distribute(this.scene, axis))
      this.toastMessage(bi("至少选择三个可编辑图层。", "Select at least three editable layers."), "warn");
  }

  alignSelection(mode) {
    const sel = this.scene.selectedElements().filter((e) => !e.locked && e.visible);
    if (sel.length < 2) return;
    const boxes = sel.map((el) => ({
      el,
      b: sceneBounds(this.stage.renderer.resolve(el, this.doc.time)),
    }));
    const minX = Math.min(...boxes.map((x) => x.b.x));
    const maxX = Math.max(...boxes.map((x) => x.b.x + x.b.w));
    const minY = Math.min(...boxes.map((x) => x.b.y));
    const maxY = Math.max(...boxes.map((x) => x.b.y + x.b.h));
    this.scene.live(() => {
      for (const { el, b } of boxes) {
        let dx = 0;
        let dy = 0;
        if (mode === "left") dx = minX - b.x;
        else if (mode === "right") dx = maxX - (b.x + b.w);
        else if (mode === "center") dx = (minX + maxX) / 2 - (b.x + b.w / 2);
        else if (mode === "top") dy = minY - b.y;
        else if (mode === "bottom") dy = maxY - (b.y + b.h);
        else if (mode === "middle") dy = (minY + maxY) / 2 - (b.y + b.h / 2);
        el.x += dx;
        el.y += dy;
        for (const key of el.keys.x || []) key.v += dx;
        for (const key of el.keys.y || []) key.v += dy;
        el._rev = (el._rev | 0) + 1;
      }
    });
    this.scene.commit("align");
    this.markDirty();
    this.requestRender();
  }

  flipSelection(axis) {
    const sel = this.scene.selectedElements().filter((e) => !e.locked && e.visible);
    if (!sel.length) return;
    this.scene.live(() => {
      for (const el of sel) flipElement(el, axis);
    });
    this.scene.commit("flip");
    this.markDirty();
    this.requestRender();
  }

  nudgeSelection(dx, dy) {
    const sel = this.scene.selectedElements().filter((e) => !e.locked);
    if (!sel.length) return;
    this.scene.mutate("nudge", () => {
      for (const el of sel) {
        el.x += dx;
        el.y += dy;
        for (const key of el.keys.x || []) key.v += dx;
        for (const key of el.keys.y || []) key.v += dy;
        el._rev = (el._rev | 0) + 1;
      }
    });
    this.markDirty();
    this.requestRender();
  }

  /* ------------------------------------------------------------ canvas */

  toggleGrid() {
    this.scene.mutate("grid", (doc) => {
      doc.showGrid = !doc.showGrid;
    });
    this.topbar?.syncToggles();
    this.rail?.syncPaint();
    this.requestRender();
  }

  async clearCanvas() {
    if (!this.doc.elements.length) return;
    const ok = await confirmDialog({
      title: t("dlg.clearTitle"),
      body: t("dlg.clearBody"),
      danger: true,
      confirmLabel: t("edit.delete"),
    });
    if (!ok) return;
    this.scene.mutate("clear", (doc) => {
      doc.elements = doc.elements.filter((el) => el.locked);
      doc.selection = [];
    });
    this.markDirty();
    this.status(t("st.cleared"));
    this.timeline?.refresh();
    this.dock?.refresh();
  }

  /* ------------------------------------------------------------ files */

  async openExample() {
    const example = eclipse();
    await this.loadDocument(example, example.name);
  }

  async newScene() {
    await this.loadDocument(blankDocument(), t("file.untitled"), { fresh: true });
  }

  saveProject() {
    let payload;
    try {
      payload = encodeProject(this.scene.toJSON());
    } catch (error) {
      toast(bi("无法写出可重开的工程：","Cannot save a reloadable project: ")+error.message,{kind:"err"});
      return false;
    }
    const name = `${safeName(this.doc.name, "scene")}.svgen.json`;
    downloadBlob(new Blob([payload], { type: "application/json" }), name);
    // Download and browser persistence are separate operations. Do not
    // suppress unload protection when the draft quota has been exhausted.
    this.dirty = !this.persist();
    this.emit("dirty");
    if (!this.dirty) toast(t("st.saved"), { kind: "ok" });
  }

  async saveAs() {
    const name = await promptDialog({
      title: t("file.saveAs"),
      label: t("file.save"),
      value: this.doc.name || t("file.untitled"),
    });
    if (!name?.trim()) return;
    if(this.drafts.state==="waiting" && !this.persist()) return;
    this.drafts.switchTo();
    this.scene.mutate("rename-doc", (d) => {
      d.name = name.trim();
    });
    this.saveProject();
  }

  async openProject() {
    const file = await pickFile(".json,.svg,application/json,image/svg+xml");
    if (!file) return;
    try {
      if (file.size > 32 * 1024 ** 2) throw new RangeError("32 MiB max / 最大 32 MiB");
      const text = await readFileText(file);
      if (/\.svg$/i.test(file.name) || file.type === "image/svg+xml") {
        // Open uses the SVG's artboard; Import remains additive and undoable.
        const result = parseSVG(text);
        if (!result.elements.length) {
          this._showImportNotes([t("st.importNone"), ...result.warnings]);
          return;
        }
        const doc = blankDocument();
        doc.canvas.width = result.width;
        doc.canvas.height = result.height;
        doc.elements = result.elements;
        doc.name = file.name.replace(/\.svg$/i, "");
        if ((await this.loadDocument(doc, file.name)) && result.warnings.length) {
          this._showImportNotes(result.warnings);
        }
      } else await this.loadDocument(text, file.name);
    } catch (err) {
      toast(`${t("exp.failed")}: ${err.message}`, { kind: "err" });
    }
  }

  async loadDocument(input, name, { fresh = false, id } = {}) {
    // Validate before prompting or changing history, timers or active slot.
    const doc = parseProject(input);
    if (this.dirty || (fresh && this.doc.elements.length)) {
      const ok = await confirmDialog({
        title: fresh ? t("dlg.newTitle") : t("file.open"),
        body: bi(
          "当前作品会先保存为独立草稿，不会被新工程覆盖。",
          "Keep the current document as a separate local draft before switching?",
        ),
        confirmLabel: fresh ? t("file.new") : t("file.open"),
      });
      if (!ok) return false;
      if (!this.persist()) return false;
    }
    this.stop();
    this.tools.cancelGesture();
    this.drafts.switchTo(id);
    this._loading = true;
    try {
      this.scene.replaceDocument(doc, { label: "open" });
      this.history.clear();
      this.dirty = false;
      this.timeline?.clearSelection?.();
      this.timeline?.sheet?.reset();
      this.emit("history");
      this.stage.fit();
      this.dock?.refresh();
      this.topbar?.syncAll();
      this.status(fresh ? t("st.newScene") : t("st.loaded", { name: name || doc.name }));
    } finally {
      this._loading = false;
    }
    if (!this.persist()) this.dirty = true;
    return true;
  }

  async importSvg() {
    const file = await pickFile(".svg,image/svg+xml");
    if (!file) return;
    try {
      if (file.size > 32 * 1024 ** 2) throw new RangeError("32 MiB max / 最大 32 MiB");
      const text = await readFileText(file);
      this.importSvgText(text, file.name);
    } catch (err) {
      toast(`${t("exp.failed")}: ${err.message}`, { kind: "err" });
    }
  }

  importSvgText(text, name) {
    const result = parseSVG(text, {
      width: this.doc.canvas.width,
      height: this.doc.canvas.height,
    });
    if (!result.elements.length) {
      toast(t("st.importNone"), { kind: "warn" });
      if (result.warnings.length) this._showImportNotes(result.warnings);
      return;
    }
    // Validate the proposed combined document before touching the scene.
    // Invalid coordinates or limits must never poison the recovery slot.
    parseProject({ ...this.doc, elements: [...this.doc.elements, ...result.elements] });
    this.scene.addMany(result.elements, { label: "import" });
    this.markDirty();
    this.status(t("st.imported", { n: result.elements.length }));
    this.timeline?.refresh();
    this.dock?.refresh();
    this.dock?.refreshTab("layers");
    this.stage.fit();
    void name;
    if (result.warnings.length) this._showImportNotes(result.warnings);
  }

  _showImportNotes(warnings) {
    const items = warnings
      .slice(0, 30)
      .map((w) => `<li>${escapeHTML(w)}</li>`)
      .join("");
    modal({
      title: t("st.importWarn", { n: warnings.length }),
      body: `<ul style="padding-left:18px;line-height:1.75;font-size:12px;color:var(--text-mute)">${items}</ul>`,
      actions: [{ label: t("dlg.ok"), value: true, variant: "brand" }],
    });
  }

  exportSvgDocument() {
    const svg = sceneToSVG(this.scene);
    downloadBlob(new Blob([svg], { type: "image/svg+xml" }), `${safeName(this.doc.name, "artwork")}.svg`);
  }

  async copySvgDocument() {
    const svg = sceneToSVG(this.scene);
    try {
      await navigator.clipboard.writeText(svg);
      toast(t("st.copied"), { kind: "ok" });
    } catch {
      toast(t("st.copyFailed"), { kind: "warn" });
    }
  }

  /* ------------------------------------------------------------ autosave */

  persist() {
    // Never save a half-finished drag, even if the tab is hidden mid-gesture.
    const doc = this.scene._liveSnapshot ? JSON.parse(this.scene._liveSnapshot) : this.scene.toJSON();
    const prior = this.drafts.state;
    const ok = this.drafts.write(doc);
    this.emit("dirty");
    if (!ok && prior !== "failed") this.notifyDraftFailure();
    return ok;
  }

  notifyDraftFailure() {
    toast(
      this.drafts.state === "damaged"
        ? bi(
            "草稿无法读取，原数据已保留。请打开「最近工程」恢复。",
            "Could not open draft. Original kept. See Recent projects.",
          )
        : bi(
            "草稿保存失败，请另存文件或清理草稿后重试。",
            "Draft failed. Save a file or clear draft storage and retry.",
          ),
      { kind: "err", timeout: 8000 },
    );
  }

  async recentProjects() {
    const body = h("div", { class: "drafts" });
    const label = bi("最近工程与恢复", "Recent & recovery");
    let items;
    try {
      items = this.drafts.list();
    } catch {
      items = [];
      this.notifyDraftFailure();
    }
    const kb = (bytes) => (bytes / 1024).toFixed(1) + " KiB";
    const size = items.reduce((total, x) => total + x.bytes, 0);
    body.append(
      h("p", {
        class: "info-block",
        text: bi("仅保存在当前浏览器 · 占用约 ", "This browser only · approx. ") + kb(size),
      }),
    );
    if (this.drafts.error) body.append(h("p", { class: "info-block", text: this.drafts.error.message }));
    let exit;
    for (const item of items) {
      const text = item.damaged ? bi("无法读取", "Unreadable") : item.name || t("file.untitled");
      const detail = [
        item.active && bi("当前", "Current"),
        item.backup && bi("上一版", "Previous"),
        item.legacy && "v2",
        item.saved && new Date(item.saved).toLocaleString(),
        kb(item.bytes),
      ]
        .filter(Boolean)
        .join(" · ");
      const choose = h("button", { type: "button", class: "draft-open", disabled: item.damaged, title: text }, [
        h("b", { text }),
        h("span", { text: detail }),
      ]);
      choose.onclick = () => exit({ kind: "open", item });
      const save = h("button", { class: "btn sm", text: bi("备份", "Save") });
      save.onclick = () =>
        downloadBlob(
          new Blob([this.drafts.db.getItem(item.key)], { type: "application/json" }),
          safeName(text, "draft") + ".svgen.json",
        );
      const remove = h("button", { class: "btn sm", text: t("edit.delete") });
      remove.onclick = () => exit({ kind: "remove", item });
      body.append(h("div", { class: "draft-row" }, [choose, save, remove]));
    }
    const result = await modal({
      title: label,
      body,
      actions: [
        { label: t("dlg.cancel"), value: null },
        { label: t("file.saveAs"), value: { kind: "save" } },
        { label: bi("重试保存", "Retry"), variant: "brand", value: { kind: "retry" } },
      ],
      onMount: (_, close) => {
        exit = close;
      },
    });
    if (!result) return;
    const { kind, item } = result;
    try {
      if (kind === "save") return this.saveAs();
      if (kind === "retry") {
        if (this.persist()) toast(bi("草稿已保存", "Draft saved"), { kind: "ok" });
        else this.notifyDraftFailure();
        return;
      }
      if (kind === "open") {
        const text = this.drafts.db.getItem(item.key);
        await this.loadDocument(text, item.name, { id: item.id || undefined });
      } else if (
        await confirmDialog({
          title: t("edit.delete"),
          body: bi(
            "仅删除这份本地草稿。当前画布不会改变。",
            "Delete just this local draft? The open canvas will be kept.",
          ),
          danger: true,
          confirmLabel: t("edit.delete"),
        })
      ) {
        this.drafts.remove(item.key);
        if (item.active) {
          this.dirty = true;
          this.emit("dirty");
        }
        return this.recentProjects();
      }
    } catch (error) {
      toast(error.message, { kind: "err" });
    }
  }

  clearAutosave() {
    return this.recentProjects();
  }

  /* ------------------------------------------------------------ backend */

  _onConnection(online, meta) {
    if (meta?.info && !this.conn.info) this.conn.info = meta.info;
    this.emit("connection", { online, info: this.conn.info });
    if (meta?.first) {
      this.status(online ? t("st.online") : t("st.offline"));
      return;
    }
    toast(online ? t("st.reconnected") : t("st.lost"), { kind: online ? "ok" : "err" });
  }

  refreshCapabilities() {
    return api
      .info({ refresh: true })
      .then((info) => {
        this.conn.info = info;
        this.conn.online = true;
        this.emit("connection", { online: true, info });
        return info;
      })
      .catch(() => null);
  }
}

/* ---------------------------------------------------------------- helpers */

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.appendChild(input);
    const done = (value) => {
      input.remove();
      resolve(value);
    };
    input.addEventListener("change", () => done(input.files?.[0] || null));
    input.addEventListener("cancel", () => done(null));
    input.click();
  });
}

function escapeHTML(value) {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
