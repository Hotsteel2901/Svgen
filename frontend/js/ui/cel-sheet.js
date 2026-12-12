/** A virtualised, scrollable exposure sheet. One canvas, not layers × frames
 * DOM nodes: long documents retain an interactive stage. */
import { h, attachTooltip, toast, menu } from "./shell.js";
import { icon } from "./icons.js";
import { bi, t } from "../i18n/index.js";
import { clamp } from "../core/util.js";
import { frameCount, frameIndex, atFrame, exposed, editFrame, copyPose } from "../core/exposure.js";
import { spanStudio, onionStudio, symbolStudio } from "./film-dialogs.js";

const RULER = 23,
  ROW = 28;
function button(name, text, tooltip, click, glyph, key) {
  const b = h(
    "button",
    {
      type: "button",
      class: "btn sm xs-action",
      dataset: { cel: name },
      "aria-label": tooltip,
      onclick: click,
    },
    [glyph && h("span", { html: icon(glyph, 15) }), text && h("span", { text })],
  );
  attachTooltip(b, tooltip, key);
  return b;
}

const operations = () => [
  ["pose", "F6", bi("插入姿势关键帧", "Insert pose key"), "key"],
  ["blank", "F7", bi("从此处留空", "Blank keyframe"), "ellipse"],
  ["insert", "F5", bi("插入一帧，向后推移", "Insert one frame"), "plus"],
  ["remove", "Shift+F5", bi("移除此帧，向前收拢", "Remove one frame"), "minus"],
  ["clear", "Shift+F6", bi("清除曝光标记，保留属性键", "Clear exposure, keep property keys"), "x"],
  ["reveal", "", bi("恢复曝光", "Expose again"), "eye"],
  ["copy", "", bi("复制姿势", "Copy pose"), "copy"],
  ["paste", "", bi("粘贴姿势", "Paste pose"), "copy"],
];

