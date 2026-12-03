/**
 * Puts Mycel's relocatable embed build (`apps/web`, `bun run build:embed`)
 * into `dist/editor/`, so the app runs Mycel from its own folder in
 * OpenCloud and needs no Mycel host. `--skip-build` copies an existing build.
 */
import { cpSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../../../apps/web/", import.meta.url));
const built = `${web}dist-embed`;
const target = fileURLToPath(new URL("../dist/editor", import.meta.url));

if (!process.argv.includes("--skip-build")) {
  const build = Bun.spawnSync(["bun", "run", "build:embed"], { cwd: web, stdout: "inherit", stderr: "inherit" });
  if (build.exitCode !== 0) process.exit(build.exitCode ?? 1);
}
if (!existsSync(`${built}/embed.html`)) {
  console.error(`no embed build in ${built}: run \`bun run build:embed\` in apps/web (needs \`bun run build:wasm && bun run fonts\` first)`);
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
cpSync(built, target, { recursive: true });
// OpenCloud serves app files with a week's max-age, so a browser keeps an old
// `embed.html`. Its asset names change with their contents, so a hash of it
// names this build: `App.vue` loads `embed.html?v=<version>`.
const version = new Bun.CryptoHasher("sha256").update(await Bun.file(`${target}/embed.html`).arrayBuffer()).digest("hex").slice(0, 16);
await Bun.write(`${target}/version.json`, `${JSON.stringify({ version })}\n`);
console.log(`copied Mycel's embed build to ${target} (version ${version})`);
