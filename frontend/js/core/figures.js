/**
 * A figure is an ordinary editable path with an optional, bounded recipe.
 * We keep cubic geometry in the project and the SVG, not references to a
 * renderer plugin. Old v3 readers still draw the shape. Regeneration always
 * starts from the 100-unit design space, never from a previous approximation.
 */
import { contourBounds, contoursData, mapContours, parseContours } from "./curves.js";
import { clamp } from "./util.js";

const rad = Math.PI / 180,
  coords = (p) => p.map((n) => +n.toFixed(7)).join(" ");
const points = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const polar = (radius, degrees) => [radius * Math.cos(degrees * rad), radius * Math.sin(degrees * rad)];
const interp = (p, q, t) => p.map((n, i) => n + (q[i] - n) * t);

function outline(pts, rounding = 0) {
  if (!rounding) return "M " + pts.map(coords).join(" L ") + " Z";
  const n = pts.length,
    r = rounding / 200;
  return (
    pts
      .map((v, i) => {
        const a = interp(v, pts[(i + n - 1) % n], r),
          b = interp(v, pts[(i + 1) % n], r);
        return (i ? " L " : "M ") + coords(a) + " Q " + coords(v) + " " + coords(b);
      })
      .join("") + " Z"
  );
}

// Quarter arcs at most. Do not use a flattened arc: the Bézier controls
// are the same on screen, in the node editor, in exported SVG and in raster.
function arc(r, from, sweep, x = 0, y = 0, move = "M") {
  const count = Math.ceil(Math.abs(sweep) / 90),
    step = sweep / count;
  const pt = (a, k = 0) => {
    const [px, py] = polar(r, a);
    return coords([x + px - k * py, y + py + k * px]);
  };
  const c = (4 / 3) * Math.tan((rad * step) / 4);
  let s = move + " " + pt(from);
  for (let i = 0; i < count; i++) {
    const a = from + i * step;
    s += " C " + pt(a, c) + " " + pt(a + step, -c) + " " + pt(a + step);
  }
  return s;
}
const circle = (r, x = 0, y = 0) => arc(r, -90, 360, x, y) + " Z ";
const ring = (inner, span, angle) => {
  if (span === 360) return circle(50) + (inner > 0 ? circle(inner) : "");
  return (
    arc(50, angle, span) + (inner > 0 ? " " + arc(inner, angle + span, -span, 0, 0, "L") : " L 0 0") + " Z "
  );
};
function gear({ count, depth, bore }) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    for (const [u, r] of [
      [-0.44, 50 - depth],
      [-0.3, 50 - depth],
      [-0.22, 50],
      [0.22, 50],
      [0.3, 50 - depth],
      [0.44, 50 - depth],
    ])
      pts.push(polar(r, (360 * (i + u)) / count - 90));
  }
  return outline(pts) + " " + circle(bore);
}
function spiral({ turns, inner }) {
  const n = turns * 12,
    dh = 2 * Math.PI * turns,
    dr = 50 - inner;
  const pt = (i, t = 0) => {
    const r = inner + (dr * i) / n,
      a = (i * dh) / n - Math.PI / 2,
      c = Math.cos(a),
      s = Math.sin(a);
    return coords([
      r * c + (t * (dr * c - r * dh * s)) / (3 * n),
      r * s + (t * (dr * s + r * dh * c)) / (3 * n),
    ]);
  };
  return "M " + pt(0) + points(n, (i) => " C " + pt(i, 1) + " " + pt(i + 1, -1) + " " + pt(i + 1)).join("");
}
function wave(n, amp, thick) {
  const f = (i, t, y) => coords([-50 + (100 * (i + t)) / n, y]);
  const lane = (y, flip) =>
    points(n, (j) => {
      const i = flip ? n - 1 - j : j,
        high = y + amp * (i % 2 ? 1 : -1);
      return (
        " C " +
        f(i, flip ? 0.75 : 0.25, high) +
        " " +
        f(i, flip ? 0.25 : 0.75, high) +
        " " +
        f(i, flip ? 0 : 1, y)
      );
    }).join("");
  return (
    "M " +
    f(0, 0, -thick / 2) +
    lane(-thick / 2, false) +
    " L " +
    f(n, 0, thick / 2) +
    lane(thick / 2, true) +
    " Z"
  );
}

