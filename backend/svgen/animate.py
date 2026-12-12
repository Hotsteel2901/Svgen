"""SMIL animation sampler ("baking").

The front-end exports SVG containing SMIL <animate> / <animateTransform>
elements. We cannot screen-record a browser per frame, so instead we *bake*:
for each frame time t we sample every animation, write the resulting attribute
value onto its target element, drop the <animate> nodes, and hand a plain static
SVG to whatever rasterizer is available.

Binding uses XML element identity so missing ids, duplicate markers and
multiple independent tracks cannot redirect the sampler.

Frame times are `i / fps`, so a 2 s @ 30 fps clip yields exactly 60 distinct
frames with the last one at 1.967 s — not 61 with a duplicate at t = duration.
"""

import copy
import math
import xml.etree.ElementTree as ET
from bisect import bisect_right
from dataclasses import dataclass, field

from .escape import format_num, lerp_color, parse_color, parse_float_list

SVG_NS = "http://www.w3.org/2000/svg"
XLINK_NS = "http://www.w3.org/1999/xlink"
SVGEN_NS = "http://svgen.app"

# Emit a bare <svg> root instead of <ns0:svg> when re-serializing.
try:
    ET.register_namespace("", SVG_NS)
    ET.register_namespace("xlink", XLINK_NS)
except ValueError:  # pragma: no cover - only if another import beat us to it
    pass

_ANIM_TAGS = ("animate", "animateTransform", "animateMotion", "animateColor")
_TRANSFORM_TYPES = ("translate", "scale", "rotate", "skewX", "skewY")


@dataclass
class AnimSpec:
    elem: ET.Element
    target: ET.Element
    attribute: str
    anim_type: str                     # 'animate' | 'animateTransform' | ...
    values: list = field(default_factory=list)      # value strings
    key_times: list = field(default_factory=list)   # floats 0..1
    dur: float = 1.0
    begin: float = 0.0
    repeat_count: float = 1.0          # float('inf') allowed
    fill: str = "remove"
    calc_mode: str = "linear"
    transform_type: str = "translate"
    splines: list = field(default_factory=list)


def _local_name(tag):
    if not isinstance(tag, str):
        return ""
    return tag.rsplit("}", 1)[-1]


def parse_duration(value, default=1.0) -> float:
    """'2s' / '500ms' / '1.5' -> seconds. Tolerates junk."""
    if value is None:
        return default
    text = str(value).strip().lower()
    if not text:
        return default
    mult = 1.0
    if text.endswith("ms"):
        text, mult = text[:-2], 0.001
    elif text.endswith("min"):
        text, mult = text[:-3], 60.0
    elif text.endswith("h"):
        text, mult = text[:-1], 3600.0
    elif text.endswith("s"):
        text = text[:-1]
    text = text.strip()
    try:
        value = float(text) * mult
        return value if math.isfinite(value) else default
    except ValueError:
        return default


def _default_key_times(n_values):
    if n_values <= 1:
        return [0.0]
    return [i / (n_values - 1) for i in range(n_values)]


def _parent_map(root):
    """{child: parent} for the whole tree — avoids an O(n) walk per animation."""
    return {child: parent for parent in root.iter() for child in parent}


def _timing(values, elem):
    mode = elem.get("calcMode", "linear")
    n = len(values)
    times = parse_float_list(elem.get("keyTimes", ""))
    if not times:
        # Unlike linear intervals, discrete values have equal display time:
        # 3 poses without keyTimes start at 0, 1/3, 2/3, not 0, 1/2, 1.
        times = [i / n for i in range(n)] if mode == "discrete" else _default_key_times(n)
    times = times[:n] + [1.0] * max(0, n - len(times))
    for i, value in enumerate(times):
        prev = times[i - 1] if i else 0.0
        times[i] = max(prev, min(1.0, value)) if math.isfinite(value) else prev
    splines = []
    if mode == "spline" and n > 1:
        pieces = elem.get("keySplines", "").strip().strip(";").split(";")
        splines = [parse_float_list(x) for x in pieces]
        if len(splines) != n - 1 or any(len(s) != 4 or not all(0 <= x <= 1 for x in s) for s in splines):
            raise ValueError("Invalid keySplines: use four unit values per interval")
    return times, splines


