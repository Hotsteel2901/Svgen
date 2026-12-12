"""Build a compact binary "paint command" stream from an SVG document.

Geometry, transforms and gradient resolution stay in Python (reusing raster.py
helpers); only the actual per-pixel rasterization is handed to the native Rust
engine. This keeps the feature set identical to the pure-Python rasterizer
while moving every hot loop (scanline fill, gradient sampling, blending,
downsampling) into native code.
"""

import math
import struct
from copy import copy

from . import raster
from .escape import parse_color, parse_float_list, strip_units
from .framecache import PAINT_BYTES, check_surface, source_root

MAGIC = 0x53564752
VERSION = 3
OP_OPEN = 4
OP_CLOSE = 5
OP_FILL_POLY = 1
OP_FILL_RECT = 2
OP_FILL_PATH = 3

# paint modes
P_FLAT = 0
P_LINEAR = 1
P_RADIAL = 2
P_ELLIPSE = 3

SPREAD = {"pad": 0, "reflect": 1, "repeat": 2}


def _xf(m, x, y):
    return (m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f)


_attr = raster._attr


def _opacity(value):
    if value is None:
        return 1.0
    scale = 0.01 if value.strip().endswith("%") else 1.0
    return max(0.0, min(1.0, scale * strip_units(value)))


def _num(el, name, default):
    v = _attr(el, name)
    return strip_units(v) if v is not None else default


# --------------------------------------------------------------------------
# Gradients (shared resolver lives in raster.py)
# --------------------------------------------------------------------------


def _shape_paint(el, kind, bbox, mat, grads, op_mul):
    """Return (painter_spec, alpha_multiplier) for fill/stroke of a shape."""
    color_attr = _attr(el, kind, "black")
    if color_attr and color_attr.lower() == "currentcolor":
        color_attr = _attr(el, "color", "black")
    op_attr = _attr(el, kind + "-opacity")
    op = _opacity(op_attr)
    if color_attr in (None, "none", ""):
        return None, 0.0
    if color_attr.startswith("url("):
        rid = color_attr[4:color_attr.rfind(")")].lstrip("#").rstrip(")")
        grad = grads.get(rid)
        if grad is not None:
            kind2, params, spread, stops = raster.resolve_gradient(grad, bbox, mat)
            return (kind2, params, spread, stops, op), op
    c = parse_color(color_attr)
    if c is None:
        return None, 0.0
    return ("flat", c, None, None, op), op


def _segment_quad(p0, p1, half):
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dy)
    if length == 0:
        return None
    nx, ny = -dy / length * half, dx / length * half
    return [(p0[0] + nx, p0[1] + ny), (p0[0] - nx, p0[1] - ny),
            (p1[0] - nx, p1[1] - ny), (p1[0] + nx, p1[1] + ny)]


def _stroke_solid_polys(pts, half, linecap, linejoin, closed, miter=4):
    polys = []
    for i in range(len(pts) - 1):
        q = _segment_quad(pts[i], pts[i + 1], half)
        if q:
            polys.append(q)
    if closed and len(pts) > 2:
        q = _segment_quad(pts[-1], pts[0], half)
        if q:
            polys.append(q)
    # All envelope contours have positive winding, so overlaps in a
    # semi-transparent join are painted once, not once per segment.
    if not closed:
        for p, q in ((pts[0], pts[1]), (pts[-1], pts[-2])):
            if linecap == "round":
                polys.append(raster._circle_poly(*p, half, 20))
            elif linecap == "square" and p != q:
                factor = half/math.dist(p, q)
                polys.append(_segment_quad(p, (p[0]+(p[0]-q[0])*factor,
                                               p[1]+(p[1]-q[1])*factor), half))
    for i in range(0 if closed else 1, len(pts) - 1):
        p, q, r = pts[i-1 if i else -2], pts[i], pts[i+1]
        if linejoin == "round":
            polys.append(raster._circle_poly(*q, half, 16))
            continue
        if p == q or q == r:
            continue
        ux, uy = (q[0]-p[0])/math.dist(p,q), (q[1]-p[1])/math.dist(p,q)
        vx, vy = (r[0]-q[0])/math.dist(q,r), (r[1]-q[1])/math.dist(q,r)
        cross = ux*vy - uy*vx
        if abs(cross) < 1e-9:
            continue
        sign = half if cross > 0 else -half
        a, b = (uy*sign, -ux*sign), (vy*sign, -vx*sign)
        den = 1 + ux*vx + uy*vy
        corner = [q, (q[0]+a[0], q[1]+a[1])]
        if linejoin == "miter" and den >= 2 / (max(1, miter)**2):
            corner.append((q[0]+(a[0]+b[0])/den, q[1]+(a[1]+b[1])/den))
        corner.append((q[0]+b[0], q[1]+b[1]))
        polys.append(corner if cross > 0 else list(reversed(corner)))
    return polys