const prop = (key, zh, en, min, max, value, step = 1) => ({ key, zh, en, min, max, value, step });
const count = (n, min = 3, max = 24) => prop("count", "数量", "Count", min, max, n);
const depth = (n, min = 1, max = 38) => prop("depth", "深度", "Depth", min, max, n);
const angle = prop("angle", "起始角 °", "Start °", -360, 360, -90);
const sweep = (n) => prop("span", "扫角 °", "Sweep °", 5, 360, n);
const inner = (n) => prop("inner", "内径 %", "Inner %", 5, 95, n);
const round = (n) => prop("round", "圆角 %", "Round %", 0, 98, n);
const thick = (n) => prop("thick", "厚度 %", "Width %", 6, 72, n);
const head = (n) => prop("head", "箭头 %", "Head %", 12, 47, n);
const layer = (kind, zh, en, cat, params, draw, aspect = 1, open = false) => ({
  kind,
  zh,
  en,
  cat,
  params,
  draw,
  aspect,
  open,
});
const star = (count, ratio, turn = -90) =>
  points(count * 2, (i) => polar(i % 2 ? ratio / 2 : 50, turn + (180 * i) / count));

export const FIGURES = [
  layer("soft-poly", "圆角多边形", "Soft polygon", "geometry", [count(6, 3, 32), round(28)], (p) =>
    outline(
      points(p.count, (i) => polar(50, (360 * i) / p.count - 90)),
      p.round,
    ),
  ),
  layer("spark", "闪光", "Spark", "geometry", [count(4, 3, 12), inner(15)], (p) => {
    const pts = points(p.count, (i) => polar(50, (360 * i) / p.count - 90));
    return (
      "M " +
      coords(pts[0]) +
      pts
        .map((a, i) => {
          const b = pts[(i + 1) % p.count];
          return (
            " C " +
            coords(interp([0, 0], a, p.inner / 100)) +
            " " +
            coords(interp([0, 0], b, p.inner / 100)) +
            " " +
            coords(b)
          );
        })
        .join("") +
      " Z"
    );
  }),
  layer("starburst", "圆角星芒", "Soft star", "geometry", [count(5, 3, 32), inner(45), round(16)], (p) =>
    outline(star(p.count, p.inner), p.round),
  ),
  layer("rosette", "花瓣", "Rosette", "geometry", [count(8), inner(40), round(92)], (p) =>
    outline(star(p.count, p.inner), p.round),
  ),
  layer(
    "gear",
    "齿轮",
    "Gear",
    "geometry",
    [count(12, 5, 32), depth(10, 3, 18), prop("bore", "孔半径", "Bore", 3, 30, 15)],
    gear,
  ),
  layer("ring", "圆环", "Ring", "geometry", [inner(68)], (p) => ring(p.inner / 2, 360, -90)),
  layer("pie", "扇形", "Sector", "geometry", [sweep(245), angle], (p) => ring(0, p.span, p.angle)),
  layer("arc", "圆弧带", "Arc band", "geometry", [inner(72), sweep(260), angle], (p) =>
    ring(p.inner / 2, p.span, p.angle),
  ),
  layer(
    "dial",
    "刻度盘",
    "Dial",
    "geometry",
    [count(24, 3, 72), inner(74), prop("gap", "间隔 %", "Gap %", 10, 90, 63)],
    (p) =>
      points(p.count, (i) =>
        ring(p.inner / 2, (360 / p.count) * (1 - p.gap / 100), (i * 360) / p.count - 90),
      ).join(" "),
  ),
  layer(
    "sun",
    "旭日",
    "Sun",
    "geometry",
    [count(12, 5, 32), prop("core", "核心 %", "Core %", 12, 73, 58)],
    (p) =>
      circle(p.core / 2) +
      points(p.count, (i) => {
        const a = (360 * i) / p.count;
        return outline([polar(38, a - 88 / p.count), polar(50, a), polar(38, a + 88 / p.count)]);
      }).join(" "),
  ),
  layer("cross", "十字", "Plus", "geometry", [thick(32), round(12)], (p) => {
    const a = p.thick / 2;
    return outline(
      [
        [-a, -50],
        [a, -50],
        [a, -a],
        [50, -a],
        [50, a],
        [a, a],
        [a, 50],
        [-a, 50],
        [-a, a],
        [-50, a],
        [-50, -a],
        [-a, -a],
      ],
      p.round,
    );
  }),
  layer(
    "squircle",
    "超椭圆",
    "Squircle",
    "geometry",
    [prop("tension", "张力 %", "Tension %", 12, 98, 82)],
    (p) => {
      const a = p.tension / 2;
      return `M 0 -50 C ${a} -50 50 -${a} 50 0 S ${a} 50 0 50 S -50 ${a} -50 0 S -${a} -50 0 -50 Z`;
    },
  ),
  layer(
    "radar",
    "同心环",
    "Ripples",
    "geometry",
    [count(4, 2, 12), prop("density", "占空比 %", "Duty %", 10, 95, 46)],
    (p) => {
      const gap = 50 / p.count,
        w = (gap * p.density) / 100;
      return points(p.count, (i) => circle(50 - gap * i) + circle(50 - gap * i - w)).join(" ");
    },
  ),
  layer(
    "lattice",
    "点阵",
    "Dot grid",
    "geometry",
    [count(6, 2, 12), prop("rows", "行数", "Rows", 2, 12, 6), prop("size", "直径 %", "Size %", 5, 100, 62)],
    (p) => {
      const gap = 100 / Math.max(p.count, p.rows);
      return points(p.count * p.rows, (i) =>
        circle(
          (gap * p.size) / 200,
          ((i % p.count) - (p.count - 1) / 2) * gap,
          (Math.floor(i / p.count) - (p.rows - 1) / 2) * gap,
        ),
      ).join(" ");
    },
  ),
  layer("bloom", "团花", "Bloom", "geometry", [count(6, 3, 18), inner(56)], (p) => {
    const step = 360 / p.count;
    const base = (a) => polar(p.inner / 2, a);
    return (
      "M " +
      coords(base(-90 - step / 2)) +
      points(p.count, (i) => {
        const a = i * step - 90;
        return (
          " C " +
          coords(polar(64, a - step * 0.46)) +
          " " +
          coords(polar(64, a + step * 0.46)) +
          " " +
          coords(base(a + step / 2))
        );
      }).join(" ") +
      " Z"
    );
  }),
  layer(
    "kite",
    "菱形",
    "Kite",
    "geometry",
    [prop("peak", "重心 %", "Centre %", 12, 88, 36), round(5)],
    (p) =>
      outline(
        [
          [0, -50],
          [50, p.peak - 50],
          [0, 50],
          [-50, p.peak - 50],
        ],
        p.round,
      ),
    0.84,
  ),
  layer(
    "trapezoid",
    "梯形",
    "Trapezoid",
    "geometry",
    [prop("top", "上边 %", "Top %", 2, 100, 60), round(12)],
    (p) =>
      outline(
        [
          [-p.top / 2, -50],
          [p.top / 2, -50],
          [50, 50],
          [-50, 50],
        ],
        p.round,
      ),
    1.35,
  ),
  layer(
    "heart",
    "心形",
    "Heart",
    "symbol",
    [prop("notch", "凹口", "Notch", 6, 48, 23)],
    (p) =>
      `M 0 ${p.notch - 50} C 22 -69 62 -39 46 -6 Q 38 13 0 47 Q -38 13 -46 -6 C -62 -39 -22 -69 0 ${p.notch - 50} Z`,
  ),
  layer(
    "drop",
    "水滴",
    "Drop",
    "symbol",
    [prop("bulge", "饱满度", "Fullness", 12, 70, 42)],
    (p) => `M 0 -50 C 9 -29 ${p.bulge} -6 38 15 C 33 60 -33 60 -38 15 C -${p.bulge} -6 -9 -29 0 -50 Z`,
  ),
  layer(
    "crescent",
    "新月",
    "Crescent",
    "symbol",
    [prop("phase", "月相", "Phase", 0, 72, 20)],
    (p) =>
      `M 20 -48 C -13 -56 -45 -31 -45 0 C -45 31 -13 56 20 48 C ${p.phase - 53} 33 ${p.phase - 53} -33 20 -48 Z`,
  ),
  layer(
    "pin",
    "图钉",
    "Location pin",
    "symbol",
    [prop("hole", "孔半径", "Radius", 3, 27, 14)],
    (p) =>
      "M 0 50 C -8 34 -35 12 -35 -15 C -35 -62 35 -62 35 -15 C 35 12 8 34 0 50 Z " + circle(p.hole, 0, -15),
  ),
  layer(
    "shield",
    "盾牌",
    "Shield",
    "symbol",
    [depth(13, 1, 32)],
    (p) => `M 0 -50 L 43 ${p.depth - 50} V -5 Q 43 30 0 50 Q -43 30 -43 -5 V ${p.depth - 50} Z`,
  ),
  layer(
    "finder",
    "取景框",
    "Viewfinder",
    "symbol",
    [prop("length", "边长", "Arm length", 18, 48, 32), thick(25)],
    (p) => {
      const w = (p.length * p.thick) / 100,
        l = p.length;
      const frame = [
        [0, 0],
        [l, 0],
        [l, w],
        [w, w],
        [w, l],
        [0, l],
      ];
      return [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ]
        .map(([x, y]) => outline(frame.map(([i, j]) => [x * (50 - i), y * (50 - j)])))
        .join(" ");
    },
  ),
  layer(
    "tag",
    "吊牌",
    "Price tag",
    "symbol",
    [prop("hole", "孔半径", "Radius", 2, 13, 8), prop("tip", "斜边 %", "Slope %", 20, 50, 33)],
    (p) =>
      outline(
        [
          [-50, -50],
          [50 - p.tip, -50],
          [50, 0],
          [50 - p.tip, 50],
          [-50, 50],
        ],
        9,
      ) +
      " " +
      circle(p.hole, 24, 0),
    1.35,
  ),
  layer("check", "对勾", "Tick", "symbol", [prop("thick", "厚度", "Weight", 5, 29, 18), round(10)], (p) => {
    const w = p.thick / Math.SQRT2;
    return outline(
      [
        [-50, 1],
        [-50 + w, 1 - w],
        [-14, 37 - 2 * w],
        [50 - w, -27 - w],
        [50, -27],
        [-14, 37],
      ],
      p.round,
    );
  }),
  layer("bolt", "闪电", "Lightning", "symbol", [prop("skew", "倾斜", "Slant", 5, 40, 21), round(0)], (p) =>
    outline(
      [
        [p.skew, -50],
        [-35, 5],
        [-4, 5],
        [-p.skew, 50],
        [35, -9],
        [4, -9],
      ],
      p.round,
    ),
  ),
  layer(
    "bubble",
    "对话框",
    "Speech",
    "symbol",
    [prop("tip", "尾尖位置", "Tip", -34, 34, -22), depth(23, 10, 40)],
    (p) => {
      const b = 50 - p.depth;
      return `M -38 -50 H 38 Q 50 -50 50 -36 V ${b - 14} Q 50 ${b} 38 ${b} H ${p.tip + 11} L ${p.tip} 50 L ${p.tip - 4} ${b} H -38 Q -50 ${b} -50 ${b - 14} V -36 Q -50 -50 -38 -50 Z`;
    },
    1.35,
  ),
  layer(
    "ticket",
    "票券",
    "Ticket",
    "symbol",
    [depth(12, 3, 28)],
    (p) => {
      const d = p.depth;
      return `M -50 -50 H 50 V -${d} C ${50 - d * 1.33} -${d} ${50 - d * 1.33} ${d} 50 ${d} V 50 H -50 V ${d} C ${d * 1.33 - 50} ${d} ${d * 1.33 - 50} -${d} -50 -${d} Z`;
    },
    1.7,
  ),
  layer(
    "cloud",
    "云朵",
    "Cloud",
    "symbol",
    [prop("rise", "云顶", "Height", 8, 54, 41)],
    (p) =>
      `M -28 32 C -57 32 -57 -10 -28 -10 C -24 -${p.rise + 14} 21 -${p.rise + 14} 27 -11 C 55 -11 58 32 30 32 Z`,
  ),
  layer(
    "book",
    "书签",
    "Bookmark",
    "symbol",
    [depth(18, 2, 48), round(5)],
    (p) =>
      outline(
        [
          [-50, -50],
          [50, -50],
          [50, 50],
          [0, 50 - p.depth],
          [-50, 50],
        ],
        p.round,
      ),
    0.72,
  ),
  layer(
    "arrow-solid",
    "实心箭头",
    "Block arrow",
    "flow",
    [thick(44), head(38), round(6)],
    (p) => {
      const h = p.thick / 2,
        x = 50 - p.head;
      return outline(
        [
          [-50, -h],
          [x, -h],
          [x, -50],
          [50, 0],
          [x, 50],
          [x, h],
          [-50, h],
        ],
        p.round,
      );
    },
    1.7,
  ),
  layer(
    "arrow-double",
    "双向箭头",
    "Double arrow",
    "flow",
    [thick(42), head(26), round(3)],
    (p) => {
      const h = p.thick / 2,
        x = 50 - p.head;
      return outline(
        [
          [-50, 0],
          [-x, -50],
          [-x, -h],
          [x, -h],
          [x, -50],
          [50, 0],
          [x, 50],
          [x, h],
          [-x, h],
          [-x, 50],
        ],
        p.round,
      );
    },
    2.1,
  ),
  layer("chevron", "折角", "Chevron", "flow", [head(33), round(6)], (p) =>
    outline(
      [
        [-50, -50],
        [50 - p.head, -50],
        [50, 0],
        [50 - p.head, 50],
        [-50, 50],
        [p.head - 50, 0],
      ],
      p.round,
    ),
  ),
  layer(
    "ribbon",
    "飘带",
    "Ribbon",
    "flow",
    [depth(18), round(0)],
    (p) =>
      outline(
        [
          [-50, -50],
          [50, -50],
          [50 - p.depth, 0],
          [50, 50],
          [-50, 50],
          [-50 + p.depth, 0],
        ],
        p.round,
      ),
    2.25,
  ),
  layer(
    "curve-arrow",
    "弧形箭头",
    "Turn arrow",
    "flow",
    [prop("thick", "厚度", "Weight", 5, 30, 15), head(30)],
    (p) => {
      const x = 50 - p.head,
        w = p.thick / 2;
      return `M -49 47 Q -48 ${-17 - w} ${x} ${-17 - w} V -50 L 50 -17 L ${x} 16 V ${-17 + w} Q -25 ${-17 + w} -49 47 Z`;
    },
    1.2,
  ),
  layer(
    "steps",
    "阶梯线",
    "Stairs",
    "flow",
    [count(5, 2, 22), prop("slant", "偏斜 %", "Slant %", -60, 60, 0)],
    (p) => {
      const step = 100 / p.count,
        w = (p.slant / 100) * step;
      return (
        "M -50 50" +
        points(
          p.count,
          (i) => ` H ${-50 + (i + 1) * step - w} L ${-50 + (i + 1) * step} ${50 - (i + 1) * step}`,
        ).join(" ")
      );
    },
    1.2,
    true,
  ),
  layer(
    "wave",
    "波浪段",
    "Wave band",
    "flow",
    [count(6, 1, 24), prop("amp", "振幅", "Amplitude", 2, 48, 35), thick(17)],
    (p) => wave(p.count, p.amp, p.thick),
    2.3,
  ),
  layer(
    "spiral",
    "螺旋",
    "Spiral",
    "flow",
    [prop("turns", "圈数", "Turns", 1, 12, 3), prop("inner", "起始半径", "Radius", 0, 40, 4)],
    (p) => spiral(p),
    1,
    true,
  ),
  layer(
    "zigzag",
    "折线带",
    "Zigzag",
    "flow",
    [count(4, 2, 18), prop("weight", "带宽", "Weight", 4, 42, 28), round(12)],
    (p) => {
      const lane = points(2 * p.count + 1, (i) => [-50 + (100 * i) / (2 * p.count), i % 2 ? -30 : 26]);
      return outline([...lane, ...lane.reverse().map(([x, y]) => [x, y + p.weight])], p.round);
    },
    1.8,
  ),
  layer(
    "equalizer",
    "均衡器",
    "Equalizer",
    "flow",
    [
      count(9, 3, 32),
      prop("phase", "相位 °", "Phase", 0, 360, 45),
      prop("density", "密度 %", "Density %", 12, 98, 68),
    ],
    (p) =>
      points(p.count, (i) => {
        const step = 100 / p.count,
          w = (step * p.density) / 200,
          x = -50 + (i + 0.5) * step;
        const y = 10 + 40 * Math.abs(Math.sin((p.phase + i * 47) * rad));
        return outline([
          [x - w, -y],
          [x + w, -y],
          [x + w, y],
          [x - w, y],
        ]);
      }).join(" "),
    1.6,
  ),
];

