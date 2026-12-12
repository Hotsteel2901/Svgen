/** "Eclipse orbit" — an editable, deterministic 3-second loop.
 * All the paths, gradients and tracks are ordinary project data; there is no
 * special demo renderer. The cutout in the foreground orbit is part of its d. */
import { blankDocument } from "./scene.js";
import { createElement, geometryChanged } from "./elements.js";
import { parseContours } from "./curves.js";
import { newGradient } from "./gradient.js";
import { bi } from "../i18n/index.js";

const n = (x) => +x.toFixed(3);
const ellipse = (x, y, w, h = w) =>
  `M${x - w} ${y} a${w} ${h} 0 1 0 ${w * 2} 0 a${w} ${h} 0 1 0 -${w * 2} 0 Z `;
const glint = (x, y, r) =>
  `M${x - r} ${y} q${r} 0 ${r} -${r * 1.55} q0 ${r * 1.55} ${r} ${r * 1.55} q-${r} 0 -${r} ${r * 1.55} q0 -${r * 1.55} -${r} -${r * 1.55}Z `;
function field() {
  let seed = 7841;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let data = "";
  for (let i = 0; i < 168; i++) {
    const x = n(1210 * (rand() - 0.5)),
      y = n(655 * (rand() - 0.5)),
      r = n(0.55 + rand() ** 4 * 1.9);
    if (Math.hypot(x, y) < 252) continue;
    data += `M${x} ${y - r}l${r} ${r} -${r} ${r} -${r} -${r} Z `;
  }
  for (const p of [
    [-501, -55, 6],
    [-339, -223, 10],
    [-228, 198, 7],
    [271, -180, 6],
    [332, 98, 10],
    [536, 78, 5],
    [458, 234, 4],
    [-423, 271, 5],
  ])
    data += glint(...p);
  data += ellipse(0, 0, 263) + ellipse(0, 0, 262.2) + ellipse(0, 0, 294) + ellipse(0, 0, 293.5);
  for (let i = 0; i < 72; i++) {
    const a = (i * Math.PI) / 36,
      dx = Math.cos(a),
      dy = Math.sin(a);
    const length = i % 6 ? 3.5 : 10;
    const pt = (r, j) => n(dx * r - dy * j) + " " + n(dy * r + dx * j);
    data += `M${pt(298, -0.65)}L${pt(298, 0.65)} ${pt(298 + length, 0.65)} ${pt(298 + length, -0.65)}Z`;
  }
  data += ellipse(-207.9, -207.9, 8) + ellipse(194, 177.6, 5) + ellipse(419, -62, 14) + ellipse(419, -62, 12);
  return data;
}

function gradient(type, coords, stops) {
  return {
    ...newGradient(type),
    ...coords,
    stops: stops.map(([offset, color, opacity = 1]) => ({ offset, color, opacity })),
  };
}
function loop(first, mid, curve = [0.42, 0, 0.58, 1]) {
  return [first, mid, first].map((v, i) => ({ t: 1.5 * i, v, e: "bezier", b: curve.slice() }));
}

