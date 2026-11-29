import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue()],
  worker: { format: "es" },
  server: {
    // Dev only: Typst Universe packages via the dev server (no CORS issues).
    // In the product this goes through the Mycel server's package proxy.
    proxy: {
      "/universe": {
        target: "https://packages.typst.org",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/universe/, ""),
      },
    },
    fs: { allow: ["../.."] },
  },
});
