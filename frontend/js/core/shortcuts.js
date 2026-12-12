/**
 * Physical defaults shared by input dispatch, menu labels, help, and the
 * checked-in keyboard reference. Keep chord aliases out of the tool table.
 * No DOM, storage or translation dependency so CI can check the same bindings.
 */
export const TOOL_GROUPS = [
  [
    "select",
    [
      ["select", "V", "cursor"],
      ["hand", "H"],
      ["eyedropper", "I"],
    ],
  ],
  [
    "draw",
    [
      ["pen", "P"],
      ["path", "B"],
      ["text", "T"],
    ],
  ],
  [
    "shape",
    [
      ["rect", "R"],
      ["rounded", "U"],
      ["ellipse", "O"],
      ["line", "L"],
      ["arrow", "A"],
      ["polygon", "G"],
      ["star", "S"],
    ],
  ],
].map(([id, rows]) => ({ id, tools: rows.map(([id, key, icon = id]) => ({ id, key, icon })) }));

export const SHORTCUTS = [
  ["help.studio",[
    ["Ctrl+K", "studio.palette"],
    ["Shift+K", "studio.slots"],
    ["Shift+S", "studio.shapes"],
    ["Shift+T", "studio.templates"],
    ["Shift+C", "studio.colors"],
    ["Shift+I", "studio.recolour"],
    ["Shift+U", "studio.shelf"],
    ["Shift+D", "studio.repeat"],
    ["Shift+R", "studio.guides"],
    ["Shift+F", "studio.sheet"],
    ["Shift+W", "studio.tween"],
    ["Shift+O", "studio.onion"],
    ["F8", "studio.symbols"],
    ["F5", "cel.insert"],
    ["Shift+F5", "cel.remove"],
    ["F6", "cel.pose"],
    ["Shift+F6", "cel.clear"],
    ["F7", "cel.blank"],
    ["Shift+M", "studio.motion"],
    ["M", "studio.markers"],
    ["Shift+H", "studio.history"],
    ["Shift+E", "studio.atlas"],
    ["Ctrl+Alt+C", "studio.copyStyle"],
    ["Ctrl+Alt+V", "studio.pasteStyle"],
    ["Ctrl+Shift+E", "studio.part"],
  ]],
  [
    "help.tools",
    [
      ...TOOL_GROUPS.flatMap((g) => g.tools.map((tool) => [tool.key, "tool." + tool.id])),
      ["Enter", "draw.center"],
      ["X", "tool.swapColors"],
      ["Shift+B", "doc.pickBackground"],
    ],
  ],
  [
    "help.editing",
    [
      ["Ctrl+P", "file.menu"],
      ["Ctrl+F", "layers.search"],
      ["Ctrl+N", "file.new"],
      ["Ctrl+O", "file.open"],
      ["Ctrl+Shift+O", "file.importSvg"],
      ["Ctrl+S", "file.save"],
      ["Ctrl+Shift+S", "file.saveAs"],
      ["Ctrl+E", "dock.export"],
      ["Ctrl+Z", "edit.undo"],
      ["Ctrl+Shift+Z", "edit.redo"],
      ["Ctrl+C", "edit.copy"],
      ["Ctrl+V", "edit.paste"],
      ["Ctrl+D", "edit.duplicate"],
      ["Ctrl+A", "edit.selectAll"],
      ["Delete", "edit.delete"],
      ["Ctrl+G", "edit.group"],
      ["Ctrl+Shift+G", "edit.ungroup"],
    ],
  ],
  [
    "help.playback",
    [
      ["Space", "tl.play"],
      ["Home", "tl.toStart"],
      ["End", "tl.toEnd"],
      ["[", "tl.prevKey"],
      ["]", "tl.nextKey"],
      [",", "tl.prevFrame"],
      [".", "tl.nextFrame"],
      ["K", "insp.addKey"],
      ["Ctrl+L", "tl.loop"],
    ],
  ],
  [
    "help.view",
    [
      ["Shift+1", "view.zoomFit"],
      ["Shift+2", "view.focusSelection"],
      ["Ctrl+0", "view.zoom100"],
      ["Ctrl++", "view.zoomIn"],
      ["Ctrl+-", "view.zoomOut"],
      ["Ctrl+'", "view.grid"],
      ["Alt+O", "view.onion"],
      ["F", "view.focus"],
      ["?", "about.shortcuts"],
    ],
  ],
];

const rows = SHORTCUTS.flatMap(([, entries]) => entries);
export const keys = Object.fromEntries(rows.map(([key, id]) => [id, key]));
const actions = new Map([
  ...rows,
  ["Ctrl+Y", "edit.redo"],
  ["Backspace", "edit.delete"],
  ["F1", "about.shortcuts"],
  ["F3", "layers.search"],
]);