export const figureByKind = new Map(FIGURES.map((d) => [d.kind, d]));

export function recipe(kind, args = {}, width = 100, height = 100) {
  const desc = figureByKind.get(kind);
  if (!desc) throw new RangeError("Unknown figure / 未知图形");
  const dim = (v) => {
    if (!Number.isFinite(v) || v <= 0 || v > 1e7) throw new RangeError("Figure size / 图形尺寸");
    return v;
  };
  const params = {};
  for (const spec of desc.params) {
    const input = args[spec.key] ?? spec.value;
    if (!Number.isFinite(input)) throw new TypeError("Figure value / 图形参数");
    params[spec.key] = clamp(Math.round(input / spec.step) * spec.step, spec.min, spec.max);
  }
  return { kind, params, width: dim(width), height: dim(height) };
}
export function figureGeometry(data) {
  const r = recipe(data.kind, data.params, data.width, data.height);
  const d = figureByKind.get(r.kind).draw(r.params);
  const raw = parseContours(d);
  const contours = mapContours(raw, (x, y) => [(x * r.width) / 100, (y * r.height) / 100]);
  const box = contourBounds(contours);
  if (!contours.length || !Number.isFinite(box.w + box.h) || box.w <= 0 || box.h <= 0)
    throw new Error("Figure geometry / 空轮廓");
  return {
    figure: r,
    contours,
    w: Math.max(1, box.w),
    h: Math.max(1, box.h),
    closed: contours.every((c) => c.closed),
  };
}
export function updateFigure(el, params) {
  const prev = el.figure;
  if (!prev) return;
  Object.assign(el, figureGeometry({ ...prev, params: { ...prev.params, ...params } }));
  el._geometry = (el._geometry || 0) + 1;
}
export function matchingRecipe(value, d) {
  if (!value || value.length > 960) return;
  try {
    const shape = figureGeometry(JSON.parse(value));
    if (contoursData(shape.contours) === d) return shape;
  } catch {
    /* untrusted SVG attributes never override valid authored geometry */
  }
}
