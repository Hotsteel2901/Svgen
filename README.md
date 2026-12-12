# SVGen Studio

**English** · [简体中文](README_zh.md) · [Guides](docs/README.md#english) · [Examples](examples/README.md#english) · [Changelog](CHANGELOG.md)

Draw a vector illustration, animate it with property tracks or individual drawings, then export a loop, a sprite sheet or a video. **SVGen Studio runs locally** in a browser with a Python service. The editor needs no npm build, account or hosted API.

![Beacon in SVGen Studio: two tern drawings alternate on the exposure sheet at frame 31](docs/film-workbench.png)

*Beacon, frame 31 of 96. The bird’s two wing poses alternate without changing its opacity keys. [Open the editable project](examples/Beacon.svgen.json) · [View the animated SVG](examples/Beacon.svg)*

## Start

Use Python 3.9+ and a modern browser with JavaScript enabled. The complete workflow was checked on Linux x86-64 with Python 3.12 and Chromium. Rust, FFmpeg and Pillow are optional.

```sh
git clone https://github.com/Hotsteel2901/Svgen.git
cd Svgen
python3 backend/svgen.py serve --host 127.0.0.1 --port 8090
```

Already have the source? Run only the last line **from the folder containing `backend/` and `frontend/`**. On Windows, use `py -3` in place of `python3` if that is your Python launcher.

Open the address printed in the terminal, normally [127.0.0.1:8090](http://127.0.0.1:8090). Studio tries the next 11 ports if necessary. Keep the terminal open; stop it with `Ctrl+C`. Don’t double-click `frontend/index.html` or expose the unauthenticated server to the internet.

### Try a first edit

1. A fresh browser profile opens [Eclipse orbit](examples/Eclipse.svgen.json). Press `Space` to play. If you have an existing draft, save it with `Ctrl+S` first.
2. Press `Shift+T` and choose **Beacon**. Press `Shift+F` to open the exposure sheet. Click frame 31 and compare the two tern rows. A filled dot starts an exposure; a hollow one blanks it.
3. Select one guide star. `F8` opens the graphic symbol library. Change its fill in the inspector to update all four stars; move it to change only that instance. Undo with `Ctrl+Z`.
4. Save a **.svgen.json** project with `Ctrl+S`. Use `Ctrl+E` for delivery, not as your editable backup. To keep working in another browser, open the project there with `Ctrl+O`.

[Three editable studies](examples/README.md#english) · [Build a sundial](docs/WORKBENCH.md#english) · [Animate a bird](docs/FILM.md#english)

## Artwork and timing

| Task | Start here |
| --- | --- |
| Compose | **Design** shows the navigator and asset shelf. Drag a shape onto the artboard, or use **Insert** on a phone. Switch to **Animation** for the timeline or `F` for Focus. |
| Draw and style | `Shift+S`: **40 parametric shapes**. `Shift+T`: **8 editable templates**. `Shift+C`: **16 palettes**. Edit gradients on the canvas, reshape Bézier contours and replace document colours with `Shift+I`. |
| Arrange | Search and reorder layers, lock, group, align or distribute. `Shift+R` manages guides; `Shift+D` repeats a selection in a grid, ring or sequence. Compound holes use even–odd fill, not Boolean union. |
| Reuse | `Shift+U` inserts independent browser-local parts. `F8` manages linked, single-layer graphics **inside the project**. Art and paint are shared; transforms, opacity, keys and exposure are independent. |
| Animate properties | Key **X, Y, rotation, X/Y scale, opacity, stroke width and dash offset**. `Shift+M` offers **15 motion presets**, including baked path following. Adjust easing, retime or reverse tracks. |
| Animate drawings | `Shift+F` toggles the sheet. `F5` inserts a frame, `F6` captures a pose, `F7` starts a blank exposure. Set drawing holds of one to four frames. `Shift+O` adjusts onion skins. |
| Edit a span | `Shift+W` opens **15 span operations**, distinct from motion presets. Connect poses, bake shape changes, animate a stroke, reverse sampled keys, paste loops or set the work area. |
| Find a command | `Ctrl+K` searches commands, layers and shapes in English or Chinese. `Shift+K` assigns number keys 1–9. `?` / `F1` opens in-app help. |

**Choose the right animation tool.** Motion presets and property tweens write editable keys. Shape tween generates 3–120 exposed drawings from two solid single outlines. It preserves the source layers, hidden, rather than replacing them. See [what can be tweened](docs/FILM.md#english). There is no FLA, SWF or ActionScript support.

## Save and recover

- `Ctrl+O` opens an editable project or creates a new document from an SVG. `Ctrl+Shift+O` imports SVG into the current document. SVG import reconstructs supported geometry, not an external animation timeline or every CSS effect. Keep the original.
- The save indicator opens **Recent & recovery**. Drafts, saved parts and number bindings belong to the current browser and origin. A different port, `localhost` instead of `127.0.0.1`, or a different profile can make them appear missing. Reopen the original address before assuming data is lost.
- `Shift+H` browses session history (up to 240 edits or roughly 48 MiB). A prior draft revision is kept when storage permits. A file saved with `Ctrl+S` survives site-data clearing; a draft may not.
- **Project schema v3** reads earlier projects. Keep a separate copy when using older builds: they may drop optional fields such as linked graphics, exposures and dash keys. The project schema, Rust paint protocol and CLI version are different identifiers.

## Export

Use `Ctrl+E` for the full artboard. Stills default to the playhead; animations can use the full clip, the work area or custom In/Out times. Export size does not resize the document.

| Deliverable | Where / what you need |
| --- | --- |
| Static or animated SVG | Browser export. The animation uses SMIL. Text on other devices depends on fonts. |
| PNG, BMP, GIF | Python’s built-in raster path works for supported vector art. GIF has binary transparency and a 50 fps cap. |
| Lossless PNG sequence | **PNG → PNG sequence · ZIP**. One file per frame plus `sequence.json`, up to 128 MiB. No FFmpeg or Pillow required. |
| JPEG, WebP | Install Pillow in the same Python environment as the server. |
| MP4, WebM | FFmpeg on PATH with `libx264` or `libvpx-vp9`. Silent, opaque output. Odd dimensions round up to even pixels. |
| Selection or game assets | Export an active selection as SVG or transparent PNG. `Shift+E` creates a browser-local storyboard, sprite sheet PNG and JSON map, **not** a ZIP of separate images. |

For non-ASCII text use Chrome with the bundled fonts, SVG or local PNG. Explicit **Rust** and **Python raster** engines offer 1–4× sampling per axis (default 2×). At 3840 × 2160, use at most 3×. A rejected 4× request exceeds the 96 Mi sample budget. [Engine choices, dependencies and troubleshooting](docs/RENDERING.md#english)

## CLI and HTTP

From the source root, in a second terminal:

```sh
python3 backend/svgen.py engines
python3 backend/svgen.py validate examples/Beacon.svg
python3 backend/svgen.py render examples/Beacon.svg --engine raster --supersample 2 --width 384 --height 216 -f png -o beacon.png
```

The CLI and local API consume **SVG**, not project JSON. For the optional Rust renderer, install Rust 1.88+ with Cargo and run `python3 backend/svgen.py build-rs`. Rebuild old libraries for **paint protocol v3**, then restart Studio. [Batch rendering, asynchronous jobs and cancellation](docs/RENDERING.md#english)

## Keyboard

The full list comes from the [same registry as in-app help](frontend/js/core/shortcuts.js). Use the menus if your OS or browser intercepts a key. Text fields, composition and dialogs take priority. Supported Ctrl combinations also accept Cmd.

<details>
<summary>Show all 76 shortcuts</summary>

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

</details>

## Tests and measurements

The [animation acceptance run](docs/R3-ACCEPTANCE-zh.md) recorded 119 frontend checks, 80 Chromium checks and 6 Rust tests passing. The Python pipeline passed 68 checks and skipped the missing-FFmpeg case on a machine with FFmpeg installed. That case was also exercised separately. These are measurements on Linux, not a promise about every device.

In one same-machine, seven-pair comparison, a 12-frame Rust GIF with 1,000 rectangles and 10% moving took **170.238 → 66.799 ms** at 320 × 180, median. This is not an estimate for a 4K movie. [Architecture, test commands and all six comparisons](docs/DEVELOPMENT.md#english)

## HarmonyOS Sans font compliance

This software uses **HarmonyOS Sans SC**, © 2021 Huawei Device Co., Ltd. The original, unmodified TTFs are bundled with the software, not distributed separately. Retain [NOTICE](NOTICE) and the [complete font agreement](frontend/fonts/Huawei_HarmonyOS_Sans_License.txt). HarmonyOS is a trademark of Huawei Device Co., Ltd.

<details>
<summary>Bundled font checksums (SHA-256)</summary>

```text
C215D8AB1CB6709FEC2E063F8213E9AF86D7587D345B56325E36B67D6B947D98  frontend/fonts/HarmonyOS_SansSC_Bold.ttf
984CF609545ACEE8EF060780FB70FC3099B058C0553416331B6E863FDF7C26FA  frontend/fonts/HarmonyOS_SansSC_Regular.ttf
```

</details>

## License

[MIT](LICENSE) · Copyright (c) 2026 SVGen Studio contributors. The font agreement above applies separately.