export function actionFor(e) {
  const mod = e.ctrlKey || e.metaKey;
  if (e.isComposing || e.getModifierState?.("AltGraph")) return;
  if (!mod && e.shiftKey && (e.key === "!" || e.key === "@" || /^Digit[12]$/.test(e.code))) {
    return actions.get(e.code === "Digit2" || e.key === "@" ? "Shift+2" : "Shift+1");
  }
  const ch = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (mod && ["=", "+"].includes(ch)) return "view.zoomIn";
  if (ch === "?" && !mod) return "about.shortcuts";
  return actions.get((mod ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey ? "Shift+" : "") + ch);
}

/** The timeline and text fields get first refusal for scoped actions. */
export function dispatch(app, id) {
  const a = app,
    stage = a.stage;
  if (id.startsWith("tool.") && id !== "tool.swapColors") {
    a.setTool(id.slice(5));
    return;
  }
  const handlers = {
    "studio.palette":()=>a.kit.palette(),
    "studio.slots":()=>a.kit.numberSlots(),
    "studio.shapes":()=>a.kit.gallery('shapes'),
    "studio.templates":()=>a.kit.gallery('templates'),
    "studio.colors":()=>a.kit.gallery('colors'),
    "studio.recolour":()=>a.layout.bench.recolour(),
    "studio.shelf":()=>a.kit.gallery('shelf'),
    "studio.repeat":()=>a.kit.repeat(),
    "studio.guides":()=>a.kit.guides(),
    "studio.sheet":()=>a.timeline.sheet.toggle(),
    "studio.tween":()=>a.timeline.sheet.dialog("span"),
    "studio.onion":()=>a.timeline.sheet.dialog("onion"),
    "studio.symbols":()=>a.timeline.sheet.dialog("symbols"),
    "cel.pose":()=>a.timeline.sheet.edit("pose"),
    "cel.blank":()=>a.timeline.sheet.edit("blank"),
    "cel.insert":()=>a.timeline.sheet.edit("insert"),
    "cel.remove":()=>a.timeline.sheet.edit("remove"),
    "cel.clear":()=>a.timeline.sheet.edit("clear"),
    "studio.motion":()=>a.kit.motion(),
    "studio.markers":()=>a.kit.markers(),
    "studio.history":()=>a.kit.history(),
    "studio.atlas":()=>a.kit.atlas(),
    "studio.copyStyle":()=>a.kit.copyStyle(),
    "studio.pasteStyle":()=>a.kit.pasteStyle(),
    "studio.part":()=>a.kit.exportPart(),

    "tool.swapColors": () => a.swapColors(),
    "doc.pickBackground": () => a.fillCanvas(),
    "file.menu": () => document.querySelector(".studio-menu")?.click(),
    "layers.search": () => {
      a.openDock("layers");
      const field = a.dock.panes.get("layers")?.search;
      field?.focus();
      field?.select();
    },
    "draw.center": () => a.tools.placeAtCenter(),
    "file.new": () => a.newScene(),
    "file.open": () => a.openProject(),
    "file.importSvg": () => a.importSvg(),
    "file.save": () => a.saveProject(),
    "file.saveAs": () => a.saveAs(),
    "dock.export": () => a.openDock("export"),
    "edit.undo": () => a.undo(),
    "edit.redo": () => a.redo(),
    "edit.copy": () => a.copySelection(),
    "edit.paste": () => a.paste(),
    "edit.duplicate": () => a.duplicateSelection(),
    "edit.delete": () => a.deleteSelection(),
    "edit.selectAll": () => a.selectAll(),
    "edit.group": () => a.groupSelection(),
    "edit.ungroup": () => a.groupSelection(true),
    "tl.play": () => a.togglePlay(),
    "tl.toStart": () => a.setTime(0),
    "tl.toEnd": () => a.setTime(a.doc.canvas.duration),
    "tl.prevKey": () => a.timeline.jumpKey(-1),
    "tl.nextKey": () => a.timeline.jumpKey(1),
    "tl.prevFrame": () => a.timeline.step(-1),
    "tl.nextFrame": () => a.timeline.step(1),
    "insp.addKey": () => a.timeline.toggleKeyAtPlayhead(),
    "tl.loop": () =>
      a.scene.mutate("loop", (d) => {
        d.loop = !d.loop;
      }),
    "view.zoomFit": () => stage.fit(),
    "view.focusSelection": () => stage.fitSelection(),
    "view.zoom100": () => stage.setZoom(1),
    "view.zoomIn": () => stage.zoomBy(1.25),
    "view.zoomOut": () => stage.zoomBy(0.8),
    "view.grid": () => a.toggleGrid(),
    "view.onion": () =>
      a.scene.mutate("onion", (d) => {
        d.onion = !d.onion;
      }),
    "view.focus": () => a.layout.focus(),
    "about.shortcuts": () => a.openDock("about"),
  };
  handlers[id]?.();
}
