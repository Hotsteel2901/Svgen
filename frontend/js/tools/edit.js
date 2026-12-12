/**
 * Direct manipulation in screen pixels, always converted through the exact
 * transform at the playhead. Editor state is intentionally not serialized:
 * a restore can replace every object, so we keep ids and indices only.
 */
import { localBounds, toLocal, toScene, geometryChanged } from "../core/elements.js";
import { adjustGradient, handles } from "../core/gradient.js";
import { moveHandle, moveNode, pointOnSegment, splitSegment } from "../core/curves.js";

export class DirectEditor {
  constructor(tools) {
    this.tools = tools;
    this.reset();
  }

  reset() {
    Object.assign(this, { id: null, mode: null, channel: "gradient", index: 0, contour: 0, stop: 0 });
  }

  select(el, mode, extra = {}) {
    if (!el || el.locked || !el.visible) return;
    const app = this.tools.app;
    app.stop();
    if (this.tools.tool !== "select") app.setTool("select");
    if (this.id !== el.id) this.reset();
    Object.assign(this, { id: el.id, mode }, extra);
    this.refresh();
  }

  refresh() {
    this.tools.app.emit("edit-mode");
    this.tools.app.requestRender();
  }

  active() {
    const scene = this.tools.scene;
    if (!this.id) return null;
    const el = scene.selection.length === 1 && scene.selection[0] === this.id && scene.element(this.id);
    if (!el || !el.visible || el.locked || this.tools.tool !== "select") {
      this.reset();
      return null;
    }
    if (this.mode === "nodes" && el.contours?.length) {
      this.contour = Math.min(this.contour, el.contours.length - 1);
      this.index = Math.min(this.index, el.contours[this.contour].nodes.length - 1);
      return el;
    }
    if (this.mode === "gradient" && el[this.channel]) {
      this.stop = Math.min(this.stop, el[this.channel].stops.length - 1);
      return el;
    }
    this.mode = null;
    return null;
  }

  points(el) {
    const { stage, scene } = this.tools;
    const r = stage.renderer.resolve(el, scene.doc.time);
    const world = (xy) => toScene(r, ...xy);
    if (this.mode === "gradient")
      return handles(el[this.channel], localBounds(el)).map((p, i) => ({ p: world(p), i, kind: "paint" }));

    const knots = [],
      handlesList = [],
      mids = [];
    el.contours.forEach((c, ci) => {
      c.nodes.forEach((node, i) => {
        const p = world([node.x, node.y]);
        const selected = ci === this.contour && i === this.index;
        knots.push({ p, i, ci, kind: "node", selected });
        if (selected)
          for (const kind of ["in", "out"]) {
            if (node[kind]) handlesList.push({ p: world(node[kind]), from: p, kind, i, ci });
          }
        if (ci === this.contour) {
          const mid = pointOnSegment(c, i, 0.5);
          if (mid) {
            const q = world(mid);
            if (Math.hypot(q[0] - p[0], q[1] - p[1]) * stage.view.zoom > 19)
              mids.push({ p: q, i, ci, kind: "split" });
          }
        }
      });
    });
    return [...mids, ...knots, ...handlesList];
  }

  hit(p) {
    const el = this.active();
    if (!el || !p) return;
    let best,
      dist = (p.touch ? 18 : 9) / this.tools.stage.view.zoom;
    for (const item of this.points(el)) {
      const d = Math.hypot(item.p[0] - p.sceneX, item.p[1] - p.sceneY);
      if (d < dist) {
        best = item;
        dist = d;
      }
    }
    return best;
  }

  down(p) {
    const item = this.hit(p);
    if (!item) return false;
    const { scene, stage } = this.tools;
    const el = scene.element(this.id);
    let { kind, i, ci } = item;
    const r = stage.renderer.resolve(el, scene.doc.time);
    if (!r.scaleX || !r.scaleY) return false;
    const start = toLocal(r, p.sceneX, p.sceneY);
    const anchor = toLocal(r, ...item.p);
    const prev = { index: this.index, contour: this.contour };
    scene.live();
    if (kind === "split") {
      scene.live(() => {
        splitSegment(el.contours[ci], i);
        geometryChanged(el);
        el._rev = (el._rev | 0) + 1;
      });
      kind = "node";
      i++;
    }
    if (kind !== "paint") Object.assign(this, { index: i, contour: ci });
    this.tools.gesture = {
      kind: "editor",
      label: kind === "paint" ? "gradient" : "nodes",
      slot: kind,
      el,
      r,
      start,
      anchor,
      i,
      ci,
      prev,
    };
    this.refresh();
    return true;
  }

  move(g, p) {
    const { el, r, i, ci, slot } = g;
    const xy = toLocal(r, p.sceneX, p.sceneY).map((v, k) => v - g.start[k] + g.anchor[k]);
    if (!xy.every((v) => Number.isFinite(v) && Math.abs(v) < 1e7)) return;
    this.tools.scene.live(() => {
      if (slot === "paint") adjustGradient(el[this.channel], localBounds(el), i, xy);
      else {
        const node = el.contours[ci].nodes[i];
        if (slot === "node") moveNode(node, ...xy);
        else moveHandle(node, slot, xy);
        geometryChanged(el);
      }
      el._rev = (el._rev | 0) + 1;
    });
  }

  draw(ctx, dpr) {
    const el = this.active();
    if (!el) return;
    const { zoom, panX, panY } = this.tools.stage.view;
    const pos = ([x, y]) => [x * zoom + panX, y * zoom + panY];
    const line = (a, b) => {
      ctx.beginPath();
      ctx.moveTo(...pos(a));
      ctx.lineTo(...pos(b));
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#101828b0";
      ctx.stroke();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = "#cdebff";
      ctx.stroke();
    };
    const items = this.points(el);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.mode === "gradient") line(items[0].p, items[1].p);
    for (const item of items) if (item.from) line(item.from, item.p);
    for (const { kind, i, p, selected } of items) {
      const [x, y] = pos(p);
      const radius = kind === "paint" ? 7 : kind === "split" ? 3.5 : selected ? 5.5 : 4;
      ctx.beginPath();
      if (kind === "node") ctx.rect(x - radius, y - radius, radius * 2, radius * 2);
      else ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle =
        kind === "paint"
          ? (i ? el[this.channel].stops.at(-1) : el[this.channel].stops[0]).color
          : selected
            ? "#cbff4d"
            : kind === "split"
              ? "#192332"
              : "#f5f7ff";
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "#121823";
      ctx.stroke();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = selected ? "#cbff4d" : kind === "paint" ? "#ffffff" : "#59c8ff";
      ctx.stroke();
      if (kind === "split") {
        ctx.fillStyle = "#cbff4d";
        ctx.fillRect(x - 2, y - 0.5, 4, 1);
        ctx.fillRect(x - 0.5, y - 2, 1, 4);
      }
    }
    ctx.restore();
  }
}
