/**
 * Mycel's own plugins (the repository's `plugins/` folders) as a catalog the
 * app serves next to itself: `plugins/index.json` (`{ "plugins": [spec…] }`)
 * and one `<name>-<version>.tar.gz` per plugin. The engine fetches
 * `@mycel/<name>:<version>` packages from there when a document or the
 * plugin list asks for them (`withPluginCatalog` in `@mycel/engine`).
 * Used by `vite.config.ts`: served by the dev server, emitted by builds.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { tarGz } from "./src/utils/tarGz.ts";

/** Files never packed (folders starting with `.` are skipped too). */
const SKIPPED = new Set([".DS_Store", "node_modules"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || SKIPPED.has(name)) return [];
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** `key = "value"` in the `[package]` section of a `typst.toml`. */
function packageField(toml: string, key: string): string | undefined {
  const section = /^\[package\]\s*$([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(toml)?.[1] ?? "";
  return new RegExp(`^\\s*${key}\\s*=\\s*"([^"]+)"`, "m").exec(section)?.[1];
}

/** The catalog's files by their path under `plugins/`. */
export function pluginCatalog(root: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const specs: string[] = [];
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (!statSync(dir).isDirectory()) continue;
    let toml: string;
    try {
      toml = readFileSync(join(dir, "typst.toml"), "utf8");
    } catch {
      continue;
    }
    const pkg = packageField(toml, "name");
    const version = packageField(toml, "version");
    if (!pkg || !version) throw new Error(`plugins/${name}/typst.toml needs a name and a version`);
    if (pkg === "sdk") throw new Error("plugins/: `sdk` is the name of @mycel/sdk");
    specs.push(`@mycel/${pkg}:${version}`);
    const packed = walk(dir).map((file) => ({ path: relative(dir, file).split("\\").join("/"), data: readFileSync(file) }));
    files.set(`${pkg}-${version}.tar.gz`, tarGz(packed));
  }
  files.set("index.json", new TextEncoder().encode(JSON.stringify({ plugins: specs })));
  return files;
}
