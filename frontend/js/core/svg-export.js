import { exposed } from "./exposure.js";
import { gradientDefinition } from "./gradient.js";
/**
 * Scene → SVG.
 *
 * This is the contract with the backend's SMIL baker, so the shape matters:
 *
 *   <g id="G1" transform="translate(x,y)">        one group per transform
 *     <animateTransform id="A1" data-svgen-parent="G1" type="translate" … />
 *     <g id="G2" transform="rotate(r)"> …
 *
 * The baker REPLACES the named group's `transform` with the sampled value, and
 * `data-svgen-parent` makes that lookup explicit instead of relying on nesting.
 *
 * Interpolation is sampled here, densely and uniformly, using the real easing
 * curves from the timeline. Every renderer (Chrome, Firefox, Rust, pure Python)
 * then sees the identical motion, because none of them has to understand
 * keySplines — they only ever linearly interpolate between our samples.
 */

import { sampleTrack } from "./anim.js";
import { ANIMATABLE, familyCss, measureText, pathData } from "./elements.js";
import { escapeXML, num, clamp } from "./util.js";

/** How many samples per animated component. Matches the video frame count
 *  when exporting video so baked frames land exactly on our samples. */
export function sampleCount(duration, fps, requested) {
  const count = requested || Math.ceil((duration || 3) * (fps || 30)) + 1;
  return clamp(Math.round(count), 2, 72001);
}

// Include both authored keys and actual video sample instants. Insert a
// near-left limit for holds: a 2 s hold must not tween for the last frame.
function sampleTimes(keys, props, { start = 0, duration, fps, samples }) {
  const times = new Set([0, duration]);
  for (let i = 1; i < samples - 1; i++) {
    const time = fps ? i / fps : (duration * i) / (samples - 1);
    if (time < duration) times.add(time);
  }
  for (const prop of props) {
    const track = keys[prop] || [];
    for (const [i, key] of track.entries()) {
      const t = key.t - start;
      if (t <= 0 || t > duration) continue;
      times.add(t);
      if (i && track[i - 1].e === "hold") times.add(Math.max(0, t - 1e-6));
    }
  }
  return [...times].sort((a, b) => a - b);
}

/* ---------------------------------------------------------------- painters */

function paintAttrs(el, gradientId, id) {
  const attrs = [];
  const sw = el.strokeWidth;
  attrs.push(`fill="${gradientId ? "url(#" + gradientId + ")" : el.fill ? escapeXML(el.fill) : "none"}"`);
  if (el.fillRule === "evenodd") attrs.push('fill-rule="evenodd"');
  if (el.fillOpacity != null && el.fillOpacity !== 1) attrs.push(`fill-opacity="${num(el.fillOpacity, 5)}"`);
  if (el.stroke || el.strokeGradient) {
    attrs.push(`stroke="${el.strokeGradient ? "url(#" + id + "-stroke)" : escapeXML(el.stroke)}"`);
    attrs.push(`stroke-width="${num(Math.max(0, sw), 6)}"`);
    if (el.strokeOpacity != null && el.strokeOpacity !== 1)
      attrs.push(`stroke-opacity="${num(el.strokeOpacity, 5)}"`);
    if (el.strokeCap && el.strokeCap !== "butt") attrs.push(`stroke-linecap="${el.strokeCap}"`);
    if (el.strokeJoin && el.strokeJoin !== "miter") attrs.push(`stroke-linejoin="${el.strokeJoin}"`);
    if (el.dashOffset) attrs.push(`stroke-dashoffset="${num(el.dashOffset, 6)}"`);
    if (el.dashArray?.length) attrs.push(`stroke-dasharray="${el.dashArray.map((n) => num(n, 5)).join(" ")}"`);
    else if (el.dash > 0) {
      const d = num(sw * el.dash, 6);
      attrs.push(`stroke-dasharray="${d} ${d}"`);
    }
  } else {
    attrs.push('stroke="none"');
  }
  return attrs.join(" ");
}

