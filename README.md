# SVGen Studio — SVG Drawing & Animation Studio

> [中文文档](README_zh.md) · **English** · [Changes](CHANGELOG.md) · [Workbench guide](docs/WORKBENCH.md#english) · [Animation guide](docs/FILM.md#english) · [R3 report (中文)](docs/R3-ACCEPTANCE-zh.md) · [First upgrade report (中文)](docs/ACCEPTANCE-zh.md)

Draw vectors, tune keyframes and export stills or motion locally. The browser uses native ES modules and Canvas 2D. The core Python service uses the standard library. No frontend build, account, or cloud service required.

![Beacon at frame 31: two tern poses share an exposure sheet](docs/film-workbench.png)

## Start

Extract the source archive, then run at the repository root:

```sh
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
```

Open [http://127.0.0.1:8090](http://127.0.0.1:8090). Stop with `Ctrl+C`. Use the server rather than double-clicking the HTML file. Keep it on loopback.

- First launch opens [Eclipse orbit](examples/Eclipse.svgen.json), an editable 1280 × 720, 30 fps, three-second project. Tap Space to play, or examine the Moon tracks in Layers. The project menu reopens the example on request. [Animated SVG sample](examples/Eclipse.svg).
- Start blank with New in the top bar. `Ctrl+O` opens a project or creates a project using the SVG artboard. `Ctrl+Shift+O` adds SVG to the current composition. Drop files or paste SVG. Replacements can be cancelled; download a project copy if auto-save fails.
- Press `R`, drag a rectangle or hit `Enter` to centre a default shape, then `V` to select. Drag to marquee, `Shift` to extend. Drag a corner to scale or the top handle to rotate. Scrub numeric labels or type exact values. Right-click or long-press for the context menu; `Esc` cancels a gesture.
- Hold Space and drag or use the middle button to pan. Pinch to zoom and pan. Drag the desktop dock edge or timeline divider to resize, then use Reset workspace in the project menu to restore defaults. Collapse the dock on tablets; use bottom navigation on phones. Expand Tools in narrow timelines.

## R3 · Animation and rendering (source, unreleased)

Try `Shift+T` → [Beacon](examples/Beacon.svgen.json). Watch the tern alternate between two drawings. `Shift+F` toggles the exposure sheet and the original property tracks. `Shift+W` opens 15 tween and frame-span operations. `Shift+O` sets onion skins. `F8` manages linked graphic symbols.

- [Learn with the sample](docs/FILM.md#english) · [Animated SVG](examples/Beacon.svg) · [Measured results and caveats (中文)](docs/R3-ACCEPTANCE-zh.md)
- Choose explicit Rust or Python raster for 1–4× sampling per axis (up to 3× at UHD). Run `python3 backend/svgen.py build-rs` again for an older native installation. The standard library path is build-free.
- Old projects still load. Save separately once you use symbols, blank exposures or animated dash offsets: older versions can discard new fields on save.

## Second workbench upgrade (source, unreleased)

**Design** opens the live navigator and searchable asset shelf. Drag a shape onto the canvas or use Insert on a phone. Switch to **Animation** for keyframes, or **Focus** for an unobstructed canvas. Ctrl+K finds commands, shapes and layers in English or Chinese. Shift+K binds the 1–9 keys to favourites.

- **Build:** 40 parametric shapes (Shift+S), six new editable templates alongside Eclipse (Shift+T), saved parts (Shift+U), grid/radial/step repeats, rulers/guides, compound holes, contour separation and whole-selection reflection.
- **Style:** 16 palettes (Shift+C), independent style copy/paste, and a document-ink finder (Shift+I) that also matches gradient stops. Compare before applying.
- **Animate:** 15 editable motion presets (Shift+M), including follow-path baking, stagger, retiming, continuous-curve reversal, timeline cues (M) and a session history browser (Shift+H).
- **Deliver:** selection SVG / transparent PNG, browser-local sprite sheets + JSON (Shift+E) and the original full export pipeline. No new runtime dependency. Old project migration and schema v3 are retained.

Try [Solstice, an editable six-layer project](examples/Solstice.svgen.json) or view [the animated SVG](examples/Solstice.svg). For procedures, compatibility notes and limits see the [workbench guide](docs/WORKBENCH.md#english). The existing [animation view](docs/studio-preview.png) remains available.

## Artwork and timing

1. **Paint.** Select a layer, then Inspector → Vector editing. Choose Fill or Stroke, then Linear, Radial or Solid. Click the ramp to add a stop; drag it or type its position and opacity. Adjust endpoints, centre and radius on the canvas. Each duplicate owns its paint servers. Imported gradients use object-local coordinates and a gradient transform.
2. **Paths.** Select a path and edit nodes. Insert, remove and drag anchors, move handles, change a smooth point to a corner, or toggle a contour closed. Cubics are subdivided on the curve, not repeatedly converted to polylines. Imported arcs are approximated with curves.
3. **Layers.** Filter, double-click to rename, toggle visibility or lock, and drag to reorder. Group a selection; `Ctrl`/`Cmd` click a member for inner selection. Flat logical groups retain world coordinates, tracks and stacking order. Ungroup before nesting. A locked member prevents ungrouping. Distribute three or more editable layers at equal edge gaps. Smart guides, grid snapping and time snapping are separate.
4. **Tracks.** Pick a property and add keys with different values at two times. Animate X, Y, rotation, X/Y scale, opacity and stroke width. Expand tracks, scroll, and change the time scale with +/- or `Ctrl`+wheel. Marquee or `Shift`-select across tracks. Dragging previews collisions; only a key at the same destination on that property is replaced on release. Crossed keys survive; cancelling leaves all tracks intact.
5. **Timing.** With the timeline focused, `←/→` step one frame and `Shift+←/→` move selected keys. `Ctrl+C/V` copies keys on the original tracks relative to the playhead. `Delete` removes selected keys. The curve editor names the affected segment. Drag two handles, edit four numbers, pick a preset or reset. Set a work area for looping and export. Project files retain curves. Animated SVG samples the motion; hold transitions include a sample just before the step.

## Save and recover

- `Ctrl+S` downloads a project. Save as creates an independent project. Click the save indicator or Recent & recovery to inspect drafts, recover the previous revision, retry a failed save, or clear entries. Switching cancels pending saves. An intervening write from another tab causes a fork rather than silent replacement.
- Schema **v3** reads older projects and `svgen.scene.v2`. Migration keeps the old slot. An intentionally empty composition stays empty. Corrupt, invalid or future projects do not replace the open document. Older Studio versions do not understand new gradient, group and curve data; keep the original.
- Drafts belong to this browser profile and origin. `localhost` and `127.0.0.1` differ. One prior revision is retained when space permits. Browser cleanup, private browsing and storage quotas affect recovery. Download regular backups. Local undo history lasts for the session, up to 240 steps or about 48 MiB, always retaining at least the latest step.

## Export

Choose presets or size, aspect lock, background and engine in Export. Stills use the playhead unless First frame is selected. Animations support the full duration, work area or custom in/out times. Changing output dimensions does not resize the artboard. A mismatched aspect ratio centres the artwork without stretching. The job shelf shows requested versus actual engines, progress, cancellation, retry and download.

| Format | Behaviour and dependencies |
| --- | --- |
| SVG | Static or animated SMIL, written in the browser. Other devices need matching fonts. |
| PNG | Alpha supported. Local PNG snapshots and SVG saves remain available if an already loaded editor loses its server. |
| PNG sequence | Choose PNG → frame dropdown → PNG sequence · ZIP. Sequential `frame-000001.png` files plus `sequence.json` with dimensions, frame count and rate. No Pillow or FFmpeg required. Archive limit 128 MiB. |
| BMP / JPG / WebP | BMP is built in; JPG and WebP require Pillow. The export panel defaults transparent backgrounds to white for BMP/JPG. |
| GIF | Python or optional Rust, binary transparency. At most 50 fps, with delays allocated cumulatively in centiseconds. Players may impose a different minimum delay. |
| MP4 / WebM | FFmpeg with libx264 / libvpx-vp9. Silent, no alpha, dimensions rounded up to even pixels. A smaller CRF gives higher quality. |

**Requirements.** Python 3.9+ and a modern browser. Starting Studio does not require Rust, Node, npm or Pillow. Optional: install Pillow in a venv with `python3 -m pip install Pillow`; install FFmpeg, Chrome/Chromium or Firefox on your OS; run `python3 backend/svgen.py build-rs` with Rust 1.88+ and Cargo. No runtime downloads. Rebuild old native libraries for paint protocol v3.

Auto prefers a browser for stills; supported geometry-only animation can take the Rust fast path. Missing explicit engines fail visibly. Native and Python rasterizers are not full browsers: built-in ASCII is bitmap text. For non-ASCII use a browser engine with the bundled fonts, or local PNG / SVG. Firefox screenshots flatten to white. Choose Chrome or local PNG for alpha. SVG **import** targets editable base geometry, not external SMIL tracks. External styles, images, patterns, masks, filters, clipping and independent radial focal points may not transfer. Check import warnings and artwork; save projects for editable round-trips.

**Limits.** 32 MiB project input and HTTP request limit, up to 20,000 layers and 400,000 geometry points. Artboard sides up to 20,000. Render sides 1–8192 pixels, ≤24 Mi pixels total, ≤600 seconds, ≤120 fps. Reduce size, shorten the range or split long sequences. The service is same-origin by default; `SVGEN_ALLOWED_ORIGIN` adds one trusted origin. There is no authentication; do not expose it publicly.

## CLI and HTTP

```sh
python3 backend/svgen.py info
python3 backend/svgen.py engines
python3 backend/svgen.py validate examples/Eclipse.svg
python3 backend/svgen.py render examples/Eclipse.svg --engine raster --width 384 --height 216 -f png -o eclipse.png
python3 backend/svgen.py render examples/Eclipse.svg -f zip --duration 1 --fps 12 --width 384 --height 216 -o frames.zip
python3 backend/svgen.py render --help
```

`render` accepts a file or `-` (stdin). Choose `--engine auto|chrome|firefox|rust|raster`. Toggle logs with `logs on/off`. The JSON API exposes `GET /api/health`, `/api/info`, `/api/engines` and `GET/POST /api/logs`. `POST /api/validate` checks SVG. `POST /api/render` and `/api/export` return synchronous bytes; the latter adds a filename. Async example:

```sh
BASE=http://127.0.0.1:8090
ID=$(python3 -c 'import json;print(json.dumps({"svg":open("examples/Eclipse.svg",encoding="utf8").read(),"format":"gif","engine":"raster","width":160,"height":90,"duration":1,"fps":8}))' |
  curl -fsS -H 'Content-Type: application/json' --data-binary @- "$BASE/api/jobs" |
  python3 -c 'import sys,json;print(json.load(sys.stdin)["job"]["id"])')
curl -fsSN "$BASE/api/jobs/$ID/events"
curl -fsS "$BASE/api/jobs/$ID/result" -o eclipse.gif
```

`GET /api/jobs` lists jobs, `GET /api/jobs/<id>?summary=1` returns compact progress, `DELETE /api/jobs/<id>` cancels. The client falls back to polling if SSE stalls. Retry failed or cancelled jobs by resubmitting `job.request` from job details. Downloads require a completed result. Up to four workers and 64 live jobs share 128 MiB of SVG request storage and 512 MiB of retained results. Terminal jobs expire within 30 minutes or sooner under pressure. The tab persists only job IDs; refresh restores jobs still retained in the running server. Server shutdown clears them.

## Keyboard

Generated from the [shortcut registry](frontend/js/core/shortcuts.js). Browsers may reserve combinations; use the matching menus or panel controls. Other bindings: `Ctrl+Y` redo, `Backspace` delete, `F1` help, `F3` find layers. Text fields, IMEs and dialogs receive input first. Use `Cmd` instead of `Ctrl` for supported combinations.

<!-- shortcuts:start -->

### Creation tools

Key | Action | Key | Action
--- | --- | --- | ---
`Ctrl+K` | Quick actions | `Shift+K` | Number shortcuts
`Shift+S` | Shape library | `Shift+T` | Project templates
`Shift+C` | Colour ramps | `Shift+I` | Replace document ink
`Shift+U` | My parts | `Shift+D` | Repeat selection
`Shift+R` | Rulers & guides | `Shift+F` | Exposure sheet
`Shift+W` | Tween & span | `Shift+O` | Onion skin & motion path
`F8` | Graphic symbols | `F5` | Insert frame
`Shift+F5` | Remove frame | `F6` | Insert pose key
`Shift+F6` | Clear exposure | `F7` | Insert blank key
`Shift+M` | Motion studio | `M` | Timeline cues
`Shift+H` | Edit history | `Shift+E` | Storyboard & sprite sheet
`Ctrl+Alt+C` | Copy layer style | `Ctrl+Alt+V` | Paste layer style
`Ctrl+Shift+E` | Export selection SVG |  |

### Tools

Key | Action | Key | Action
--- | --- | --- | ---
`V` | Select | `H` | Pan
`I` | Pick colour | `P` | Freehand
`B` | Curve | `T` | Text
`R` | Rectangle | `U` | Rounded rectangle
`O` | Ellipse | `L` | Line
`A` | Arrow | `G` | Polygon
`S` | Star | `Enter` | Place shape or text at centre
`X` | Swap fill and stroke | `Shift+B` | Fill the canvas

### Editing

Key | Action | Key | Action
--- | --- | --- | ---
`Ctrl+P` | Project & view menu | `Ctrl+F` | Find layers
`Ctrl+N` | New | `Ctrl+O` | Open project or SVG…
`Ctrl+Shift+O` | Import SVG… | `Ctrl+S` | Save project
`Ctrl+Shift+S` | Save as… | `Ctrl+E` | Export
`Ctrl+Z` | Undo | `Ctrl+Shift+Z` | Redo
`Ctrl+C` | Copy | `Ctrl+V` | Paste
`Ctrl+D` | Duplicate | `Ctrl+A` | Select all
`Delete` | Delete | `Ctrl+G` | Group
`Ctrl+Shift+G` | Ungroup |  |

### Playback

Key | Action | Key | Action
--- | --- | --- | ---
`Space` | Play | `Home` | Go to start
`End` | Go to end | `[` | Previous keyframe
`]` | Next keyframe | `,` | Previous frame
`.` | Next frame | `K` | Add keyframe at the playhead
`Ctrl+L` | Loop playback |  |

### View

Key | Action | Key | Action
--- | --- | --- | ---
`Shift+1` | Fit to window | `Shift+2` | Fit selection
`Ctrl+0` | Actual size | `Ctrl++` | Zoom in
`Ctrl+-` | Zoom out | `Ctrl+'` | Show grid
`Alt+O` | Onion skin | `F` | Focus mode
`?` | Keyboard shortcuts |  |

<!-- shortcuts:end -->

## Tests and measurements

Both existing entry points now include the workbench regressions. To time selection lookup independently, run `node frontend/tests/bench-selection.mjs ../previous/Svgen .` with the earlier ZIP extracted outside this checkout. The Node script uses no browser or network; it verifies reverse selection order in each timed sample. The browser suite needs Chromium and Playwright; Pillow and FFmpeg/ffprobe enable additional pixel and video checks. See [the R2 report](docs/R2-ACCEPTANCE-zh.md).

```sh
node frontend/tests/units.mjs
python3 backend/tests/test_pipeline.py --fast
cargo test --locked --manifest-path backend/rust/svgen_rs/Cargo.toml
python3 backend/svgen.py build-rs
python3 backend/tests/test_pipeline.py

# 1
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
# 2
SVGEN_URL=http://127.0.0.1:8090 python3 backend/tests/test_studio_ui.py
python3 backend/tests/bench_studio.py samples.json
python3 backend/tests/bench_stream.py > memory.json
node frontend/tests/shortcuts.mjs --write
```

The browser suite needs Python Playwright, its Chromium browser and Pillow. Full media checks also need FFmpeg, ffprobe, Chrome/Chromium and the compiled Rust library. Measurement scripts use Linux `resource`. Read the [verification notes](docs/ACCEPTANCE-zh.md) for conditions and caveats.

## HarmonyOS Sans font compliance

The HarmonyOS Sans Fonts License Agreement (© 2021 Huawei Device Co., Ltd.,
full text in `frontend/fonts/Huawei_HarmonyOS_Sans_License.txt`) grants a
royalty-free, worldwide license to *use, copy, merge, embed, bundle,
redistribute and/or sell **unmodified** copies … with any software except for
fonts software*, subject to conditions we satisfy as follows:

| Agreement condition | How it is met |
| --- | --- |
| **Prominent notice that HarmonyOS Sans Fonts are used** | Persistent notice in the status bar; full notice + license reference in the About panel (`?` / F1); `NOTICE` file in the repo; section in both READMEs |
| **No modifications to the fonts** | The bundled TTFs are the official files, byte-for-byte (SHA-256 verified). No conversion (no WOFF2), no subsetting, no edits |
| **No stand-alone redistribution / sale** | Fonts are bundled only inside this software; never sold or distributed standalone |
| **Retain the copyright notice and the Agreement** | The verbatim, complete Agreement ships beside the fonts; the © 2021 Huawei copyright notice is retained |

Bundled font checksums (SHA-256, matching the officially distributed files):

```
frontend/fonts/HarmonyOS_SansSC_Regular.ttf   984CF609545ACEE8EF060780FB70FC3099B058C0553416331B6E863FDF7C26FA
frontend/fonts/HarmonyOS_SansSC_Bold.ttf      C215D8AB1CB6709FEC2E063F8213E9AF86D7587D345B56325E36B67D6B947D98
frontend/fonts/Huawei_HarmonyOS_Sans_License.txt  (identical to the official Agreement text)
```

*HarmonyOS is a trademark of Huawei Device Co., Ltd.*

---

## License

[MIT](LICENSE) — text fetched from the canonical
[Open Source Initiative](https://opensource.org/license/mit) /
[SPDX MIT](https://spdx.org/licenses/MIT.html) sources.
Copyright (c) 2026 SVGen Studio contributors.

---

**[中文文档](README_zh.md) · English**
