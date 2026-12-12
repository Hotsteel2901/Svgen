import { h } from "./shell.js";
import { section } from "./controls.js";
import { drag } from "./drag.js";
import { bi } from "../i18n/index.js";
import { clamp } from "../core/util.js";
import { editablePath, geometryChanged } from "../core/elements.js";
import { newGradient, insertStop, stopCss } from "../core/gradient.js";
import { moveNode, splitSegment, toggleSmooth } from "../core/curves.js";

const line = (...nodes) => h("div", { class: "vector-line" }, nodes);
function button(text, action, onclick, pressed = false, disabled = false) {
  return h("button", {
    type: "button",
    class: "btn outline",
    text,
    disabled,
    dataset: { action },
    "aria-pressed": String(pressed),
    onclick,
  });
}
function select(title, options, value, onchange, id) {
  return h(
    "select",
    { "aria-label": title, title, dataset: { prop: id }, onchange: (e) => onchange(e.target.value) },
    options.map(([v, text]) => h("option", { value: v, text, selected: v === value })),
  );
}
function num(label, prop, value, onchange, min = -1e6, max = 1e6) {
  const input = h("input", {
    type: "number",
    min,
    max,
    step: "any",
    inputmode: "decimal",
    dataset: { prop },
    "aria-label": label,
    value: +value.toFixed(4),
    onkeydown: (e) => {
      if (e.key === "Enter") e.target.blur();
    },
    onchange: (e) => {
      const x = e.target.valueAsNumber;
      if (Number.isFinite(x)) onchange(clamp(x, min, max));
      else input.value = value;
    },
  });
  return h("label", { class: "vector-num" }, [h("span", { text: label }), input]);
}
function touch(el) {
  el._rev = (el._rev | 0) + 1;
}
function mutate(app, id, what, cb) {
  const el = app.scene.element(id);
  if (!el || el.locked || !el.visible) return;
  app.scene.mutate(what, () => {
    cb(el);
    touch(el);
  });
}