function escapedText(text) {
  return escapeXML(text).replace(/\n/g, "&#10;");
}

function shapeMarkup(el, id, gradientId, animations = "") {
  const attrs = `id="${id}" ${paintAttrs(el, gradientId, id)}`;
  switch (el.type) {
    case "rect":
    case "ellipse":
    case "polygon":
    case "star":
    case "line":
    case "arrow":
    case "path":
      return `<path d="${pathData(el)}" ${attrs}${el.figure ?
        ' data-svgen-figure="'+escapeXML(JSON.stringify(el.figure))+'"' : ""}>${animations}</path>`;
    case "text": {
      const lines = String(el.text ?? "").split("\n");
      const lh = el.fontSize * 1.2;
      const y0 = ((1 - lines.length) * lh) / 2;
      const anchor = el.align === "left" ? "start" : el.align === "right" ? "end" : "middle";
      // A centred run needs no browser font metrics, even in an offline SVG writer.
      const half =
        anchor === "middle"
          ? 0
          : measureText(el.text, el.fontSize, el.fontWeight, familyCss(el.fontFamily)).width / 2;
      const x = anchor === "start" ? -half : half;
      const fam = familyCss(el.fontFamily).replace(/"/g, "'");
      const body = lines
        .map((line, i) => {
          const dy = i === 0 ? 0 : lh;
          return `<tspan x="${num(x)}" dy="${num(dy)}">${escapedText(line)}</tspan>`;
        })
        .join("");
      return (
        `<text x="${num(x)}" y="${num(y0)}" ${attrs} ` +
        `font-family="${escapeXML(fam)}" font-size="${num(el.fontSize)}" ` +
        `font-weight="${el.fontWeight}" text-anchor="${anchor}" ` +
        `dominant-baseline="middle">${animations}${body}</text>`
      );
    }
    default:
      return "";
  }
}

/* ---------------------------------------------------------------- element */

export function elementToSVG(el, ctx) {
  if (!el.visible) return "";
  const { duration, start = 0, tag = "e1", still, gradientId } = ctx;
  const keys = el.keys || {};
  // Discrete visibility is independent of opacity animation. Start the clip
  // with its sampled state, not the first key in the original document.
  const present=exposed(el,start);
  if(still && !present) return "";
  const events=still?[]:(el.cels||[]).filter(k=>k.t>start+1e-7 && k.t<=start+duration+1e-7);
  if(!present && events.every(k=>k.blank))return "";
  let exposure="";
  if(events.length || !present){
    const initial=present?"inline":"none";
    const times=[0,...events.map(k=>num(Math.min(1,(k.t-start)/duration),12))];
    const values=[initial,...events.map(k=>k.blank?"none":"inline")];
    exposure=`<g id="${tag}c" display="${initial}"><animate attributeName="display" calcMode="discrete" data-svgen-parent="${tag}c" values="${values.join(";")}" keyTimes="${times.join(";")}" dur="${num(duration,8)}s" begin="0s" repeatCount="1" fill="freeze"/>`;
  }
  const read = (prop, time) => {
    const value = sampleTrack(keys[prop], time, el[prop]);
    if (prop === "strokeWidth") return Math.max(0, value);
    if (prop === "opacity") return clamp(value, 0, 1);
    return value;
  };
  const initial = { ...el };
  for (const p of ANIMATABLE) initial[p] = read(p, start);

  const animation = (suffix, name, props, transform, custom) => {
    if (still || !props.some((prop) => keys[prop]?.length)) return "";
    const times = sampleTimes(keys, props, ctx);
    const values = times.map((offset) => {
      const v = props.map((prop) => read(prop, start + offset));
      return (custom ? custom(v) : v).map((n) => num(n, 6)).join(" ");
    });
    const type = transform ? ` type="${transform}"` : "";
    return (
      `<${transform ? "animateTransform" : "animate"} id="${tag}${suffix}-${name}" ` +
      `data-svgen-parent="${tag}${suffix}" attributeName="${name}"${type} ` +
      `values="${values.join(";")}" keyTimes="${times.map((t) => num(t / duration, 12)).join(";")}" ` +
      `dur="${num(duration, 8)}s" begin="0s" repeatCount="1" fill="freeze" calcMode="linear" />`
    );
  };
  const group = (suffix, type, ...props) => {
    const name = type ? "transform" : "opacity";
    const value = props.map((prop) => num(initial[prop], 6)).join(",");
    return (
      `<g id="${tag}${suffix}" ${name}="${type ? type + "(" + value + ")" : value}">` +
      animation(suffix, name, props, type)
    );
  };
  let paint = el.stroke || el.strokeGradient ? animation("f", "stroke-width", ["strokeWidth"]) : "";
  if ((el.stroke || el.strokeGradient) && (el.dashArray?.length || el.dash > 0)) {
    paint += animation("f", "stroke-dashoffset", ["dashOffset"]);
  }
  if ((el.stroke || el.strokeGradient) && el.dash > 0 && !el.dashArray?.length) {
    paint += animation("f", "stroke-dasharray", ["strokeWidth"], null, ([sw]) => [sw * el.dash, sw * el.dash]);
  }
  return (
    exposure + group("p", "translate", "x", "y") +
    group("r", "rotate", "rotation") +
    group("s", "scale", "scaleX", "scaleY") +
    group("o", null, "opacity") +
    (el.skew ? `<g transform="matrix(1 0 ${num(el.skew, 9)} 1 0 0)">` : "") +
    shapeMarkup(initial, tag + "f", gradientId, paint) +
    (el.skew ? "</g>" : "") +
    "</g></g></g></g>" + (exposure ? "</g>" : "")
  );
}

function write(scene, opts, still) {
  const doc = scene.doc || scene;
  const c = doc.canvas;
  const width = Math.round(opts.width || c.width);
  const height = Math.round(opts.height || c.height);
  const start = clamp(opts.start ?? 0, 0, c.duration);
  const duration = clamp(opts.duration ?? c.duration - start, 0.00001, 600);
  const background = opts.background === undefined ? c.background : opts.background;
  const fps = clamp(opts.fps || c.fps || 30, 1, 120);
  const samples = sampleCount(duration, fps, opts.samples);
  const output = [
    `<?xml version="1.0" encoding="UTF-8"?>\n`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
      `viewBox="0 0 ${c.width} ${c.height}" version="1.1">`,
  ];
  if (background)
    output.push(`<rect width="${c.width}" height="${c.height}" fill="${escapeXML(background)}"/>`);
  let size = 0;
  for (const [i, el] of doc.elements.entries()) {
    if (!el.visible) continue;
    const tag = "e" + (i + 1);
    const gradientId = el.gradient ? tag + "-fill" : null;
    const defs =
      (el.gradient ? gradientDefinition(gradientId, el.gradient) : "") +
      (el.strokeGradient ? gradientDefinition(tag + "f-stroke", el.strokeGradient) : "");
    if (defs) output.push("<defs>" + defs + "</defs>");
    const markup = elementToSVG(el, {
      tag,
      start,
      duration,
      samples,
      fps: opts.samples ? 0 : fps,
      still,
      gradientId,
    });
    size += markup.length;
    if (size > 32 * 1024 ** 2)
      throw new RangeError("SVG > 32 MiB · Reduce the range or fps / 请缩短区间或降低帧率");
    output.push(markup);
  }
  output.push("</svg>");
  return output.join("\n");
}

export function sceneToSVG(scene, opts = {}) {
  return write(scene, opts, false);
}

/** The default still is the playhead, never an implicit first frame. */
export function sceneToStaticSVG(scene, time = (scene.doc || scene).time ?? 0, opts = {}) {
  return write(scene, { ...opts, start: time }, true);
}
