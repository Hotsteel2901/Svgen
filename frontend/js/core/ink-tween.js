/** Animate a real SVG paint property, not a playback-only mask. Distances are
 * measured before the layer transform, exactly like stroke-dasharray. */
import { pathData } from "./elements.js";
import { parseContours, pointOnSegment } from "./curves.js";

export const INK_TWEENS = ["draw", "erase", "march"];
export function outlineLength(el) {
  const shapes = el.type === "text" ? [] : el.contours || parseContours(pathData(el));
  if (shapes.length !== 1 || shapes[0].nodes.length < 2)
    throw new Error("One continuous outline required / 需选择单条连续轮廓");
  const shape = shapes[0],
    nodes = shape.nodes;
  if (nodes.length > 12000) throw new RangeError("Simplify to 12,000 nodes / 请先简化至 12000 节点");
  let sum = 0;
  for (let i = 0; i < nodes.length - Number(!shape.closed); i++) {
    const a = nodes[i],
      b = nodes[(i + 1) % nodes.length];
    if (!a.out && !b.in) {
      sum += Math.hypot(a.x - b.x, a.y - b.y);
      continue;
    }
    let x = a.x,
      y = a.y;
    for (let j = 1; j <= 48; j++) {
      const [u, v] = pointOnSegment(shape, i, j / 48);
      sum += Math.hypot(u - x, v - y);
      x = u;
      y = v;
    }
  }
  if (!Number.isFinite(sum) || sum < 0.001 || sum > 4e6)
    throw new RangeError("Outline length / 轮廓长度超出范围");
  return sum;
}

/** The extra gap hides both caps at the blank end. Existing authored
 * patterns need acknowledgement in the span dialog before replacement. */
export function inkTween(el, mode, a, b, style, replace) {
  if (!(el.stroke || el.strokeGradient) || !(el.strokeWidth > 0))
    throw new Error("Add a stroke first / 请先设置描边");
  let start = 0,
    end = 0;
  if (mode === "march") {
    const pattern = el.dashArray?.length
      ? el.dashArray
      : [el.strokeWidth * el.dash, el.strokeWidth * el.dash];
    const length = pattern.reduce((n, d) => n + d, 0) * (pattern.length % 2 ? 2 : 1);
    if (!(length > 0) || length > 2e6) throw new Error("Choose a valid dashed outline / 先选用虚线描边");
    start = el.dashOffset || 0;
    end = start - length * 4;
  } else {
    if (el.symbolId) throw new Error("Detach this instance first / 为避免改变其他实例，请先解除链接");
    const length = outlineLength(el);
    const unit = Math.ceil(length * 1.002 + 1);
    const gap = Math.max(2, Math.ceil(el.strokeWidth + 1));
    el.dashArray = [unit, unit + 2 * gap];
    el.dash = 0;
    if (mode === "draw") start = unit + gap;
    else end = unit + gap;
  }
  if (Math.max(Math.abs(start), Math.abs(end)) > 1e7)
    throw new RangeError("Dash offset / 虚线偏移超出范围");
  const track = el.keys.dashOffset || [];
  el.keys.dashOffset = replace(
    track,
    [
      { t: a, v: start, e: style },
      { t: b, v: end, e: track.find((k) => Math.abs(k.t - b) < 1e-4)?.e || "hold" },
    ],
    a,
    b,
  );
  el.dashOffset = start;
}