export function vectorPanel(app, el) {
  const edit = app.tools.editor;
  const active = edit.active();
  const drawing = active === el && edit.mode === "nodes";
  const painting = active === el && edit.mode === "gradient";
  const { id } = el;
  const controls = section(bi("矢量编辑", "Vector editing"));
  const body = controls.body;
  body.className = "vector-fields";
  if (el.locked || !el.visible) {
    body.append(h("small", { text: bi("解锁并显示此图层后编辑。", "Unlock and show the layer to edit.") }));
    return controls.el;
  }
  const channel =
    edit.id === id ? edit.channel : !el.gradient && el.strokeGradient ? "strokeGradient" : "gradient";
  const color = channel === "gradient" ? "fill" : "stroke";
  const g = el[channel];
  const set = (fn) => mutate(app, id, "gradient", (obj) => fn(obj[channel], obj));
  const selectPaint = (mode, extra = {}) => edit.select(el, mode, { channel, ...extra });
  const exit = () => selectPaint(null);
  body.append(
    line(
      select(
        bi("着色区域", "Paint target"),
        [
          ["gradient", bi("填充", "Fill")],
          ["strokeGradient", bi("描边", "Stroke")],
        ],
        channel,
        (ch) => selectPaint(el[ch] ? "gradient" : null, { channel: ch, stop: 0 }),
        "paint-target",
      ),
      select(
        bi("着色类型", "Paint mode"),
        [
          ["solid", bi("纯色", "Solid")],
          ["linear", bi("线性渐变", "Linear")],
          ["radial", bi("径向渐变", "Radial")],
        ],
        g?.type || "solid",
        (type) => {
          set((old, obj) => {
            if (type === "solid") {
              obj[color] = old?.stops[edit.stop]?.color || old?.stops[0].color || obj[color];
              obj[channel] = null;
            } else {
              const next = newGradient(type, obj[color] || "#cbff4d");
              if (old) next.stops = old.stops;
              obj[channel] = next;
              if (!obj[color]) obj[color] = next.stops[0].color;
              if (channel === "strokeGradient" && !obj.strokeWidth) obj.strokeWidth = 3;
            }
          });
          selectPaint(type === "solid" ? null : "gradient", { stop: 0 });
        },
        "paint-mode",
      ),
      g &&
        button(
          painting ? bi("完成", "Done") : bi("调节", "Edit"),
          "paint-edit",
          painting ? exit : () => selectPaint("gradient"),
          painting,
        ),
    ),
  );
  if (g && painting) {
    const idx = edit.stop,
      stop = g.stops[idx];
    const bar = h("div", {
      class: "stop-bar",
      title: bi("单击添加色标，拖动调整位置", "Click to add • drag to move"),
    });
    const paint = () => {
      bar.style.setProperty(
        "--ramp",
        "linear-gradient(to right," +
          g.stops.map((s) => stopCss(s) + " " + s.offset * 100 + "%").join(",") +
          ")",
      );
    };
    const offset = (x) => clamp((x - bar.getBoundingClientRect().left) / bar.clientWidth, 0, 1);
    const add = (t) =>
      set((grad) => {
        edit.stop = insertStop(grad, t);
      });
    const reorder = (grad, s, t) => {
      s.offset = t;
      grad.stops.sort((a, b) => a.offset - b.offset);
      edit.stop = grad.stops.indexOf(s);
    };
    const position = num(
      bi("位置 %", "At %"),
      "stop-position",
      stop.offset * 100,
      (n) => set((grad) => reorder(grad, grad.stops[idx], n / 100)),
      0,
      100,
    );
    paint();
    bar.addEventListener("click", (e) => {
      if (e.target === bar && g.stops.length < 128) add(offset(e.clientX));
    });
    for (const [i, s] of g.stops.entries()) {
      const mark = h("button", {
        class: "stop-pin",
        type: "button",
        "aria-pressed": String(i === idx),
        "aria-label": bi("色标 ", "Stop ") + (i + 1),
        style: `left:${s.offset * 100}%;--color:${s.color}`,
        onclick: (e) => {
          if (e.detail === 0) selectPaint("gradient", { stop: i });
        },
      });
      mark.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const initial = e.clientX;
        let moved = false;
        drag(e, {
          move: (ev) => {
            if (!moved && Math.abs(initial - ev.clientX) < 2) return;
            moved = true;
            app.scene.live(() => {
              reorder(g, s, offset(ev.clientX));
              touch(el);
            });
            paint();
            mark.style.left = s.offset * 100 + "%";
            position.querySelector("input").value = +(s.offset * 100).toFixed(2);
          },
          commit: () => {
            if (moved) app.scene.commit("gradient-stop");
            else edit.stop = i;
            edit.refresh();
          },
          cancel: () => {
            edit.stop = idx;
            if (moved) app.scene.cancel();
            edit.refresh();
          },
        });
      });
      bar.append(mark);
    }
    const swatch = h("input", {
      type: "color",
      value: stop.color,
      dataset: { prop: "stop-color" },
      "aria-label": bi("色标颜色", "Stop color"),
      onchange: (e) =>
        set((grad) => {
          grad.stops[idx].color = e.target.value;
        }),
    });
    const alpha = num(
      bi("不透明 %", "Alpha %"),
      "stop-alpha",
      stop.opacity * 100,
      (n) =>
        set((grad) => {
          grad.stops[idx].opacity = n / 100;
        }),
      0,
      100,
    );
    body.append(
      bar,
      line(swatch, position, alpha),
      line(
        button(
          bi("＋ 色标", "＋ Stop"),
          "add-stop",
          () => {
            const next = g.stops[idx + 1] || g.stops[idx - 1];
            add((stop.offset + next.offset) / 2);
          },
          false,
          g.stops.length >= 128,
        ),
        button(
          bi("移除", "Remove"),
          "remove-stop",
          () =>
            set((grad) => {
              grad.stops.splice(idx, 1);
              edit.stop = Math.max(0, idx - 1);
            }),
          false,
          g.stops.length <= 2,
        ),
        select(
          bi("渐变延伸", "Spread"),
          [
            ["pad", bi("延伸", "Pad")],
            ["reflect", bi("反射", "Reflect")],
            ["repeat", bi("重复", "Repeat")],
          ],
          g.spread,
          (v) =>
            set((grad) => {
              grad.spread = v;
            }),
          "gradient-spread",
        ),
      ),
      h("small", {
        text:
          g.type === "radial"
            ? bi("拖动画布上的圆心和半径。", "Drag the centre or radius on the artboard.")
            : bi("拖动画布上的起点和终点。", "Drag either endpoint on the artboard."),
      }),
    );
    const detail = h("details", {}, [
      h("summary", { text: bi("精确坐标 · 渐变空间", "Exact coordinates · gradient space") }),
    ]);
    for (const n of [1, 2])
      detail.append(
        line(
          ...["x", "y"].map((axis) => {
            const prop = axis + n;
            return num(prop.toUpperCase(), "gradient-" + prop, g[prop], (v) =>
              set((grad) => {
                grad[prop] = v;
              }),
            );
          }),
        ),
      );
    body.append(detail);
  }

  if (el.type === "text") return controls.el;
  body.append(
    line(
      button(
        drawing
          ? bi("完成节点编辑", "Finish nodes")
          : el.contours
            ? bi("编辑节点", "Edit nodes")
            : bi("转为路径并编辑", "Convert to path"),
        "nodes",
        () => {
          if (drawing) return exit();
          if (!el.contours)
            mutate(app, id, "to-path", (obj) => {
              if (obj.type === "arrow" && !obj.fill) obj.fill = obj.stroke;
              editablePath(obj);
            });
          if (el.contours) edit.select(el, "nodes", { contour: 0, index: 0 });
          else app.toastMessage(bi("几何不足，无法转为路径", "Not enough geometry to edit"), "warn");
        },
        drawing,
      ),
      el.contours &&
        select(
          bi("填充规则", "Fill rule"),
          [
            ["nonzero", bi("非零", "Nonzero")],
            ["evenodd", bi("奇偶", "Even-odd")],
          ],
          el.fillRule || "nonzero",
          (v) =>
            mutate(app, id, "fill-rule", (obj) => {
              obj.fillRule = v;
            }),
          "fill-rule",
        ),
    ),
  );
  if (!drawing) return controls.el;
  const ci = edit.contour,
    i = edit.index;
  const c = el.contours[ci],
    n = c.nodes[i];
  const modify = (fn) =>
    mutate(app, id, "nodes", (obj) => {
      const current = obj.contours[ci];
      fn(current, current.nodes[i]);
      geometryChanged(obj);
    });
  const choose = (contour, index) => edit.select(el, "nodes", { contour, index });
  body.append(
    line(
      select(
        bi("轮廓", "Contour"),
        el.contours.map((_, j) => [j, bi("轮廓 ", "Contour ") + (j + 1)]),
        ci,
        (v) => choose(+v, 0),
        "contour",
      ),
      num(
        bi("节点", "Node") + " / " + c.nodes.length,
        "node-number",
        i + 1,
        (v) => choose(ci, Math.round(v) - 1),
        1,
        c.nodes.length,
      ),
    ),
    line(
      num("X", "node-x", n.x, (v) => modify((_, node) => moveNode(node, v, node.y))),
      num("Y", "node-y", n.y, (v) => modify((_, node) => moveNode(node, node.x, v))),
    ),
    line(
      button(bi("＋ 分割", "＋ Split"), "node-split", () =>
        modify((path) => {
          const seg = !path.closed && i === path.nodes.length - 1 ? i - 1 : i;
          if (splitSegment(path, seg)) edit.index = seg + 1;
        }),
      ),
      button(
        bi("删除节点", "Remove"),
        "node-remove",
        () =>
          modify((path) => {
            path.nodes.splice(i, 1);
            edit.index = Math.max(0, i - 1);
          }),
        false,
        c.nodes.length < 3,
      ),
      button(c.closed ? bi("打开", "Open") : bi("闭合", "Close"), "node-close", () =>
        modify((path) => {
          path.closed = !path.closed;
        }),
      ),
    ),
    line(
      button(n.smooth ? bi("改为角点", "Corner") : bi("改为平滑", "Smooth"), "node-smooth", () =>
        modify((path) => toggleSmooth(path, i)),
      ),
      button(
        bi("收回手柄", "Retract"),
        "node-retract",
        () =>
          modify((_, node) => {
            delete node.in;
            delete node.out;
            node.smooth = false;
          }),
        false,
        !n.in && !n.out,
      ),
    ),
    h("small", {
      text: bi(
        "拖动节点或控制柄。点线段上的 + 无损分割，坐标为局部坐标。",
        "Drag anchors or handles. Click + to split without changing the curve. Coordinates are local.",
      ),
    }),
  );
  return controls.el;
}
