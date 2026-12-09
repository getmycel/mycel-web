import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { type Plugin, defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };
import { pluginCatalog } from "./plugin-catalog.ts";

function appBuild(): string {
  try {
    return execSync("git rev-parse --short HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}
/** Dev only: receives `?bench` and `?selftest` results (`src/bench.ts`, `src/selftest.ts`) and writes them next to this file. */
const benchSink = (): Plugin => ({
  name: "mycel-bench-sink",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use("/__bench", (req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        if (req.url?.includes("selftest"))
          writeFileSync("selftest-results.json", body);
        else if (req.url?.includes("source"))
          writeFileSync("bench-source.typ", body);
        else appendFileSync("bench-results.jsonl", `${body}\n`);
        res.end("ok");
      });
    });
  },
});

/**
 * Mycel's plugins (`../../core/plugins/`) as the app's `plugins/` catalog
 * (`plugin-catalog.ts`): packed on each request by the dev server, so edits
 * show on the next fetch, and emitted as assets by builds (the service
 * worker precaches them with the rest of the build).
 */
const pluginCatalogFiles = (): Plugin => {
  const root = fileURLToPath(new URL("../../core/plugins/", import.meta.url));
  let build = false;
  return {
    name: "mycel-plugin-catalog",
    configResolved(config) {
      build = config.command === "build";
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? "").split("?")[0]);
        if (!path.startsWith("/plugins/")) return next();
        const data = pluginCatalog(root).get(path.slice("/plugins/".length));
        if (!data) return next();
        res.setHeader("Content-Type", path.endsWith(".json") ? "application/json" : "application/gzip");
        res.setHeader("Cache-Control", "no-store");
        res.end(Buffer.from(data));
      });
    },
    buildStart() {
      if (!build) return;
      for (const [name, source] of pluginCatalog(root)) this.emitFile({ type: "asset", fileName: `plugins/${name}`, source });
    },
  };
};

/**
 * Build only: emits `src/sw.ts` as `/sw.js` and fills in its precache list:
 * every built file plus `index.html`, the default fonts, the font store's
 * index and Inter (the UI and default-template font). Other font-store
 * files are cached when first used.
 */
const serviceWorker = (): Plugin => {
  const publicDir = fileURLToPath(new URL("public/", import.meta.url));
  const publicFiles = (): string[] => {
    const fonts = readdirSync(`${publicDir}fonts`).filter((f) => /\.(otf|ttf|json)$/.test(f));
    const store = readdirSync(`${publicDir}fonts/store`).filter((f) => f === "index.json" || f.startsWith("Inter-"));
    return [...fonts.map((f) => `/fonts/${f}`), ...store.map((f) => `/fonts/store/${encodeURIComponent(f)}`)];
  };
  return {
    name: "mycel-service-worker",
    apply: "build",
    // After Vite's HTML plugin, which drops the empty entry chunks of the two
    // pages (`index.html`, `embed.html`): they mustn't be in the precache list.
    enforce: "post",
    buildStart() {
      this.emitFile({ type: "chunk", id: fileURLToPath(new URL("src/sw.ts", import.meta.url)), fileName: "sw.js" });
    },
    generateBundle(_options, bundle) {
      const sw = bundle["sw.js"];
      if (sw?.type !== "chunk") throw new Error("mycel-service-worker: sw.js wasn't built");
      const built = Object.keys(bundle).filter((f) => f !== "sw.js" && !f.endsWith(".map") && f !== "index.html");
      const precache = [...new Set(["/index.html", ...built.map((f) => `/${f}`), ...publicFiles()])].sort();
      // Built names carry content hashes; public files don't, so hash their bytes.
      const version = createHash("sha256");
      for (const path of precache) {
        version.update(path);
        if (!built.includes(path.slice(1)) && path !== "/index.html")
          version.update(readFileSync(`${publicDir}${decodeURIComponent(path.slice(1))}`));
        // The plugin catalog's files are named by plugin version, not content: hash their bytes too.
        const asset = bundle[path.slice(1)];
        if (path.startsWith("/plugins/") && asset?.type === "asset") version.update(asset.source);
      }
      // `src/sw.ts` declares these as free identifiers; swap in the values.
      const replace = (code: string, name: string, value: unknown): string => {
        const pattern = new RegExp(`\\b${name}\\b`, "g");
        if (!pattern.test(code)) throw new Error(`mycel-service-worker: ${name} placeholder missing`);
        return code.replace(pattern, () => JSON.stringify(value));
      };
      sw.code = replace(sw.code, "__MYCEL_PRECACHE__", precache);
      sw.code = replace(sw.code, "__MYCEL_VERSION__", version.digest("hex").slice(0, 16));
    },
  };
};

/**
 * The repo's `themes/` (`src/themes.ts` bundles them with `import.meta.glob`)
 * is outside the app, so the dev server doesn't watch it on its own. Watched,
 * an added or removed file re-runs the glob, and any change reloads the page.
 */
const watchThemes = (): Plugin => ({
  name: "mycel-watch-themes",
  apply: "serve",
  configureServer(server) {
    const root = fileURLToPath(new URL("../../themes/", import.meta.url));
    server.watcher.add(root);
    server.watcher.on("all", (_event, path) => {
      if (!path.startsWith(root) || !path.endsWith(".json")) return;
      const themes = server.moduleGraph.getModulesByFile(fileURLToPath(new URL("./src/themes.ts", import.meta.url)));
      for (const module of themes ?? []) server.moduleGraph.invalidateModule(module);
      server.ws.send({ type: "full-reload" });
    });
  },
});

/**
 * `--mode embed`: only `embed.html`, relocatable (relative base, `src/app-url.ts`)
 * and without the service worker, into `dist-embed/`. The OpenCloud app ships
 * it in its own folder (`integrations/opencloud`), so no Mycel host is needed.
 */
export default defineConfig(({ mode }) => {
  const embed = mode === "embed";
  return {
    base: embed ? "./" : "/",
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __APP_BUILD__: JSON.stringify(appBuild()),
    },
    // `<search>` is an HTML element, not a component.
    plugins: [
      vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === "search" } } }),
      tailwindcss(),
      pluginCatalogFiles(),
      ...(embed ? [] : [benchSink(), serviceWorker(), watchThemes()]),
    ],
    worker: { format: "es" },
    // `embed.html`: the same app for hosts that frame it (`src/embed.ts`); served
    // at `/embed` with its own CSP (`apps/web-host/_headers`).
    build: embed
      ? {
          outDir: "dist-embed",
          emptyOutDir: true,
          rollupOptions: { input: { embed: fileURLToPath(new URL("embed.html", import.meta.url)) } },
        }
      : {
          rollupOptions: {
            input: {
              main: fileURLToPath(new URL("index.html", import.meta.url)),
              embed: fileURLToPath(new URL("embed.html", import.meta.url)),
            },
          },
        },
    // 5174 by default: the Tauri shell (`devUrl`) expects it. MYCEL_PORT moves it, so a second
    // worktree can run its own dev server; the e2e scripts read the same variable.
    server: {
      port: Number(process.env.MYCEL_PORT) || 5174,
      strictPort: true,
      fs: { allow: ["../.."] },
    },
  };
});
