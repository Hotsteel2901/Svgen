"""Linux fresh-process RSS probe for SVG baking and GIF export.
Use the same file from two working directories for comparable results:
    python3 /path/to/bench_stream.py > samples.json
Run AFTER python3 backend/svgen.py build-rs for each checkout.
"""

import json
import resource
import subprocess
import sys
import time
from pathlib import Path


def probe(kind):
    sys.path.insert(0, str(Path.cwd() / "backend"))
    from svgen import animate, renderer, rslib

    assert rslib.available(), "build-rs first"
    svg = '<svg width="480" height="270" xmlns="http://www.w3.org/2000/svg">'
    # Purely deterministic geometry; no fonts or external resources.
    svg += "".join(
        f'<rect x="{(i % 24) * 20}" y="{(i // 24) * 21}" width="12" height="9" fill="#6745a2"/>'
        for i in range(240)
    )
    svg += '<circle cx="20" cy="208" r="16" fill="#cbff4d"><animate attributeName="cx" values="20;460" dur="4s" fill="freeze"/></circle></svg>'
    before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    t = time.perf_counter()
    if kind == "movie":
        result = renderer.render_video(
            svg, "gif", engine="rust", duration=4, fps=24, width=480, height=270
        )
        assert result[:3] == b"GIF"
        count = 96
        length = len(result)
    else:
        if hasattr(animate, "iter_frames"):
            _, sample, _, _ = animate.iter_frames(svg, 60, 60)
        else:
            _, sample, _ = animate.frames(svg, 60, 60)
        count = 0
        length = 0
        for _, frame in sample:
            count += 1
            length += len(frame.encode())
        assert count == 3600
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return {
        "baseline_KiB": before,
        "peak_KiB": peak,
        "count": count,
        "output_bytes": length,
        "seconds": round(time.perf_counter() - t, 3),
    }


if __name__ == "__main__":
    if len(sys.argv) > 1:
        print(json.dumps(probe(sys.argv[1])))
    else:
        print(
            json.dumps(
                {
                    k: json.loads(
                        subprocess.check_output(
                            [sys.executable, __file__, k], text=True
                        )
                        .strip()
                        .splitlines()[-1]
                    )
                    for k in ("movie", "bake")
                },
                indent=2,
            )
        )
