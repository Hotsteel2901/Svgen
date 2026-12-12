"""Interleaved same-host benchmark of two *local* Studio source trees.

Build each Rust library first. A fresh interpreter imports only the requested
checkout; no network, telemetry, GUI or npm dependencies. Timings exclude
interpreter startup, input construction and one untimed warm-up per fixture.
"""

from __future__ import annotations

import argparse
import gc
import hashlib
import json
import os
import platform
import random
import statistics
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def fixtures():
    def scene(n, every, paths=False, held=False):
        rng = random.Random(741)
        a = [
            '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">'
        ]
        for i in range(n):
            x, y, color = (
                rng.randrange(310),
                rng.randrange(170),
                rng.randrange(0xFFFFFF),
            )
            if paths:
                a.append(
                    f'<path fill="#{color:06x}" d="M{x} {y}q5 -5 8 0c2 2 -3 7 -8 5Z">'
                )
            else:
                a.append(
                    f'<rect x="{x}" y="{y}" width="6" height="4" fill="#{color:06x}">'
                )
            if every and not i % every:
                if held:
                    a.append(
                        f'<animate attributeName="x" calcMode="discrete" keyTimes="0;0.25;0.75;1" values="{x};{x + 5};{x};{x}" dur="1s"/>'
                    )
                elif paths:
                    a.append(
                        '<animateTransform attributeName="transform" type="translate" values="0 0;5 4" dur="1s"/>'
                    )
                else:
                    a.append(
                        f'<animate attributeName="x" dur="1s" values="{x};{x + 5}"/>'
                    )
            a.append("</path>" if paths else "</rect>")
        return "".join(a) + "</svg>"

    return [
        ("rect1000_10pct", scene(1000, 10), "gif", "rust", 320, 180, 12),
        ("path240_10pct", scene(240, 10, True), "gif", "rust", 320, 180, 12),
        ("all120", scene(120, 1), "gif", "rust", 320, 180, 12),
        ("hold200", scene(200, 10, held=True), "zip", "rust", 320, 180, 24),
        ("python_hold40", scene(40, 4, held=True), "zip", "raster", 96, 54, 12),
        ("static1000", scene(1000, 0), "png", "rust", 320, 180, 1),
    ]


def worker():
    sys.path.insert(0, str(Path.cwd() / "backend"))
    from svgen import renderer, rslib, rsops

    assert Path(renderer.__file__).resolve().is_relative_to(Path.cwd())
    assert rslib.available(), "Run python3 backend/svgen.py build-rs in both trees"
    assert Path(rslib.find_library_path()).resolve().is_relative_to(Path.cwd())
    result = {"protocol": rsops.VERSION, "cases": {}}
    for name, source, fmt, engine, w, h, fps in fixtures():

        def run(source=source, fmt=fmt, engine=engine, w=w, h=h, fps=fps):
            return renderer.render(
                source, fmt, width=w, height=h, duration=1, fps=fps, engine=engine
            )

        warm = run()
        gc.collect()
        start = time.perf_counter_ns()
        output = run()
        elapsed = time.perf_counter_ns() - start
        assert warm == output
        result["cases"][name] = {
            "ms": round(elapsed / 1e6, 3),
            "sha256": hashlib.sha256(output).hexdigest(),
            "engine": engine,
            "format": fmt,
            "bytes": len(output),
            "size": [w, h],
            "frames": fps,
        }
    if sys.platform.startswith("linux"):
        import resource

        result["process_hwm_kib"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(json.dumps(result))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--baseline", type=Path, help="Trusted local R2 tree, with its own Rust library"
    )
    parser.add_argument("--runs", type=int, default=7)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        return worker()
    if not args.baseline or not 3 <= args.runs <= 99:
        parser.error("Supply --baseline and 3–99 --runs")
    roots = {"R2": args.baseline.resolve(), "R3": ROOT}
    if roots["R2"] == roots["R3"]:
        parser.error("Baseline must be a different source tree")
    env = os.environ.copy()
    env.pop("SVGEN_RS_LIB", None)
    runs = {"R2": [], "R3": []}
    for i in range(args.runs):
        for label in ["R2", "R3"] if i % 2 == 0 else ["R3", "R2"]:
            probe = subprocess.run(
                [sys.executable, "-I", str(Path(__file__).resolve()), "--worker"],
                cwd=roots[label],
                text=True,
                capture_output=True,
                env=env,
                check=False,
                timeout=180,
            )
            if probe.returncode:
                raise RuntimeError(probe.stderr[-1500:])
            runs[label].append(json.loads(probe.stdout.strip().splitlines()[-1]))
        print(f"pair {i + 1}/{args.runs}", file=sys.stderr, flush=True)
    report = {
        "environment": {
            "os": platform.system(),
            "arch": platform.machine(),
            "python": platform.python_version(),
            "protocol": {label: data[0]["protocol"] for label, data in runs.items()},
        },
        "method": "Alternating fresh processes; one warmup before every measured operation; wall ms, p50. Seed 741.",
        "runs": args.runs,
        "metrics": {},
    }
    for name, *_ in fixtures():
        rows = {k: [v["cases"][name] for v in values] for k, values in runs.items()}
        item = {
            k: v for k, v in rows["R3"][0].items() if k not in {"ms", "sha256", "bytes"}
        }
        for label, series in rows.items():
            times = [s["ms"] for s in series]
            hashes = {s["sha256"] for s in series}
            assert len(hashes) == 1
            item[label] = {
                "ms": times,
                "median": statistics.median(times),
                "sha256": next(iter(hashes)),
                "bytes": series[0]["bytes"],
            }
        item["time_saved_pct"] = round(
            100 * (1 - item["R3"]["median"] / item["R2"]["median"]), 2
        )
        item["bytes_identical"] = item["R2"]["sha256"] == item["R3"]["sha256"]
        report["metrics"][name] = item
    if sys.platform.startswith("linux"):
        report["whole_process_hwm_kib"] = {
            k: [v["process_hwm_kib"] for v in values] for k, values in runs.items()
        }
    text = json.dumps(report, indent=2, sort_keys=True)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf8")
    print(text)


if __name__ == "__main__":
    main()
