/**
 * Registers the offline service worker (`sw.ts`) in production web builds.
 * Not in dev (Vite serves modules on demand, nothing to cache) and not in
 * the Tauri apps, which load the shell from disk.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || "__TAURI_INTERNALS__" in globalThis) return;
  // After load, so installing (and its downloads) never competes with startup.
  addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error: unknown) => console.warn("service worker:", error));
  }, { once: true });
}
