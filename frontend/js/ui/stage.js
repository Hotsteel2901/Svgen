import { installRulers } from "./rulers.js";
/**
 * The stage: viewport maths, pointer plumbing, zoom/pan and the render loop.
 *
 * Interaction *behaviour* lives in the tool controller; this class owns the
 * canvas, the screen↔scene transform, and a dirty-flag rAF loop so nothing
 * redraws more than once per frame.
 */

import { StageRenderer, invalidatePatterns } from "../core/render.js";
import { clamp } from "../core/util.js";
import { icon } from "./icons.js";
import { h, attachTooltip, theme, menu } from "./shell.js";
import { sceneBounds, localBounds } from "../core/elements.js";
import { unionBounds } from "../core/arrange.js";
import { keys } from "../core/shortcuts.js";
import { t, bi } from "../i18n/index.js";

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;

export class Stage {
  constructor(scene, host) {
    this.scene = scene;
    this.host = host;
    this.canvas = h("canvas", { class: "stage-canvas", id: "stage" });
    host.appendChild(this.canvas);
    this.renderer = new StageRenderer(this.canvas);

    this.view = { zoom: 1, panX: 0, panY: 0 };
    this.pointer = { sceneX: 0, sceneY: 0, inside: false };
    this.hoverId = null;
    this.marquee = null;
    this.editable = true;
    this.tools = null;

    this._needsDraw = true;
    this._pan = null;
    this.touches = new Map();
    this.autoFit = true;
    this.canvas.tabIndex = 0;
    this._buildHud();
    installRulers(this);
    this._bind();
    this._observeResize();
    this._startLoop();
  }

  setTools(controller) {
    this.tools = controller;
  }

  /* ------------------------------------------------------------ HUD */

  _buildHud() {
    this.host.querySelector(".stage-strip")?.remove();
    const command = (name, ic, action) => {
      const b = h("button", {
        type: "button",
        class: "btn icon sm",
        dataset: { action: name },
        html: icon(ic, 15),
        onclick: action,
      });
      attachTooltip(b, t(name), keys[name]);
      return b;
    };
    this.zoomLabel = h("button", {
      type: "button",
      class: "zoom-label",
      text: "100%",
      onclick: (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        menu(
          [
            ...[0.25, 0.5, 1, 2, 4].map((z) => ({
              label: Math.round(z * 100) + "%",
              onClick: () => this.setZoom(z),
            })),
            { separator: true },
            { label: t("view.zoomFit"), shortcut: keys["view.zoomFit"], onClick: () => this.fit() },
            {
              label: t("view.focusSelection"),
              shortcut: keys["view.focusSelection"],
              disabled: !this.scene.selection.length,
              onClick: () => this.fitSelection(),
            },
          ],
          { x: rect.right, y: rect.bottom, align: "right" },
        );
      },
    });
    attachTooltip(this.zoomLabel, bi("缩放比例", "Zoom"));
    this.toolName = h("b");
    this.toolHint = h("span", { class: "tool-hint truncate" });
    this.coordLabel = h("span", { class: "coords", text: "0, 0" });
    this.selectionButton = command("view.focusSelection", "target", () => this.fitSelection());
    this.strip = h("div", { class: "stage-strip" }, [
      this.toolName,
      this.toolHint,
      h("span", { class: "grow" }),
      this.coordLabel,
      command("view.zoomOut", "minus", () => this.zoomBy(0.8)),
      this.zoomLabel,
      command("view.zoomIn", "plus", () => this.zoomBy(1.25)),
      command("view.zoomFit", "fit", () => this.fit()),
      this.selectionButton,
    ]);
    this.host.appendChild(this.strip);
    if (!this.callout) {
      this.callout = h("div", { class: "measure", hidden: true });
      this.host.append(this.callout);
    }
    this.canvas.setAttribute(
      "aria-label",
      bi("画板：方向键微调，Shift+1 适应画板", "Artboard: arrow keys nudge, Shift+1 fits"),
    );
    this.renderHint();
  }

  localize() {
    this._buildHud();
    this.invalidate();
  }

