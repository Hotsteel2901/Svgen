import { StudioKit } from "./ui/kit.js";
/**
 * Entry point.
 *
 * Builds the shell, wires the panels to the app and installs the global
 * keyboard map. Everything of substance lives in a module behind this file.
 */

import { initI18n, t, applyI18n } from "./i18n/index.js";
import { Scene } from "./core/scene.js";
import { History } from "./core/history.js";
import { eclipse } from "./core/example.js";
import { Stage } from "./ui/stage.js";
import { ToolController } from "./tools/index.js";
import { App } from "./ui/app.js";
import { Rail } from "./ui/rail.js";
import { TopBar } from "./ui/topbar.js";
import { Timeline } from "./ui/timeline.js";
import { Dock } from "./ui/dock.js";
import { theme, closeMenu } from "./ui/shell.js";
import { installInputCapture } from "./ui/input.js";

import { actionFor, dispatch } from "./core/shortcuts.js";
import { Workspace } from "./ui/layout.js";
import { Drafts } from "./core/projects.js";

let app = null;

/* ---------------------------------------------------------------- boot */

function boot() {
  initI18n();
  theme.init();

  const drafts = new Drafts();
  let first = false;
  const scene = new Scene(drafts.boot(() => { first = true; return eclipse(); }));
  const history = new History(scene);

  const stage = new Stage(scene, document.getElementById("stage-host"));
  const tools = new ToolController(scene, stage);
  stage.setTools(tools);

  app = new App({
    scene,
    drafts,
    history,
    stage,
    onEvent: (name, payload) => {
      if (name === "rebuild") rebuild();
      else if (name === "status") setStatus(payload);
    },
  });
  tools.attachApp(app);
  app.tools = tools;
  stage.app = app;
  window.__svgen = app;

  app.kit=new StudioKit(app);
  app.attach({
    rail: new Rail(app, document.getElementById("rail")),
    topbar: new TopBar(app, document.getElementById("topbar")),
    timeline: new Timeline(app, document.getElementById("timeline")),
    dock: new Dock(app, document.getElementById("dock")),
  });
  app.layout=new Workspace(app);
  for(const k of ["selection","tool","edit-mode"])app.on(k,()=>app.stage.syncHint());
  app.scene.on("warning",message=>app.toastMessage(message,"err"));
  app.start();

  applyI18n();
  document.getElementById("status-foot").textContent = t("about.fontShort");
  document.getElementById("app-version").textContent = "Studio";

  bindKeyboard(app);
  bindGlobalUI(app);
  installInputCapture(app, document.getElementById("shell"));

  if (first) app.persist();
  if (drafts.error) app.notifyDraftFailure();

  app.on("playing", (playing) => {
    document.getElementById("shell").classList.toggle("is-playing", playing);
  });

  requestAnimationFrame(() => {
    app.stage.fit();
    app.stage.invalidate();
    app.stage.syncHint();
    app.timeline.refresh();
    app.dock.refresh();
    app.rail.syncPaint();
    app.topbar.syncAll();
  });

  function rebuild() {
    setStatus("");
    app.rail.render();
    app.topbar.render();
    app.timeline.render();
    app.dock.rebuild();
    app.layout.rebuild();
    app.stage.rulerHints();
    app.stage.localize();
    applyI18n();
    document.getElementById("status-foot").textContent = t("about.fontShort");
    requestAnimationFrame(() => {
      app.stage.fit();
      app.stage.syncHint();
      app.topbar.syncAll();
    });
  }
}

/* ---------------------------------------------------------------- status */

function setStatus(message) {
  const el = document.getElementById("status-msg");
  if (!el) return;
  el.textContent = message || "";
  clearTimeout(setStatus._timer);
  if (message) setStatus._timer = setTimeout(() => {
    el.textContent = "";
  }, 7000);
}

/* ---------------------------------------------------------------- keyboard */

