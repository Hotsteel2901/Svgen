/** Render controls are deliberately separate from the author's document.
 * A preset is an output request, never a destructive canvas resize. */
import { h, toast } from "./shell.js";
import { icon } from "./icons.js";
import { t, bi } from "../i18n/index.js";
import { section, iconButton } from "./controls.js";
import { defaults, formats, outputPlan, setAxis, exportRequest } from "../core/output.js";
import { downloadBlob, safeName, num, clamp } from "../core/util.js";

const line = (...items) => h("div", { class: "vector-line" }, items);
const button = (text, action, onclick, cls = "btn outline") =>
  h("button", { class: cls, type: "button", text, dataset: { action }, onclick });
const pair = (name, input) => h("label", { class: "pair" }, [h("span", { text: name }), input]);
const hide = (node, flag) => node.classList.toggle("hidden", flag);

export class ExportPane {
  constructor(app, root) {
    this.app = app;
    this.queue = app.exports;
    this.el = h("div", { class: "pane export-pane" });
    root.append(this.el);
    this.previewFrame = 0;
    this.syncOptions();
    this.build();
    this.refresh();
    app.on("connection", () => this.refresh());
    app.on("change", () => this.refresh());
    app.on("time", () => this.preview());
    app.on("jobs", () => this.syncJobs());
  }
  destroy() {
    cancelAnimationFrame(this.previewFrame);
  }
  get doc() {
    return this.app.doc;
  }
  get caps() {
    return this.app.conn?.info?.capabilities;
  }
  get opt() {
    return this.app.output.options;
  }
  get plan() {
    return outputPlan(this.doc, this.opt, this.caps, this.app.conn.online);
  }