def _stroke_polys(pts, width, linecap, linejoin, closed, dasharray, offset=0.0, miter=4):
    """Return list of polygons covering the stroke (buffer space)."""
    if width <= 0 or len(pts) < 2:
        return []
    half = width / 2.0
    if closed and pts[-1] != pts[0]:
        pts = pts + [pts[0]]
    if dasharray and dasharray != "none" and _dash_pattern(dasharray):
        return _stroke_dashed_polys(pts, half, dasharray, linecap, linejoin, offset, miter)
    return _stroke_solid_polys(pts, half, linecap, linejoin, closed, miter)


def _dash_pattern(dasharray):
    """Keep zeros: deleting a zero shifts every subsequent on/off interval."""
    pattern = parse_float_list(dasharray or "")
    if not pattern or not all(math.isfinite(x) and x >= 0 for x in pattern):
        return None
    if len(pattern) % 2:
        pattern *= 2
    return pattern if sum(pattern) > 0 else None


def _stroke_dashed_polys(pts, half, dasharray, cap, join, offset=0, miter=4):
    """Walk local distances, including negative offsets and zero dot dashes."""
    pattern = _dash_pattern(dasharray)
    if not pattern:
        return []

    polys = []
    pi = 0
    phase = offset % sum(pattern)
    # The modulo can round up to the divisor for a tiny negative offset.
    while pi < len(pattern) and phase > 0 and phase >= pattern[pi]:
        phase -= pattern[pi]
        pi += 1
    pi %= len(pattern)
    remaining = max(0, pattern[pi] - phase)
    on = not pi % 2
    run = [pts[0]]
    guard = 0

    for i in range(len(pts) - 1):
        ax, ay = pts[i]
        bx, by = pts[i + 1]
        length = math.hypot(bx - ax, by - ay)
        if length <= 0:
            continue
        ux, uy = (bx - ax) / length, (by - ay) / length
        travelled = 0.0

        while length - travelled > 1e-9:
            guard += 1
            if guard > 100_000:
                raise ValueError("Dash budget exceeded. Increase the dash length.")
            step = min(length - travelled, remaining)
            travelled += step
            remaining -= step
            point = (ax + ux * travelled, ay + uy * travelled)

            if on:
                run.append(point)

            if remaining <= 1e-9:
                if on and len(run) > 1:
                    if len(run) == 2 and run[0] == run[-1]:
                        px, py = run[0]
                        if cap == "round":
                            polys.append(raster._circle_poly(px, py, half, 20))
                        elif cap == "square":
                            polys.append(_segment_quad((px-ux*half, py-uy*half), (px+ux*half, py+uy*half), half))
                    else:
                        polys.extend(_stroke_solid_polys(run, half, cap, join, False, miter))
                pi = (pi + 1) % len(pattern)
                remaining = pattern[pi]
                on = not on
                run = [point]

    if on and len(run) > 1:
        polys.extend(_stroke_solid_polys(run, half, cap, join, False, miter))
    return polys


# --------------------------------------------------------------------------
# Op stream builder
# --------------------------------------------------------------------------


