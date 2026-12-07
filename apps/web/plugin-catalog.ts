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

/** `1.10.0` after `1.9.2`: versions compared part by part as numbers. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

const isDir = (path: string) => statSync(path).isDirectory();

/**
 * The catalog's files by their path under `plugins/`. Plugins are laid out
 * like Typst's package folders, `<name>/<version>/typst.toml`. Every version
 * is packed, so pages that import an older one keep working; `index.json`
 * lists only each plugin's newest, the one Mycel installs and offers.
 */
export function pluginCatalog(root: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const specs: string[] = [];
  for (const name of readdirSync(root).sort()) {
    const nameDir = join(root, name);
    if (name.startsWith(".") || !isDir(nameDir)) continue;
    if (name === "sdk") throw new Error("plugins/: `sdk` is the name of @mycel/sdk");
    const versions = readdirSync(nameDir)
      .filter((version) => isDir(join(nameDir, version)))
      .sort(compareVersions);
    if (!versions.length) throw new Error(`plugins/${name}/ needs a <version>/ folder with a typst.toml`);
    for (const version of versions) {
      const dir = join(nameDir, version);
      const where = `plugins/${name}/${version}/typst.toml`;
      const toml = readFileSync(join(dir, "typst.toml"), "utf8");
      // The folders are the spec: the manifest must agree with them.
      if (packageField(toml, "name") !== name || packageField(toml, "version") !== version) {
        throw new Error(`${where} must have name = "${name}" and version = "${version}"`);
      }
      const packed = walk(dir).map((file) => ({ path: relative(dir, file).split("\\").join("/"), data: readFileSync(file) }));
      files.set(`${name}-${version}.tar.gz`, tarGz(packed));
    }
    specs.push(`@mycel/${name}:${versions.at(-1)}`);
  }
  files.set("index.json", new TextEncoder().encode(JSON.stringify({ plugins: specs })));
  return files;
}