def _curve(x, points):
    if x <= 0 or x >= 1:
        return x
    x1, y1, x2, y2 = points
    def cubic(t, a, b):
        u = 1 - t
        return 3 * u * t * (u * a + t * b) + t * t * t
    # Monotone cubic timing curves; bisection is well-defined at flat ends.
    a, b = 0.0, 1.0
    for _ in range(26):
        m = (a + b) * 0.5
        if cubic(m, x1, x2) < x:
            a = m
        else:
            b = m
    return cubic((a + b) * 0.5, y1, y2)


def collect_animations(svg_text):
    """Parse an SVG string. Returns (root, [AnimSpec], duration_seconds)."""
    root = svg_text if isinstance(svg_text, ET.Element) else ET.fromstring(svg_text)
    ids = {}
    for item in root.iter():
        if item.get("id"):
            ids.setdefault(item.get("id"), item)
    parents = _parent_map(root)
    anims = []
    sample_values = 0

    for elem in root.iter():
        tag = _local_name(elem.tag)
        if tag not in _ANIM_TAGS:
            continue
        attribute = elem.get("attributeName", "")
        if not attribute:
            continue
        anim_type = tag if tag != "animateColor" else "animate"

        values = []
        raw_values = elem.get("values")
        if raw_values is not None:
            values = [v.strip() for v in raw_values.split(";")]

        href = elem.get("href") or elem.get("{%s}href" % XLINK_NS)
        # Explicit local targets must never fall back to an unrelated parent.
        ref = elem.get("{%s}parent" % SVGEN_NS) or elem.get("data-svgen-parent")
        if not ref and href:
            if not href.startswith("#") or href[1:] not in ids:
                continue
            ref = href[1:]
        if ref and ref not in ids:
            continue
        target = ids[ref] if ref else parents.get(elem, elem)
        base_value = target.get(attribute)

        if not values:
            frm = elem.get("from")
            to = elem.get("to")
            by = elem.get("by")
            if frm is not None and to is not None:
                values = [frm, to]
            elif frm is not None and by is not None:
                a = parse_float_list(frm)
                b = parse_float_list(by)
                if a and b and len(a) == len(b):
                    values = [frm, " ".join(format_num(x + y) for x, y in zip(a, b))]
                else:
                    values = [frm]
            elif to is not None:
                # `to` alone animates from the element's current value.
                values = [base_value if base_value is not None else "", to]
            elif by is not None and base_value is not None:
                # `by` alone animates from the current value to current + by.
                a = parse_float_list(base_value)
                b = parse_float_list(by)
                if a and b and len(a) == len(b):
                    values = [base_value, " ".join(format_num(x + y) for x, y in zip(a, b))]
        if len(values) < 1:
            continue

        sample_values += len(values)
        if sample_values > 1_500_000:
            raise ValueError("Animation exceeds 1500000 samples. Shorten the range or reduce fps.")
        key_times, splines = _timing(values, elem)

        dur = parse_duration(elem.get("dur"), 1.0)
        begin = parse_duration(elem.get("begin"), 0.0)
        repeat_raw = (elem.get("repeatCount") or "1").strip()
        if repeat_raw == "indefinite":
            repeat_count = float("inf")
        else:
            try:
                repeat_count = max(0.0, float(repeat_raw))
            except ValueError:
                repeat_count = 1.0

        anims.append(
            AnimSpec(
                elem=elem,
                target=target,
                attribute=attribute,
                anim_type=anim_type,
                values=values,
                key_times=key_times,
                splines=splines,
                dur=dur if dur > 0 else 1.0,
                begin=begin,
                repeat_count=repeat_count,
                fill=elem.get("fill", "remove"),
                calc_mode=elem.get("calcMode", "linear"),
                transform_type=(elem.get("type") or "translate").strip(),
            )
        )

    duration = 0.0
    for a in anims:
        if a.repeat_count == float("inf"):
            end = a.begin + a.dur
        else:
            end = a.begin + a.dur * a.repeat_count
        duration = max(duration, end)
    return root, anims, duration


# --------------------------------------------------------------------------
# Interpolation
# --------------------------------------------------------------------------