class _Ops:
    def __init__(self, width, height, ss, background):
        self.width = width
        self.height = height
        self.ss = ss
        bg = (0, 0, 0, 0)
        if background:
            c = parse_color(background)
            if c:
                bg = c
        # header: magic u32, version u32, width u32, height u32, ss u32,
        #         bg rgba (4 bytes), n_ops u32 (patched later) = 28 bytes
        self.ops = bytearray(struct.pack("<IIIIIBBBBI", MAGIC, VERSION, width, height, ss, *bg, 0))
        self.n_ops = 0

    def open_layer(self):
        self.ops.append(OP_OPEN)
        self.n_ops += 1

    def close_layer(self, opacity):
        self.ops.extend((OP_CLOSE, round(255 * opacity)))
        self.n_ops += 1

    def _paint(self, painter_spec, op_mul):
        kind, params, spread, stops, _ = painter_spec
        if kind == "flat":
            r, g, b, a = params
            a = int(min(255, a * op_mul))
            return struct.pack("<BBBBB", P_FLAT, r, g, b, a)
        if kind == "linear":
            ax, ay, dx, dy, len2 = params
            out = bytearray(struct.pack("<BBfffff", P_LINEAR, SPREAD.get(spread, 0), ax, ay, dx, dy, len2))
            out += self._stops(stops, op_mul)
            return bytes(out)
        if kind == "ellipse":
            return struct.pack("<BB6f", P_ELLIPSE, SPREAD.get(spread, 0), *params) + self._stops(stops, op_mul)
        if kind == "radial":
            ax, ay, r = params
            out = bytearray(struct.pack("<BBfff", P_RADIAL, SPREAD.get(spread, 0), ax, ay, r))
            out += self._stops(stops, op_mul)
            return bytes(out)
        return struct.pack("<BBBBB", P_FLAT, 0, 0, 0, 0)

    def _stops(self, stops, op_mul):
        out = bytearray(struct.pack("<H", len(stops)))
        for off, (r, g, b, a) in stops:
            out += struct.pack("<fBBBB", off, r, g, b, int(min(255, a * op_mul)))
        return bytes(out)

    def fill_paths(self, paths, rule, painter_spec, op_mul):
        contours = [pts for pts in paths if len(pts) >= 3]
        if not contours:
            return
        if len(contours) == 1:
            return self.fill_poly(contours[0], rule, painter_spec, op_mul)
        self.ops += struct.pack("<BBI", OP_FILL_PATH, 0 if rule == "evenodd" else 1, len(contours))
        for pts in contours:
            self.ops += struct.pack("<I", len(pts))
            for xy in pts:
                self.ops += struct.pack("<ff", *xy)
        self.ops += self._paint(painter_spec, op_mul)
        self.n_ops += 1

    def fill_poly(self, pts, rule, painter_spec, op_mul):
        self.ops += struct.pack("<BBI", OP_FILL_POLY, 0 if rule == "evenodd" else 1, len(pts))
        for x, y in pts:
            self.ops += struct.pack("<ff", x, y)
        self.ops += self._paint(painter_spec, op_mul)
        self.n_ops += 1

    def fill_rect(self, x, y, w, h, painter_spec, op_mul):
        self.ops += struct.pack("<Bffff", OP_FILL_RECT, x, y, w, h)
        self.ops += self._paint(painter_spec, op_mul)
        self.n_ops += 1

    def finalize(self):
        if len(self.ops) > PAINT_BYTES:
            raise ValueError("Native paint stream exceeds 128 MiB.")
        self.ops[24:28] = struct.pack("<I", self.n_ops)
        return bytes(self.ops)


def _flat_spec(color_str, alpha=1.0):
    c = parse_color(color_str)
    if c is None:
        return ("flat", (0, 0, 0, 0), None, None, 0.0)
    return ("flat", c, None, None, alpha)


def build_ops(svg_text, width=None, height=None, background=None, *, ss=2, cache=None):
    """Return (width, height, op_bytes). The XML input is read-only."""
    root = source_root(svg_text)
    sw = _attr(root, "width")
    sh = _attr(root, "height")
    vb = root.get("viewBox")
    vb_list = parse_float_list(vb) if vb else None
    # A viewBox needs exactly four numbers; anything else is malformed and must
    # not blow up with an unpack error deep inside the render path.
    if vb_list is not None and len(vb_list) != 4:
        vb_list = None
    if width is None:
        width = int(strip_units(sw) if sw else (vb_list[2] if vb_list else 800))
    if height is None:
        height = int(strip_units(sh) if sh else (vb_list[3] if vb_list else 600))
    width, height = int(width), int(height)
    if width <= 0 or height <= 0:
        raise ValueError("bad size")

    base = raster.viewport_matrix(width, height, vb_list, root.get("preserveAspectRatio", "xMidYMid meet"))
    check_surface(width, height, ss)
    # map user coordinates -> supersampled buffer space
    base = raster.Mat(base.a * ss, base.b * ss, base.c * ss, base.d * ss, base.e * ss, base.f * ss)

    ops = _Ops(width, height, ss, background)
    grads = cache.definitions(root, raster._collect_defs) if cache else raster._collect_defs(root)
    walk_root(root, grads, base, ops, ss, cache)
    return width, height, ops.finalize()