export class CelSheet {
  constructor(timeline) {
    this.tl = timeline;
    this.a = timeline.app;
    this.scene = this.a.scene;
    this.width = timeline.cellWidth || 18;
    this.span = null;
    this.grid = h("canvas", {
      tabindex: 0,
      role: "grid",
      "aria-label": bi(
        "逐帧表：方向键定位，Shift 延伸选区",
        "Exposure sheet: arrows navigate, Shift extends range",
      ),
    });
    this.inner = h("div", { class: "xs-inner" }, [this.grid]);
    this.scroller = h("div", { class: "xs-scroll" }, [this.inner]);
    this.el = h("section", { class: "xs-sheet" }, [this.toolbar(), this.scroller]);
    this.scroller.addEventListener("scroll", () => this.request());
    this.grid.addEventListener("keydown", (e) => this.keyboard(e));
    this.grid.addEventListener("pointerdown", (e) => this.begin(e));
    this.grid.addEventListener("pointermove", (e) => this.move(e));
    this.grid.addEventListener("pointerup", (e) => this.end(e));
    this.grid.addEventListener("lostpointercapture", () => {
      this.drag = null;
    });
    this.grid.addEventListener("pointercancel", () => {
      this.drag = null;
    });
    this.grid.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const { i, el } = this.hit(e);
      if (!el || i < 0) return;
      if (!this.d.selection.includes(el.id)) this.scene.select(el.id);
      this.seek(i, false);
      this.popup(e.clientX, e.clientY);
    });
    this.ro = new ResizeObserver(() => this.update(true));
    this.ro.observe(this.scroller);
  }
  get d() {
    return this.scene.doc;
  }
  get active() {
    return this.tl.sheetOpen;
  }
  destroy() {
    this.ro.disconnect();
    cancelAnimationFrame(this.raf);
  }
  request() {
    if (!this.active || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      if (this.active) this.paint();
    });
  }
  toolbar() {
    this.play = button("play", "", t("tl.play"), () => this.a.togglePlay(), "play", "Space");
    this.counter = h("input", {
      type: "number",
      min: 1,
      step: 1,
      "aria-label": bi("当前帧，从 1 开始", "Frame number, starts at 1"),
      dataset: { cel: "index" },
    });
    this.counter.onchange = () => {
      if (Number.isInteger(this.counter.valueAsNumber)) this.seek(this.counter.valueAsNumber - 1, false);
      this.counter.value = String(frameIndex(this.d) + 1);
    };
    this.counter.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        this.counter.blur();
        this.grid.focus({ preventScroll: true });
      }
    };
    this.total = h("span", { class: "xs-total" });
    this.readout = h("span", { class: "xs-readout", role: "status" });
    this.skin = button("onion", "", t("view.onion"), () => this.tl.onionBtn.click(), "onion", "Alt+O");
    this.trail = button(
      "trail",
      "",
      bi("显示所选图层的运动路径", "Show selected motion path"),
      () => {
        this.scene.mutate("trajectory", (d) => {
          d.motionTrail = !d.motionTrail;
        });
      },
      "path",
    );
    this.ink = h(
      "select",
      { "aria-label": bi("新绘图曝光时长", "Exposure for new drawings"), dataset: { cel: "ink" } },
      [
        [0, bi("普通绘制", "All frames")],
        [1, bi("逐帧 · 一拍一", "Ink · ones")],
        [2, bi("逐帧 · 一拍二", "Ink · twos")],
        [3, bi("逐帧 · 一拍三", "Ink · threes")],
        [4, bi("逐帧 · 一拍四", "Ink · fours")],
      ].map(([value, text]) => h("option", { value, text })),
    );
    this.ink.value = String(this.scene.inkSpan || 0);
    this.ink.onchange = () => {
      this.scene.inkSpan = +this.ink.value;
      if (this.scene.inkSpan && !this.d.onion) this.tl.onionBtn.click();
      this.update();
      this.a.stage.canvas.focus({ preventScroll: true });
      this.a.status(
        this.scene.inkSpan
          ? bi(
              "新绘图只曝光指定帧数，按 . 进入下一帧",
              "New drawings use this hold. Press . for the next frame.",
            )
          : bi("恢复普通绘制", "New drawings span the entire clip"),
      );
    };
    this.frameView = button(
      "framing",
      "",
      bi("切换裁切、90/80% 安全框和画板外视图", "Cycle crop, 90/80% safe guides and pasteboard"),
      () => {
        this.scene.filmView = (this.scene.filmView + 1) % 3;
        this.a.stage.invalidate();
        this.update();
        const text = [
          bi("显示画板外", "Show pasteboard"),
          bi("按画板裁切", "Crop to stage"),
          bi("90% / 80% 安全框", "90% / 80% safe guides"),
        ];
        this.a.status(text[this.scene.filmView]);
      },
      "fit",
    );
    const ops = operations();
    const more = button(
      "more",
      bi("帧", "Frame"),
      bi("插入、移除与粘贴", "Insert, remove and paste"),
      () => {
        const r = more.getBoundingClientRect();
        this.popup(r.left, r.bottom);
      },
      "chevronDown",
    );
    const back = button(
      "close",
      bi("轨道", "Tracks"),
      bi("返回属性时间轴", "Return to property tracks"),
      () => this.toggle(false),
      "layers",
      "Shift+F",
    );
    const bar = h("div", { class: "xs-bar" }, [
      back,
      this.play,
      button("prev", "", t("tl.prevFrame"), () => this.seek(frameIndex(this.d) - 1), "chevronLeft", ","),
      this.counter,
      this.total,
      button("next", "", t("tl.nextFrame"), () => this.seek(frameIndex(this.d) + 1), "chevronRight", "."),
      ...ops
        .slice(0, 3)
        .map(([name, key, title, glyph]) => button(name, key, title, () => this.edit(name), glyph, key)),
      more,
      button(
        "span",
        bi("补间与帧段", "Tween & span"),
        bi("补间、曝光、复制与倒放", "Tween, expose, copy or reverse"),
        () => this.dialog("span"),
        "wand",
        "Shift+W",
      ),
      this.ink,
      this.skin,
      button(
        "skin",
        "",
        bi("洋葱皮设置", "Onion skin settings"),
        () => this.dialog("onion"),
        "sliders",
        "Shift+O",
      ),
      this.trail,
      this.frameView,
      button(
        "symbols",
        bi("元件", "Symbols"),
        bi("图形元件与实例", "Graphic symbols and instances"),
        () => this.dialog("symbols"),
        "box",
        "F8",
      ),
      this.readout,
      button("out", "", bi("缩小帧格", "Smaller cells"), () => this.zoom(-4), "minus"),
      button("in", "", bi("放大帧格", "Larger cells"), () => this.zoom(4), "plus"),
    ]);
    bar.onwheel = (e) => {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        bar.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };
    return bar;
  }
  popup(x, y) {
    menu(
      operations().map(([id, key, label]) => ({
        label,
        action: "frame-" + id,
        shortcut: key,
        onClick: () => this.edit(id),
      })),
      { x, y },
    );
  }
  toggle(value = !this.active) {
    this.a.stop();
    this.a.tools.cancelGesture();
    this.tl.clearSelection();
    this.tl.sheetOpen = value;
    this.scene.filmView = value ? 1 : 0;
    this.a.stage.invalidate();
    this.tl.root.classList.toggle("frame-mode", value);
    if (value) {
      if (!this.a.layout.time || this.a.layout.focused) this.a.layout.workspace("animate");
      if (!this.d.selection.length && this.d.elements.length) this.scene.select(this.d.elements.at(-1).id);
      this.update(true);
      this.grid.focus({ preventScroll: true });
      requestAnimationFrame(() => this.update(true));
    } else {
      this.scene.inkSpan = 0;
      this.ink.value = "0";
      this.span = null;
      this.tl.refresh();
      this.tl.root.focus({ preventScroll: true });
    }
  }
  dialog(name) {
    this.a.stop();
    this.a.tools.cancelGesture();
    const invoke = { span: spanStudio, onion: onionStudio, symbols: symbolStudio }[name];
    return Promise.resolve()
      .then(() => invoke(this))
      .catch((err) => toast(err.message, { kind: "err" }));
  }
  reset() {
    this.scene.inkSpan = 0;
    this.ink.value = "0";
    this.span = null;
    this.tl.poseClip = null;
    this.tl.spanClip = null;
    this.update(true);
  }
  edit(name) {
    this.a.stop();
    this.a.tools.cancelGesture();
    try {
      if (name === "copy") {
        this.tl.poseClip = copyPose(this.scene);
        this.a.status(bi("已复制姿势", "Pose copied"));
        return;
      }
      editFrame(this.scene, name, this.tl.poseClip);
      this.update(true);
      const label = operations().find((o) => o[0] === name)?.[2];
      this.a.status((label || "") + " · " + (frameIndex(this.d) + 1));
    } catch (err) {
      toast(err.message, { kind: "err" });
    }
  }
  zoom(delta) {
    this.tl.cellWidth = this.width = clamp(this.width + delta, 10, 38);
    this.update(true);
  }
  update(follow = false) {
    if (!this.active) return;
    const n = frameCount(this.d.canvas);
    const i = frameIndex(this.d);
    this.nameWidth = Math.max(96, Math.min(190, Math.round(this.scroller.clientWidth * 0.3)));
    this.inner.style.width = this.nameWidth + n * this.width + 1 + "px";
    this.inner.style.height = RULER + this.d.elements.length * ROW + 1 + "px";
    this.counter.max = String(n);
    if (document.activeElement !== this.counter) this.counter.value = String(i + 1);
    this.total.textContent = "/ " + n;
    this.frameView.setAttribute("aria-pressed", String(!!this.scene.filmView));
    this.frameView.innerHTML = icon(this.scene.filmView === 2 ? "grid" : "fit", 15);
    this.skin.setAttribute("aria-pressed", String(this.d.onion));
    this.trail.setAttribute("aria-pressed", String(!!this.d.motionTrail));
    this.ink.classList.toggle("is-ink", !!this.scene.inkSpan);
    this.play.innerHTML = icon(this.a.playing ? "pause" : "play", 15);
    this.grid.setAttribute("aria-rowcount", String(this.d.elements.length));
    this.grid.setAttribute("aria-colcount", String(n));
    this.sync(follow);
  }
  sync(follow = true) {
    if (!this.active) return;
    const i = frameIndex(this.d),
      box = this.scroller;
    if (document.activeElement !== this.counter) this.counter.value = String(i + 1);
    if (this.span && Math.max(...this.span) >= frameCount(this.d.canvas)) this.span = null;
    this.readout.textContent =
      (this.span && this.span[0] !== this.span[1]
        ? 1 + Math.min(...this.span) + " – " + (1 + Math.max(...this.span)) + " · "
        : "") +
      this.d.canvas.fps +
      " fps";
    if (follow && box.clientWidth && !this.drag) {
      const x = i * this.width;
      const room = box.clientWidth - this.nameWidth;
      if (x < box.scrollLeft) box.scrollLeft = Math.max(0, x - 2 * this.width);
      else if (x + this.width > box.scrollLeft + room) box.scrollLeft = x + this.width - room;
    }
    this.request();
  }
  seek(i, extend = false) {
    const anchor = extend ? (this.span?.[0] ?? frameIndex(this.d)) : null;
    const pos = clamp(i, 0, frameCount(this.d.canvas) - 1);
    this.span = extend ? [anchor, pos] : null;
    this.a.stop();
    this.a.setTime(atFrame(this.d.canvas, pos));
    this.sync(true);
  }
  hit(e) {
    const r = this.grid.getBoundingClientRect(),
      x = e.clientX - r.left,
      y = e.clientY - r.top;
    const row = y < RULER ? -1 : Math.floor((y - RULER + this.scroller.scrollTop) / ROW);
    const i =
      x < this.nameWidth
        ? -1
        : Math.min(
            frameCount(this.d.canvas) - 1,
            Math.floor((x - this.nameWidth + this.scroller.scrollLeft) / this.width),
          );
    return { el: row >= 0 ? this.d.elements[this.d.elements.length - row - 1] : null, i, x, y, row };
  }
  begin(e) {
    if (e.button !== 0 || !e.isPrimary) return;
    this.grid.focus({ preventScroll: true });
    const hit = this.hit(e);
    this.drag = { id: e.pointerId, touch: e.pointerType === "touch", ...hit };
    this.grid.setPointerCapture(e.pointerId);
    if (e.pointerType !== "touch") this.pick(hit, e);
  }
  pick(hit, e) {
    const { el, i, x } = hit;
    if (el && i < 0 && x < 48) {
      const field = x < 23 ? "visible" : "locked";
      this.scene.mutate("layer-" + field, () => {
        el[field] = !el[field];
      });
      return;
    }
    if (el && !(e.shiftKey && this.d.selection.includes(el.id)))
      this.scene.select(el.id, { toggle: e.ctrlKey || e.metaKey });
    if (i >= 0) this.seek(i, e.shiftKey);
    this.update();
  }
  move(e) {
    if (!this.drag || this.drag.id !== e.pointerId || this.drag.touch || this.drag.i < 0) return;
    const hit = this.hit(e);
    if (hit.i >= 0 && hit.i !== frameIndex(this.d)) {
      this.span = [this.drag.i, hit.i];
      this.seek(hit.i, true);
    }
  }
  end(e) {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    const hit = this.hit(e);
    if (this.drag.touch && Math.hypot(hit.x - this.drag.x, hit.y - this.drag.y) < 8) this.pick(hit, e);
    this.drag = null;
    this.sync();
  }
  keyboard(e) {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(
        e.key,
      )
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    const rows = this.d.elements;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!rows.length) return;
      const n = rows.length - 1,
        old = rows.findIndex((el) => el.id === this.d.selection[0]);
      const index = clamp(old < 0 ? n : old + (e.key === "ArrowDown" ? -1 : 1), 0, n);
      this.scene.select(rows[index].id, { additive: e.shiftKey });
      const y = (n - index) * ROW,
        box = this.scroller;
      if (y < box.scrollTop) box.scrollTop = y;
      if (y + ROW > box.scrollTop + box.clientHeight - RULER)
        box.scrollTop = y + ROW + RULER - box.clientHeight;
      this.grid.setAttribute("aria-label", rows[index].name + " · " + (frameIndex(this.d) + 1));
      return;
    }
    const i = frameIndex(this.d);
    const step = {
      Home: 0,
      End: frameCount(this.d.canvas) - 1,
      ArrowLeft: i - 1,
      ArrowRight: i + 1,
      PageUp: i - this.d.canvas.fps,
      PageDown: i + this.d.canvas.fps,
    };
    this.seek(step[e.key], e.shiftKey);
  }

  paint() {
    const box = this.scroller,
      w = box.clientWidth,
      h = box.clientHeight;
    if (!w || !h) return;
    const c = this.grid,
      dpr = Math.min(3, window.devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = w + "px";
      c.style.height = h + "px";
    }
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(this.el);
    const col = (token) => css.getPropertyValue("--" + token).trim();
    const fg = col("text"),
      mute = col("text-dim"),
      surface = col("surface-1"),
      alt = col("surface-2"),
      line = col("line-strong"),
      accent = col("brand");
    const light = document.documentElement.dataset.theme === "light";
    const aqua = light ? "#096c8d" : "#74d8fb",
      gold = light ? "#a04019" : "#ffad75";
    const rect = (x, y, width, height, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, width, height);
    };
    const dot = (x, y, r, color, hollow = false) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.lineWidth = 1.45;
      if (hollow) ctx.stroke();
      else ctx.fill();
    };
    const text = (value, x, y, color = fg, align = "left", max = 240) => {
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(value, x, y, max);
    };
    ctx.textBaseline = "middle";
    ctx.font = "12px 'HarmonyOS Sans SC',system-ui";
    const doc = this.d,
      layers = doc.elements,
      n = frameCount(doc.canvas),
      i = frameIndex(doc),
      dx = this.width,
      offset = this.nameWidth,
      sx = box.scrollLeft,
      sy = box.scrollTop;
    const f0 = Math.max(0, Math.floor(sx / dx)),
      f1 = Math.min(n, Math.ceil((sx + w - offset) / dx) + 1);
    const y0 = Math.floor(sy / ROW),
      y1 = Math.min(layers.length, Math.ceil((sy + h - RULER) / ROW) + 1);
    const current = offset + i * dx - sx;
    const selected = new Set(doc.selection);
    const range = this.span && [Math.min(...this.span), Math.max(...this.span)];
    rect(0, 0, w, h, surface);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, RULER, w, h - RULER);
    ctx.clip();
    for (let j = y0; j < y1; j++) {
      const layer = layers[layers.length - 1 - j],
        y = RULER + j * ROW - sy,
        mid = y + ROW / 2,
        active = selected.has(layer.id);
      const marks = new Map();
      let first = Infinity,
        last = -1;
      for (const track of Object.values(layer.keys)) {
        if (!track.length) continue;
        first = Math.min(first, track[0].t);
        last = Math.max(last, track.at(-1).t);
        let lo = 0,
          hi = track.length;
        while (lo < hi) {
          const m = (lo + hi) >>> 1;
          if (track[m].t * doc.canvas.fps < f0 - 0.5) lo = m + 1;
          else hi = m;
        }
        for (let k = lo; k < track.length; k++) {
          const f = Math.round(track[k].t * doc.canvas.fps);
          if (f >= f1) break;
          marks.set(f, "key");
        }
      }
      const events = layer.cels || [];
      let low = 0,
        high = events.length;
      while (low < high) {
        const m = (low + high) >>> 1;
        if (events[m].t * doc.canvas.fps < f0 - 0.5) low = m + 1;
        else high = m;
      }
      for (let k = low; k < events.length; k++) {
        const f = Math.round(events[k].t * doc.canvas.fps);
        if (f >= f1) break;
        marks.set(f, events[k].blank ? "blank" : "pose");
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(offset, y, w - offset, ROW);
      ctx.clip();
      const foreground = active || layer.symbolId ? accent : aqua;
      if (active) rect(offset, y, w, ROW, col("brand-soft"));
      for (let f = f0; f < f1; f++) {
        const x = offset + f * dx - sx,
          when = f / doc.canvas.fps;
        const isOn = exposed(layer, when) && layer.visible;
        if (isOn) {
          const anim = when >= first - 1e-6 && when < last;
          rect(
            x + 0.5,
            y + 4,
            dx - 0.5,
            ROW - 8,
            anim ? (light ? "#c6e8f2" : "#213846") : light ? "#dfe5e8" : "#272c34",
          );
          if (anim) rect(x, y + ROW - 5, dx, 1, aqua);
        }
        if (f % 5 === 0) rect(x, y, 1, ROW, line);
        if (range && active && f >= range[0] && f <= range[1])
          rect(x, y + 1, dx, ROW - 2, col("brand-line"));
        const mark = marks.get(f);
        if (mark === "blank" || mark === "pose" || (!mark && !f))
          dot(x + dx * 0.5, mid, 3.4, isOn ? foreground : mute, !isOn);
        else if (mark === "key") {
          ctx.save();
          ctx.translate(x + dx / 2, mid);
          ctx.rotate(Math.PI / 4);
          rect(-3, -3, 6, 6, gold);
          ctx.restore();
        }
      }
      ctx.restore();
      rect(0, y, offset, ROW, active ? col("surface-4") : alt);
      dot(11, mid, 4, layer.visible ? accent : mute, !layer.visible);
      rect(29, mid - 4, 8, 8, layer.locked ? gold : line);
      const name = (layer.symbolId ? "◇ " : "") + (layer.name || t("type." + layer.type));
      let cut = name.slice(0, 45);
      while (cut.length > 1 && ctx.measureText(cut).width > offset - 58) cut = cut.slice(0, -1);
      text(cut === name ? name : cut + "…", 46, mid, active ? fg : mute, "left", offset - 50);
      rect(0, y + ROW - 1, w, 1, col("line"));
      if (active) rect(0, y, 2, ROW, accent);
    }
    ctx.restore();
    if (!layers.length)
      text(
        bi("在画板上绘制第一帧，或按 Shift+S 插入图形", "Draw a frame or press Shift+S to insert artwork"),
        12,
        RULER + 17,
        mute,
        "left",
        w - 24,
      );
    rect(0, 0, w, RULER, alt);
    ctx.save();
    ctx.beginPath();
    ctx.rect(offset, 0, w - offset, h);
    ctx.clip();
    if (this.d.onion) {
      const o = this.d.skin || { before: 2, after: 2, step: 1 };
      for (const [side, count, color] of [
        [-1, o.before, o.past || "#51beff"],
        [1, o.after, o.future || "#ff8369"],
      ]) {
        for (let j = 1; j <= count; j++) {
          const index = i + j * side * o.step;
          if (index >= 0 && index < n) rect(offset + index * dx - sx, 0, dx - 1, 3, color);
        }
      }
    }
    ctx.font = "11px ui-monospace,monospace";
    for (let f = f0; f < f1; f++) {
      const x = offset + f * dx - sx;
      if (f === 0 || (f + 1) % 5 === 0)
        text(String(f + 1), x + dx * 0.5, 12, mute, "center", Math.max(dx * 3, 26));
      rect(x, RULER - 4, 1, 4, line);
    }
    for (const cue of doc.markers || []) {
      const x = offset + Math.round(cue.at * doc.canvas.fps) * dx - sx;
      rect(x, 4, 2, RULER - 4, gold);
    }
    rect(current, 0, dx, RULER, accent);
    rect(current + dx / 2, RULER, 1.4, h, accent);
    text(String(i + 1), current + dx / 2, 12, col("brand-ink"), "center", dx - 1);
    ctx.restore();
    ctx.font = "bold 11px 'HarmonyOS Sans SC',system-ui";
    text(bi("曝光表", "EXPOSURE") + "  /  " + layers.length, 9, 12, mute, "left", offset - 16);
    rect(offset - 1, 0, 1, h, line);
  }
}
