/** Beacon · 潮汐航标. A four-second loop made entirely from Studio layers.
 * The three beacons use a linked graphic; the gull swaps two exposed poses.
 * Every path and gradient is authored here, without images or remote fonts. */
import { blankDocument } from "./scene.js";
import { createElement, geometryChanged } from "./elements.js";
import { parseContours } from "./curves.js";
import { artwork } from "./symbols.js";
import { ramp } from "./atelier.js";

const ink = "#091b30",
  night = "#102944",
  ivory = "#fff2c8",
  orange = "#ff714c";
const keys = (vs, e = "sine") => vs.map((v, i) => ({ v, t: (4 * i) / (vs.length - 1), e }));
const gradient = (colors, fade = [], dir = "y") => {
  const g = ramp(colors, dir === "r" ? "radial" : "linear");
  Object.assign(
    g,
    dir === "y"
      ? { x1: 0.5, y1: 0, x2: 0.5, y2: 1 }
      : dir === "r"
        ? { x1: 0.5, y1: 0.5, x2: 1, y2: 0.5 }
        : { x1: 0, y1: 0.5, x2: 1, y2: 0.5 },
  );
  for (const [i, v] of fade.entries()) g.stops[i].opacity = v;
  return g;
};
export function beacon(locale = "zh") {
  const name = (zh, en) => (locale === "zh" ? zh : en);
  const d = blankDocument();
  d.name = name("潮汐航标", "Beacon");
  Object.assign(d.canvas, { width: 1280, height: 720, duration: 4, fps: 24, background: ink });
  const add = (type, n, props) => {
    const el = createElement(type, {
      id: "beacon-" + (d.elements.length + 1),
      name: n,
      stroke: null,
      ...props,
    });
    d.elements.push(el);
    return el;
  };
  const box = (n, x, y, w, h, fill, o = {}) => add("rect", n, { x, y, w, h, fill, ...o });
  const sun = (n, x, y, r, fill, o = {}) => add("ellipse", n, { x, y, w: 2 * r, h: 2 * r, fill, ...o });
  function path(n, data, fill, o = {}) {
    const el = add("path", n, { x: 0, y: 0, fill, contours: parseContours(data), ...o });
    geometryChanged(el);
    delete el._geometry;
    return el;
  }
  const line = (n, data, color, width, o = {}) =>
    path(n, data, null, { stroke: color, strokeWidth: width, ...o });
  const hill = name("远岬", "Headland"),
    glow = name("余晖", "Afterglow"),
    light = name("塔灯", "Beacon"),
    boat = name("晚帆", "Sail"),
    water = name("涟漪", "Ripples");
  box(name("天色", "Dusk"), 640, 360, 1280, 720, night, {
    gradient: gradient(["#07192f", "#1f5372", "#f88d73", "#ffc085", "#59456b"]),
    locked: true,
  });
  sun(glow, 465, 347, 389, orange, {
    gradient: gradient(["#ffbc71", "#ff8873", "#ff6269"], [0.72, 0.28, 0], "r"),
  });
  sun(glow + " II", 465, 338, 190, ivory, {
    gradient: gradient(["#fff3c0", "#ffce7c", "#ff8173"]),
    keys: { y: keys([338, 348, 338]) },
  });
  sun(name("晕环", "Halo"), 465, 338, 213, null, { stroke: "#ffde9c", strokeWidth: 1.2, opacity: 0.46 });
  let seed = 8145,
    stars = "";
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 115; i++) {
    const x = Math.round(rand() * 1280),
      y = Math.round(rand() * 226),
      a = i % 9 ? 1 : 2;
    if ((x - 465) ** 2 + (y - 338) ** 2 < 38500) continue;
    stars += `M${x} ${y - a}l${a} ${a} -${a} ${a} -${a} -${a}Z `;
  }
  path(name("星尘", "Stardust"), stars, "#f6eaaf", {
    opacity: 0.75,
    keys: { opacity: keys([0.75, 0.38, 0.75]) },
  });
  const cloud =
    "M-300 12 Q-274 -1 -232 0 Q-195 -10 -164 -6 C-122 -35 -53 -29 -29 -9 Q19 -13 43 2 L115 8 L60 12Z M-125 18L34 17L138 23L-128 21Z";
  path(name("薄云", "Cirrus"), cloud, "#fbe1b3", {
    x: 204,
    y: 246,
    opacity: 0.38,
    keys: { x: keys([204, 259, 204]) },
  });
  path(name("流云", "Cloudbank"), cloud, "#efa09b", {
    x: 1140,
    y: 276,
    scaleX: 1.4,
    scaleY: 1.2,
    opacity: 0.47,
    keys: { x: keys([1140, 1073, 1140]) },
  });
  path(
    hill + " I",
    "M0 372L75 349L174 400L257 369L304 378L399 345L438 359L489 343L574 381L641 366L694 334L759 348L858 290L927 335L1044 340L1188 281L1280 310V468H0Z",
    "#976679",
  );
  path(
    hill + " II",
    "M0 328L52 342L89 365L125 354L212 389L244 392L325 412L407 404L473 378L589 413L692 390L726 395L782 369L840 361L1110 296L1280 337V468H0Z",
    "#55516b",
  );
  path(
    hill + " III",
    "M0 366L98 382L186 421L265 408L345 428L386 442L554 451L695 411L805 402L948 365L1280 382V462H0Z",
    "#253e59",
  );
  box(name("海域", "Water"), 640, 585, 1280, 270, "#164261", {
    gradient: gradient(["#47a4ae", "#1b647c", "#0c3854", "#081c36"]),
    locked: true,
  });
  path(
    glow + " III",
    "M251 450H632L570 476L629 486L518 492L558 505L475 508L533 546L420 522L311 539L340 512L262 498L324 485Z",
    ivory,
    {
      gradient: gradient(["#fee0a6", "#ff9e68", "#50aca9"], [0.95, 0.66, 0.09]),
      keys: { opacity: keys([0.9, 0.68, 0.9]) },
    },
  );
  let ripples = "",
    sparkles = "";
  for (let i = 0; i < 66; i++) {
    const x = Math.round(rand() * 1210),
      y = 454 + Math.round(rand() ** 2 * 128),
      n = Math.round(12 + rand() * 83);
    ripples += `M${x} ${y}h${n} `;
    if (i % 2 === 0)
      sparkles += `M${Math.round(251 + rand() * 323)} ${y + 1}h${Math.round(8 + rand() * 65)} `;
  }
  line(water, ripples, "#82d8ce", 1.8, { opacity: 0.5, keys: { x: keys([0, -18, 0]) } });
  line(glow + " IV", sparkles, "#ffe8aa", 2.3, {
    opacity: 0.8,
    keys: { x: keys([0, 17, 0]), opacity: keys([0.85, 0.4, 0.85, 0.35, 0.85]) },
  });
  path(
    hill + " IV",
    "M578 513L622 474L676 455L725 413L789 398L836 364L898 350L981 359L1043 382L1088 400L1144 394L1200 420L1280 427V592L1060 570L850 541L738 547Z",
    ink,
  );
  path(
    name("山脊", "Ridge"),
    "M578 513L622 474L676 455L725 413L789 398L836 364L898 350L931 352L849 386L816 410L754 434L688 483L634 499Z",
    "#37506a",
  );
  path(
    name("岩面", "Cliffs"),
    "M691 499L756 439L820 420L800 457L873 409L936 376L912 438L847 462L840 487L780 480L745 515Z M1021 414L1064 418L1096 448L1141 444L1072 478L1087 493L984 470Z",
    "#152e48",
  );
  // Lighthouse: a painted taper, a shadow face and an open lantern.
  path(name("塔身", "Tower"), "M865 364L883 192H943L962 364Z", ivory);
  path(name("朱红腰线", "Bands"), "M878 236H948L951 271H875ZM871 308H956L960 344H868Z", orange);
  path(name("背光面", "Shadow"), "M918 191H943L962 364H929Z", "#48274b", { opacity: 0.48 });
  path(
    name("门窗", "Windows"),
    "M892 364V334Q901 319 910 334V364ZM901 282H910V297H901ZM901 210H910V225H901Z",
    night,
  );
  path(
    name("灯室", "Lantern"),
    "M873 190H954L948 202H879ZM882 150H944V187H882ZM873 151L912 125L953 151Z",
    ink,
  );
  box(light + " I", 913, 169, 48, 30, "#ffb352");
  line(
    name("栏杆", "Rail"),
    "M913 108V127M866 188H961V171H950M866 171H879M882 172V188M906 152V187M921 152V187M944 172V188",
    ink,
    3,
  );
  path(name("扫光", "Light sweep"), "M-6 -8L-990 -128V115L-6 8Z", "#ffe79e", {
    x: 913,
    y: 169,
    gradient: gradient(["#fff7ad", "#ffde7b", "#ffefb6"], [0, 0.13, 0.78], "x"),
    keys: { rotation: keys([-9, 6, -9]), opacity: keys([0.5, 0.93, 0.5]) },
  });
  sun(light + " II", 913, 169, 83, ivory, {
    gradient: gradient(["#fffebb", "#ffb537", "#ff6d00"], [0.9, 0.3, 0], "r"),
    keys: { opacity: keys([0.65, 1, 0.65, 1, 0.65]) },
  });
  sun(light + " III", 913, 169, 10, "#fffddd", {
    keys: { scaleX: keys([0.8, 1.3, 0.8, 1.3, 0.8]), scaleY: keys([0.8, 1.3, 0.8, 1.3, 0.8]) },
  });
  path(name("守塔人小屋", "Keeper’s cottage"), "M1021 383V342L1050 317L1078 342V395Z", ivory);
  path(name("砖瓦", "Roof"), "M1010 343L1050 306L1090 343L1079 344L1050 319L1021 343Z", "#fd734e");
  box(name("暖窗", "Window"), 1049, 360, 14, 18, "#ffab45");
  let trees = "";
  for (const [x, y, h] of [
    [801, 397, 92],
    [837, 380, 60],
    [977, 383, 128],
    [1003, 388, 87],
    [1124, 413, 77],
    [1163, 428, 146],
    [1226, 442, 91],
    [1270, 455, 169],
  ]) {
    const contour = [
      [0, -1],
      [0.14, -0.58],
      [0.07, -0.61],
      [0.19, -0.31],
      [0.1, -0.35],
      [0.23, -0.07],
      [0.043, -0.1],
      [0.043, 0.04],
      [-0.043, 0.04],
      [-0.043, -0.1],
      [-0.23, -0.07],
      [-0.1, -0.35],
      [-0.19, -0.31],
      [-0.07, -0.61],
      [-0.14, -0.58],
    ];
    trees +=
      "M" +
      contour.map(([a, b]) => [Math.round(x + a * h), Math.round(y + b * h)].join(" ")).join("L") +
      "Z ";
  }
  path(name("松影", "Pines"), trees, ink);
  const hull = {
    x: 357,
    y: 549,
    keys: {
      x: keys([357, 389, 357]),
      y: keys([549, 543, 549, 543, 549]),
      rotation: keys([-2.3, 2, -2.3, 2, -2.3]),
    },
  };
  for (const [tag, data, fill] of [
    ["I", "M-80 -9L80 -9L56 10H-53Z M0 -9V-138H4V-9Z", ink],
    ["II", "M-4 -132Q-61 -74 -66 -18H-4Z", ivory],
    ["III", "M10 -105L63 -18H10Z M4 -138L35 -127L4 -120Z", orange],
    ["IV", "M-49 -34L-42 -46L-5 -46V-34Z", "#ffc576"],
  ]) {
    path(boat + " " + tag, data, fill, { ...structuredClone(hull), group: "boat", groupName: boat });
  }
  const wave = "M-108 0 Q20 -30 158 6T442 4T724 9T1000 7T1380 -8V210H-108Z";
  path(name("轻浪", "Swell"), wave, "#105375", {
    y: 590,
    keys: { x: keys([0, -46, 0]), y: keys([590, 580, 590]) },
  });
  path(
    name("波峰", "Foam"),
    "M-7 578C97 544 212 647 354 582Q256 663 -7 611Z M555 609Q687 565 844 612Q657 591 555 609Z",
    "#46bcbc",
  );
  path(name("暗流", "Current"), wave, night, {
    y: 642,
    keys: { x: keys([-87, 0, -87]), y: keys([642, 631, 642]) },
  });
  line(water + " II", "M-15 624Q142 662 318 623T651 634T983 636T1340 627", "#45a0ae", 3, {
    opacity: 0.6,
    keys: { x: keys([0, -40, 0]) },
  });
  path(
    name("近礁", "Shore"),
    "M0 689L94 672L178 702L246 710L381 720H0ZM653 720L761 689L810 664L931 642L993 605L1071 616L1150 588L1222 541L1280 506V720Z",
    ink,
  );
  const starName = name("引航星", "Navigator");
  for (const [i, x, y, r] of [
    [1, 217, 141, 1],
    [2, 632, 102, 0.71],
    [3, 731, 262, 0.8],
    [4, 1097, 99, 0.62],
  ]) {
    const el = path(starName + " " + i, "M0 -16Q1 -1 12 0Q1 1 0 16Q-1 1 -12 0Q-1 -1 0 -16Z", ivory, {
      x,
      y,
      scaleX: r,
      scaleY: r,
      symbolId: "guide-star",
      keys: { opacity: keys([1, 0.35, 1, 0.35, 1]), rotation: keys([0, 12, 0]) },
    });
    if (i === 1) d.symbols = [{ id: "guide-star", name: starName, art: artwork(el) }];
  }
  // A pair of exposed bird drawings, alternating on threes, independent of transform.
  for (const i of [0, 1]) {
    const cels = Array.from({ length: 32 }, (_, k) => ({ t: k / 8, blank: k % 2 !== i }));
    path(
      name("燕鸥", "Tern") + " " + (i + 1),
      i
        ? "M-45 -4Q-10 -21 0 9Q11 -16 42 -2Q15 -9 0 18Q-15 -9 -45 -4Z"
        : "M-45 -17Q-13 -16 0 0Q12 -18 42 -15Q16 -11 0 10Q-14 -10 -45 -17Z",
      ink,
      {
        x: 453,
        y: 291,
        cels,
        keys: { x: keys([420, 537, 420]), y: keys([291, 236, 291]), rotation: keys([0, 8, 0]) },
      },
    );
  }
  line(name("流星轨迹", "Orbit"), "M109 190Q282 21 548 73Q723 95 770 210", "#fff0bb", 2, {
    opacity: 0.57,
    dashArray: [3, 10],
    keys: { dashOffset: keys([0, -52], "linear") },
  });
  d.markers = [
    { at: 0, name: name("晚潮", "Dusk") },
    { at: 2, name: name("引航", "Signal") },
    { at: 3, name: name("归港", "Home") },
  ];
  d.time = 1.25;
  d.selection = [d.elements.at(-3).id];
  return d;
}