def _emit_shape(el, subpaths, mat, sub_op, ops, grads):
    if not subpaths:
        return
    local = [p for sp in subpaths for p in sp]
    if not local:
        return
    xs = [p[0] for p in local]
    ys = [p[1] for p in local]
    bbox = (min(xs), min(ys), max(xs)-min(xs), max(ys)-min(ys))
    tpaths = [[_xf(mat, px, py) for px, py in sp] for sp in subpaths]

    # fill
    spec, op = _shape_paint(el, "fill", bbox, mat, grads, sub_op)
    if spec is not None and op > 0:
        rule = _attr(el, "fill-rule", "nonzero")
        mul = op * sub_op
        ops.fill_paths(tpaths, rule, spec, mul)

    # stroke
    stroke_w = _num(el, "stroke-width", 1.0)
    if _attr(el, "stroke") not in (None, "none", "") and stroke_w > 0:
        spec2, op2 = _shape_paint(el, "stroke", bbox, mat, grads, sub_op)
        if spec2 is not None and op2 > 0:
            dash = _attr(el, "stroke-dasharray")
            cap = _attr(el, "stroke-linecap", "butt")
            join = _attr(el, "stroke-linejoin", "miter")
            closed = raster._is_closed(el)
            offset = _num(el, "stroke-dashoffset", 0)
            miter = _num(el, "stroke-miterlimit", 4)
            # Construct widths, caps and dash lengths in local space first.
            # Transform the stroke envelope (not the centreline) for skew,
            # nonuniform scale, nested groups and viewBox zoom.
            polygons = []
            for sp in subpaths:
                for poly in _stroke_polys(sp, stroke_w, cap, join, getattr(sp, "closed", closed), dash, offset, miter):
                    polygons.append([mat.xf(*p) for p in poly])
            ops.fill_paths(polygons, "nonzero", spec2, op2 * sub_op)


def _emit_text(el, grads, mat, sub_op, ops):
    text = "".join(el.itertext())
    if not text.strip():
        return
    size = _num(el, "font-size", 16.0)
    x, y = _num(el, "x", 0), _num(el, "y", 0)
    anchor = _attr(el, "text-anchor", "start")
    x, _, right, _ = raster.text_run_box(text, x, y, size, anchor, _num(el, "dx", 0))
    # SVG uses the alphabetic baseline, not the top-left corner of the glyph.
    y -= size * (0.5 if _attr(el, "dominant-baseline") in ("central", "middle") else 1)
    spec, op = _shape_paint(el, "fill", (x,y,right-x,size), mat, grads, sub_op)
    if spec is None or op <= 0:
        return
    scale = size / 7.0
    for ch in text:
        polygons = []
        glyph = raster._GLYPHS.get(ch.upper(), raster._GLYPHS[" "])
        for gy, row in enumerate(glyph):
            for gx, bit in enumerate(row):
                if bit == "1":
                    px, py = x + gx*scale, y + gy*scale
                    polygons.append([mat.xf(px + dx*scale, py + dy*scale)
                                     for dx, dy in ((0,0), (1,0), (1,1), (0,1))])
        ops.fill_paths(polygons, "nonzero", spec, op * sub_op)
        x += raster._GLYPH_ADV * scale


_INHERITED = ("color", "visibility", "fill", "fill-rule", "fill-opacity", "stroke", "stroke-width",
              "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "stroke-linecap",
              "stroke-linejoin", "font-size", "text-anchor", "dominant-baseline")


def walk_root(root, grads, base, ops, ss, cache=None):
    _walk(root, grads, base, 1.0, ops, ss, cache)


