import {skinOptions} from "./exposure.js";
import { recipe } from "./figures.js";
/** Local, versioned projects. No network or file-system permission needed. */
import { normalizeDocument, blankDocument, SCENE_FORMAT, SCENE_VERSION } from "./scene.js";
import { ELEMENT_TYPES, ANIMATABLE } from "./elements.js";
import { uid } from "./util.js";

export const LEGACY_KEY = "svgen.scene.v2";
const PREFIX = "svgen.draft.v3:";
const CURRENT = "svgen.current.v3";
const PREVIOUS = "svgen.previous.v3:";
const TYPES = new Set([...ELEMENT_TYPES, "rounded", "poly", "pen"]);
const MAX_BYTES = 32 * 1024 * 1024;
const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const fail = (detail) => {
  throw new Error("Invalid project / 工程数据无效：" + detail);
};

export function parseProject(input) {
  if (
    typeof input === "string" &&
    (input.length > MAX_BYTES ||
      (input.length > MAX_BYTES / 3 && new TextEncoder().encode(input).length > MAX_BYTES))
  )
    fail("> 32 MiB");
  const payload = typeof input === "string" ? JSON.parse(input) : input;
  const raw = payload?.scene ?? payload;
  for (const item of [payload, raw]) {
    if (!isRecord(item) || (item.format && item.format !== SCENE_FORMAT)) fail("format");
    if (
      item.version != null &&
      (!Number.isInteger(+item.version) || item.version < 1 || item.version > SCENE_VERSION)
    ) {
      fail("version " + item.version + " · supported / 支持 1–" + SCENE_VERSION);
    }
  }
  const elements = raw.elements ?? raw.layers;
  if (!Array.isArray(elements) || elements.length > 20000) fail("0–20000 layers / 图层");
  if (raw.canvas !== undefined && !isRecord(raw.canvas)) fail("canvas");
  const c = raw.canvas ?? {};
  const numeric = (value, label, min = -1e7, max = 1e7) => {
    if (
      !["string", "number"].includes(typeof value) ||
      String(value).trim() === "" ||
      !Number.isFinite(+value) ||
      +value < min ||
      +value > max
    )
      fail(label);
  };
  for (const key of ["width", "height", "duration", "fps"]) {
    const value = c[key] !== undefined ? c[key] : raw[key];
    const max = { width: 20000, height: 20000, duration: 600, fps: 120 }[key];
    if (value !== undefined) numeric(value, key + " ≤ " + max, key === "duration" ? 0.05 : 1, max);
  }
  if (raw.time !== undefined) numeric(raw.time, "playhead", 0, 600);
  if (raw.grid != null) numeric(raw.grid, "grid", 0);
  if (raw.range != null) {
    if (!Array.isArray(raw.range) || raw.range.length !== 2) fail("work area");
    for (const value of raw.range) numeric(value, "work area", 0, 600);
    if (!(+raw.range[0] < +raw.range[1])) fail("work area");
  }
  for (const list of ["guideLines","markers"]) {
    if (raw[list] == null) continue;
    if (!Array.isArray(raw[list]) || raw[list].length>128) fail(list);
    for (const item of raw[list]) {
      if (!isRecord(item)) fail(list);
      if (list==="guideLines") {
        numeric(item.at, "guide");
        if (!["x","y"].includes(item.axis)) fail("guide axis");
      } else {
        numeric(item.at,"marker",0,600);
        if (typeof item.name!=="string" || item.name.length>120) fail("marker name");
      }
    }
  }
  if(raw.skin!=null){
    if(!isRecord(raw.skin))fail("onion skin");
    skinOptions(raw.skin);
  }
  if(raw.motionTrail!=null && typeof raw.motionTrail!=="boolean")fail("motion trail");
  const symbols=raw.symbols??[];
  if(!Array.isArray(symbols)||symbols.length>256)fail("symbol library");
  const names=new Set();
  for(const s of symbols){
    if(!isRecord(s)||typeof s.id!=="string"||!s.id||s.id.length>128||names.has(s.id)||
      typeof s.name!=="string"||!s.name.trim()||s.name.length>80||!isRecord(s.art)||
      s.art.id!=null||s.art.symbolId!=null||s.art.keys!=null||s.art.cels!=null)fail("symbol");
    names.add(s.id);
  }
  const ids = new Set();
  let vertices = 0;
  const point = (p) => {
    if (!Array.isArray(p) || p.length !== 2) fail("point");
    p.forEach((v) => numeric(v, "point"));
    if (++vertices > 400000) fail("400000 nodes / 节点");
  };
  const paint = (value) => {
    if (value != null && (typeof value !== "string" || /url\s*\(|[<>"';]/i.test(value))) fail("paint");
  };
  paint(c.background);
  paint(raw.bgColor);
  for (const el of [...elements,...symbols.map(s=>s.art)]) {
    if (!isRecord(el) || !TYPES.has(el.type)) fail("element type");
    if (el.id != null) {
      if (typeof el.id !== "string" || !el.id || ids.has(el.id)) fail("layer ID");
      ids.add(el.id);
    }
    if(el.symbolId!=null && (typeof el.symbolId!=="string" || !el.symbolId || el.symbolId.length>128))fail("instance link");
    if(el.cels!=null){
      if(!Array.isArray(el.cels)||el.cels.length>72001)fail("exposure");
      let last=-1;
      for(const key of el.cels){
        if(!isRecord(key)||typeof key.blank!=="boolean")fail("blank");
        numeric(key.t,"exposure time",0,600);
        if(+key.t<=last+1e-7)fail("exposure order");
        last=+key.t;
      }
    }
    if (el.figure!=null) {
      const f=el.figure;
      if(!isRecord(f)||el.type!=="path"||!el.contours?.length||!isRecord(f.params))fail("figure");
      recipe(f.kind,f.params,f.width,f.height);
    }
    paint(el.fill);
    paint(el.stroke);
    for (const p of [
      ...ANIMATABLE,
      "w",
      "h",
      "rx",
      "sides",
      "innerRatio",
      "fontSize",
      "fontWeight",
      "dash",
      "dashOffset",
      "scale",
      "skew",
      "fillOpacity",
      "strokeOpacity",
      "width",
      "height",
    ]) {
      if (el[p] !== undefined) numeric(el[p], p);
    }
    if (el.dashArray != null) {
      if (!Array.isArray(el.dashArray)) fail("stroke dashes");
      el.dashArray.forEach((value) => numeric(value, "stroke dashes", 0));
    }
    if (el.points != null) {
      if (!Array.isArray(el.points)) fail("points");
      el.points.forEach(point);
    }
    if (el.contours != null) {
      if (!Array.isArray(el.contours)) fail("contours");
      for (const path of el.contours) {
        if (!Array.isArray(path?.nodes) || !path.nodes.length) fail("nodes");
        for (const node of path.nodes) {
          point([node?.x, node?.y]);
          if (node.in) point(node.in);
          if (node.out) point(node.out);
        }
      }
    }
    for (const g of [el.gradient, el.strokeGradient]) {
      if (!g) continue;
      if (
        !["linear", "radial"].includes(g.type) ||
        !Array.isArray(g.stops) ||
        !g.stops.length ||
        g.stops.length > 512
      )
        fail("gradient");
      for (const k of ["x1", "y1", "x2", "y2"]) numeric(g[k], k);
      if (g.matrix) {
        if (!Array.isArray(g.matrix) || g.matrix.length !== 6) fail("gradient transform");
        g.matrix.forEach((v) => numeric(v, "matrix"));
      }
      for (const stop of g.stops) {
        if (!isRecord(stop) || !/^#[a-f\d]{6}$/i.test(stop.color)) fail("stop color");
        numeric(stop.offset, "offset", 0, 1);
        numeric(stop.opacity, "opacity", 0, 1);
      }
    }
    if (el.keys != null && !isRecord(el.keys)) fail("tracks");
    for (const [name, track] of Object.entries(el.keys ?? {})) {
      if (
        !Array.isArray(track) ||
        track.length > 72001 ||
        ["__proto__", "constructor", "prototype"].includes(name)
      )
        fail("track");
      for (const item of track) {
        numeric(item?.t ?? item?.[0], "time", 0, 600);
        numeric(item?.v ?? item?.[1], "key value");
        if (item.b) {
          if (!Array.isArray(item.b) || item.b.length !== 4) fail("bezier");
          item.b.forEach((v, i) => (i % 2 ? numeric(v, "bezier") : numeric(v, "bezier", 0, 1)));
        }
      }
    }
  }
  return normalizeDocument(raw);
}

/** Whitespace should never turn a valid file into one the loader rejects.
 * Use compact JSON for larger scenes and preflight the exact bytes we save. */
export function encodeProject(doc) {
  const payload=projectFile(doc);
  const compact=JSON.stringify(payload);
  const result=compact.length>1024*1024?compact:JSON.stringify(payload,null,2);
  parseProject(result);
  return result;
}

export function projectFile(doc) {
  return {
    format: SCENE_FORMAT,
    version: SCENE_VERSION,
    app: "SVGen Studio",
    saved: new Date().toISOString(),
    scene: doc,
  };
}

/**
 * Each project has a primary slot and (space permitting) a previous revision.
 * A failed setItem leaves the old slot intact. Never evict another document
 * to make room. The active pointer is switched only after a successful write.
 */
export class Drafts {
  constructor(storage) {
    this.storage = storage;
    this.id = uid("project");
    this.last = null;
    this.state = "idle";
    this.error = null;
    this.generation = 0;
  }
  get db() {
    return this.storage ?? globalThis.localStorage;
  }
  boot(example) {
    try {
      const id = this.db.getItem(CURRENT);
      const content = this.db.getItem(id ? PREFIX + id : LEGACY_KEY);
      if (!id && content == null) return example();
      const doc = parseProject(content);
      if (id) {
        this.id = id;
        this.last = content;
        this.state = "saved";
      } else this.write(doc); // Only after valid v2 -> v3 migration; keep v2 intact.
      return doc;
    } catch (error) {
      this.state = "damaged";
      this.error = error;
      return blankDocument();
    }
  }
  switchTo(id = uid("project")) {
    this.cancel();
    this.id = id;
    this.last = null;
    this.state = "idle";
    this.error = null;
  }
  cancel() {
    this.generation++;
    clearTimeout(this.timer);
  }
  schedule(flush, delay = 700) {
    this.cancel();
    this.state = "waiting";
    const generation = this.generation;
    this.timer = setTimeout(() => {
      if (this.generation === generation) flush();
    }, delay);
  }
  write(doc) {
    this.cancel();
    try {
      const text = JSON.stringify(projectFile(doc));
      parseProject(text);
      const db = this.db,
        id = this.id;
      const prior = db.getItem(PREFIX + id);
      if (this.last && prior !== this.last) {
        // A second tab modified this revision. Fork rather than clobber it.
        this.switchTo();
        return this.write(doc);
      }
      db.setItem(PREFIX + id, text);
      this.last = text;
      db.setItem(CURRENT, id);
      if (prior && prior !== text) {
        // Stored timestamps alone are not a new revision.
        try {
          const previous = JSON.parse(prior).scene;
          if (previous && JSON.stringify(previous) !== JSON.stringify(doc)) db.setItem(PREVIOUS + id, prior);
        } catch {
          /* retained primary is already safe; a backup must never turn success into failure */
        }
      }
      this.state = "saved";
      this.error = null;
      return true;
    } catch (error) {
      this.state = "failed";
      this.error = error;
      return false;
    }
  }
  list() {
    const items = [];
    const db = this.db;
    for (let i = 0; i < db.length; i++) {
      const key = db.key(i);
      if (!(key.startsWith(PREFIX) || key.startsWith(PREVIOUS) || key === LEGACY_KEY)) continue;
      const text = db.getItem(key);
      const item = {
        key,
        bytes: (key.length + text.length) * 2,
        active: key === PREFIX + this.id,
        id: key.startsWith(PREFIX) ? key.slice(PREFIX.length) : null,
        backup: key.startsWith(PREVIOUS),
        legacy: key === LEGACY_KEY,
      };
      try {
        const payload = JSON.parse(text);
        const doc = parseProject(payload);
        Object.assign(item, {
          name: doc.name,
          count: doc.elements.length,
          saved: new Date(payload.saved || 0).getTime() || 0,
        });
      } catch {
        item.damaged = true;
      }
      items.push(item);
    }
    return items.sort((a, b) => (b.saved || 0) - (a.saved || 0));
  }
  remove(key) {
    if (!(key.startsWith(PREFIX) || key.startsWith(PREVIOUS) || key === LEGACY_KEY)) return;
    if (key === PREFIX + this.id) this.switchTo();
    if (key === PREFIX + this.db.getItem(CURRENT)) this.db.removeItem(CURRENT);
    this.db.removeItem(key);
  }
}
