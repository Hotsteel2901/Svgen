/**
 * Undo / redo. Snapshot based: the scene emits a `history` event whenever an
 * undoable change lands, and this stack keeps the before/after documents.
 *
 * Snapshots are the JSON strings produced by Scene#snapshot(), so an undo is a
 * single restore call with no reverse-operation bookkeeping to get wrong.
 */

export class History {
  constructor(scene, { limit = 240 } = {}) {
    this.scene = scene;
    this.limit = limit;
    this.past = [];
    this.future = [];
    // The scene already coalesces live changes by gesture, not elapsed
    // time. A fast second edit (especially of a different field) is distinct.
    this.byteLimit = 48 * 1024 * 1024;
    this.bytes = 0;
    this._suspended = 0;

    scene.on("history", (entry) => this._record(entry));
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  get depth() {
    return this.past.length;
  }

  undoLabel() {
    return this.past.length ? this.past[this.past.length - 1].label : null;
  }

  redoLabel() {
    return this.future.length ? this.future[this.future.length - 1].label : null;
  }

  /** Run `fn` without recording anything (used while restoring). */
  suspend(fn) {
    this._suspended += 1;
    try {
      return fn();
    } finally {
      this._suspended -= 1;
    }
  }

  clear() {
    this.past.length = 0;
    this.future.length = 0;
    this.bytes = 0;
  }

  _record({ label, doc, before }) {
    if (this._suspended || doc === before) return;
    this.future.length = 0;
    this.past.push({ label, doc, before });
    this._trim();
  }

  _trim() {
    const size = (item) => 2 * (item.doc.length + item.before.length);
    this.bytes = this.past.reduce((sum, item) => sum + size(item), 0);
    while (this.past.length > 1 && (this.past.length > this.limit || this.bytes > this.byteLimit)) {
      this.bytes -= size(this.past.shift());
    }
  }

  undo() {
    this.scene.cancel();
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push(entry);
    this.suspend(() => this.scene.restore(entry.before, { historySnapshot: true }));
    this._trim();
    return entry.label;
  }

  redo() {
    this.scene.cancel();
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push(entry);
    this.suspend(() => this.scene.restore(entry.doc, { historySnapshot: true }));
    this._trim();
    return entry.label;
  }

  /** A preview must resolve to the exact same snapshot as repeated undo/redo.
   * The unrecorded selection and playhead can differ at adjacent boundaries. */
  snapshotAt(index) {
    if (!Number.isInteger(index) || index < 0 || index > this.depth + this.future.length)
      throw new RangeError("History index");
    if (index === this.depth) return this.scene.snapshot();
    return index < this.depth
      ? this.past[index].before
      : this.future[this.future.length - (index - this.depth)].doc;
  }

  jump(index) {
    const saved = this.snapshotAt(index);
    if (index === this.depth) return false;
    this.scene.cancel();
    while (this.depth > index) this.future.push(this.past.pop());
    while (this.depth < index) this.past.push(this.future.pop());
    this.suspend(() => this.scene.restore(saved, { historySnapshot: true }));
    this._trim();
    return true;
  }

  /** Drop history entries that touch a specific element being removed. */
  pruneForElement(id) {
    const marker = `"${id}"`;
    const keep = (entry) => !entry.before.includes(marker) && !entry.doc.includes(marker);
    const beforeLen = this.past.length;
    this.past = this.past.filter(keep).slice(-this.limit);
    this.future = this.future.filter(keep);
    return beforeLen !== this.past.length;
  }
}
