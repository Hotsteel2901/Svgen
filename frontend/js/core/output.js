/** Pure export plan. Output dimensions and work range never resize the scene. */
import { sceneToStaticSVG, sceneToSVG } from "./svg-export.js";
import { safeName, clamp } from "./util.js";
import { bi } from "../i18n/index.js";

export const formats = ["svg", "png", "jpg", "webp", "bmp", "gif", "mp4", "webm"];
export function defaults(c) {
  return {
    width: c.width,
    height: c.height,
    fps: c.fps,
    locked: true,
    quality: 92,
    supersample: 2,
    crf: 22,
    src: "canvas",
    color: c.background?.match(/^#[\da-f]{6}$/i)?.[0] || "#ffffff",
    frame: "now",
    svg: "animation",
    range: "all",
    start: 0,
    end: c.duration,
    format: "png",
    engine: "auto",
  };
}

export function outputPlan(doc, opt, caps, online = true) {
  const sequence = opt.format === "png" && opt.frame === "sequence";
  const c = doc.canvas,
    format = sequence ? "zip" : opt.format,
    local = format === "svg";
  const video = ["mp4", "webm"].includes(format),
    gif = format === "gif";
  const animated = sequence || video || gif || (local && opt.svg === "animation");
  const opaque = video || ["bmp", "jpg"].includes(format);
  const bg = opt.src === "canvas" ? c.background : opt.src === "color" ? opt.color : null;
  const background = bg || (opaque ? "#ffffff" : null);
  const time = opt.frame === "first" ? 0 : doc.time;
  const [start, end] = !animated
    ? [time, time]
    : opt.range === "area" && doc.range
      ? doc.range
      : opt.range === "custom"
        ? [opt.start, opt.end]
        : [0, c.duration];
  const duration = end - start;
  const fps = gif ? Math.min(opt.fps, 50) : opt.fps;
  const frames = animated ? Math.max(1, Math.round(duration * fps)) : 1;
  const even = (n) => (video ? n + (n % 2) : n);
  const width = even(opt.width),
    height = even(opt.height);
  const ss = ["rust","raster"].includes(opt.engine) && !local ? Number(opt.supersample ?? 2) : 2;
  const warnings = [],
    errors = [];
  const visible = doc.elements.filter((e) => e.visible);
  const text = visible.filter((e) => e.type === "text" && e.text);
  const native =
    opt.engine === "rust" ||
    opt.engine === "raster" ||
    (opt.engine === "auto" && caps && !caps.chrome && !caps.firefox);
  if (width * height > 24 * 1024 ** 2 || width > 8192 || height > 8192 || !(width > 0 && height > 0))
    errors.push(
      bi("宽高 1–8192，总像素最多 24 Mi。请减小尺寸。", "Use 1–8192 px and ≤24 Mi pixels. Reduce size."),
    );
  if (![1,2,3,4].includes(ss) || width * height * ss * ss > 96 * 1024 ** 2)
    errors.push(bi("超采样最多 96 Mi 个采样点，请降低采样或尺寸。","Limit: 96 Mi samples. Reduce quality or size."));
  if (animated && (!(duration > 0) || end > c.duration || start < 0))
    errors.push(bi("区间须满足 0 ≤ 入点 < 出点 ≤ 工程时长。", "Use 0 ≤ In < Out ≤ document duration."));
  if (sequence)
    warnings.push(
      bi(
        "逐帧无损 PNG 与帧率清单，打包上限 128 MiB。",
        "Lossless PNG frames with timing manifest. ZIP limit: 128 MiB.",
      ),
    );
  if (format === "gif" && opt.fps > 50)
    warnings.push(
      bi(
        "GIF 已按 50 fps 采样，按累计百分秒分配延时。",
        "GIF sampled at 50 fps. Delays use cumulative centiseconds.",
      ),
    );
  if (format === "gif" && !background)
    warnings.push(
      bi(
        "GIF 只有单级透明；半透明请改用背景色。",
        "GIF has binary transparency. Use a background for soft edges.",
      ),
    );
  if (opaque && !bg)
    warnings.push(bi("此格式不保留透明度，将铺白底。", "No alpha channel. Transparent pixels will use white."));
  if (video && (width !== opt.width || height !== opt.height))
    warnings.push(bi("视频尺寸向上取偶数。", "Video dimensions rounded up to even pixels."));
  if (Math.abs(width / height - c.width / c.height) > 0.002)
    warnings.push(bi("画板将等比居中，边缘留空。", "Artboard centred without stretching. Margins may appear."));
  if (!local && online === false)
    errors.push(
      bi("服务离线，可直接保存 SVG 或本地 PNG 快照。", "Offline. Save an SVG or local PNG snapshot."),
    );
  if (!local && caps) {
    if (video && !caps.ffmpeg)
      errors.push(bi("缺少 FFmpeg。请改用 GIF 或动画 SVG。", "FFmpeg missing. Use GIF or animated SVG."));
    if (["webp", "jpg"].includes(format) && !caps.pillow)
      errors.push(bi("缺少 Pillow。请改用 PNG 或 BMP。", "Pillow missing. Use PNG or BMP."));
    if (!["auto", "raster"].includes(opt.engine) && !caps[opt.engine])
      errors.push(opt.engine + bi(" 不可用，请选择自动。", " unavailable. Select Auto."));
    if (text.some((e) => /[^\x00-\x7f]/.test(e.text)) && (native || caps.studio_fonts === false))
      errors.push(
        bi(
          "为避免中文字形丢失，请用浏览器引擎和随附字体，或保存 SVG / 本地 PNG。",
          "Non-ASCII text: choose a browser with bundled fonts, or save SVG / local PNG.",
        ),
      );
    else if (text.length && native)
      warnings.push(
        bi(
          "内置点阵字形与预览有差异，精准排版请选浏览器。",
          "Built-in bitmap text differs. Use a browser for typography.",
        ),
      );
    if (!background && (opt.engine === "firefox" || (opt.engine === "auto" && !caps.chrome && caps.firefox)))
      warnings.push(
        bi(
          "Firefox 截图使用白底。透明图请用 Chrome 或本地 PNG。",
          "Firefox flattens to white. Use Chrome or local PNG for alpha.",
        ),
      );
  }
  if (local && text.length)
    warnings.push(
      bi(
        "SVG 引用本地字体，其他设备的字形可能不同。",
        "SVG uses local fonts. Lettering can differ on other devices.",
      ),
    );
  return {
    format,
    width,
    height,
    start,
    end,
    duration,
    fps,
    frames,
    background,
    animated,
    video,
    gif,
    local,
    warnings,
    errors,
    engine: opt.engine,
    supersample:ss,
    quality: video ? opt.crf : opt.quality,
  };
}

export function exportRequest(scene, plan) {
  if (plan.errors.length) throw Error(plan.errors.join(" "));
  const { format, start, width, height, animated, fps, duration, background, engine, quality } = plan;
  const options = { width, height, start, fps, duration, background: plan.local ? background : null };
  const svg = animated ? sceneToSVG(scene, options) : sceneToStaticSVG(scene, start, options);
  const doc = scene.doc || scene;
  return {
    svg,
    width,
    height,
    format,
    engine,
    quality,
    supersample:plan.supersample,
    background,
    fps,
    duration: animated ? duration : undefined,
    name: safeName(doc.name, "artwork"),
  };
}

export function setAxis(options, key, value) {
  const other = key === "width" ? "height" : "width";
  const next = clamp(Math.round(value), 1, 8192);
  if (options.locked) {
    const ratio = options.ratio || options.width / options.height;
    options.ratio = ratio;
    options[other] = Math.max(1, Math.round(next * (key === "width" ? 1 / ratio : ratio)));
  }
  options[key] = next;
}