function bindKeyboard(instance) {
  window.addEventListener("keydown", (evt) => {
    if (!instance.scene || evt.isComposing || evt.keyCode === 229 || document.querySelector(".scrim")) return;
    const target = evt.target;
    const tag = (target?.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable;
    const mod = evt.ctrlKey || evt.metaKey;
    const key = evt.key;

    if(target.closest?.(".menu,.cp-panel"))return;
    if (!typing && instance.timeline.handleKey(evt)) {evt.preventDefault();return;}
    if (key === "Escape") {
      closeMenu();
      if (instance.tools.gesture || instance.tools.penPoints) instance.tools.cancelGesture();
      else if (instance.tools.editor.active()) {
        instance.tools.editor.reset();
        instance.tools.editor.refresh();
      }
      else if(!typing)instance.layout.escape();
      if (typing) target.blur();
      return;
    }
    if (typing || ((key === " " || key === "Enter") && target.closest?.("button"))) return;

    if ((key===" " || key==="Enter") && instance.tools.penPoints) {
      evt.preventDefault();
      instance.tools.finishCurve();
      return;
    }
    const slot=instance.kit.slots.resolve(evt);
    if(slot){
      evt.preventDefault();
      if(!evt.repeat && !instance.tools.gesture && !instance.tools.penPoints)instance.kit.runSlot(slot);
      return;
    }
    const action=actionFor(evt);
    if(action){
      if (action==="draw.center" && (instance.tools.tool==="select" || instance.tools.tool==="hand")) return;
      evt.preventDefault();
      if(action==="tl.play"){
        if(evt.repeat)return;
        instance.spaceDown=true;
        instance.spaceUsed=false;
        instance.spaceAt=performance.now();
        instance.stage.canvas.style.cursor="grab";
      }else if(!evt.repeat || action==="tl.nextFrame" || action==="tl.prevFrame"){
        dispatch(instance,action);
      }
      return;
    }
    if(mod || evt.altKey)return;

    /* --- arrows: nudge or scrub --- */
    if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown") {
      evt.preventDefault();
      const doc = instance.scene.doc;
      const step = evt.shiftKey ? 10 : doc.snap ? doc.grid : 1;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      if (doc.selection.length) instance.nudgeSelection(dx, dy);
      else instance.setTime(doc.time + (dx !== 0 ? dx * 0.02 : dy * 0.02));
      return;
    }

  });

  window.addEventListener("blur", () => {
    instance.spaceDown = false;
    instance.stage.canvas.style.cursor = "";
  });
  window.addEventListener("keyup", (evt) => {
    if (evt.key === " " && instance.spaceDown) {
      instance.spaceDown = false;
      if (!instance.spaceUsed && performance.now() - instance.spaceAt < 400 && !document.querySelector(".scrim")) {
        instance.togglePlay();
      }
      if (!instance.tools.gesture) instance.stage.canvas.style.cursor = "";
    }
  });
}

/* ---------------------------------------------------------------- global UI */

function bindGlobalUI(instance) {
  const helpBtn = document.getElementById("help-btn");
  if (helpBtn) helpBtn.addEventListener("click", () => instance.openDock("about"));

  window.addEventListener("dragover", (evt) => {
    if (evt.dataTransfer?.types?.includes("Files")) evt.preventDefault();
  });

  window.addEventListener("drop", async (evt) => {
    const file = evt.dataTransfer?.files?.[0];
    if (!file) return;
    evt.preventDefault();
    try {
      if (file.size > 32*1024**2) throw new RangeError("32 MiB max / 最大 32 MiB");
      const text = await file.text();
      if (/\.json$/i.test(file.name)) {
        const parsed = JSON.parse(text);
        await instance.loadDocument(parsed, file.name);
      } else if (/\.svg$/i.test(file.name)) {
        instance.importSvgText(text, file.name);
      }
    } catch (err) {
      instance.toastMessage(err.message, "err");
    }
  });

  const flush = () => {
    if (instance.drafts.state === "waiting") instance.persist();
  };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  window.addEventListener("beforeunload", (evt) => {
    if (instance.drafts.state === "waiting") instance.persist();
    if (!instance.dirty || instance.drafts.state === "saved") return undefined;
    evt.preventDefault();
    evt.returnValue = "";
    return "";
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}

export { boot };
