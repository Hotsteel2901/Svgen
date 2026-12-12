/**
 * Compare the selection hot path between extracted source trees.
 * E.g. node frontend/tests/bench-selection.mjs ../R1/Svgen . > selection.json
 * End-to-end canvas and export timing lives in backend/tests/bench_studio.py.
 */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

const rootPaths = process.argv.slice(2);
const results = [];
for (const root of rootPaths.length ? rootPaths : ["."]) {
  const moduleAt = (file) => import(pathToFileURL(resolve(root, "frontend/js/core", file)));
  const { Scene } = await moduleAt("scene.js");
  const { createElement } = await moduleAt("elements.js");
  const timings = {};
  for (const n of [100, 1000, 5000]) {
    const scene = new Scene();
    const layers = Array.from({ length: n }, (_, i) => createElement("rect", { id: "r" + i }));
    scene.addMany(layers);
    const expected = layers.map((el) => el.id).reverse();
    scene.doc.selection = [...expected];
    const samples = [];
    for (let i = -2; i < 9; i++) {
      const start = performance.now();
      const found = scene.selectedElements();
      const ms = performance.now() - start;
      assert.deepEqual(
        found.map((el) => el.id),
        expected,
      );
      if (i >= 0) samples.push(+ms.toFixed(4));
    }
    const sorted = [...samples].sort((a, b) => a - b);
    timings[n] = { median_ms: sorted[4], max_ms: sorted[8], samples_ms: samples };
  }
  results.push({ index: results.length, timings });
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      method: "2 warmups, 9 timed reverse-selection lookups, order verified",
      results,
    },
    null,
    2,
  ),
);
