import { shortcutsPanel,figurePanel,actionsPanel } from "./kit.js";
import { keys as bindings } from "../core/shortcuts.js";
/**
 * Inspector: geometry, appearance, text, animation and arrange controls for the
 * current selection (one element or many).
 *
 * The pane builds its DOM once per *shape* of selection and then only `_sync`s
 * values, so dragging a slider or typing in a field never loses focus.
 */

import {
  section,
  row,
  numberField,
  slider,
  colorField,
  selectField,
  toggle,
  textArea,
  textField,
  keyframeButton,
  iconButton,
} from "./controls.js";
import { h, attachTooltip, menu } from "./shell.js";
import { icon } from "./icons.js";
import { vectorPanel } from "./vector-panel.js";
import { t,bi } from "../i18n/index.js";
import { ANIMATABLE, applySize, FONT_FAMILIES, measureText, FONT_STACK } from "../core/elements.js";
import { keyAt, isAnimated, putKey } from "../core/anim.js";
import { propColorOrNull } from "./palette.js";
import { clamp } from "../core/util.js";

export class Inspector {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.el = h("div", { class: "pane" });
    root.appendChild(this.el);
    this.controls = {};
    this.signature = "";
    this.refresh();
    app.on("selection", () => this.refresh());
    app.on("change", event => {
      if (event.kind==="restore" || event.kind==="cancel") this.signature="";
      this.refresh();
    });
    app.on("edit-mode", () => this.refresh());
    app.on("time", () => this.syncTimeDependent());
    app.on("live", () => {if(this.el.isConnected)this.sync();});
  }

  get scene() {
    return this.app.scene;
  }

  get doc() {
    return this.scene.doc;
  }

  selected() {
    return this.scene.selectedElements();
  }

  refresh() {
    const sel = this.selected();
    const edit=this.app.tools.editor;
    edit.active();
    const sig = sel.length === 0 ? "empty" : sel.length > 1 ? "multi"+sel.map(el=>[el.id,el.group,el.locked]).join() :
      [shapeSignature(sel[0]),edit.mode,edit.channel,edit.stop,edit.contour,edit.index].join("|");
    if (sig !== this.signature) {
      this.signature = sig;
      this.build();
    } else {
      this.sync();
    }
  }

  /* ------------------------------------------------------------ document */

  _buildDocument() {
    const app = this.app;
    const doc = this.doc;

    this.controls.overview=h("strong");
    this.controls.sceneMeta=h("small");
    this.el.append(
      h("div",{class:"studio-summary"},[
        h("div",{class:"studio-heading"},[this.controls.overview,this.controls.sceneMeta]),
        shortcutsPanel(app,false),
      ]),
    );

    /* ---- canvas fill ---- */
    const fillSec = section(t("doc.title"));
    const bg = colorField({
      value: doc.canvas.background,
      label: t("doc.fill"),
      onInput: v => this.scene.live(d => {d.canvas.background = v;}),
      onCommit: () => this.scene.commit("canvas-background"),
      onCancel: () => this.scene.cancel(),
    });
    fillSec.body.appendChild(row(t("doc.fill"), [bg.el]));
    this.controls.canvasBg = bg;

    const fillBtn = h("button", { class: "btn solid block", type: "button" }, [
      h("span", { html: icon("palette", 14) }),
      h("span", { text: t("doc.pickBackground") }),
    ]);
    attachTooltip(fillBtn, t("doc.pickBackground"), bindings["doc.pickBackground"]);
    fillBtn.addEventListener("click", () => {
      app.fillCanvas();
      this.refresh();
    });
    const clearBtn = h("button", { class: "btn outline block", type: "button", text: t("doc.fillNone") });
    clearBtn.addEventListener("click", () => {
      app.setCanvasBackground(null);
      this.refresh();
    });
    fillSec.body.append(h("div", { style: "height:8px" }), fillBtn, h("div", { style: "height:6px" }), clearBtn);
    this.el.appendChild(fillSec.el);

    /* ---- size ---- */
    const sizeSec = section(t("doc.size"));
    this.controls.canvasW = numberField({
      value: doc.canvas.width,
      min: 16,
      max: 8192,
      step: 1,
      precision: 0,
      onCommit: (v) => {
        app.scene.setCanvas({ width: Math.round(v) }, "canvas-size");
        app.requestRender();
        app.markDirty();
        app.stage.fit();
      },
    });
    this.controls.canvasH = numberField({
      value: doc.canvas.height,
      min: 16,
      max: 8192,
      step: 1,
      precision: 0,
      onCommit: (v) => {
        app.scene.setCanvas({ height: Math.round(v) }, "canvas-size");
        app.requestRender();
        app.markDirty();
        app.stage.fit();
      },
    });
    sizeSec.body.appendChild(
      h("div", { class: "grid2" }, [
        h("label", { class: "pair" }, [h("span", { text: t("exp.width") }), this.controls.canvasW.el]),
        h("label", { class: "pair" }, [h("span", { text: t("exp.height") }), this.controls.canvasH.el]),
      ])
    );
    this.controls.preset = selectField({
      value: "",
      options: [
        { value: "", label: "—" },
        { value: "1920x1080", label: "1920 × 1080" },
        { value: "1280x720", label: "1280 × 720" },
        { value: "1080x1080", label: "1080 × 1080" },
        { value: "1080x1350", label: "1080 × 1350" },
        { value: "800x600", label: "800 × 600" },
        { value: "512x512", label: "512 × 512" },
      ],
      onChange: (v) => {
        if (!v) return;
        const [w, hh] = v.split("x").map(Number);
        app.scene.setCanvas({ width: w, height: hh }, "canvas-size");
        app.requestRender();
        app.markDirty();
        app.stage.fit();
        this.refresh();
      },
    });
    sizeSec.body.appendChild(row(t("doc.preset"), [this.controls.preset.el]));
    this.el.appendChild(sizeSec.el);

    /* ---- grid & snapping ---- */
    const gridSec = section(t("doc.grid"));
    this.controls.showGrid = toggle({
      checked: !!doc.showGrid,
      label: t("doc.showGrid"),
      onChange: () => app.toggleGrid(),
    });
    this.controls.snap = toggle({
      checked: !!doc.snap,
      label: t("doc.snap"),
      onChange: () => {
        app.scene.mutate("snap", (d) => {
          d.snap = !d.snap;
        });
        app.topbar?.syncToggles();
      },
    });
    gridSec.body.appendChild(h("div", { class: "row" }, [this.controls.showGrid.el, this.controls.snap.el]));
    this.controls.guides = toggle({checked:doc.guides,label:bi("智能对齐参考线","Smart guides"),
      onChange:value=>app.scene.mutate("guides",d=>{d.guides=value;})});
    gridSec.body.append(this.controls.guides.el);
    this.controls.gridStep = numberField({
      value: doc.grid,
      min: 1,
      max: 500,
      step: 1,
      precision: 0,
      onCommit: (v) => {
        app.scene.mutate("grid", (d) => {
          d.grid = Math.max(1, Math.round(v));
        });
        app.requestRender();
      },
    });
    gridSec.body.appendChild(row(t("doc.gridSize"), [this.controls.gridStep.el]));
    this.el.appendChild(gridSec.el);

    /* ---- timeline defaults ---- */
    const timeSec = section(t("insp.animation"));
    this.controls.fps = numberField({
      value: doc.canvas.fps,
      min: 1,
      max: 120,
      step: 1,
      precision: 0,
      onCommit: (v) => {
        app.scene.setCanvas({ fps: Math.round(v) }, "canvas-fps");
        app.timeline?.refresh();
      },
    });
    this.controls.duration = numberField({
      value: doc.canvas.duration,
      min: 0.1,
      max: 600,
      step: 0.1,
      onCommit: (v) => {
        app.scene.setCanvas({ duration: Math.max(0.1, v) }, "canvas-duration");
        app.timeline?.refresh();
      },
    });
    timeSec.body.appendChild(
      h("div", { class: "grid2" }, [
        h("label", { class: "pair" }, [h("span", { text: t("doc.fps") }), this.controls.fps.el]),
        h("label", { class: "pair" }, [h("span", { text: t("doc.duration") }), this.controls.duration.el]),
      ])
    );
    this.el.appendChild(timeSec.el);
  }

  /* ------------------------------------------------------------ build */

  build() {
    this.el.innerHTML = "";
    this.controls = {};
    const sel = this.selected();

    if (!sel.length) {
      // Nothing selected is still a useful state: it is where the canvas itself
      // is configured, including filling it with a colour.
      this._buildDocument();
      this.sync();
      return;
    }

    this.el.append(shortcutsPanel(this.app,true));
    if (sel.length > 1) {
      this.el.appendChild(
        h("div", { class: "empty" }, [
          h("div", { text: t("insp.multi", { n: sel.length }) }),
          h("div", { text: t("insp.multiHint") }),
        ])
      );
    } else {
      this._buildName(sel[0]);
      if(sel[0].figure && !sel[0].locked&&sel[0].visible&&this.app.tools.editor.mode!=="nodes")this.el.append(figurePanel(this.app,sel[0]));
      this.el.append(vectorPanel(this.app,sel[0]));
    }

    if(sel.length>1 || sel[0].group) {
      const group=section(bi("组织","Organize"));
      const action=(key,text,fn)=>h("button",{class:"btn outline",type:"button",dataset:{action:key},text,onclick:fn});
      group.body.className="vector-fields";
      if(sel[0].group) group.body.append(h("small",{text:sel[0].groupName+" · "+bi("双击或 Ctrl 单击选组内图层","Double-click or Ctrl-click to select inside")}));
      group.body.append(h("div",{class:"vector-line"},[
        sel.length>1 && action("group",bi("成组","Group"),()=>this.app.groupSelection()),
        sel.some(e=>e.group) && action("ungroup",bi("解组","Ungroup"),()=>this.app.groupSelection(true))
      ]));
      if(sel.length>=3) group.body.append(h("div",{class:"vector-line"},[
        action("space-x",bi("水平等距","Space X"),()=>this.app.distribute("x")),
        action("space-y",bi("垂直等距","Space Y"),()=>this.app.distribute("y"))
      ]));
      this.el.append(group.el);
    }
    this._buildTransform();
    this._buildAppearance();
    this.el.append(actionsPanel(this.app));
    if (sel.length === 1 && sel[0].type === "text") this._buildText(sel[0]);
    if (sel.length === 1 && (sel[0].type === "polygon" || sel[0].type === "star")) this._buildShape(sel[0]);
    if (sel.length === 1 && sel[0].type === "path" && !sel[0].contours) this._buildPath(sel[0]);
    this._buildArrange();
    if (sel.length === 1) this._buildAnimation(sel[0]);

    this.sync();
  }

  _apply(patch, label = "prop", { live = false } = {}) {
    this.scene.update(patch, { label, live });
    this.app.requestRender();
    if (!live) this.app.markDirty();
  }

  _commit(label = "prop") {
    this.scene.commit(label);
    this.app.markDirty();
    this.app.timeline?.refresh();
  }

  _buildName(el) {
    const { el: sec, body } = section(t("insp.shape"));
    const badge = h("span", { class: "type-badge", html: icon(typeIcon(el.type), 14) });
    const name = textField({
      value: el.name || el.type,
      onCommit: (v) => {
        this.scene.updateElement(el.id, { name: v }, { label: "rename" });
        this.app.markDirty();
      },
    });
    body.appendChild(
      h("div", { class: "insp-name" }, [
        badge,
        name.el,
        iconButton("copy", t("edit.duplicate"), () => this.app.duplicateSelection()),
      ])
    );
    this.controls.name = name;
    this.el.appendChild(sec);
  }

  _buildTransform() {
    const { el: sec, body } = section(t("insp.transform"));
    const multi = this.selected().length > 1;

    if (!multi) {
      const p = this._numRow(t("insp.x"), "x", { step: 1 });
      const q = this._numRow(t("insp.y"), "y", { step: 1 });
      body.appendChild(h("div", { class: "grid2" }, [p.wrap, q.wrap]));
      const w = this._numRow(t("insp.w"), "w", { step: 1, min: 0.5 });
      const hh = this._numRow(t("insp.h"), "h", { step: 1, min: 0 });
      body.appendChild(h("div", { class: "grid2" }, [w.wrap, hh.wrap]));
    }

    const rot = this._numRow(t("insp.rotation"), "rotation", { step: 1, suffix: "°" });
    const op = this._numRow(t("insp.opacity"), "opacity", {
      step: 0.01,
      min: 0,
      max: 1,
      precision: 2,
      withSlider: true,
    });
    body.appendChild(rot.wrap);
    body.appendChild(op.wrap);

    if (!multi) {
      const sx = this._numRow(t("insp.scaleX"), "scaleX", { step: 0.02, min: -20, max: 20 });
      const sy = this._numRow(t("insp.scaleY"), "scaleY", { step: 0.02, min: -20, max: 20 });
      body.appendChild(h("div", { class: "grid2" }, [sx.wrap, sy.wrap]));
    }

    this.el.appendChild(sec);
  }

  _buildAppearance() {
    const { el: sec, body } = section(t("insp.appearance"));
    const el = this.selected()[0];

    const fill = colorField({
      value: el.fill,
      label: t("tool.fill"),
      onInput: (v) => this._apply({ fill: v, gradient:null }, "style",{live:true}),
      onCommit: v => {
        this.app.paint.fill = v;
        this.app.rail.syncPaint();
        this.scene.commit("style");
      },
      onCancel: () => this.scene.cancel(),
    });
    const stroke = colorField({
      value: el.stroke,
      label: t("tool.stroke"),
      onInput: (v) => this._apply({ stroke: v, strokeGradient:null }, "style",{live:true}),
      onCommit: v => {
        this.app.paint.stroke = v;
        this.app.rail.syncPaint();
        this.scene.commit("style");
      },
      onCancel: () => this.scene.cancel(),
    });

    body.appendChild(row(t("tool.fill"), [fill.el]));
    body.appendChild(row(t("tool.stroke"), [stroke.el]));

    const width = this._numRow(t("tool.strokeWidth"), "strokeWidth", {
      step: 0.5,
      min: 0,
      max: 400,
      withSlider: true,
      sliderMax: 60,
    });
    body.appendChild(width.wrap);
    if (el.dashArray?.length || el.dash > 0 || el.keys.dashOffset?.length) {
      body.appendChild(this._numRow(t("prop.dashOffset"), "dashOffset", {
        step:1,min:-1e7,max:1e7
      }).wrap);
    }

    const cap = selectField({
      value: el.strokeCap,
      options: [
        { value: "butt", label: t("opt.cap.butt") },
        { value: "round", label: t("opt.cap.round") },
        { value: "square", label: t("opt.cap.square") },
      ],
      onChange: (v) => this._apply({ strokeCap: v }, "style"),
      title: t("insp.cap"),
    });
    const join = selectField({
      value: el.strokeJoin,
      options: [
        { value: "miter", label: t("opt.join.miter") },
        { value: "round", label: t("opt.join.round") },
        { value: "bevel", label: t("opt.join.bevel") },
      ],
      onChange: (v) => this._apply({ strokeJoin: v }, "style"),
      title: t("insp.join"),
    });
    body.appendChild(row(t("insp.cap"), [cap.el]));
    body.appendChild(row(t("insp.join"), [join.el]));
    this.controls.fill = fill;
    this.controls.stroke = stroke;
    this.controls.cap = cap;
    this.controls.join = join;
    this.el.appendChild(sec);
  }

  _buildText(el) {
    const { el: sec, body } = section(t("insp.text"));
    const content = textArea({
      value: el.text || "",
      rows: 3,
      onInput: (v) => this._apply({ text: v }, "text", { live: true }),
      onCommit: (v) => {
        // Text and its measured box must undo together.
        // keep the box in sync with the glyphs
        const m = measureText(v, el.fontSize, el.fontWeight, FONT_STACK);
        this.scene.updateElement(el.id, { text:v, w: m.width, h: m.height }, { label: "text" });
        this.app.markDirty();
      },
    });
    body.appendChild(content.el);

    const size = this._numRow(t("insp.fontSize"), "fontSize", { step: 1, min: 4, max: 800, withSlider: true, sliderMax: 240 });
    body.appendChild(size.wrap);

    const family = selectField({
      value: el.fontFamily,
      options: FONT_FAMILIES.map((f) => ({ value: f.id, label: f.label })),
      onChange: (v) => this._apply({ fontFamily: v }, "style"),
      title: t("insp.fontFamily"),
    });
    body.appendChild(row(t("insp.fontFamily"), [family.el]));
    const weight = selectField({
      value: String(el.fontWeight),
      options: [300, 400, 500, 600, 700, 800, 900].map((w) => ({ value: String(w), label: String(w) })),
      onChange: (v) => this._apply({ fontWeight: parseInt(v, 10) }, "style"),
      title: t("insp.fontWeight"),
    });
    const align = selectField({
      value: el.align,
      options: [
        { value: "left", label: t("opt.align.left") },
        { value: "center", label: t("opt.align.center") },
        { value: "right", label: t("opt.align.right") },
      ],
      onChange: (v) => this._apply({ align: v }, "style"),
    });
    body.appendChild(h("div", { class: "grid2" }, [row(t("insp.fontWeight"), [weight.el]), row(t("insp.align"), [align.el])]));

    this.controls.text = content;
    this.controls.fontSize = size;
    this.el.appendChild(sec);
  }

  _buildShape(el) {
    const { el: sec, body } = section(t("insp.shape"));
    const sides = this._numRow(t("insp.sides"), "sides", { step: 1, min: 3, max: 60, precision: 0 });
    body.appendChild(sides.wrap);
    if (el.type === "star") {
      const ratio = this._numRow(t("insp.innerRatio"), "innerRatio", {
        step: 0.01,
        min: 0.05,
        max: 0.95,
        withSlider: true,
      });
      body.appendChild(ratio.wrap);
    }
    this.el.appendChild(sec);
  }

  _buildPath(el) {
    const { el: sec, body } = section(t("insp.shape"));
    const closed = toggle({
      checked: !!el.closed,
      label: t("insp.closed"),
      onChange: (v) => this._apply({ closed: v }, "style"),
    });
    const smooth = toggle({
      checked: !!el.smooth,
      label: t("insp.smooth"),
      onChange: (v) => this._apply({ smooth: v }, "style"),
    });
    body.appendChild(h("div", { class: "row" }, [closed.el, smooth.el]));
    body.appendChild(h("div", { class: "prop" }, [h("span", { class: "label", text: t("insp.shape") }), h("b", { text: t("insp.points", { n: el.points.length }) })]));
    this.controls.closed = closed;
    this.controls.smooth = smooth;
    this.el.appendChild(sec);
  }

  _buildArrange() {
    const { el: sec, body } = section(t("insp.order"));
    const order = h("div", { class: "align-row" }, [
      iconButton("sendBack", t("edit.sendBack"), () => this.app.reorderSelection(-Infinity)),
      iconButton("chevronDown", t("edit.lower"), () => this.app.reorderSelection(-1)),
      iconButton("chevronUp", t("edit.raise"), () => this.app.reorderSelection(1)),
      iconButton("bringFront", t("edit.bringFront"), () => this.app.reorderSelection(Infinity)),
    ]);
    body.appendChild(order);

    const alignRow = h("div", { class: "align-row" }, [
      iconButton("alignLeft", t("align.left"), () => this.app.alignSelection("left")),
      iconButton("alignCenterH", t("align.center"), () => this.app.alignSelection("center")),
      iconButton("alignRight", t("align.right"), () => this.app.alignSelection("right")),
      iconButton("alignTop", t("align.top"), () => this.app.alignSelection("top")),
      iconButton("alignMiddleV", t("align.middle"), () => this.app.alignSelection("middle")),
      iconButton("alignBottom", t("align.bottom"), () => this.app.alignSelection("bottom")),
    ]);
    body.appendChild(h("div", { class: "sec-head" }, [h("span", { class: "micro", text: t("insp.align") })]));
    body.appendChild(alignRow);

    const flipRow = h("div", { class: "align-row" }, [
      iconButton("swap", t("edit.flipH"), () => this.app.flipSelection("x")),
      iconButton("refresh", t("edit.flipV"), () => this.app.flipSelection("y")),
    ]);
    body.appendChild(flipRow);

    this.el.appendChild(sec);
  }

  _buildAnimation(el) {
    const { el: sec, body } = section(t("insp.animation"));
    const list = h("div", { class: "anim-list" });
    body.appendChild(list);

    for (const prop of ANIMATABLE) {
      const count = (el.keys[prop] || []).length;
      const line = h("div", { class: "prop" }, [
        h("span", { class: "label", text: t(`prop.${prop}`) }),
        h("div", { class: "ctl" }, [
          h("span", {
            class: "micro",
            style: "flex:1",
            text: count ? t("insp.keyCount", { n: count }) : "—",
          }),
        ]),
      ]);
      list.appendChild(line);
    }

    const addKey = h("button", { class: "btn solid block", type: "button" }, [
      h("span", { html: icon("key", 13) }),
      h("span", { text: t("insp.addKey") }),
    ]);
    addKey.addEventListener("click", () => this.app.timeline.toggleKeyAtPlayhead());
    const clearKeys = h("button", { class: "btn outline block", type: "button", text: t("insp.removeKeys") });
    clearKeys.addEventListener("click", () => {
      this.scene.clearKeys(el.id);
      this.app.markDirty();
      this.refresh();
      this.app.timeline?.refresh();
    });
    body.append(addKey, h("div", { style: "height:6px" }), clearKeys);
    this.el.appendChild(sec);
  }

  /* ------------------------------------------------------------ number row */

  _numRow(label, prop, opts = {}) {
    const app = this.app;
    const withKeys = opts.withKeys !== false && ANIMATABLE.includes(prop) && this.selected().length === 1;
    const change = (v, live) => {
      const fn = () => {
        for (const el of this.selected()) {
          if (el.locked) continue;
          if (prop === "w" || prop === "h") {
            applySize(el, prop === "w" ? v : el.w, prop === "h" ? v : el.h);
          } else if (ANIMATABLE.includes(prop) && el.keys[prop]?.length) {
            putKey(el.keys[prop], this.doc.time, v);
          } else {
            el[prop] = prop === "sides" ? Math.round(v) : v;
          }
          el._rev = (el._rev || 0) + 1;
        }
      };
      if (live) {
        this._dragging = true;
        this.scene.live(fn);
      } else if (this._dragging) {
        this._dragging = false;
        this.scene.commit("prop:" + prop);
      } else this.scene.mutate("prop:" + prop, fn);
    };
    const handlers = {
      onInput: (v) => change(v, true),
      onCommit: (v) => change(v, false),
      onCancel: () => {
        if (this._dragging) this.scene.cancel();
        this._dragging = false;
      },
    };

    const field = numberField({
      value: 0,
      min: opts.min ?? -1e6,
      max: opts.max ?? 1e6,
      step: opts.step ?? 1,
      precision: opts.precision ?? 2,
      title: label,
      ...handlers,
    });
    field.el.dataset.prop = prop;
    field.input.setAttribute("aria-label", label);
    const ctl = [field.el];
    if (opts.withSlider) {
      const s = slider({
        value: 0,
        min: opts.min ?? 0,
        max: opts.sliderMax ?? opts.max ?? 1,
        step: opts.step ?? 0.01,
        ...handlers,
      });
      s.el.setAttribute("aria-label", label);
      ctl.push(s.el);
      this.controls[`${prop}Slider`] = s;
    }

    let kf = null;
    if (withKeys) {
      kf = keyframeButton({
        onClick: () => {
          const el = this.scene.primary();
          if (!el) return;
          this.scene.toggleKey(el.id, prop, this.doc.time);
          this.app.timeline?.refresh();
          this.app.markDirty();
          this.sync();
        },
      });
      kf.el.dataset.key = prop;
      ctl.push(kf.el);
      this.controls[`${prop}Key`] = kf;
    }

    const wrap = row(label, ctl, {
      accent: propColorOrNull(prop),
      title: propColorOrNull(prop) ? t("insp.addKey") : "",
    });
    this.controls[prop] = field;
    return { wrap, field, kf };
  }

  /* ------------------------------------------------------------ sync */

  syncTimeDependent() {
    if(!this.el.isConnected || this.doc.selection.length!==1)return;
    const el=this.scene.primary();
    if(!el || !isAnimated(el.keys))return;
    const resolved=this.app.stage.renderer.resolve(el,this.doc.time);
    for(const prop in el.keys){
      if(!el.keys[prop]?.length)continue;
      this.controls[prop]?._sync?.(resolved[prop]);
      this.controls[prop+"Slider"]?._sync?.(resolved[prop]);
      this.controls[prop+"Key"]?.set({animated:true,onKey:!!keyAt(el.keys[prop],this.doc.time)});
    }
  }

  sync() {
    const sel = this.selected();
    if (!sel.length) {
      this.syncDocument();
      return;
    }
    const el = sel.length === 1 ? sel[0] : null;
    const t0 = this.doc.time;
    const resolved = el ? this.app.stage.renderer.resolve(el, t0) : sel[0];

    for (const prop of ["x", "y", "w", "h", "rotation", "scaleX", "scaleY", "opacity", "strokeWidth", "dashOffset", "fontSize", "sides", "innerRatio"]) {
      const field = this.controls[prop];
      if (!field) continue;
      let value;
      if (el) {
        value = keyAt(el.keys[prop], t0) ? keyAt(el.keys[prop], t0).v : resolved[prop];
      } else {
        value = sel[0][prop];
      }
      field._sync?.(value);
      const s = this.controls[`${prop}Slider`];
      if (s) s._sync?.(value);
      const kf = this.controls[`${prop}Key`];
      if (kf && el) {
        kf.set({
          onKey: !!keyAt(el.keys[prop], t0),
          animated: isAnimated(el.keys) && (el.keys[prop] || []).length > 0,
        });
      }
    }

    const el0 = el || sel[0];
    if (this.controls.fill) this.controls.fill._sync(el0.fill);
    if (this.controls.stroke) this.controls.stroke._sync(el0.stroke);
    if (this.controls.cap) this.controls.cap._sync(el0.strokeCap);
    if (this.controls.join) this.controls.join._sync(el0.strokeJoin);
    if (this.controls.name && el) this.controls.name._sync(el.name || el.type);
    if (this.controls.text && el) this.controls.text._sync(el.text || "");
    if (this.controls.closed && el) this.controls.closed._sync(!!el.closed);
    if (this.controls.smooth && el) this.controls.smooth._sync(!!el.smooth);
  }

  focusText() {
    this.controls.text?.focus();
  }

  /** Keep the canvas panel in step with the document. */
  syncDocument() {
    const doc = this.doc;
    const c = this.controls;
    if(c.overview)c.overview.textContent=bi("画板","Artboard")+"  "+doc.canvas.width+" × "+doc.canvas.height;
    if(c.sceneMeta)c.sceneMeta.textContent=doc.elements.length+bi(" 图层",doc.elements.length===1?" layer":" layers")+"   /   "+doc.canvas.duration+" s   /   "+doc.canvas.fps+" fps";
    c.canvasBg?._sync(doc.canvas.background);
    c.canvasW?._sync(doc.canvas.width);
    c.canvasH?._sync(doc.canvas.height);
    c.gridStep?._sync(doc.grid);
    c.fps?._sync(doc.canvas.fps);
    c.duration?._sync(doc.canvas.duration);
    c.showGrid?._sync(!!doc.showGrid);
    c.snap?._sync(!!doc.snap);
    c.guides?._sync(!!doc.guides);
  }
}

function typeIcon(type) {
  switch (type) {
    case "rect": return "rect";
    case "ellipse": return "ellipse";
    case "polygon": return "polygon";
    case "star": return "star";
    case "line": return "line";
    case "arrow": return "arrow";
    case "path": return "path";
    case "text": return "text";
    default: return "box";
  }
}

/** A cheap identity for the current build so we only rebuild when needed. */
function shapeSignature(el) {
  const controlProps = ["sides", "closed", "smooth", "fontFamily"];
  return [
    el.id,
    el.type,
    controlProps.map((p) => String(el[p])).join(","),
    Object.keys(el.keys).sort().map(p=>p+":"+el.keys[p].length).join("+"),
    el.locked,el.visible,el.group,el._geometry,el.fillRule,!!el.contours,el.figure?.kind,
    JSON.stringify([el.gradient,el.strokeGradient]),
  ].join("|");
}

export { clamp, attachTooltip, menu, measureText };
