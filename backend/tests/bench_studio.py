"""SVGen reproducible core + Canvas + backend measurement, with no external traffic.
Run from repo root: python3 backend/tests/bench_studio.py output.json
"""

import json
import random
import resource
import socket
import statistics
import subprocess
import sys
import time
import urllib.request
from pathlib import Path


def child(n):
    sys.path.insert(0, "backend")
    from svgen import jobs, renderer

    rng = random.Random(741)
    svg = '<svg width="320" height="180" xmlns="http://www.w3.org/2000/svg">'
    for i in range(n):
        x = rng.randrange(310)
        svg += f'<rect x="{x}" y="{rng.randrange(170)}" width="6" height="4" fill="#{rng.randrange(0xFFFFFF):06x}">'
        if i % 10 == 0:
            svg += f'<animate attributeName="x" dur="1s" values="{x};{x + 5}"/>'
        svg += "</rect>"
    svg += "</svg>"
    req = {
        "svg": svg,
        "format": "gif",
        "width": 320,
        "height": 180,
        "duration": 1,
        "fps": 12,
        "engine": "rust",
    }
    times = []
    mgr = jobs.JobManager(1)
    for _ in range(3):
        t = time.perf_counter()
        data = renderer.render(
            svg, "gif", width=320, height=180, duration=1, fps=12, engine="rust"
        )
        assert data[:3] == b"GIF"
        times.append(round(1000 * (time.perf_counter() - t), 2))
    j = jobs.Job(req)
    frames = []
    cancelled = []

    def listen(job):
        if job.stage == "frames":
            if not frames or frames[-1] != job.done:
                frames.append(job.done)
            if job.done == 2 and not cancelled:
                cancelled.append(time.perf_counter())
                job.cancel()

    j.subscribe(listen)
    mgr._run(j)
    mgr.shutdown()
    dt = round((time.perf_counter() - cancelled[0]) * 1000, 3)
    print(
        json.dumps(
            {
                "gif_ms": times,
                "cancel_after_2_ms": dt,
                "frames_at_cancel_end": len(frames),
                "peak_rss_KiB": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
            }
        )
    )


def main():
    from playwright.sync_api import sync_playwright

    with socket.socket() as sk:
        sk.bind(("127.0.0.1", 0))
        port = sk.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen(
        [
            sys.executable,
            "backend/svgen.py",
            "serve",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(100):
            try:
                with urllib.request.urlopen(url + "/api/health", timeout=1) as res:
                    if json.load(res)["ok"]:
                        break
            except OSError:
                time.sleep(0.1)
        data = {}
        with sync_playwright() as p:
            b = p.chromium.launch()
            for n in [100, 1000]:
                pg = b.new_page(viewport={"width": 1440, "height": 900})
                pg.goto(url)
                pg.wait_for_function("!!window.__svgen")
                pg.evaluate("document.fonts.ready")
                result = pg.evaluate(
                    """async n=>{
                  const a=window.__svgen, {createElement}=await import('/js/core/elements.js');
                  let seed=741; const rand=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
                  const doc=a.doc;
                  const elements=Array.from({length:n},(_,i)=>{
                    const x=20+rand()*1200, y=20+rand()*680;
                    return createElement('rect',{id:'item'+i,x,y,w:16,h:10,fill:'#93cb55',stroke:null,
                     keys:i%10?{}:{x:[{t:0,v:x,e:'linear'},{t:1,v:x+18,e:'linear'}]}});
                  });
                  const s=a.scene;
                  s.mutate('bench',d=>{d.elements=elements;d.selection=['item1'];d.canvas.width=1280;d.canvas.height=720;});
                  a.stage.fit(); await new Promise(requestAnimationFrame);
                  const run=(fn)=>{let times=[];for(let i=1;i<=25;i++){const t=performance.now();fn(i);a.stage.draw();times.push(+(performance.now()-t).toFixed(3))}return times};
                  const drag=run(i=>s.live(d=>{d.elements[1].x+=1;})); s.commit('move');
                  const play=run(i=>a.setTime(i/30));
                  return {drag,play};
                }""",
                    n,
                )
                pg.close()

                def summarize(v):
                    return {
                        "cold": v[0],
                        "warm_p50": statistics.median(v[1:]),
                        "warm_p95": sorted(v[1:])[22],
                    }

                data[n] = {k + "_cpu_ms": summarize(v) for k, v in result.items()}
                data[n]["backend"] = json.loads(
                    subprocess.check_output(
                        [sys.executable, __file__, "--backend", str(n)], text=True
                    )
                    .strip()
                    .splitlines()[-1]
                )
                print(n, data[n], flush=True)
            b.close()
        Path(sys.argv[1]).write_text(json.dumps(data, indent=2) + "\n")
    finally:
        proc.terminate()
        proc.wait(timeout=10)


if __name__ == "__main__":
    if sys.argv[1] == "--backend":
        child(int(sys.argv[2]))
    else:
        main()
