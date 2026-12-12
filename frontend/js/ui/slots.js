/** 1–9 can also be tapped in this dialog on a device with no keyboard. */
import { h, modal, toast } from "./shell.js";
import { slotGroups } from "../core/slots.js";
import { FIGURES } from "../core/figures.js";
import { t, bi } from "../i18n/index.js";

export function openSlots(kit) {
  const group = (label, items) =>
    h(
      "optgroup",
      { label },
      items.map(([value, text]) => h("option", { value, text })),
    );
  const button = (action, text, run, style = "btn outline") =>
    h("button", { type: "button", class: style, text, dataset: { action }, onclick: run });
  const slots = kit.slots;
  const info = h("p", { class: "studio-note", role: "status" });
  const list = h("div", { class: "slot-actions" });
  const select = [],
    run = [];
  let close;
  const save = button("save-slots", bi("保存", "Save"), () => commit(), "btn brand");
  const clear = button("clear-slots", bi("全部清空", "Clear all"), () => {
    for (const s of select) s.value = "";
    sync();
  });
  const cancel = button("close-slots", t("dlg.cancel"), () => close());
  const body = h("div", { class: "studio-form" }, [
    h("small", {
      text: bi(
        "主键盘 1–9 可直接执行。原快捷键不变，输入文字时不触发。只保存在此浏览器。",
        "Press 1–9 outside text fields. Defaults stay active. Shortcuts are local to this browser.",
      ),
    }),
    list,
    info,
    h("div", { class: "studio-footer" }, [clear, cancel, save]),
  ]);
  const values = () => select.map((el) => el.value);
  function sync() {
    const used = values().filter(Boolean);
    const conflict = new Set(used).size !== used.length;
    save.disabled = conflict;
    info.textContent = conflict
      ? bi("每个操作只能绑定一次。", "Assign each action only once.")
      : bi("点「执行」将先保存所有设置。", "Run saves all assignments first.");
    select.forEach((el, i) => {
      const bad = !!el.value && used.indexOf(el.value) !== used.lastIndexOf(el.value);
      el.setAttribute("aria-invalid", String(bad));
      run[i].disabled = !el.value || conflict;
    });
  }
  function commit(i) {
    if (save.disabled) return;
    const persisted = slots.edit(values());
    close();
    if (!persisted)
      toast(
        bi("存储不可用，仅此标签页可用。", "Storage unavailable. These assignments last only in this tab."),
        { kind: "warn" },
      );
    if (i != null) kit.runSlot(slots.values[i]);
  }
  slots.values.forEach((value, i) => {
    const key = String(i + 1);
    const target = h(
      "select",
      { dataset: { slot: key }, "aria-label": bi("数字键 ", "Number ") + key, onchange: sync },
      [
        h("option", { value: "", text: bi("未绑定", "Unassigned") }),
        group(
          t("studio.shapes"),
          FIGURES.map((f) => ["figure." + f.kind, bi("插入 · ", "Insert · ") + bi(f.zh, f.en)]),
        ),
        ...slotGroups.map(([section, actions]) =>
          group(
            t(section),
            actions.map(([code, id]) => [id, t(id) + " · " + code]),
          ),
        ),
      ],
    );
    target.value = value;
    select.push(target);
    const go = button("run-slot-" + key, bi("执行", "Run"), () => commit(i));
    run.push(go);
    list.append(h("div", { class: "slot-row" }, [h("kbd", { text: key }), target, go]));
  });
  sync();
  return modal({
    title: t("studio.slots"),
    body,
    actions: null,
    confirmOnEnter: false,
    onMount: (d, done) => {
      d.classList.add("studio-dialog");
      close = done;
    },
  });
}
