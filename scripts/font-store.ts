#!/usr/bin/env bun
/**
 * Build the self-hosted font store at `apps/web/public/fonts/store/`: fonts
 * that templates name but Typst doesn't ship, plus an `index.json` mapping
 * each family (lowercase, as Typst reports it) to its files. The engine asks
 * for a family when a document names it and no loaded font has it.
 *
 * The set is curated and freely licensed: TeX Gyre (GUST Font License) from
 * CTAN. Files already present are kept, so reruns only fetch what's new.
 *
 *     bun scripts/font-store.ts
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CTAN = "https://mirrors.ctan.org/fonts";
const STYLES = ["regular", "bold", "italic", "bolditalic"];

/** Family name → CTAN paths of its files. */
const families: Record<string, string[]> = {};
const add = (family: string, paths: string[]) => (families[family.toLowerCase()] = paths);

for (const [name, file] of [
  ["Adventor", "adventor"],
  ["Bonum", "bonum"],
  ["Cursor", "cursor"],
  ["Heros", "heros"],
  ["Heros Cn", "heroscn"],
  ["Pagella", "pagella"],
  ["Schola", "schola"],
  ["Termes", "termes"],
]) {
  add(`TeX Gyre ${name}`, STYLES.map((style) => `tex-gyre/opentype/texgyre${file}-${style}.otf`));
}
add("TeX Gyre Chorus", ["tex-gyre/opentype/texgyrechorus-mediumitalic.otf"]);
for (const [name, file] of [
  ["Bonum", "bonum"],
  ["DejaVu", "dejavu"],
  ["Pagella", "pagella"],
  ["Schola", "schola"],
  ["Termes", "termes"],
]) {
  add(`TeX Gyre ${name} Math`, [`tex-gyre-math/opentype/texgyre${file}-math.otf`]);
}

const out = join(import.meta.dir, "../apps/web/public/fonts/store");
mkdirSync(out, { recursive: true });
const index: Record<string, string[]> = {};
let fetched = 0;
for (const [family, paths] of Object.entries(families)) {
  index[family] = [];
  for (const path of paths) {
    const file = path.split("/").pop() ?? path;
    const target = join(out, file);
    if (!existsSync(target)) {
      const response = await fetch(`${CTAN}/${path}`);
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      writeFileSync(target, new Uint8Array(await response.arrayBuffer()));
      fetched++;
    }
    index[family].push(file);
  }
}
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2));
console.log(`font store: ${Object.keys(index).length} families, ${fetched} files fetched → ${out}`);
