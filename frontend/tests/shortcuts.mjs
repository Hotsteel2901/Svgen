/** Single source for the keyboard reference in both READMEs. */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { SHORTCUTS } from "../js/core/shortcuts.js";
import { t } from "../js/i18n/index.js";

export function keyTable(locale) {
  const lines = ["<!-- shortcuts:start -->"];
  for (const [section, entries] of SHORTCUTS) {
    lines.push(
      "",
      "### " + t(section, null, locale),
      "",
      locale === "zh" ? "按键 | 操作 | 按键 | 操作" : "Key | Action | Key | Action",
      "--- | --- | --- | ---",
    );
    const cell = (row) => (row ? "`" + row[0] + "` | " + t(row[1], null, locale) : " |");
    for (let i = 0; i < entries.length; i += 2) lines.push(cell(entries[i]) + " | " + cell(entries[i + 1]));
  }
  lines.push("", "<!-- shortcuts:end -->");
  return lines.join("\n");
}
export function reference(locale) {
  return new URL(locale === "zh" ? "../../README_zh.md" : "../../README.md", import.meta.url);
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url) &&
  process.argv[2] === "--write"
) {
  for (const locale of ["zh", "en"]) {
    const url = reference(locale),
      raw = readFileSync(url, "utf8"),
      block = /<!-- shortcuts:start -->[^]*?<!-- shortcuts:end -->/;
    if (!block.test(raw)) throw Error("Missing keyboard markers: " + url);
    writeFileSync(url, raw.replace(block, keyTable(locale)));
  }
}