  syncOptions() {
    const c = this.doc.canvas;
    const id = [this.app.drafts.id, c.width, c.height, c.fps, c.duration].join(":");
    if (this.app.output?.id !== id) this.app.output = { id, options: defaults(c) };
    if (!this.doc.range && this.opt.range === "area") this.opt.range = "all";
  }
  select(key, title, choices, apply) {
    const el = h(
      "select",
      { "aria-label": title, dataset: { output: key } },
      choices.map(([value, text]) => h("option", { value, text })),
    );
    el.onchange = () => {
      if (apply) apply(el.value);
      else this.opt[key] = el.value;
      this.refresh();
    };
    return el;
  }
  number(key, title, min, max, step = 1, apply) {
    const el = h("input", {
      type: "number",
      min,
      max,
      step,
      inputmode: "decimal",
      "aria-label": title,
      dataset: { output: key },
    });
    el.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter") el.blur();
      if (e.key === "Escape") {
        el.value = this.opt[key];
        el.blur();
      }
    };
    el.onchange = () => {
      if (Number.isFinite(el.valueAsNumber)) {
        const next = clamp(step === 1 ? Math.round(el.valueAsNumber) : el.valueAsNumber, min, max);
        if (apply) apply(next);
        else this.opt[key] = next;
      }
      this.refresh();
    };
    return el;
  }
  build() {
    const first = section(t("exp.output"));
    first.body.className = "vector-fields";
    this.thumb = h("canvas", { class: "out-preview", "aria-label": bi("当前帧预览", "Frame preview") });
    this.previewTime = h("span", { class: "out-time" });
    this.summary = h("span", { class: "out-summary" });
    this.formats = h(
      "div",
      { class: "fmt-grid" },
      formats.map((format) =>
        h("button", {
          type: "button",
          class: "fmt",
          text: format.toUpperCase(),
          dataset: { format },
          onclick: () => {
            if (format !== "png" && this.opt.frame === "sequence") this.opt.frame = "now";
            this.opt.format = format;
            this.failure.replaceChildren();
            this.refresh();
          },
        }),
      ),
    );
    first.body.append(this.thumb, line(this.summary, this.previewTime), this.formats);
    this.svgMode = this.select("svg", "SVG", [
      ["animation", bi("动画 SVG", "Animated SVG")],
      ["still", bi("静态 SVG", "Static SVG")],
    ]);
    this.frame = this.select("frame", bi("静帧", "Still"), [
      ["now", bi("当前播放头", "Current playhead")],
      ["first", bi("首帧 · 0 秒", "First frame · 0 s")],
      ["sequence", bi("PNG 序列 · ZIP", "PNG sequence · ZIP")],
    ]);
    this.range = this.select("range", bi("时间区间", "Range"), [
      ["all", bi("完整动画", "Full animation")],
      ["area", bi("工作区间", "Work area")],
      ["custom", bi("自定义区间", "Custom range")],
    ]);
    this.fps = this.number("fps", t("exp.fps"), 1, 120);
    this.duration = line(this.range, pair(t("exp.fps"), this.fps));
    this.custom = line(
      pair(bi("入点 / 秒", "In / s"), this.number("start", "In", 0, 600, "any")),
      pair(bi("出点 / 秒", "Out / s"), this.number("end", "Out", 0, 600, "any")),
    );
    const size = (key) => this.number(key, t("exp." + key), 1, 8192, 1, (v) => setAxis(this.opt, key, v));
    this.lock = button(
      "",
      "ratio",
      () => {
        this.opt.locked = !this.opt.locked;
        this.opt.ratio = this.opt.width / this.opt.height;
        this.refresh();
      },
      "btn icon outline",
    );
    this.lock.setAttribute("aria-label", bi("锁定宽高比", "Lock aspect ratio"));
    this.lock.title = this.lock.getAttribute("aria-label");
    const sizes = line(pair(t("exp.width"), size("width")), this.lock, pair(t("exp.height"), size("height")));
    const preset = this.select(
      "preset",
      t("opt.preset"),
      [
        ["", t("opt.preset")],
        ["canvas", bi("原始尺寸", "Original size")],
        ...[
          "3840x2160",
          "1920x1080",
          "1280x720",
          "1080x1080",
          "1080x1350",
          "800x600",
          "512x512",
          "384x216",
        ].map((str) => [str, str.replace("x", " × ")]),
      ],
      (value) => {
        if (!value) return;
        const { width, height } = this.doc.canvas;
        [this.opt.width, this.opt.height] = value === "canvas" ? [width, height] : value.split("x").map(Number);
        this.opt.ratio = this.opt.width / this.opt.height;
        preset.value = "";
      },
    );
    this.background = this.select("src", t("exp.background"), [
      ["canvas", bi("画板背景", "Canvas")],
      ["clear", t("exp.transparent")],
      ["color", bi("自定颜色", "Custom colour")],
    ]);
    this.color = h("input", {
      type: "color",
      "aria-label": t("exp.background"),
      dataset: { output: "color" },
      onchange: (e) => {
        this.opt.color = e.target.value;
        this.refresh();
      },
    });
    this.quality = pair(t("exp.quality"), this.number("quality", t("exp.quality"), 1, 100));
    this.crf = pair(bi("CRF · 越低越清晰", "CRF · lower is sharper"), this.number("crf", "CRF", 1, 51));
    this.sampling = this.select("supersample",bi("超采样","Antialiasing"),[
        ["1",bi("1× · 快速草稿","1× · Draft")],
        ["2",bi("2× · 标准","2× · Standard")],
        ["3",bi("3× · 精细","3× · Fine")],
        ["4",bi("4× · 高精度","4× · Extra fine")],
    ],v=>this.opt.supersample=+v);
    this.engine = this.select(
      "engine",
      t("exp.engine"),
      ["auto", "chrome", "firefox", "rust", "raster"].map((key) => [key, t("exp.engine." + key)]),
    );
    this.notice = h("div", { class: "out-notice", role: "status" });
    this.failure = h("div", { class: "out-error", role: "alert" });
    this.goBtn = h(
      "button",
      {
        type: "button",
        class: "btn brand tall block",
        dataset: { action: "export-now" },
        onclick: () => this.run(),
      },
      [h("span", { html: icon("download", 15) }), h("span")],
    );
    first.body.append(
      this.svgMode,
      this.frame,
      this.duration,
      this.custom,
      sizes,
      line(preset, this.background, this.color),
      this.quality,
      this.crf,
      this.engine,
      this.sampling,
      this.notice,
      this.failure,
    );
    this.jobs = h("div", { class: "job-shelf" });
    const actions = section(bi("本地 · 无需服务", "Local · no server"));
    actions.body.className = "vector-fields";
    actions.body.append(
      line(
        button(t("exp.downloadSvg"), "save-svg", () => this.saveSvg()),
        button(t("exp.copySvg"), "copy-svg", () => this.saveSvg(true)),
      ),
      button(t("exp.snapshot"), "frame-png", () => this.localPng()),
      button(t("studio.atlas"), "open-atlas", () => this.app.kit.atlas()),
    );
    const caps = section(t("exp.capabilities"));
    this.capsBox = h("div", { class: "caps" });
    caps.body.append(
      this.capsBox,
      button(
        bi("重新检查", "Check again"),
        "check-caps",
        async () => {
          await this.app.refreshCapabilities();
          await this.queue.restore();
        },
        "btn sm outline block",
      ),
    );
    const options = h("div", { class: "export-options" }, [first.el, this.jobs, actions.el, caps.el]);
    this.el.append(options, h("div", { class: "render-bar" }, [this.goBtn]));
  }

  refresh() {
    this.syncOptions();
    const { opt } = this,
      p = this.plan;
    for (const el of this.el.querySelectorAll("[data-output]")) {
      const key = el.dataset.output;
      if (opt[key] != null && document.activeElement !== el) el.value = opt[key];
    }
    for (const btn of this.formats.children)
      btn.setAttribute("aria-pressed", String(btn.dataset.format === opt.format));
    this.lock.innerHTML = icon(opt.locked ? "lock" : "unlock", 15);
    this.lock.setAttribute("aria-pressed", String(opt.locked));
    this.range.querySelector('[value="area"]').disabled = !this.doc.range;
    hide(this.svgMode, !p.local);
    this.frame.querySelector('[value="sequence"]').hidden = opt.format !== "png";
    hide(this.frame, p.animated && p.format !== "zip");
    hide(this.duration, !p.animated);
    hide(this.custom, !p.animated || opt.range !== "custom");
    hide(this.color, opt.src !== "color");
    hide(this.quality, !["webp", "jpg"].includes(p.format));
    hide(this.crf, !p.video);
    hide(this.engine, p.local);
    hide(this.sampling, p.local || !["rust","raster"].includes(p.engine));
    this.notice.replaceChildren(...[...p.errors, ...p.warnings].map((text) => h("div", { text })));
    this.notice.classList.toggle("error", !!p.errors.length);
    this.summary.textContent = `${p.width} × ${p.height}` + (p.animated ? ` · ${p.frames}f @ ${p.fps}` : "");
    this.capsBox.replaceChildren(
      ...[
        ["Chrome", this.caps?.chrome],
        ["Firefox", this.caps?.firefox],
        ["FFmpeg", this.caps?.ffmpeg],
        ["Rust", this.caps?.rust],
        ["Pillow", this.caps?.pillow],
        ["HarmonyOS Sans", this.caps?.studio_fonts],
      ].map(([label, state]) =>
        h("div", { class: "cap" }, [
          label,
          h("span", {
            class: "v " + (state ? "ok" : "no"),
            text: state == null ? "—" : state ? bi("可用", "Ready") : bi("未找到", "Missing"),
          }),
        ]),
      ),
    );
    this.preview();
    this.syncJobs();
    if (p.errors.length && this.el.isConnected) this.notice.scrollIntoView({ block: "nearest" });
  }

  preview() {
    if (!this.el.isConnected || this.previewFrame) return;
    this.previewFrame = requestAnimationFrame(() => {
      this.previewFrame = 0;
      const plan = this.plan;
      if (!Number.isFinite(plan.width / plan.height)) return;
      const scale = Math.min(640 / plan.width, 320 / plan.height);
      const t0 = plan.animated ? this.doc.time : plan.start;
      const image = this.app.stage.snapshot(plan.width * scale, plan.height * scale, t0, plan.background);
      this.thumb.width = image.width;
      this.thumb.height = image.height;
      this.thumb.getContext("2d").drawImage(image, 0, 0);
      this.previewTime.textContent = `${num(t0, 3)} s`;
    });
  }

  async run() {
    this.failure.replaceChildren();
    try {
      const plan = this.plan;
      if (plan.local) return await this.saveSvg();
      const payload = exportRequest(this.app.scene, plan);
      if (new Blob([JSON.stringify(payload)]).size > 32 * 1024 ** 2)
        throw Error(
          bi("请求超过 32 MiB，请缩短区间或降低帧率。", "Request >32 MiB. Shorten the range or lower fps."),
        );
      await this.queue.submit(payload);
      this.jobs.scrollIntoView({ block: "nearest" });
    } catch (e) {
      this.showFailure(e);
    }
  }

  showFailure(e) {
    this.failure.replaceChildren(
      h("span", { text: t("exp.failed") + ": " + e.message }),
      button(bi("重试", "Retry"), "retry-submit", () => this.run()),
    );
    this.failure.scrollIntoView({ block: "nearest" });
  }

  syncJobs() {
    const plan = this.plan;
    this.goBtn.disabled = !!plan.errors.length || (!plan.local && this.queue.busy);
    this.goBtn.lastChild.textContent = plan.local
      ? t("exp.downloadSvg")
      : this.queue.busy
        ? bi("正在排队…", "Queueing…")
        : t("exp.go");
    const current = this.queue.list;
    // Preserve the live cancel button (and keyboard focus) between SSE events.
    const keep = new Set(current.map((job) => job.id));
    for (const row of this.jobs.querySelectorAll(".job")) if (!keep.has(row.dataset.id)) row.remove();
    if (!current.length) {
      this.jobs.replaceChildren();
      return;
    }
    if (!this.jobs.firstChild)
      this.jobs.append(
        h("div", {
          class: "shelf-title",
          text: bi("本机任务 · 完成后最多保留 30 分钟", "Local jobs · up to 30 minutes after completion"),
        }),
      );
    let previous = this.jobs.firstChild;
    for (const job of current) {
      const { id, engine, requested_engine: requested, stage, state } = job;
      const done = state === "done",
        failed = state === "error" || state === "cancelled";
      const title = done
        ? job.filename
        : failed
          ? state === "cancelled"
            ? t("exp.cancelled")
            : t("exp.failed")
          : t("exp.stage." + stage);
      const ratio = job.percent ?? 0;
      const text =
        `${requested || "auto"} → ${engine || "…"}` + (job.total > 1 ? ` · ${job.done}/${job.total}` : "");
      const existing = Array.from(this.jobs.children).find((el) => el.dataset.id === id);
      if (existing && existing.dataset.state === state) {
        if (existing.previousElementSibling !== previous) previous.after(existing);
        previous = existing;
        const progress = existing.querySelector("progress");
        if (progress) {
          progress.value = ratio;
          progress.setAttribute("aria-label", title);
          const label = existing.querySelector("strong");
          label.title = label.textContent = title;
          existing.querySelector(".job-meta").textContent = text;
        }
        continue;
      }
      const action = done
        ? button(bi("再次下载", "Download"), "job-download", () => this.queue.download(id))
        : failed
          ? button(bi("重试", "Retry"), "job-retry", () => this.queue.retry(id))
          : button(t("exp.cancel"), "job-cancel", () => this.queue.cancel(id));
      const row = h("div", { class: "job", dataset: { state, id } }, [
        h("strong", { class: "truncate", text: title, title }),
        !failed && !done && h("progress", { max: 100, value: ratio, "aria-label": title }),
        failed && job.error && state === "error" && h("span", { class: "out-error", text: job.error }),
        line(h("span", { class: "job-meta", text }), action),
      ]);
      const focused = existing?.contains(document.activeElement);
      existing?.remove();
      previous.after(row);
      previous = row;
      if (focused) action.focus({ preventScroll: true });
    }
  }

  async saveSvg(copy = false) {
    try {
      const plan = outputPlan(this.doc, { ...this.opt, format: "svg" }, this.caps, this.app.conn.online);
      const req = exportRequest(this.app.scene, plan);
      if (copy) {
        await navigator.clipboard.writeText(req.svg);
        toast(t("st.copied"), { kind: "ok" });
      } else downloadBlob(new Blob([req.svg], { type: "image/svg+xml" }), req.name + ".svg");
    } catch (error) {
      this.showFailure(error);
    }
  }

  async localPng() {
    try {
      const { width, height, background } = this.plan;
      if (width * height > 24 * 1024 ** 2 || width > 8192 || height > 8192)
        throw Error(bi("请减小尺寸。", "Reduce output size."));
      const time = this.opt.frame === "first" ? 0 : this.doc.time;
      const canvas = this.app.stage.snapshot(width, height, time, background);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw Error(bi("无法生成快照。", "Snapshot failed."));
      downloadBlob(blob, `${safeName(this.doc.name, "artwork")}-${time.toFixed(3)}s.png`);
    } catch (error) {
      this.showFailure(error);
    }
  }
}
export { iconButton };
