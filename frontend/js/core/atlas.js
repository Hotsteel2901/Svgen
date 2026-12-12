/**
 * A sheet is a registration-preserving contact print. A sprite keeps the same
 * anchor across frames, including when exporting just selected layers. There is
 * no per-frame recropping or force-fitting the final pose to the loop boundary.
 */
const rangeError = (msg) => {
  throw new RangeError(msg);
};
export function atlasPlan(
  doc,
  {
    samples = 12,
    columns = 4,
    edge = 256,
    gap = 2,
    work = false,
    reverse = false,
    clear = false,
    selectionOnly = false,
  } = {},
) {
  for (const [v, min, max] of [
    [samples, 1, 120],
    [columns, 1, 20],
    [edge, 8, 2048],
    [gap, 0, 64],
  ]) {
    if (!Number.isInteger(v) || v < min || v > max) rangeError("Check sheet values / 请检查图集参数范围");
  }
  const { width, height, duration, background } = doc.canvas;
  const [start, end] = work && doc.range ? doc.range : [0, duration];
  if (!Number.isFinite(start + end) || !(end > start && end <= duration && start >= 0))
    rangeError("Invalid work area / 无效工作区间");
  const ids = new Set(doc.selection);
  const layers = doc.elements.filter((e) => e.visible && (!selectionOnly || ids.has(e.id)));
  if (!layers.length) rangeError("No visible layers to sample / 请先选择可见图层");
  if (layers.length * samples > 120000) rangeError("Use fewer frames or layers / 请减少帧数或图层");
  const factor = edge / Math.max(width, height);
  const w = Math.max(1, Math.round(width * factor)),
    h = Math.max(1, Math.round(height * factor));
  const cols = Math.min(samples, columns),
    rows = Math.ceil(samples / cols);
  const sheetWidth = cols * w + (cols - 1) * gap,
    sheetHeight = rows * h + (rows - 1) * gap;
  if (
    !Number.isFinite(sheetWidth + sheetHeight) ||
    Math.max(sheetWidth, sheetHeight) > 4096 ||
    sheetWidth * sheetHeight > 12 * 1024 ** 2
  ) {
    rangeError("Reduce edge, samples or padding (≤4096 px / 12 Mi pixels) / 请缩小单帧、帧数或间隔");
  }
  const step = (end - start) / samples;
  const frames = Array.from({ length: samples }, (_, i) => ({
    index: i,
    x: (i % cols) * (w + gap),
    y: Math.floor(i / cols) * (h + gap),
    w,
    h,
    time: start + (reverse ? samples - i - 1 : i) * step,
    duration: step,
  }));
  const manifest = {
    format: "svgen-atlas/1",
    width: sheetWidth,
    height: sheetHeight,
    columns: cols,
    rows,
    padding: gap,
    start,
    end,
    reverse,
    unit: "seconds",
    artboard: { width, height },
    background: clear || selectionOnly ? null : background,
    selectionOnly,
    frames,
  };
  return { manifest, layers };
}
export function cellAt(manifest, u, v) {
  const x = u * manifest.width,
    y = v * manifest.height;
  return manifest.frames.find((f) => x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h);
}