export function eclipse() {
  const doc = blankDocument();
  doc.name = bi("日蚀轨道", "Eclipse orbit");
  doc.snap = false;
  const make = (id, type, name, config) =>
    createElement(type, { id, name, x: 640, y: 360, stroke: null, ...config });
  const sky = make("eclipse-night", "rect", bi("夜幕 · 日冕", "Night · Corona"), {
    locked: true,
    w: 1280,
    h: 720,
    fill: "#0c122b",
    gradient: gradient(
      "radial",
      { x1: 0.5, y1: 0.5, x2: 1.46, y2: 0.5, matrix: [0.5625, 0, 0, 1, 0.21875, 0] },
      [
        [0, "#f78870"],
        [0.3, "#ffac75"],
        [0.336, "#b14a55"],
        [0.39, "#663053"],
        [0.49, "#302658"],
        [0.72, "#141738"],
        [1, "#090d24"],
      ],
    ),
  });
  const stars = make("eclipse-stars", "path", bi("星图 · 天球刻度", "Star chart · Bearings"), {
    contours: parseContours(field()),
    fillRule: "evenodd",
    fill: "#e8baff",
    stroke: null,
    opacity: 0.78,
    gradient: gradient("linear", { x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.77 }, [
      [0, "#bcbdff"],
      [0.35, "#ffdebc"],
      [0.65, "#ffae87"],
      [1, "#9fc8ff"],
    ]),
    keys: { rotation: loop(-1.3, 1.3), opacity: loop(0.78, 0.5) },
  });
  geometryChanged(stars);
  const sun = make("eclipse-sun", "ellipse", bi("太阳 · 光球", "Sun · Photosphere"), {
    w: 436,
    h: 436,
    fill: "#ffc261",
    gradient: gradient("radial", { x1: 0.56, y1: 0.62, x2: 1.16, y2: 0.62 }, [
      [0, "#cc2352"],
      [0.48, "#fa4e43"],
      [0.67, "#ff8444"],
      [0.79, "#ffb850"],
      [0.91, "#ffe193"],
      [1, "#fffad5"],
    ]),
    stroke: "#fff6cd",
    strokeWidth: 2.4,
    keys: { strokeWidth: loop(2.4, 9.5) },
  });
  const moon = make("eclipse-moon", "ellipse", bi("月影 · 掩食", "Moon · Transit"), {
    x: 714,
    y: 393,
    w: 407,
    h: 407,
    fill: "#201744",
    stroke: "#dcacff",
    strokeWidth: 1.6,
    strokeOpacity: 0.76,
    gradient: gradient("radial", { x1: 0.69, y1: 0.7, x2: 1.46, y2: 0.7 }, [
      [0, "#090f27"],
      [0.53, "#151640"],
      [0.76, "#312464"],
      [0.89, "#654187"],
      [0.985, "#a66492"],
      [1, "#f0ad9c"],
    ]),
    keys: {
      x: loop(714, 634, [0.45, 0, 0.23, 1]),
      y: loop(393, 360, [0.45, 0, 0.23, 1]),
      rotation: loop(-9, 28),
    },
  });
  // The two nested ellipses and three crescents are intentionally a single
  // compound path. Pin the orbit to the optical centre, not its bounds.
  const orbit = make("eclipse-orbit", "path", bi("掠日 · 镂空轨道", "Transit · Cutout orbit"), {
    contours: parseContours(
      "M-195 -94 C-570 -54 -602 111 0 111 C557 111 614 -42 198 -88 " +
        "C644 -49 570 121 0 121 C-613 121 -606 -52 -195 -94Z " +
        "M-254 -104 C-612 -42 -648 131 -75 139 C-658 134 -618 -43 -254 -104Z " +
        "M87 139 C621 116 614 -22 384 -75 C615 -27 645 114 87 139Z " +
        ellipse(-353, 66, 17) +
        ellipse(-353, 66, 10) +
        ellipse(385, 49, 10) +
        ellipse(446, -21, 3.5) +
        glint(246, 97, 12) +
        glint(-468, -3, 9),
    ),
    fillRule: "evenodd",
    fill: "#fff5d1",
    stroke: "#ffe1b9",
    strokeWidth: 0.9,
    strokeOpacity: 0.7,
    gradient: gradient("linear", { x1: 0, y1: 0.5, x2: 1, y2: 0.5 }, [
      [0, "#ad95ff"],
      [0.22, "#ffd2bc"],
      [0.52, "#fffae0"],
      [0.85, "#ffac8c"],
      [1, "#b888ff"],
    ]),
    rotation: -18,
    keys: { rotation: loop(-18, -11, [0.42, 0, 0.18, 1]), strokeWidth: loop(0.9, 2.7) },
  });
  geometryChanged(orbit);
  doc.elements = [sky, stars, sun, moon, orbit];
  return doc;
}