def _looks_color(s):
    if not s:
        return False
    t = s.strip().lower()
    return t.startswith(("#","rgb","hsl"))


def _lerp_color_string(v0, v1, f):
    c0 = parse_color(v0)
    c1 = parse_color(v1)
    if c0 and c1:
        c = lerp_color(c0, c1, f)
        return "rgba(%d,%d,%d,%g)" % (c[0], c[1], c[2], c[3] / 255.0)
    return v1 if f >= 0.5 else v0


def _lerp_list_string(v0, v1, f):
    n0 = parse_float_list(v0)
    n1 = parse_float_list(v1)
    if n0 and n1 and len(n0) == len(n1):
        return " ".join(format_num(a + (b - a) * f) for a, b in zip(n0, n1))
    return v1 if f >= 0.5 else v0


def _lerp_transform(v0, v1, f, ttype):
    if ttype in _TRANSFORM_TYPES:
        return "%s(%s)" % (ttype, _lerp_list_string(v0, v1, f))
    return v1 if f >= 0.5 else v0


def _format_value(a, v0, v1, f):
    """Blend two value strings according to the animation's kind."""
    if v0 == "" and v1 != "":
        return v1
    if v1 == "" and v0 != "":
        return v0
    if a.anim_type == "animateTransform":
        return _lerp_transform(v0, v1, f, a.transform_type)
    if v0 == v1:
        # A held path, unit-bearing length or paint-server URL is not a
        # numeric list. Preserve its spelling, including commands and units.
        return v0
    if a.attribute.endswith("opacity"):
        # Opacity is a bare number, not a colour: interpolate it numerically or
        # a fade becomes a hard cut at the midpoint.
        return _lerp_list_string(v0, v1, f)
    if a.attribute in {"fill", "stroke", "color", "stop-color"} or _looks_color(v0) or _looks_color(v1):
        return _lerp_color_string(v0, v1, f)
    return _lerp_list_string(v0, v1, f)


def _interpolate(a, local_t):
    """Interpolated *value string* for one animation at its local time."""
    if not a.values:
        return None
    n = len(a.values)
    if n == 1:
        # A single value still has to be wrapped/normalised for its kind.
        return _format_value(a, a.values[0], a.values[0], 0.0)

    kt = a.key_times
    t = max(0.0, min(local_t, a.dur))
    u = t / a.dur if a.dur > 0 else 1.0

    # The writer serializes normalized keyTimes to 12 decimal places. At
    # 1/42 s-normalized time a round-up of <0.5e-12 can land a sample on
    # the preceding steep hold ramp. Snap only within serialization error;
    # even at 600 s this is over 3000× smaller than the hold's left limit.
    edge = bisect_right(kt, u)
    if edge < n and kt[edge] - u <= 5.01e-13:
        u = kt[edge]
        edge = bisect_right(kt, u)
    if a.calc_mode == "discrete":
        idx = max(0, edge - 1)
        return _format_value(a, a.values[idx], a.values[idx], 0.0)

    # Clamp into the first/last segment instead of returning a raw value —
    # transform types must still be wrapped as `translate(...)` etc.
    if u <= kt[0]:
        seg, f = 0, 0.0
    elif u >= kt[-1]:
        seg, f = n - 2, 1.0
    else:
        seg = edge - 1
        span = kt[seg + 1] - kt[seg]
        f = 0.0 if span <= 1e-12 else (u - kt[seg]) / span

    if a.splines:
        f = _curve(f, a.splines[seg])
    if a.attribute in {"d", "display", "visibility"}:
        # Continuous path morphing is not part of the native SMIL subset.
        # Retain a valid endpoint instead of stripping path commands.
        return a.values[seg if f < 0.5 else seg + 1]
    return _format_value(a, a.values[seg], a.values[seg + 1], f)


# --------------------------------------------------------------------------
# Baking
# --------------------------------------------------------------------------


class _Baked:
    """Competing tracks for one attribute, in document order."""

    __slots__ = ("attribute", "base", "host", "specs")

    def __init__(self, host, attribute):
        self.host = host
        self.attribute = attribute
        self.base = host.get(attribute)
        self.specs = []


