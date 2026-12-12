/** Original, editable studies. Everything here is normal Studio geometry. */
import { blankDocument } from "./scene.js";
import { figureLayer, ramp } from "./atelier.js";
import { createElement } from "./elements.js";
import { parseContours } from "./curves.js";
import { beacon } from "./beacon.js";
import { eclipse } from "./example.js";

export const TEMPLATES = [
  ["beacon","潮汐航标","Beacon",1280,720,"#091b30"],
  ["tide", "蓝调海岸", "Blue hour", 1280, 720, "#101637"],
  ["pulse", "脉冲电台", "Pulse radio", 1280, 720, "#171920"],
  ["tickets", "夜航票根", "Night pass", 900, 1200, "#e6e2d5"],
  ["luma", "日光工坊", "Solar works", 1080, 1080, "#ffebd1"],
  ["marks", "几何标识", "Shape stamps", 1200, 780, "#eeedea"],
  ["loader", "旋转进度", "Orbit loop", 512, 512, null],
  ["eclipse", "日蚀轨道", "Eclipse orbit", 1280, 720, null],
].map(([kind, zh, en, width, height, background]) => ({ kind, zh, en, width, height, background }));

export function template(kind, locale = "zh") {
  if (kind === "beacon") return beacon(locale);
  if (kind === "eclipse") return eclipse();
  const desc = TEMPLATES.find((t) => t.kind === kind);
  if (!desc) throw new RangeError("Unknown template");
  const doc = blankDocument();
  const { width, height, background } = desc;
  doc.name = desc[locale] || desc.en;
  Object.assign(doc.canvas, { width, height, background, duration: 4 });
  const name = (zh, en) => (locale === "zh" ? zh : en);
  const paint = (fill) => (Array.isArray(fill) ? { fill: fill[0], gradient: ramp(fill) } : { fill });
  function add(el) {
    doc.elements.push(el);
    return el;
  }
  const rect = (name, x, y, w, h, fill, extra = {}) =>
    add(createElement("rect", { name, x, y, w, h, ...paint(fill), ...extra }));
  const ball = (name, x, y, size, fill, extra = {}) =>
    add(createElement("ellipse", { name, x, y, w: size, h: size, ...paint(fill), ...extra }));
  const fig = (name, kind, x, y, size, fill, params = {}, extra = {}) =>
    add(figureLayer(kind, { name, x, y, size, params, ...paint(fill), ...extra }));
  function label(text, x, y, size, fill, weight = 700) {
    add(
      createElement("text", {
        name: text,
        text,
        x,
        y,
        fontSize: size,
        fontWeight: weight,
        fontFamily: "harmony",
        fill,
      }),
    );
  }
  function keys(el, key, values, e = "inout") {
    el.keys[key] = values.map((v, i) => ({ v, t: (4 * i) / (values.length - 1), e }));
  }
  function path(name, d, fill) {
    const contours = parseContours(d);
    return add(
      createElement("path", {
        name,
        contours,
        w: width,
        h: height,
        closed: true,
        ...paint(fill),
        stroke: null,
      }),
    );
  }
  switch (kind) {
    case "tide": {
      rect(name("天空", "Sky"), 640, 360, 1280, 720, "#2d3a86", {
        gradient: {
          ...ramp(["#151e54", "#506cce", "#ff9a7b", "#ffda7b"]),
          x1: 0.5,
          x2: 0.5,
          y1: 0.05,
          y2: 0.7,
        },
        locked: true,
      });
      const sun = ball(name("暮日", "Sun"), 855, 325, 316, ["#fff8bc", "#ff9b78"]);
      keys(sun, "y", [325, 245, 325]);
      for (let i = 0; i < 12; i++) {
        const dot = fig(
          name("星", "Star") + " " + (i + 1),
          "spark",
          105 + ((i * 229) % 1040),
          62 + ((i * 117) % 160),
          7 + ((i * 11) % 22),
          "#fffada",
        );
        keys(dot, "opacity", i % 2 ? [0.3, 1, 0.3] : [1, 0.25, 1]);
      }
      path(
        name("海岬", "Mountains"),
        "M 0 380 L 203 262 L 325 356 L 412 306 L 621 441 L 858 397 L 1129 228 L 1280 336 V 720 H 0 Z",
        ["#344791", "#151d48"],
      );
      rect(name("海面", "Sea"), 640, 570, 1280, 300, ["#4d74cb", "#10163b"]);
      for (let i = 0; i < 13; i++) {
        const x = 827 + Math.sin(i * 4) * 80;
        const ray = rect(
          name("波光", "Light") + " " + (i + 1),
          x,
          431 + i * 17,
          245 - i * 15,
          5,
          "#ffd5a3",
          { rx: 3, opacity: 1 - i * 0.045 },
        );
        keys(ray, "x", [x, x + (i % 2 ? -45 : 55), x]);
      }
      path(name("前景", "Shore"), "M 0 435 L 225 507 L 568 604 L 772 720 H 0 Z", "#101634");
      label("BLUE HOUR", 265, 616, 64, "#ffebd4");
      break;
    }
    case "pulse": {
      const lime = "#ceff51";
      for (let i = 0; i < 10; i++) rect("Grid " + i, 82 + i * 124, 348, 1, 496, "#30323c");
      const dial = fig("Dial", "dial", 1002, 361, 337, lime, { count: 48, inner: 88, gap: 56 });
      keys(dial, "rotation", [0, 90], "linear");
      const needle = fig("Signal", "spark", 1002, 361, 196, "#b5a5ff");
      keys(needle, "scaleX", [1, 0.55, 1, 0.55, 1]);
      keys(needle, "scaleY", [1, 0.55, 1, 0.55, 1]);
      label("PULSE", 350, 227, 157, "#f5f6f4");
      label("R A D I O      /      V O L .  0 1", 322, 349, 31, lime, 500);
      for (let i = 0; i < 31; i++) {
        const h = 36 + 133 * Math.abs(Math.sin(i * 0.36 + 0.75));
        const bar = rect("Beat " + (i + 1), 96 + i * 20, 505, 12, h, i % 4 === 0 ? "#bca6ff" : lime, {
          rx: 6,
        });
        keys(bar, "scaleY", [1, i % 2 ? 0.22 : 1.18, 0.7, i % 2 ? 1.2 : 0.26, 1]);
      }
      break;
    }
    case "tickets": {
      const dark = "#17223a";
      fig("Pass", "ticket", 450, 600, 872, dark, { depth: 7 }, { scaleX: 0.703, scaleY: 1.583 });
      label("NIGHT PASS", 444, 251, 82, "#fbf4de");
      label("N °  0 1    /    O R B I T   L I N E", 445, 337, 22, "#a2b1ff");
      const globe = ball("Nocturne", 450, 566, 336, ["#ffdca7", "#ff727b", "#9b476b"]);
      keys(globe, "scaleX", [1, 0.84, 1]);
      keys(globe, "scaleY", [1, 0.84, 1]);
      const ring = fig(
        "Orbit",
        "ring",
        450,
        565,
        384,
        "#fff2bf",
        { inner: 95 },
        { scaleX: 1.58, scaleY: 0.32, rotation: -24 },
      );
      keys(ring, "rotation", [-24, -12, -24]);
      for (const [x, y, s] of [
        [196, 459, 53],
        [672, 683, 55],
        [618, 386, 28],
        [271, 748, 34],
      ])
        fig("Star", "spark", x, y, s, "#fff8dd");
      for (let i = 0; i < 28; i++) rect("Tear " + i, 160 + i * 21.5, 805, 12, 2, "#9a9eaf");
      label("A 7", 232, 918, 73, "#f9eac7");
      for (let i = 0; i < 34; i++)
        rect("Code " + i, 384 + i * 10.4, 920, 2 + ((i * 3) % 5) + (i % 3) * 2, 94, "#fbf3e4");
      break;
    }
    case "luma": {
      const ink = "#241f28",
        rose = "#fd5c37";
      rect("Paper", 540, 540, 944, 944, ink, { rx: 38 });
      const sun = fig("Solar", "sun", 540, 436, 582, "#ffc343", { count: 18, core: 70 });
      keys(sun, "rotation", [0, 40], "linear");
      ball("Corona", 540, 436, 406, ["#fff39c", rose]);
      for (let i = 0; i < 5; i++) {
        const lane = fig(
          "Tide " + (i + 1),
          "wave",
          540,
          473 + i * 48,
          343,
          i % 2 ? "#ffebd1" : ink,
          { count: 7, amp: 16, thick: 21 },
          { scaleX: 1.23, scaleY: 0.94 },
        );
        keys(lane, "x", [540, i % 2 ? 498 : 577, 540]);
      }
      label("SOLAR", 540, 828, 153, "#ffefd6");
      label("W O R K S      /      2 4", 540, 939, 33, "#ffc343", 500);
      break;
    }
    case "marks": {
      const f = ["gear", "bolt", "pin", "heart", "starburst", "cloud"];
      const colors = ["#313c70", "#5a45c4", "#e04e29", "#ee8650", "#19806a", "#363451"];
      for (const [i, k] of f.entries()) {
        const x = 240 + (i % 3) * 360,
          y = 217 + Math.floor(i / 3) * 346;
        rect(k + " • chip", x, y, 303, 294, colors[i], { rx: 64 });
        const mark = fig(k, k, x, y, 176, i % 3 === 0 ? "#ffed8b" : "#fbf4e4");
        keys(mark, "rotation", [0, i % 2 ? -13 : 14, 0]);
      }
      break;
    }
    case "loader": {
      for (let i = 0; i < 3; i++) {
        const dot = fig(
          "Phase " + (i + 1),
          "arc",
          256,
          256,
          442 - i * 103,
          ["#7c54fc", "#ff725b", "#42ce9e"][i],
          { span: 256 - i * 46, inner: 84 - i * 6, angle: 115 * i },
        );
        keys(dot, "rotation", [0, 360 * (i + 1) * (i % 2 ? -1 : 1)], "linear");
      }
      const inner = fig("Origin", "spark", 256, 256, 128, "#faad29");
      keys(inner, "rotation", [0, 180], "linear");
      break;
    }
  }
  return doc;
}
