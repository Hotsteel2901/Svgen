import { matchingRecipe } from "./figures.js";
/**
 * SVG → scene import.
 *
 * Deliberately pragmatic: it understands shapes, paths, groups, transforms,
 * presentation attributes, inline styles and `<use>` references — everything a
 * real icon set or Illustrator/Inkscape export throws at it — and it converts
 * geometry into the studio's element model. Anything it cannot represent is
 * reported rather than silently dropped.
 */

import { createElement, familyCss, FONT_FAMILIES, localBounds, measureText } from "./elements.js";
import { parseNumbers, clamp } from "./util.js";
import { parseColor, toHex } from "./color.js";
import { parseContours, contourBounds, mapContours } from "./curves.js";

/** 2-D affine matrix [a, b, c, d, e, f]. */
const IDENTITY = [1, 0, 0, 1, 0, 0];

export function multiply(m1, m2) {
  // returns m1 ∘ m2 (apply m2 first, then m1)
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Decompose an affine matrix into translate / rotate / scale. */
export function decompose(m) {
  const [a, b, c, d, e, f] = m;
  const scaleX = Math.hypot(a, b);
  const det = a * d - b * c;
  const scaleY = scaleX === 0 ? 0 : det / scaleX;
  const rotation = Math.atan2(b, a) * (180 / Math.PI);
  return { x: e, y: f, rotation, scaleX, scaleY, skew: scaleX ? (a * c + b * d) / (scaleX * scaleX) : 0 };
}

export function parseTransform(text) {
  let m = IDENTITY.slice();
  if (!text) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
  let match;
  while ((match = re.exec(text))) {
    const name = match[1].toLowerCase();
    const args = parseNumbers(match[2]);
    let next = IDENTITY.slice();
    switch (name) {
      case "matrix":
        if (args.length >= 6) next = args.slice(0, 6);
        break;
      case "translate":
        next = [1, 0, 0, 1, args[0] || 0, args[1] || 0];
        break;
      case "scale":
        next = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
        break;
      case "rotate": {
        const r = ((args[0] || 0) * Math.PI) / 180;
        const cos = Math.cos(r);
        const sin = Math.sin(r);
        if (args.length >= 3) {
          const cx = args[1];
          const cy = args[2];
          next = multiply([1, 0, 0, 1, cx, cy], multiply([cos, sin, -sin, cos, 0, 0], [1, 0, 0, 1, -cx, -cy]));
        } else {
          next = [cos, sin, -sin, cos, 0, 0];
        }
        break;
      }
      case "skewx":
        next = [1, 0, Math.tan(((args[0] || 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case "skewy":
        next = [1, Math.tan(((args[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
      default:
        break;
    }
    m = multiply(m, next);
  }
  return m;
}

const STYLE_PROPS = [
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "display",
  "visibility",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
];

function parseStyleAttr(style) {
  const out = {};
  if (!style) return out;
  for (const part of style.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const key = part.slice(0, i).trim().toLowerCase();
    const value = part.slice(i + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

/** Merge presentation attributes with the accumulated inherited style map. */
function collectStyle(el, inherited) {
  const style = { ...inherited };
  const inline = parseStyleAttr(el.getAttribute("style"));
  for (const prop of STYLE_PROPS) {
    const inlineValue = inline[prop];
    const attrValue = el.getAttribute(prop);
    const value = inlineValue !== undefined ? inlineValue : attrValue;
    if (value !== undefined && value !== null && value !== "inherit") style[prop] = value;
  }
  const opacity = inline.opacity ?? el.getAttribute("opacity");
  if (opacity != null) style.opacity = unit(opacity, 1) * (inherited.opacity ?? 1);
  return style;
}

function unit(value, fallback, scale = 1) {
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return fallback;
  return String(value).trim().endsWith("%") ? (n * scale) / 100 : n;
}

/* ---------------------------------------------------------------- importer */

export function parseSVG(text, options = {}) {
  const warnings = [];
  if (text.length > 16 * 1024 ** 2 || /<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new Error("SVG > 16 MiB or contains a DTD / 文件过大或包含 DTD");
  }
  let doc;
  try {
    doc = new DOMParser().parseFromString(text, "image/svg+xml");
  } catch (err) {
    return { elements: [], warnings: ["could not parse the document"], width: 0, height: 0 };
  }
  const parseError = doc.querySelector("parsererror");
  if (parseError) {
    return {
      elements: [],
      warnings: ["invalid SVG: " + parseError.textContent.slice(0, 120)],
      width: 0,
      height: 0,
    };
  }
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg") {
    return { elements: [], warnings: ["no <svg> root element"], width: 0, height: 0 };
  }

  // Page size, in the order the SVG spec resolves it.
  const vb = parseNumbers(root.getAttribute("viewBox") || "");
  if (
    root.hasAttribute("viewBox") &&
    (vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0)
  ) {
    throw new Error("Invalid viewBox / 画板坐标无效");
  }
  const size = (key, axis) => {
    const raw = root.getAttribute(key)?.trim();
    const basis = vb.length === 4 ? vb[axis] : 0;
    if (!raw || raw.endsWith("%")) return basis;
    const n = parseFloat(raw);
    if (!Number.isFinite(n) || n <= 0) throw Error("Invalid SVG size / SVG 尺寸无效");
    const unit = raw.match(/(?:[a-z]+)$/i)?.[0]?.toLowerCase();
    return n * ({ in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16 }[unit] || 1);
  };
  let width = size("width", 2),
    height = size("height", 3);
  let baseMatrix = IDENTITY.slice();
  if (vb.length === 4) {
    const [vx, vy, vw, vh] = vb;
    if (vw > 0 && vh > 0) {
      if (width > 0 && height > 0) {
        const par = root.getAttribute("preserveAspectRatio") || "xMidYMid meet";
        const s = (par.includes("slice") ? Math.max : Math.min)(width / vw, height / vh);
        const sx = par.includes("none") ? width / vw : s,
          sy = par.includes("none") ? height / vh : s;
        const dx = par.includes("xMin") ? 0 : par.includes("xMax") ? 1 : 0.5;
        const dy = par.includes("YMin") ? 0 : par.includes("YMax") ? 1 : 0.5;
        baseMatrix = [sx, 0, 0, sy, -vx * sx + (width - vw * sx) * dx, -vy * sy + (height - vh * sy) * dy];
      } else {
        baseMatrix = [1, 0, 0, 1, -vx, -vy];
        width = width || vw;
        height = height || vh;
      }
    }
  }
  if (!width || !height) {
    width = width || 1280;
    height = height || 720;
    warnings.push("no width/height or viewBox — assumed 1280×720");
  }

  const elements = [];
  const uses = [];
  options = { ...options, viewport: vb.length === 4 ? vb.slice(2) : [width, height] };
  if (root.querySelector("animate,animateTransform,animateMotion"))
    warnings.push("SVG animation imported as base geometry / SVG 动画仅导入基础图形，动画请使用工程文件");
  if (root.querySelector("[mask],[clip-path],[filter],image,pattern,style"))
    warnings.push(
      "External styling, image, pattern, clip or filter needs review / 样式表、图像、图案、裁剪与滤镜未导入",
    );

  walk(root, {
    matrix: multiply(baseMatrix, parseTransform(root.getAttribute("transform"))),
    style: collectStyle(root, {
      fill: "black",
      "stroke-width": "1",
      "font-size": "16",
      "font-weight": "400",
      "text-anchor": "start",
      "font-family": "",
    }),
    depth: 0,
    elements,
    warnings,
    uses,
    doc,
    options,
  });

  // Resolve <use> once everything is known.
  for (const u of uses) {
    const target = doc.getElementById(u.href);
    if (!target) {
      warnings.push(`<use> references a missing id: #${u.href}`);
      continue;
    }
    const before = elements.length;
    walk(
      { children: [target] },
      {
        matrix: multiply(u.matrix, [1, 0, 0, 1, u.x, u.y]),
        style: u.style,
        depth: 0,
        elements,
        warnings,
        uses: [],
        doc,
        options,
        clone: true,
      },
    );
    if (elements.length === before) warnings.push(`<use href="#${u.href}"> produced nothing`);
  }

  return { elements, warnings, width: Math.round(width), height: Math.round(height) };
}

const SKIP_TAGS = new Set([
  "defs",
  "title",
  "desc",
  "metadata",
  "style",
  "script",
  "clippath",
  "mask",
  "filter",
  "symbol",
  "marker",
]);

function walk(node, ctx) {
  if (ctx.depth > 128) throw new Error("SVG nesting > 128 / 嵌套过深");
  for (const child of Array.from(node.children || [])) {
    if (ctx.elements.length + ctx.uses.length > 20000) throw new Error("SVG > 20000 layers / 图层过多");
    const tag = child.nodeName.toLowerCase().replace(/^.*:/, "");
    if (SKIP_TAGS.has(tag)) continue;
    if (tag === "lineargradient" || tag === "radialgradient" || tag === "pattern") continue;

    const matrix = multiply(ctx.matrix, parseTransform(child.getAttribute("transform")));
    const style = collectStyle(child, ctx.style);

    if (style.display === "none" || style.visibility === "hidden") continue;

    if (tag === "g" || tag === "a" || tag === "switch" || tag === "svg") {
      walk(child, { ...ctx, matrix, style, depth: ctx.depth + 1 });
      continue;
    }
    if (tag === "use") {
      const href = (child.getAttribute("href") || child.getAttribute("xlink:href") || "").replace(/^#/, "");
      if (href) {
        ctx.uses.push({
          href,
          matrix,
          style,
          x: parseFloat(child.getAttribute("x")) || 0,
          y: parseFloat(child.getAttribute("y")) || 0,
        });
      }
      continue;
    }
    if (tag === "text" || tag === "tspan") {
      const el = convertText(child, matrix, style, ctx);
      if (el) ctx.elements.push(el);
      continue;
    }
    const el = convertShape(child, tag, matrix, style, ctx);
    if (el) ctx.elements.push(el);
    else if (
      !tag.startsWith("animate") &&
      !["path", "line", "polyline", "circle", "rect", "ellipse", "polygon"].includes(tag)
    ) {
      ctx.warnings.push("Unsupported / 未导入: " + tag);
    }
  }
}

/* ---------------------------------------------------------------- shapes */

function convertShape(node, tag, matrix, style, ctx) {
  const num = (name, fallback = 0) => {
    const v = parseFloat(node.getAttribute(name));
    return Number.isFinite(v) ? v : fallback;
  };

  let el = null;
  switch (tag) {
    case "rect": {
      const w = num("width");
      const h = num("height");
      if (w <= 0 || h <= 0) return null;
      el = createElement("rect");
      el.w = w;
      el.h = h;
      el.rx = Math.max(num("rx"), num("ry"));
      el.x = num("x") + w / 2;
      el.y = num("y") + h / 2;
      break;
    }
    case "circle": {
      const r = num("r");
      if (r <= 0) return null;
      el = createElement("ellipse");
      el.w = r * 2;
      el.h = r * 2;
      el.x = num("cx");
      el.y = num("cy");
      break;
    }
    case "ellipse": {
      const rx = num("rx");
      const ry = num("ry");
      if (rx <= 0 || ry <= 0) return null;
      el = createElement("ellipse");
      el.w = rx * 2;
      el.h = ry * 2;
      el.x = num("cx");
      el.y = num("cy");
      break;
    }
    case "line": {
      const x1 = num("x1");
      const y1 = num("y1");
      const x2 = num("x2");
      const y2 = num("y2");
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 0.001) return null;
      el = createElement("line");
      el.w = len;
      el.h = 0;
      el.x = (x1 + x2) / 2;
      el.y = (y1 + y2) / 2;
      el.rotation = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      break;
    }
    case "polyline":
    case "polygon": {
      const pts = toPoints(node.getAttribute("points"));
      if (pts.length < 2) return null;
      el = polylineFromPoints(pts, tag === "polygon");
      break;
    }
    case "path": {
      const d = node.getAttribute("d");
      if (!d) return null;
      const generated = matchingRecipe(node.getAttribute("data-svgen-figure"), d);
      if (generated) {
        el = createElement("path", generated);
        break;
      }
      const contours = parseContours(d);
      if (!contours.length) {
        ctx.warnings.push("Invalid or empty path / 路径为空");
        return null;
      }
      const b = contourBounds(contours);
      const x = b.x + b.w / 2,
        y = b.y + b.h / 2;
      el = createElement("path", {
        x,
        y,
        w: Math.max(1, b.w),
        h: Math.max(1, b.h),
        contours: mapContours(contours, (px, py) => [px - x, py - y]),
        closed: contours.every((c) => c.closed),
      });
      break;
    }
    default:
      return null;
  }

  if (el.type === "path" && !el.contours) refitImportedPath(el);
  applyStyle(el, style, ctx, node);
  applyMatrix(el, matrix);
  return el;
}

function toPoints(value) {
  const nums = parseNumbers(value);
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  return pts;
}

function polylineFromPoints(worldPts, closed) {
  const el = createElement("path");
  el.points = worldPts.map(([x, y]) => [x, y]);
  el.closed = !!closed;
  el.smooth = false;
  el.fill = closed ? el.fill : null;
  return el;
}

/** Re-centre an imported path on its own bounding box. */
function refitImportedPath(el) {
  const pts = el.points;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  for (const p of pts) {
    p[0] -= cx;
    p[1] -= cy;
  }
  el.x = cx;
  el.y = cy;
  el.w = Math.max(1, maxX - minX);
  el.h = Math.max(1, maxY - minY);
}

/* ---------------------------------------------------------------- text */

function convertText(node, matrix, style, ctx) {
  const raw = collectText(node);
  if (!raw.trim()) return null;
  const el = createElement("text");
  el.text = raw;
  const x = parseFloat(node.getAttribute("x")) || 0;
  const y = parseFloat(node.getAttribute("y")) || 0;
  el.x = x;
  el.y = y;
  el.align = style["text-anchor"] === "middle" ? "center" : style["text-anchor"] === "end" ? "right" : "left";
  applyStyle(el, style, ctx, node);

  const anchor = el.align;
  const m = measureText(el.text, el.fontSize, el.fontWeight, familyCss(el.fontFamily));
  el.w = Math.max(1, m.width);
  el.h = Math.max(1, m.height);
  if (anchor === "center") {
    // the model anchors text at its centre, so nothing to shift
  } else if (anchor === "right") {
    el.x = x - el.w / 2;
  } else {
    el.x = x + el.w / 2;
  }
  el.y = y - el.h / 2 + el.fontSize * 0.1;

  if (["middle", "central"].includes(node.getAttribute("dominant-baseline")))
    el.y = y + (m.lines - 1) * el.fontSize * 0.6;
  applyMatrix(el, matrix);
  return el;
}

function collectText(node) {
  let out = "";
  for (const child of Array.from(node.childNodes || [])) {
    if (child.nodeType === 3) out += child.nodeValue;
    else if (child.nodeName.toLowerCase() === "tspan") out += "\n" + collectText(child);
  }
  return out.replace(/^\n/, "").replace(/[ \t]+/g, " ");
}

/* ---------------------------------------------------------------- paint */

function applyStyle(el, style, ctx, node) {
  const fill = resolvePaint(style.fill, ctx, "fill", el);
  const stroke = resolvePaint(style.stroke, ctx, "stroke", el);
  el.fillRule = style["fill-rule"] === "evenodd" ? "evenodd" : "nonzero";
  el.fillOpacity = clamp(unit(style["fill-opacity"], 1), 0, 1);
  el.strokeOpacity = clamp(unit(style["stroke-opacity"], 1), 0, 1);
  el.fill = fill;
  el.stroke = stroke;

  const sw = parseFloat(style["stroke-width"]);
  if (Number.isFinite(sw)) el.strokeWidth = Math.max(0, sw);

  const op = parseFloat(style.opacity);
  if (Number.isFinite(op)) el.opacity = Math.min(1, Math.max(0, op));

  el.strokeCap = ["square", "round", "butt"].includes(style["stroke-linecap"])
    ? style["stroke-linecap"]
    : "butt";
  el.strokeJoin = ["bevel", "round", "miter"].includes(style["stroke-linejoin"])
    ? style["stroke-linejoin"]
    : "miter";

  const offset = parseFloat(style["stroke-dashoffset"]);
  if (Number.isFinite(offset)) el.dashOffset = offset;
  const dash = parseNumbers(style["stroke-dasharray"] || "");
  if (dash.length && dash.every((n) => Number.isFinite(n) && n >= 0)) el.dashArray = dash;

  if (style["font-size"]) {
    const fs = parseFloat(style["font-size"]);
    if (Number.isFinite(fs) && fs > 0) el.fontSize = fs;
  }
  if (style["font-weight"]) {
    const fw = parseInt(style["font-weight"], 10);
    if (Number.isFinite(fw)) el.fontWeight = Math.min(900, Math.max(100, Math.round(fw / 100) * 100));
  }
  if (style["font-family"]) {
    const fam = String(style["font-family"]).toLowerCase();
    const hit = FONT_FAMILIES.find((f) => fam.includes(f.label.toLowerCase().split(" ")[0]));
    if (hit) el.fontFamily = hit.id;
  }
  if (!el.name) el.name = node.getAttribute("id") || "";
}

function resolvePaint(value, ctx, kind, el) {
  if (value == null) return null;
  const v = String(value).trim();
  if (!v || v === "none" || v === "transparent") return null;
  const match = /^url\(\s*["']?#([^'"\)\s]+)["']?\s*\)/i.exec(v);
  if (match) {
    const grad = readGradient(ctx, ctx.doc.getElementById(match[1]), el);
    if (grad) {
      el[kind === "fill" ? "gradient" : "strokeGradient"] = grad;
      return grad.stops[0].color;
    }
    ctx.warnings.push("Unsupported paint / 未解析画笔: " + v);
    return null;
  }
  const c = parseColor(v);
  if (!c) ctx.warnings.push("Unsupported colour / 未解析颜色: " + v);
  return c && c[3] !== 0 ? toHex(c, true) : null;
}

function readGradient(ctx, node, el) {
  if (!node || !["linearGradient", "radialGradient"].includes(node.localName)) return null;
  const chain = [];
  let n = node;
  while (n && !chain.includes(n) && chain.length < 32) {
    chain.push(n);
    const ref = n.getAttribute("href") || n.getAttribute("xlink:href");
    n = ref?.startsWith("#") ? ctx.doc.getElementById(ref.slice(1)) : null;
  }
  const attr = (k) => chain.find((n) => n.hasAttribute(k))?.getAttribute(k);
  const source = chain.find((n) => n.querySelector("stop"));
  if (!source) return null;
  const stops = [];
  for (const stop of source.querySelectorAll("stop")) {
    const style = parseStyleAttr(stop.getAttribute("style"));
    const color = parseColor(style["stop-color"] || stop.getAttribute("stop-color") || "#000");
    if (!color) {
      ctx.warnings.push("Unrecognized gradient stop / 色标颜色无法识别");
      continue;
    }
    const opacity = clamp(unit(style["stop-opacity"] ?? stop.getAttribute("stop-opacity"), 1) * color[3], 0, 1);
    const offset = clamp(unit(stop.getAttribute("offset"), 0), stops.at(-1)?.offset || 0, 1);
    stops.push({ offset, opacity, color: toHex(color) });
  }
  if (!stops.length) return null;
  if (stops.length > 512) throw new Error("Gradient > 512 stops / 色标过多");
  if (attr("fx") || attr("fy") || attr("fr"))
    ctx.warnings.push("Off-centre focal points use the center / 径向渐变的独立焦点已居中");
  const type = node.localName === "linearGradient" ? "linear" : "radial";
  const local = attr("gradientUnits") === "userSpaceOnUse";
  const [w, h] = local ? ctx.options.viewport : [1, 1];
  let matrix = parseTransform(attr("gradientTransform"));
  if (local) {
    const b = localBounds(el),
      bw = b.w || 1,
      bh = b.h || 1;
    matrix = multiply([1 / bw, 0, 0, 1 / bh, -(el.x + b.x) / bw, -(el.y + b.y) / bh], matrix);
  }
  const spread = ["reflect", "repeat"].includes(attr("spreadMethod")) ? attr("spreadMethod") : "pad";
  const g = { type, stops, matrix, spread };
  if (type === "linear")
    return {
      ...g,
      x1: unit(attr("x1"), 0, w),
      y1: unit(attr("y1"), 0, h),
      x2: unit(attr("x2"), w, w),
      y2: unit(attr("y2"), 0, h),
    };
  const x1 = unit(attr("cx"), w / 2, w),
    y1 = unit(attr("cy"), h / 2, h),
    radius = Math.hypot(w, h) / Math.SQRT2;
  return { ...g, x1, y1, x2: x1 + Math.max(0, unit(attr("r"), radius / 2, radius)), y2: y1 };
}

/** Geometry stays in local space. Decompose the complete transform, including
 * the centre and (for lines) the bearing, once rather than losing translation
 * when recentring a path. */
function applyMatrix(el, matrix) {
  const a = (el.rotation * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  const full = multiply(matrix, [c, s, -s, c, el.x, el.y]);
  if (!full.every(Number.isFinite)) throw new Error("Invalid transform / 变换数据异常");
  Object.assign(el, decompose(full));
}
