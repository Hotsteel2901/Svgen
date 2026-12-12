"""Per-render caches. Nothing lives beyond the job or crosses document boundaries.

A serialised paint fragment is reusable only when *both* the element subtree
and its ancestors are static. Animated paint servers invalidate the fragments,
even when the referencing path itself never moves. Curves are cached in local
coordinates: changing a path or the flattening tolerance invalidates the entry.
"""

import math
import xml.etree.ElementTree as ET

MAX_PIXELS = 24 * 1024**2
MAX_SAMPLES = 4 * MAX_PIXELS
LAYER_BYTES = 128 * 1024**2
MAX_LAYERS = 16
PAINT_BYTES = 128 * 1024**2


def check_surface(width, height, ss):
    if type(ss) is not int or not 1 <= ss <= 4:
        raise ValueError("Supersampling must be an integer from 1 to 4")
    if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
        raise ValueError("Canvas too large or empty (limit 24 Mi pixels)")
    if width * height * ss * ss > MAX_SAMPLES:
        raise ValueError(
            "Supersampling exceeds 96 Mi samples. Reduce size or sampling."
        )


def source_root(source):
    """Native callers can borrow the current frame's XML without re-parsing."""
    if isinstance(source, ET.Element):
        root = source
    else:
        try:
            root = ET.fromstring(source)
        except ET.ParseError as exc:
            raise ValueError(f"Invalid SVG: {exc}") from exc
    if root.tag.rsplit("}", 1)[-1] != "svg":
        raise ValueError("not an svg element")
    return root


class FrameCache:
    """Private to one timeline × engine × size × sample grid."""

    MAX_ENTRIES = 8192
    MAX_PAINT = 24 * 1024**2
    MAX_POINTS = 180_000

    def __init__(self, root=None, targets=(), check=None):
        self.check = check
        self.visits = 0
        self.fragments = {}
        self.curves = {}
        self.points = self.paint_bytes = 0
        self.hits = self.curve_hits = 0
        self.constants = set()
        self._defs = None
        self.changing_defs = root in targets
        self.reusable = root is not None
        if not self.reusable:
            return  # still render: cancellation checks without static copies
        # First find branches containing dynamic nodes. Bound traversal by the
        # size of the tree, not by number of tracks times number of groups.
        affected = set(targets)
        for el in reversed(list(root.iter())):
            if el in affected or any(c in affected for c in el):
                affected.add(el)
                if el.tag.rsplit("}", 1)[-1] in {
                    "defs",
                    "stop",
                    "linearGradient",
                    "radialGradient",
                }:
                    self.changing_defs = True
        if not self.changing_defs:
            pending = [root]
            while pending and len(self.constants) < self.MAX_ENTRIES:
                el = pending.pop()
                if el in targets:
                    continue
                if el not in affected:
                    self.constants.add(el)
                else:
                    pending.extend(el)

    def tick(self):
        self.visits += 1
        if self.check and not self.visits % 256:
            self.check()

    def definitions(self, root, build):
        if self.changing_defs:
            return build(root)
        if self._defs is None:
            self._defs = build(root)
        return self._defs

    def put(self, el, ops, offset, count):
        size = len(ops.ops) - offset
        if self.paint_bytes + size <= self.MAX_PAINT:
            self.fragments[el] = (
                bytes(memoryview(ops.ops)[offset:]),
                ops.n_ops - count,
            )
            self.paint_bytes += size

    def paths(self, el, tol, build):
        # Stable tolerance under a rotation (hypot can differ by a few ulps).
        # Never use a coarser bound for significantly enlarged artwork.
        if not self.reusable:
            return build(el, "path", tol)
        key = (el.get("d"), tol)
        old = self.curves.get(el)
        if old and old[0][0] == key[0] and math.isclose(old[0][1], tol, rel_tol=1e-12):
            self.curve_hits += 1
            return old[1]
        value = build(el, "path", tol)
        size = sum(map(len, value))
        used = self.points - (old[2] if old else 0)
        if used + size <= self.MAX_POINTS and (
            old or len(self.curves) < self.MAX_ENTRIES
        ):
            self.curves[el] = (key, value, size)
            self.points = used + size
        return value
