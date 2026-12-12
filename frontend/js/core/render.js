import { onStage, SKIN_DEFAULTS } from "./exposure.js";
import {fillGradient, gradientTexture} from "./gradient.js";
/**
 * Canvas renderer for the stage.
 *
 * Draws, in order: the artboard (checkerboard + background), the scene at the
 * current time, onion-skin ghosts, then the selection overlay. The overlay is
 * display-only and never ends up in an export — exports go through svg-export.
 */

import { toPath2D, localBounds, toScene, familyCss, arrowHeadSize } from "./elements.js";
import { sampleTrack, isAnimated } from "./anim.js";
import { clamp } from "./util.js";

/** Handle ids in a stable order, matching the CSS cursors in stage.js. */
export const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const SELECTION_COLOR = "#cbff4d";
const SELECTION_ALT = "#ff5f6d";

export class StageRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = 1;
    this.width = 0;
    this.height = 0;
    this._pattern = null;
    this._patternKey = "";
  }

  /** Size the backing store to the CSS box; returns true when it changed. */
  resize(cssWidth, cssHeight, dpr) {
    // Logical viewport size is independent of integer backing-store pixels.
    this.width = cssWidth;
    this.height = cssHeight;
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h || this.dpr !== dpr) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.dpr = dpr;
      return true;
    }
    return false;
  }

  /**
   * @param {object} opts
   *  scene      — the Scene document
   *  time       — seconds
   *  view       — { zoom, panX, panY }
   *  theme      — { artboardShadow, checkerA, checkerB, grid, accent }
   *  selection  — array of element ids
   *  hoverId    — id under the cursor
   *  marquee    — {x,y,w,h} in scene space, or null
   *  editable   — false while playing back (hide handles)
   */
  draw(opts) {
    const ctx = this.ctx;
    const { scene, view } = opts;
    const doc = scene.doc || scene;
    const zoom = view.zoom;
    const dpr = this.dpr;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // world transform: 1 scene unit = zoom * dpr device px
    const s = zoom * dpr;
    ctx.setTransform(s, 0, 0, s, view.panX * dpr, view.panY * dpr);

    ctx.lineWidth=1/zoom;
    ctx.strokeStyle="rgba(135,148,166,.5)";
    ctx.strokeRect(-.5/zoom,-.5/zoom,doc.canvas.width+1/zoom,doc.canvas.height+1/zoom);
    this._drawArtboard(ctx, doc.canvas, opts.theme);
    if (doc.showGrid) this._drawGrid(ctx, doc.canvas, doc.grid, zoom);

    const time = opts.time;
    // Sheet-only preview flags live on Scene, never in the project. Crop
    // artwork and ghosts, not the handles required to move things back.
    const clip = opts.playing || scene.filmView > 0;
    if (clip) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0,0,doc.canvas.width,doc.canvas.height);
      ctx.clip();
    }
    if (doc.onion && !opts.playing) this._ghosts(ctx,doc,time,zoom);

    this._drawElements(ctx, doc.elements, time, 1);
    // Draft geometry (a shape being drawn, a path being laid out) — display
    // only, never part of the document.
    if (opts.extra && opts.extra.length) {
      this._drawElements(ctx, opts.extra, time, 1);
    }

    if(clip) ctx.restore();
    if(!opts.playing && scene.filmView===2) {
      const {width:w,height:h} = doc.canvas;
      ctx.save();
      ctx.lineWidth=1/zoom;
      ctx.strokeStyle="rgba(255,255,255,.8)";
      ctx.setLineDash([4/zoom,4/zoom]);
      for (const margin of [.05,.1]) ctx.strokeRect(w*margin,h*margin,w*(1-2*margin),h*(1-2*margin));
      ctx.restore();
    }

    const ids=opts.selection||[];
    const set=ids.length>1?new Set(ids):null;
    const selected=!ids.length?[]:doc.elements.filter(e=>onStage(e,time)&&!e.locked&&(set?set.has(e.id):e.id===ids[0]));

    if (doc.motionTrail&&!opts.playing&&opts.editable!==false)this._motionPath(ctx,doc,zoom);
    if (opts.editable !== false && selected.length) {
      this._drawSelection(ctx, selected, time, zoom, selected.length === 1);
    }
    if (opts.hoverId && !selected.some((e) => e.id === opts.hoverId)) {
      const hovered = doc.elements.find((e) => e.id === opts.hoverId);
      if (hovered&&onStage(hovered,time)) this._drawHover(ctx, hovered, time, zoom);
    }
    if (opts.marquee) {
      ctx.save();
      ctx.strokeStyle = SELECTION_COLOR;
      ctx.lineWidth = 1 / zoom;
      ctx.setLineDash([4 / zoom, 3 / zoom]);
      ctx.strokeRect(opts.marquee.x, opts.marquee.y, opts.marquee.w, opts.marquee.h);
      ctx.fillStyle = "rgba(203,255,77,0.10)";
      ctx.fillRect(opts.marquee.x, opts.marquee.y, opts.marquee.w, opts.marquee.h);
      ctx.restore();
    }

    if (opts.cursor) this._drawBrushCursor(ctx, opts.cursor, zoom);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Brush footprint ring: a dark outline under a light one so it reads on any
   *  artwork, with a dot marking the exact point. */
  _drawBrushCursor(ctx, cursor, zoom) {
    const r = Math.max(cursor.r, 0.6);
    ctx.save();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cursor.x, cursor.y, r, 0, Math.PI * 2);
    ctx.lineWidth = 2 / zoom;
    ctx.strokeStyle = "rgba(10,11,13,0.55)";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cursor.x, cursor.y, r, 0, Math.PI * 2);
    ctx.lineWidth = 1 / zoom;
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.stroke();
    if (r * zoom > 5) {
      ctx.beginPath();
      ctx.arc(cursor.x, cursor.y, 1 / zoom, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      ctx.fill();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------ artboard */

  _drawArtboard(ctx, canvas, theme) {
    const w = canvas.width;
    const h = canvas.height;
    ctx.save();
    // Checkerboard as a cached pattern in device space.
    const key = `${canvas.background || "none"}|${this.dpr}`;
    if (this._patternKey !== key || !this._pattern) {
      this._pattern = makeCheckerPattern(ctx, this.dpr, theme);
      this._patternKey = key;
    }
    ctx.fillStyle = this._pattern || "#ffffff";
    ctx.fillRect(0, 0, w, h);
    if (canvas.background) {
      ctx.fillStyle = canvas.background;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }

  _drawGrid(ctx, canvas, step, zoom) {
    let s = Math.max(2, step || 20);
    while(s*zoom<5 && s<65536)s*=2;
    ctx.save();
    ctx.lineWidth = 1 / zoom;
    ctx.strokeStyle = "rgba(120,130,150,0.14)";
    ctx.beginPath();
    for (let x = 0; x <= canvas.width + 0.01; x += s) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
    }
    for (let y = 0; y <= canvas.height + 0.01; y += s) {
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  /* ------------------------------------------------------------ elements */

  /** Onion references are diagnostic strokes, never cached in export art. */
  _ghosts(ctx,doc,time,zoom) {
    const opt=doc.skin||SKIN_DEFAULTS;
    const ids=opt.selection ? new Set(doc.selection):null;
    const candidates=doc.elements.filter(el=>el.visible&&!el.locked&&(!ids||ids.has(el.id))&&
      (el.cels?.length||isAnimated(el.keys)));
    const radius=Math.max(opt.before,opt.after);
    for(let i=radius;i>=1;i--)for(const dir of [-1,1]){
      const n=dir<0?opt.before:opt.after;
      if(i>n)continue;
      const t=time+dir*i*opt.step/doc.canvas.fps;
      if(t < -1e-7 || t>=doc.canvas.duration-1e-7)continue;
      const tint=dir<0?opt.past:opt.future;
      const alpha=opt.alpha*(1-(i-1)/(n+0.25));
      for(const el of candidates){
        if(!onStage(el,t))continue;
        const r=this.resolve(el,t);
        if(opt.mode==="original"){this._paint(ctx,r,alpha);continue;}
        const view=Object.create(r);
        view.fill=opt.mode==="outline"||(!r.fill&&!r.gradient)?null:tint;
        view.stroke=(opt.mode==="outline"||r.stroke||r.strokeGradient)?tint:null;
        if(opt.mode==="outline"){
          view.strokeWidth=1.25/(zoom*Math.max(.01,Math.abs(r.scaleX),Math.abs(r.scaleY)));
          view.dash=0;view.dashArray=null;
        }
        view.gradient=null;view.strokeGradient=null;
        this._paint(ctx,view,alpha);
      }
    }
  }

  _motionPath(ctx,doc,zoom) {
    const target=doc.elements.find(e=>e.id===doc.selection[0]);
    if(!target?.visible||(!target.keys.x?.length&&!target.keys.y?.length))return;
    const [start,end]=doc.range||[0,doc.canvas.duration];
    const count=Math.max(2,Math.min(360,Math.ceil((end-start)*doc.canvas.fps)));
    const read=t=>[sampleTrack(target.keys.x,t,target.x),sampleTrack(target.keys.y,t,target.y)];
    ctx.save();ctx.lineWidth=1.5/zoom;ctx.strokeStyle="#62c6ff";ctx.beginPath();
    let open=false;
    const samples=[];
    for(let i=0;i<=count;i++){
      const t=start+(end-start)*i/count;
      if(!onStage(target,t)){open=false;continue;}
      const [x,y]=read(t);
      if(open)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      if(i%Math.max(1,Math.ceil(count/36))===0)samples.push([x,y]);
      open=true;
    }
    ctx.stroke();ctx.fillStyle="#78d7ff";
    for(const [x,y] of samples)ctx.fillRect(x-1.5/zoom,y-1.5/zoom,3/zoom,3/zoom);
    const keys=new Set();
    for(const track of [target.keys.x||[],target.keys.y||[]])for(const k of track){
      if(keys.size>=512)break;
      if(k.t>=start&&k.t<=end&&onStage(target,k.t))keys.add(k.t);
    }
    ctx.fillStyle="#f9bc53";ctx.strokeStyle="#191d24";ctx.lineWidth=1/zoom;
    for(const t of keys){
      ctx.beginPath();ctx.arc(...read(t),3.1/zoom,0,2*Math.PI);ctx.fill();ctx.stroke();
    }
    ctx.restore();
  }

  _drawElements(ctx, elements, time, alphaMul) {
    ctx.save();
    for (const el of elements) {
      if (!onStage(el,time)) continue;
      const r=this.resolve(el,time);
      // A high count of solid, axis-aligned rectangles is common in imported
      // pixel art. Batch these in the current world transform, without changing
      // document order, alpha composition or the treatment of flipped axes.
      if (r.type==="rect" && !r.rotation && !r.skew && !r.rx && r.fill && !r.gradient &&
          !((r.stroke || r.strokeGradient) && r.strokeWidth>0)) {
        const w=r.w*(r.scaleX??1),h=r.h*(r.scaleY??1);
        ctx.globalAlpha=clamp((r.opacity??1)*alphaMul,0,1)*(r.fillOpacity??1);
        ctx.fillStyle=r.fill;
        ctx.fillRect(r.x-w/2,r.y-h/2,w,h);
      } else this._paint(ctx, r, alphaMul);
    }
    ctx.restore();
  }

  /** Resolve animated properties for one element at time t. */
  resolve(el, t) {
    const keys = el.keys;
    if (!keys) return el;
    let animated = false;
    for (const p in keys) {
      if (keys[p] && keys[p].length) {
        animated = true;
        break;
      }
    }
    if (!animated) return el;
    const out = Object.create(el);
    out.x = sampleTrack(keys.x, t, el.x);
    out.y = sampleTrack(keys.y, t, el.y);
    out.rotation = sampleTrack(keys.rotation, t, el.rotation);
    out.scaleX = sampleTrack(keys.scaleX, t, el.scaleX);
    out.scaleY = sampleTrack(keys.scaleY, t, el.scaleY);
    out.opacity = sampleTrack(keys.opacity, t, el.opacity);
    out.dashOffset = sampleTrack(keys.dashOffset, t, el.dashOffset || 0);
    out.strokeWidth = sampleTrack(keys.strokeWidth, t, el.strokeWidth);
    return out;
  }

  _paint(ctx, r, alphaMul) {
    const alpha = clamp((r.opacity ?? 1) * alphaMul, 0, 1);
    if (alpha <= 0) return;
    if (alpha<1 && (r.fill||r.gradient) && (r.stroke||r.strokeGradient) && r.strokeWidth>0) {
      this._isolated(ctx,r,alpha);
      return;
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(r.x, r.y);
    if (r.rotation) ctx.rotate((r.rotation * Math.PI) / 180);
    ctx.scale(r.scaleX ?? 1, r.scaleY ?? 1);
    if(r.skew) ctx.transform(1,0,r.skew,1,0,0);

    if (r.type === "text") {
      this._paintText(ctx, r);
    } else {
      const path = toPath2D(r);
      if (path) {
        if (r.fill || r.gradient) {
          ctx.globalAlpha=alpha*(r.fillOpacity ?? 1);
          if (r.gradient) fillGradient(ctx,r.gradient,localBounds(r),path,r.fillRule || "nonzero");
          else {
            ctx.fillStyle = r.fill;
            ctx.fill(path,r.fillRule || "nonzero");
          }
        }
        if ((r.stroke || r.strokeGradient) && r.strokeWidth > 0) {
          ctx.globalAlpha=alpha*(r.strokeOpacity ?? 1);
          setupStroke(ctx, r);
          ctx.stroke(path);
        }
      }
    }
    ctx.restore();
  }

  /** SVG object opacity applies after fill and stroke have overlapped. A
   * reusable tile keeps auxiliary memory bounded even on a 20k artboard. */
  _isolated(ctx,r,alpha){
    const m=ctx.getTransform();
    const canvas=this._layer||=(document.createElement("canvas"));
    const pts=worldCorners(r).map(([x,y])=>m.transformPoint({x,y}));
    const padding=3+2.1*r.strokeWidth*Math.hypot(m.a,m.b,m.c,m.d)*
      Math.max(Math.abs(r.scaleX),Math.abs(r.scaleY))*(1+Math.abs(r.skew||0));
    const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);
    const x0=Math.max(0,Math.floor(Math.min(...xs)-padding)), x1=Math.min(ctx.canvas.width,Math.ceil(Math.max(...xs)+padding));
    const y0=Math.max(0,Math.floor(Math.min(...ys)-padding)), y1=Math.min(ctx.canvas.height,Math.ceil(Math.max(...ys)+padding));
    if(x1<=x0||y1<=y0)return;
    const width=Math.min(1024,x1-x0),height=Math.min(1024,y1-y0);
    if(canvas.width<width)canvas.width=Math.ceil(width/64)*64;
    if(canvas.height<height)canvas.height=Math.ceil(height/64)*64;
    const sub=canvas.getContext("2d"),opaque=Object.create(r);
    opaque.opacity=1;
    ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=alpha;
    for(let y=y0;y<y1;y+=height)for(let x=x0;x<x1;x+=width){
      const w=Math.min(width,x1-x),h=Math.min(height,y1-y);
      sub.resetTransform();sub.clearRect(0,0,w,h);
      sub.setTransform(m.a,m.b,m.c,m.d,m.e-x,m.f-y);this._paint(sub,opaque,1);
      ctx.drawImage(canvas,0,0,w,h,x,y,w,h);
    }
    ctx.restore();
  }

  _paintText(ctx, el) {
    if (!el.text) return;
    const lines = String(el.text).split("\n");
    const lh = el.fontSize * 1.2;
    ctx.font = `${el.fontWeight || 600} ${el.fontSize}px ${familyCss(el.fontFamily)}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = el.align === "left" ? "left" : el.align === "right" ? "right" : "center";
    const anchorX = el.align === "left" ? -el.w / 2 : el.align === "right" ? el.w / 2 : 0;
    const y0 = -((lines.length - 1) * lh) / 2;
    const alpha=ctx.globalAlpha;
    if ((el.stroke || el.strokeGradient) && el.strokeWidth > 0) {
      ctx.globalAlpha=alpha*(el.strokeOpacity ?? 1);
      setupStroke(ctx, el);
      lines.forEach((line, i) => ctx.strokeText(line, anchorX, y0 + i * lh));
    }
    if (el.fill || el.gradient) {
      ctx.globalAlpha=alpha*(el.fillOpacity ?? 1);
      ctx.fillStyle = el.gradient ? gradientTexture(ctx,el.gradient,localBounds(el)) : el.fill;
      lines.forEach((line, i) => ctx.fillText(line, anchorX, y0 + i * lh));
    }
  }

  /* ------------------------------------------------------------ overlay */

  _drawHover(ctx, el, time, zoom) {
    const r = isAnimated(el.keys) ? this.resolve(el, time) : el;
    const pts = worldCorners(r);
    ctx.save();
    ctx.strokeStyle = "rgba(203,255,77,0.55)";
    ctx.lineWidth = 1 / zoom;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  _drawSelection(ctx, elements, time, zoom, single) {
    const px = 1 / zoom;
    ctx.save();
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([]);

    if (single) {
      const el = elements[0];
      const r = isAnimated(el.keys) ? this.resolve(el, time) : el;
      const pts = worldCorners(r);
      ctx.strokeStyle = SELECTION_COLOR;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.stroke();

      // rotation handle above the top edge
      const topMid = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
      const [ux, uy] = upVector(r.rotation || 0).map(v => v * (r.scaleY < 0 ? -1 : 1));
      const rot = [topMid[0] + ux * 30 * px, topMid[1] + uy * 30 * px];
      ctx.beginPath();
      ctx.moveTo(topMid[0], topMid[1]);
      ctx.lineTo(rot[0], rot[1]);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rot[0], rot[1], 5 * px, 0, Math.PI * 2);
      ctx.fillStyle = SELECTION_COLOR;
      ctx.fill();
      ctx.strokeStyle = "rgba(10,11,13,0.85)";
      ctx.lineWidth = 1.2 * px;
      ctx.stroke();

      // eight resize handles, rotated with the element
      for (const id of HANDLES) {
        const p = handlePoint(r, id, pts);
        drawSquare(ctx, p[0], p[1], 8 * px);
      }
    } else {
      ctx.strokeStyle = SELECTION_ALT;
      for (const el of elements) {
        const r = isAnimated(el.keys) ? this.resolve(el, time) : el;
        const pts = worldCorners(r);
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/* ---------------------------------------------------------------- helpers */

function setupStroke(ctx, el) {
  ctx.miterLimit=4;
  ctx.strokeStyle = el.strokeGradient ? gradientTexture(ctx,el.strokeGradient,localBounds(el),el.strokeWidth+1) : el.stroke;
  ctx.lineWidth = el.strokeWidth;
  ctx.lineJoin = el.strokeJoin || "round";
  ctx.lineCap = el.strokeCap || "round";
  ctx.lineDashOffset = el.dashOffset || 0;
  if (el.dashArray?.length) ctx.setLineDash(el.dashArray);
  else if (el.dash > 0) {
    const d = el.strokeWidth * el.dash;
    ctx.setLineDash([d, d]);
  } else {
    ctx.setLineDash([]);
  }
}

function makeCheckerPattern(ctx, dpr, theme) {
  const size = Math.round(8 * dpr);
  const tile = document.createElement("canvas");
  tile.width = size * 2;
  tile.height = size * 2;
  const tctx = tile.getContext("2d");
  const a = (theme && theme.checkerA) || "#ffffff";
  const b = (theme && theme.checkerB) || "#e8eaee";
  tctx.fillStyle = a;
  tctx.fillRect(0, 0, size * 2, size * 2);
  tctx.fillStyle = b;
  tctx.fillRect(0, 0, size, size);
  tctx.fillRect(size, size, size, size);
  return ctx.createPattern(tile, "repeat");
}

/** Re-checker the pattern when the theme flips. */
export function invalidatePatterns(renderer) {
  renderer._pattern = null;
  renderer._patternKey = "";
}

export function upVector(deg) {
  const r = ((deg || 0) * Math.PI) / 180;
  return [Math.sin(r), -Math.cos(r)];
}

function drawSquare(ctx, x, y, size) {
  const h = size / 2;
  ctx.beginPath();
  ctx.rect(x - h, y - h, size, size);
  ctx.fillStyle = "#0a0b0d";
  ctx.fill();
  ctx.strokeStyle = SELECTION_COLOR;
  ctx.lineWidth = size * 0.1875;
  ctx.stroke();
}

/** The four corners of an element's local bounds, in world space. */
export function worldCorners(el) {
  const b = localBounds(el);
  return [
    toScene(el, b.x, b.y),
    toScene(el, b.x + b.w, b.y),
    toScene(el, b.x + b.w, b.y + b.h),
    toScene(el, b.x, b.y + b.h),
  ].map(([x, y]) => [x, y]);
}

/**
 * World position of a named resize handle. Mid-edge handles slide to the
 * midpoint of the corresponding edge so they stay correct under rotation.
 */
export function handlePoint(el, id, corners) {
  const [nw, ne, se, sw] = corners || worldCorners(el);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  switch (id) {
    case "nw": return nw;
    case "ne": return ne;
    case "se": return se;
    case "sw": return sw;
    case "n": return mid(nw, ne);
    case "e": return mid(ne, se);
    case "s": return mid(se, sw);
    case "w": return mid(sw, nw);
    default: return mid(nw, se);
  }
}

export { SELECTION_COLOR, SELECTION_ALT, arrowHeadSize };
