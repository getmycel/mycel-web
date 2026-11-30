import { appendFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { type Plugin, defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };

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

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(appBuild()),
  },
  plugins: [vue(), benchSink(), tailwindcss()],
  worker: { format: "es" },
  // Fixed: the Tauri shell (`devUrl`) and the e2e scripts expect this port.
  server: {
    port: 5174,
    strictPort: true,
    fs: { allow: ["../.."] },
  },
});