def _walk(source, grads, mat, op, ops, ss, cache, inherited=()):
    if cache:
        cache.tick()
    record = cache and isinstance(ops, _Ops) and source in cache.constants
    if isinstance(ops, _Ops) and len(ops.ops) > PAINT_BYTES:
        raise ValueError("Native paint stream exceeds 128 MiB.")
    if record:
        cached = cache.fragments.get(source)
        if cached is not None:
            chunk, n = cached
            ops.ops.extend(chunk)
            ops.n_ops += n
            cache.hits += 1
            return
        offset, n = len(ops.ops), ops.n_ops

    el = source
    if inherited:
        # Never write inherited attributes to the sampler's shared XML tree.
        # The previous walk permanently froze the first frame's parent fill.
        patch = {k: v for k, v in inherited if _attr(el, k) in (None, "inherit")}
        if patch:
            el = copy(source)
            el.attrib = {**source.attrib, **patch}
            if source.get("style"):
                # An explicit CSS "inherit" would otherwise mask the resolved
                # presentation attribute. Keep the source tree untouched.
                el.set("style", ";".join(
                    part for part in source.get("style").split(";")
                    if part.partition(":")[0].strip().lower() not in patch
                ))
    tag = el.tag.rsplit("}", 1)[-1]
    if _attr(el, "display") == "none":
        return
    # Unlike display:none, visibility may be overridden by a descendant.
    if tag not in ("svg", "g") and _attr(el, "visibility") in ("hidden", "collapse"):
        return
    opacity = op * _opacity(_attr(el, "opacity"))
    if opacity <= 0:
        return
    # Group/shape opacity applies *once after* its contents overlap. Avoid an
    # isolated buffer on single-paint chains (common in Studio-generated SVG).
    group = tag in ("svg", "g")
    isolate = opacity < 1 and ((group and len(el) > 1) or
        (not group and _attr(el, "stroke") not in (None, "none", "")
         and _attr(el, "fill") != "none" and _num(el,"stroke-width",1) > 0))
    if isolate:
        ops.open_layer()
    m = raster.parse_transform(_attr(el, "transform"), mat)
    child_op = 1.0 if isolate else opacity
    if group:
        inheritable = [(k, v) for k in _INHERITED if (v := _attr(el, k)) is not None]
        for child in el:
            _walk(child, grads, m, child_op, ops, ss, cache, inheritable)
    else:
        _leaf(el, tag, grads, m, child_op, ops, ss, cache, source)
    if isolate:
        ops.close_layer(opacity)
    if record:
        cache.put(source, ops, offset, n)


def _leaf(el, tag, grads, m, child_op, ops, ss, cache, source):
    if tag in ("defs", "clipPath", "mask", "symbol", "title", "desc", "metadata", "style",
               "linearGradient", "radialGradient"):
        return
    if tag in ("rect", "circle", "ellipse", "line", "polyline", "polygon", "path"):
        # Preserve subpixel X coverage. Native paint_rect uses the same
        # half-open scanline centre rule as arbitrary contours.
        if (tag=="rect" and not m.b and not m.c and hasattr(ops, "fill_rect")
                and _attr(el,"stroke") in (None,"none","")
                and not _num(el,"rx",0) and not _num(el,"ry",0)):
            x,y = _num(el,"x",0),_num(el,"y",0)
            w,h = _num(el,"width",0),_num(el,"height",0)
            if w <= 0 or h <= 0:
                return
            spec, mul = _shape_paint(el, "fill", (x,y,w,h), m, grads, child_op)
            if spec and mul > 0:
                x1, y1 = m.xf(x,y)
                x2, y2 = m.xf(x+w,y+h)
                ops.fill_rect(min(x1,x2), min(y1,y2), abs(x2-x1), abs(y2-y1), spec, mul*child_op)
            return
        # Transformed flatness <= 0.10 destination pixels, even under skew.
        scale = max(1e-7, math.hypot(m.a, m.b, m.c, m.d))
        tol = .10 * ss / scale
        paths = (cache.paths(source, tol, raster.shape_subpaths)
                 if cache and tag == "path" else raster.shape_subpaths(el, tag, tol))
        _emit_shape(el, paths, m, child_op, ops, grads)
    elif tag == "text":
        _emit_text(el, grads, m, child_op, ops)