  renderHint() {
    const selected = this.scene.selection.length,
      tool = this.tools?.tool || "select";
    const dm = this.tools?.editor.mode;
    this.selectionButton.disabled = !selected;
    const name =
      dm === "nodes" ? bi("节点", "Nodes") : dm === "gradient" ? bi("渐变", "Gradient") : t("tool." + tool);
    const hints = {
      nodes: bi("点选节点 · 点中点插入 · Esc 退出", "Select a node · click a midpoint to split · Esc to exit"),
      gradient: bi("拖动控制柄 · Esc 退出", "Drag handles · Esc to exit"),
      select: !this.scene.elements.length
        ? bi("R 画矩形，或从菜单导入 SVG", "Draw with R or import an SVG from the menu")
        : selected
          ? bi("Shift 多选 · Ctrl 组内选择 · Alt 停止吸附", "Shift add · Ctrl inside group · Alt bypass guides")
          : bi("拖动框选 · 按住空格平移", "Drag to select · Hold Space to pan"),
      path: bi("点击添加点 · Enter 完成 · Esc 取消", "Click for points · Enter finish · Esc cancel"),
      text: bi("点击放置文字 · Enter 居中放置", "Click to place text · Enter at centre"),
      hand: bi("拖动画布 · 双指缩放", "Drag to pan · Pinch to zoom"),
      eyedropper: bi("点选画布上的颜色", "Pick a colour on the canvas"),
      pen: bi("拖动绘制 · Esc 取消", "Draw freehand · Esc cancel"),
    };
    const hint =
      hints[dm || tool] ||
      bi(
        "拖动绘制 · Shift 约束比例 · Alt 从中心绘制 · Enter 居中放置",
        "Drag · Shift constrain · Alt from centre · Enter to place",
      );
    this.toolName.textContent = name;
    this.toolHint.textContent =
      this.app?.layout?.mode === "phone" && tool === "select" && !dm
        ? bi("双指缩放 · 长按菜单", "Pinch · Hold for menu")
        : hint;
    this.toolName.title = hint;
  }

  syncHint() {
    this.renderHint();
  }

  _metric() {
    const g = this.tools?.gesture,
      p = this.pointer;
    const hide = () => {
      this.callout.hidden = true;
    };
    if (!g || !p.inside || !["draw", "move", "rotate", "resize", "editor"].includes(g.kind)) return hide();
    const el = g.kind === "draw" ? this.tools.draft : this.scene.primary();
    if (!el) return hide();
    const r = this.renderer.resolve(el, this.scene.time);
    const b = localBounds(r);
    const n = (v) => String(Math.round(v * 10) / 10);
    this.callout.textContent =
      g.kind === "rotate"
        ? n(r.rotation) + "°"
        : g.kind === "draw" || g.kind === "resize"
          ? n(Math.abs(b.w * r.scaleX)) + " × " + n(Math.abs(b.h * r.scaleY))
          : g.kind === "editor"
            ? "X " + n(p.sceneX) + "   Y " + n(p.sceneY)
            : "X " + n(r.x) + "   Y " + n(r.y);
    this.callout.hidden = false;
    const { w, h } = this.viewport(),
      rect = this.host.getBoundingClientRect(),
      box = sceneBounds(r);
    const mx = p.clientX - rect.left,
      my = p.clientY - rect.top;
    const corner = this.toScreen(box.x, box.y);
    const right = corner.x + box.w * this.view.zoom,
      bot = corner.y + box.h * this.view.zoom;
    const cw = this.callout.offsetWidth,
      ch = this.callout.offsetHeight;
    // Prefer outside the object, choosing the nearest non-overlapping side.
    const xy = [
      [right + 10, my - ch / 2],
      [corner.x - cw - 10, my - ch / 2],
      [mx - cw / 2, bot + 10],
      [mx - cw / 2, corner.y - ch - 10],
    ]
      .map(([x, y]) => [clamp(x, 4, w - cw - 4), clamp(y, 4, h - ch - this.strip.offsetHeight - 4)])
      .filter(
        ([x, y]) =>
          (x > right || x + cw < corner.x || y > bot || y + ch < corner.y) &&
          (x > mx + 10 || x + cw < mx - 10 || y > my + 10 || y + ch < my - 10),
      )
      .sort(
        ([x, y], [u, v]) =>
          Math.hypot(x + cw / 2 - mx, y + ch / 2 - my) - Math.hypot(u + cw / 2 - mx, v + ch / 2 - my),
      );
    const [x, y] = xy[0] || [clamp(mx + 18, 5, w - cw - 5), my > ch + 28 ? my - ch - 20 : my + 20];
    this.callout.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }

  /* ------------------------------------------------------------ geometry */

  viewport() {
    const rect = this.host.getBoundingClientRect();
    return { w: rect.width, h: rect.height };
  }

