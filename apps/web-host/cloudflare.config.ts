import { defineConfig } from "cf/config";

/**
 * app.getmycel.dev: the web app, static assets only. `bun run build` builds
 * `apps/web` and adds `_headers` (CSP like the desktop app's, minus `ipc:`).
 */
export default defineConfig({
  worker: {
    name: "mycel-app",
    compatibilityDate: "2026-11-01",
    workersDev: false,
    previewUrls: false,
    domains: ["app.getmycel.dev"],
  },
});