def _prepare(root, anims):
    # No id or marker lookups are needed after this pass. Preserve the caller's
    # tree (including its animation nodes) for sample_at and public iterators.
    tree = copy.deepcopy(root)
    copies = dict(zip(root.iter(), tree.iter()))
    parents = _parent_map(root)
    bindings = {}
    for spec in anims:
        host = copies.get(spec.target)
        if host is None:
            continue
        key = (host, spec.attribute)
        if key not in bindings:
            bindings[key] = _Baked(host, spec.attribute)
        bindings[key].specs.append(spec)
    # Remove even ignored or malformed animation tags from the baked snapshot.
    for el in root.iter():
        if _local_name(el.tag) in _ANIM_TAGS and el in parents:
            copies[parents[el]].remove(copies[el])
    for binding in bindings.values():
        # Later begin wins; ties are resolved by later document order.
        binding.specs.sort(key=lambda s: s.begin)
    return tree, list(bindings.values())


def _at(spec, t):
    elapsed = t - spec.begin
    if elapsed < 0 or spec.repeat_count <= 0:
        return None
    dur = spec.dur
    if elapsed >= dur * spec.repeat_count:
        if spec.fill != "freeze":
            return None
        local = dur * (spec.repeat_count % 1 or 1)
    else:
        cycles = elapsed / dur
        local = 0.0 if abs(cycles - round(cycles)) < 1e-12 else elapsed % dur
    return _interpolate(spec, local)


def _sample_into(baked, t):
    changed = False
    for binding in baked:
        value = None
        for spec in reversed(binding.specs):
            value = _at(spec, t)
            if value is not None:
                break
        if value is None:
            value = binding.base
        if binding.host.get(binding.attribute) == value:
            continue
        changed = True
        if value is None:
            binding.host.attrib.pop(binding.attribute, None)
        else:
            binding.host.set(binding.attribute, value)
    return changed


class Timeline:
    """One mutable, animation-free tree; only the owning render may borrow it."""

    def __init__(self, source, duration=None, fps=30):
        root, anims, computed = collect_animations(source)
        if duration is None or duration <= 0:
            duration = computed if computed > 0 else 1.0
        if not math.isfinite(duration) or duration > 600:
            raise ValueError("duration must be finite and at most 600 seconds")
        self.fps = max(1, min(240, int(fps)))
        self.duration = duration
        self.count = max(1, math.floor(duration * self.fps + 0.5))
        self.root = root
        self.tree, self.bindings = _prepare(root, anims)

    def sample(self, index):
        return _sample_into(self.bindings, index / self.fps)


def sample_at(root, anims, t):
    """Return a static SVG string at absolute time t (seconds)."""
    tree, baked = _prepare(root, anims)
    _sample_into(baked, t)
    return ET.tostring(tree, encoding="unicode")


def iter_frames(svg_text, duration=None, fps=30):
    """Prepare once; generate each frame only when its consumer is ready."""
    timeline = Timeline(svg_text, duration, fps)

    def frames_at_rate():
        for i in range(timeline.count):
            timeline.sample(i)
            yield i / timeline.fps, ET.tostring(timeline.tree, encoding="unicode")

    return timeline.root, frames_at_rate(), timeline.count, timeline.duration


def frames(svg_text, duration=None, fps=30):
    """Compatibility API for callers explicitly requesting a list."""
    root, iterator, _, seconds = iter_frames(svg_text, duration, fps)
    return root, list(iterator), seconds


def timeline_info(svg_text):
    """Human readable summary of the animation in an SVG document."""
    try:
        root, anims, duration = collect_animations(svg_text)
    except (ET.ParseError, ValueError) as exc:
        return {"ok": False, "error": "Invalid SVG: %s" % exc}
    out = []
    for a in anims:
        out.append({
            "attribute": a.attribute,
            "type": a.anim_type,
            "transformType": a.transform_type,
            "values": a.values,
            "keyTimes": a.key_times,
            "begin": a.begin,
            "dur": a.dur,
            "repeat": "indefinite" if a.repeat_count == float("inf") else a.repeat_count,
        })
    animated_elements = len({id(a.target) for a in anims})
    return {
        "ok": True,
        "animations": out,
        "duration": duration,
        "elements": len(list(root.iter())),
        "animated": animated_elements,
    }