  toScene(clientX, clientY) {
    const rect = this.host.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.view.panX) / this.view.zoom,
      y: (clientY - rect.top - this.view.panY) / this.view.zoom,
    };
  }

  toScreen(sceneX, sceneY) {
    return {
      x: sceneX * this.view.zoom + this.view.panX,
      y: sceneY * this.view.zoom + this.view.panY,
    };
  }

  fit() {
    const { width, height } = this.scene.doc.canvas;
    this._fitBox({ x: 0, y: 0, w: width, h: height }, true);
  }

  fitSelection() {
    const boxes = this.scene
      .selectedElements()
      .filter((el) => el.visible)
      .map((el) => sceneBounds(this.scene.resolve(el, this.scene.time)));
    const b = unionBounds(boxes);
    if (b) this._fitBox(b, false);
    else this.app.toastMessage(bi("先选择可见图层", "Select a visible layer"), "info");
  }

  _fitBox(box, auto) {
    const { w, h } = this.viewport();
    if (!w || !h) return;
    const usable = h - this.strip.offsetHeight;
    const pad = auto ? clamp(Math.min(w, usable) * 0.074, 10, w < 500 ? 14 : 64) : Math.min(54, usable / 5);
    const zoom = clamp(
      Math.min((w - 2 * pad) / Math.max(box.w, 1), (usable - 2 * pad) / Math.max(box.h, 1)),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    this.autoFit = auto;
    this.view.zoom = zoom;
    this.view.panX = (w - box.w * zoom) / 2 - box.x * zoom;
    this.view.panY = (usable - box.h * zoom) / 2 - box.y * zoom;
    this.invalidate();
    this.app?.emit?.("zoom", zoom);
  }

  setZoom(zoom, anchor) {
    this.autoFit = false;
    if (!Number.isFinite(zoom)) return;
    const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const { w, h } = this.viewport();
    const focus = anchor || { x: w / 2, y: h / 2 };
    const before = {
      x: (focus.x - this.view.panX) / this.view.zoom,
      y: (focus.y - this.view.panY) / this.view.zoom,
    };
    this.view.zoom = next;
    this.view.panX = focus.x - before.x * next;
    this.view.panY = focus.y - before.y * next;
    this.invalidate();
    this.app?.emit?.("zoom", next);
  }

  zoomBy(factor, anchor) {
    this.setZoom(this.view.zoom * factor, anchor);
  }

  panBy(dx, dy) {
    this.autoFit = false;
    this.view.panX += dx;
    this.view.panY += dy;
    this.invalidate();
  }

  /* ------------------------------------------------------------ events */

  _bind() {
    const canvas = this.canvas;
    canvas.addEventListener("pointerdown", (evt) => this._onDown(evt));
    canvas.addEventListener("pointermove", (evt) => this._onMove(evt));
    canvas.addEventListener("pointerup", (evt) => this._onUp(evt));
    const cancel = () => {
      this.touches.clear();
      this.pinching = false;
      this.deferredTouch = null;
      clearTimeout(this.longPress);
      this._pan = null;
      canvas.classList.remove("panning");
      this.tools?.cancelGesture();
    };
    canvas.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    canvas.addEventListener("pointerleave", () => {
      this.pointer.inside = false;
      this.setHover(null);
    });
    canvas.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      if (
        evt.pointerType === "touch" &&
        (this.touches.size || performance.now() < (this.ignoreContextUntil || 0))
      ) {
        evt.__svgenHandled = true;
        return;
      }
      // A right-click mid-gesture aborts it, like every other editor.
      if (this.tools?.gesture || this.tools?.penPoints) {
        this.tools.cancelGesture();
        evt.__svgenHandled = true;
        return;
      }
      // Claim the event: the input-capture layer must not open a second menu
      // for the same right-click, because a superseded menu leaves a stray
      // pointerdown listener behind that closes the live one.
      evt.__svgenHandled = true;
      this.app?.onContextMenu?.(evt, this._pointerEvent(evt));
    });
    canvas.addEventListener("dblclick", (evt) => this.tools?.onDoubleClick?.(evt, this));

    this.host.addEventListener(
      "wheel",
      (evt) => {
        evt.preventDefault();
        const rect = this.host.getBoundingClientRect();
        const focus = { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
        if (evt.ctrlKey || evt.metaKey) {
          this.zoomBy(Math.exp(-evt.deltaY * 0.01), focus);
        } else if (evt.shiftKey) {
          this.panBy(-evt.deltaY, 0);
        } else {
          this.panBy(-evt.deltaX, -evt.deltaY);
        }
      },
      { passive: false },
    );
  }

  _observeResize() {
    if (typeof ResizeObserver === "function") {
      this._ro = new ResizeObserver(() => {
        if (this.autoFit) this.fit();
        else {
          const { w, h } = this.viewport();
          if (this.lastSize) {
            this.view.panX += (w - this.lastSize.w) / 2;
            this.view.panY += (h - this.lastSize.h) / 2;
          }
        }
        this.lastSize = this.viewport();
        this.invalidate();
      });
      this._ro.observe(this.host);
    } else {
      window.addEventListener("resize", () => this.invalidate());
    }
  }

  _pointerEvent(evt) {
    const p = this.toScene(evt.clientX, evt.clientY);
    return {
      clientX: evt.clientX,
      clientY: evt.clientY,
      sceneX: p.x,
      sceneY: p.y,
      button: evt.button,
      buttons: evt.buttons,
      shift: evt.shiftKey,
      alt: evt.altKey,
      ctrl: evt.ctrlKey || evt.metaKey,
      meta: evt.metaKey,
      pressure: evt.pressure || 0.5,
      touch: evt.pointerType === "touch",
      pointerId: evt.pointerId,
      originalEvent: evt,
    };
  }

  _touchPair() {
    const [a, b] = this.touches.values();
    if (!a || !b) return null;
    const rect = this.host.getBoundingClientRect();
    return {
      x: (a.clientX + b.clientX) / 2 - rect.left,
      y: (a.clientY + b.clientY) / 2 - rect.top,
      length: Math.max(4, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    };
  }

  _touchStart(evt) {
    this.touches.set(evt.pointerId, evt);
    clearTimeout(this.longPress);
    if (this.touches.size >= 2 || this.pinching) {
      this.deferredTouch = null;
      this._pan = null;
      this.canvas.classList.remove("panning");
      // Do not place a pending text/curve point when a tap becomes a pinch.
      if (this.tools?.gesture) this.tools.cancelGesture();
      this.pinching = true;
      this.pair = this._touchPair();
      return true;
    }
    this.singleTouch = evt;
    this.longPress = setTimeout(() => {
      if (!this.touches.has(evt.pointerId) || this.pinching) return;
      this.deferredTouch = null;
      if (this.tools?.gesture) this.tools.cancelGesture();
      this.pinching = true; // suppress the trailing release after a long press
      this._pan = null;
      this.ignoreContextUntil = performance.now() + 900;
      this.app.onContextMenu(evt, this._pointerEvent(evt));
    }, 560);
    if (["text", "path", "eyedropper"].includes(this.tools?.tool)) {
      this.deferredTouch = evt;
      return true;
    }
    return false;
  }

  _touchMove(evt) {
    if (!this.touches.has(evt.pointerId)) return true;
    this.touches.set(evt.pointerId, evt);
    const a = this.singleTouch;
    if (!a || Math.hypot(evt.clientX - a.clientX, evt.clientY - a.clientY) > 7) clearTimeout(this.longPress);
    if (this.pinching) {
      const prev = this.pair,
        next = this._touchPair();
      if (prev && next) {
        this.setZoom((this.view.zoom * next.length) / prev.length, prev);
        this.panBy(next.x - prev.x, next.y - prev.y);
      }
      this.pair = next;
      return true;
    }
    return !!this.deferredTouch;
  }

  _touchEnd(evt) {
    clearTimeout(this.longPress);
    this.touches.delete(evt.pointerId);
    if (this.pinching) {
      this.pinching = !!this.touches.size;
      this.pair = this._touchPair();
      this.pointer.inside = false;
      this.invalidate();
      return true;
    }
    if (this.deferredTouch) {
      this.deferredTouch = null;
      this.tools.pointerDown(this._pointerEvent(evt), this);
    }
    return false;
  }

  _onDown(evt) {
    if (evt.button === 2) return;
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture?.(evt.pointerId);
    if (evt.pointerType === "touch") {
      evt.preventDefault();
      if (!this.editable) this.app.stop();
      if (this._touchStart(evt)) return;
    }
    const p = this._pointerEvent(evt);
    this.pointer = { ...p, inside: true };
    const app = this.app;
    const wantsPan = evt.button === 1 || app?.spaceDown || this.tools?.tool === "hand";
    if (wantsPan) {
      if (app?.spaceDown) app.spaceUsed = true;
      this._pan = { x: evt.clientX, y: evt.clientY };
      this.canvas.classList.add("panning");
      evt.preventDefault();
      return;
    }
    if (!this.editable) app?.stop();
    this.tools?.pointerDown(p, this);
    evt.preventDefault();
  }

  _onMove(evt) {
    if (evt.pointerType === "touch" && this._touchMove(evt)) return;
    const p = this._pointerEvent(evt);
    this.pointer = { ...p, inside: true };
    if (this._pan) {
      this.panBy(evt.clientX - this._pan.x, evt.clientY - this._pan.y);
      this._pan = { x: evt.clientX, y: evt.clientY };
      return;
    }
    this.tools?.pointerMove(p, this);
    if (!this._needsDraw) this._syncHud();
  }

  _onUp(evt) {
    if (evt.pointerType === "touch" && this._touchEnd(evt)) return;
    if (this._pan) {
      this._pan = null;
      this.canvas.classList.remove("panning");
      return;
    }
    this.tools?.pointerUp(this._pointerEvent(evt), this);
  }

  setHover(id) {
    if (this.hoverId === id) return;
    this.hoverId = id;
    this.invalidate();
  }

  _syncHud() {
    this._metric();
    this.app?.layout?.bench?.syncView();
    const coords = `${Math.round(this.pointer.sceneX)}, ${Math.round(this.pointer.sceneY)}`;
    const zoom = `${Math.round(this.view.zoom * 100)}%`;
    if (this.coordLabel.textContent !== coords) this.coordLabel.textContent = coords;
    if (this.zoomLabel.textContent !== zoom) this.zoomLabel.textContent = zoom;
  }

  onThemeChange() {
    invalidatePatterns(this.renderer);
    this.invalidate();
  }

  /* ------------------------------------------------------------ loop */

  invalidate() {
    this._needsDraw = true;
  }

  requestDraw() {
    this._needsDraw = true;
  }

  _startLoop() {
    const tick = () => {
      this._rafId = requestAnimationFrame(tick);
      if (!this._needsDraw) return;
      this._needsDraw = false;
      this.draw();
    };
    this._rafId = requestAnimationFrame(tick);
  }

  destroy() {
    cancelAnimationFrame(this._rafId);
    this._ro?.disconnect();
  }

  draw() {
    const rect = this.host.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.renderer.resize(rect.width, rect.height, dpr);

    const light = theme.current === "light";
    this.renderer.draw({
      scene: this.scene,
      time: this.scene.doc.time,
      view: this.view,
      selection: this.tools?.editor.active() ? [] : this.scene.doc.selection,
      hoverId: this.editable && !this.tools?.editor.active() ? this.hoverId : null,
      marquee: this.marquee,
      extra: this.tools?.draftElements?.() || [],
      cursor: this._brushCursor(),
      editable: this.editable,
      playing: this.app?.playing,
      theme: {
        checkerA: light ? "#ffffff" : "#2b2f35",
        checkerB: light ? "#f0f1f4" : "#262a30",
      },
    });
    if (this.editable && !this.app?.playing) {
      const ctx = this.canvas.getContext("2d");
      this.tools?.editor.draw(ctx, dpr);
      if (this.guides) {
        const { zoom, panX, panY } = this.view;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = "#fa5f9e";
        if (this.guides.x != null) ctx.fillRect(this.guides.x * zoom + panX, 0, 1, rect.height);
        if (this.guides.y != null) ctx.fillRect(0, this.guides.y * zoom + panY, rect.width, 1);
        ctx.restore();
      }
    }
    this.drawMeasures(dpr,rect.width,rect.height,light);
    this._syncHud();
  }

  /**
   * A ring showing the brush footprint while a drawing tool is active, so the
   * size is visible before the stroke starts.
   */
  _brushCursor() {
    const tool = this.tools?.tool;
    if (tool !== "pen" || !this.pointer.inside) return null;
    const size = this.app?.brush?.size || 6;
    return {
      x: this.pointer.sceneX,
      y: this.pointer.sceneY,
      r: Math.max(0.5, size / 2),
      color: this.app?.paint?.stroke || "#edeff3",
    };
  }

  /** Unlike an editor frame, never draw checkerboard, onion skins,
   * guides, hover, grid or handles. Match SVG's xMidYMid meet policy. */
  snapshot(width, height, time, background = this.scene.doc.canvas.background) {
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(width));
    off.height = Math.max(1, Math.round(height));
    const ctx = off.getContext("2d");
    const doc = this.scene.doc;
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, off.width, off.height);
    }
    const { width: w, height: h } = doc.canvas;
    const zoom = Math.min(off.width / w, off.height / h);
    ctx.translate((off.width - w * zoom) / 2, (off.height - h * zoom) / 2);
    ctx.scale(zoom, zoom);
    this.renderer._drawElements(ctx, doc.elements, time ?? doc.time, 1);
    return off;
  }
}
