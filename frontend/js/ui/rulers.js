/** Editor-only rulers in CSS pixels. The hidden state removes the hit zones,
 * and no guide or ruler is drawn in exports. */
import { drag } from "./drag.js";
import { addGuides } from "../core/atelier.js";
import { h } from "./shell.js";
import { bi } from "../i18n/index.js";

const RULER = 18;
export function installRulers(stage) {
  const enabled = () =>
    !!stage.rulers &&
    !stage.app?.layout?.focused &&
    stage.editable &&
    stage.host.clientHeight > 185 &&
    stage.host.clientWidth > 260;
  let preference;
  try {
    preference = localStorage.getItem("svgen.rulers");
  } catch {
    /* session only */
  }
  stage.rulers =
    preference == null ? !matchMedia("(pointer:coarse),(max-width: 1020px)").matches : preference === "1";
  stage.setRulers = (on) => {
    stage.rulers = !!on;
    try {
      localStorage.setItem("svgen.rulers", on ? "1" : "0");
    } catch {}
    stage.invalidate();
  };
  const zones = ["x", "y"].map((axis) => {
    const el = h("div", { class: "ruler-hit ruler-" + axis, "aria-hidden": "true" });
    stage.host.append(el);
    el.onpointerdown = (e) => {
      if (e.button !== 0 || !enabled()) return;
      e.preventDefault();
      const capture = (event) => {
        const point = stage.toScene(event.clientX, event.clientY);
        const at = +point[axis].toFixed(2);
        stage.newGuide = { at, axis };
        stage.invalidate();
      };
      const clear = () => {
        stage.newGuide = null;
        stage.invalidate();
      };
      drag(e, {
        move: capture,
        cancel: clear,
        commit: (event) => {
          const r = stage.host.getBoundingClientRect();
          if (
            stage.newGuide &&
            event.clientX > r.left + RULER &&
            event.clientY > r.top + RULER &&
            event.clientX < r.right &&
            event.clientY < r.bottom - stage.strip.offsetHeight
          ) {
            capture(event);
            try {
              addGuides(stage.scene, [stage.newGuide]);
            } catch (e) {
              stage.app.toastMessage(e.message, "warn");
            }
          }
          clear();
        },
      });
    };
    el.ondblclick = () => stage.app.kit.guides();
    return el;
  });
  stage.rulerHints = () => {
    zones[0].title = bi(
      "向右拖出竖参考线，双击管理",
      "Drag right to set a vertical guide. Double-click to manage.",
    );
    zones[1].title = bi(
      "向下拖出横参考线，双击管理",
      "Drag down to set a horizontal guide. Double-click to manage.",
    );
  };
  stage.rulerHints();
  stage.drawMeasures = (dpr, w, h, light) => {
    const rulers = enabled(),
      doc = stage.scene.doc;
    for (const zone of zones) zone.hidden = !rulers;
    const lines = doc.showGuides ? doc.guideLines : [];
    if (!stage.editable || stage.app?.layout?.focused || (!lines.length && !stage.newGuide && !rulers))
      return;
    const { zoom, panX, panY } = stage.view;
    const ctx = stage.canvas.getContext("2d");
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1;
    for (const g of stage.newGuide ? [...lines, stage.newGuide] : lines) {
      const vertical = g.axis === "x";
      const p = Math.round(g.at * zoom + (vertical ? panX : panY));
      ctx.fillStyle = g === stage.newGuide ? "#ffaf66" : light ? "#0e8fa1" : "#36d5de";
      ctx.fillRect(vertical ? p : 0, vertical ? 0 : p, vertical ? 1 : w, vertical ? h : 1);
      if (g === stage.newGuide) {
        const x = vertical ? Math.max(21, Math.min(w - 96, p + 6)) : 28;
        const y = vertical ? 28 : Math.max(21, Math.min(h - 66, p + 6));
        ctx.fillRect(x, y, 90, 22);
        ctx.fillStyle = "#16171b";
        ctx.font = "11px monospace";
        ctx.fillText(g.axis.toUpperCase() + " " + g.at, x + 7, y + 15);
      }
    }
    if (rulers) {
      const raw = 65 / zoom,
        unit = 10 ** Math.floor(Math.log10(raw));
      const step = ([1, 2, 5, 10].find((n) => unit * n >= raw) || 10) * unit;
      ctx.font = "10px ui-monospace,monospace";
      ctx.textBaseline = "middle";
      for (const vertical of [false, true]) {
        ctx.save();
        if (vertical) {
          ctx.translate(0, h);
          ctx.rotate(-Math.PI / 2);
        }
        const width = vertical ? h : w;
        ctx.fillStyle = light ? "#edf0f4" : "#191c22";
        ctx.fillRect(0, 0, width, RULER);
        const pixel = (n) => (vertical ? h - panY - n * zoom : panX + n * zoom);
        const pan = vertical ? panY : panX;
        const i0 = Math.floor((-pan * 5) / (zoom * step)),
          i1 = Math.ceil(((width - pan) * 5) / (zoom * step));
        for (let i = i0; i <= i1; i++) {
          const main = i % 5 === 0,
            n = (i * step) / 5,
            x = Math.round(pixel(n));
          ctx.fillStyle = light ? "#8a929d" : "#515662";
          ctx.fillRect(x, main ? 10 : 14, 1, main ? 8 : 4);
          if (main) {
            ctx.fillStyle = light ? "#495362" : "#abb5c2";
            ctx.fillText(String(+n.toFixed(3)), x + 3, 8);
          }
        }
        ctx.restore();
      }
      ctx.fillStyle = light ? "#d5dbe0" : "#242833";
      ctx.fillRect(0, 0, RULER, RULER);
      ctx.fillStyle = light ? "#586b2f" : "#bfd980";
      ctx.fillRect(7, 7, 4, 4);
    }
    ctx.restore();
  };
}
