/// <reference lib="webworker" />
/**
 * The service worker of the web app (production builds only; the Tauri apps
 * serve the shell from disk and don't register it). It makes the app open
 * offline after one visit:
 *
 * - **Shell:** the build's files (JS, CSS, the WASM engine, the engine
 *   worker), `index.html`, the default fonts and the font store's index are
 *   cached on install, then served from the cache. Hashed file names mean a
 *   new build installs a new cache; the old one goes when it activates.
 * - **Pages:** navigations go to the network first and fall back to the
 *   cached `index.html`.
 * - **Font store:** fonts a document names are cached the first time they
 *   load.
 *
 * Typst Universe packages and the template catalog are cached by the engine
 * host (`engine-host.ts`), so they work offline in Tauri too.
 *
 * The build (`vite.config.ts`, `serviceWorker()`) emits this file as
 * `/sw.js` and fills in the two placeholders below.
 */

const sw = self as unknown as ServiceWorkerGlobalScope;

// Free identifiers that the build replaces after bundling (a minifier can't
// rename or fold them, unlike string placeholders).
/** Root-relative paths to cache on install. */
declare const __MYCEL_PRECACHE__: string[];
/** The build's identity: a new value means a new shell cache. */
declare const __MYCEL_VERSION__: string;
const PRECACHE = __MYCEL_PRECACHE__;
const VERSION = __MYCEL_VERSION__;

const SHELL_CACHE = `mycel-shell-${VERSION}`;
const FONT_CACHE = "mycel-fonts-v1";
const INDEX = "/index.html";
const FONT_STORE = "/fonts/store/";

const precached = new Set(PRECACHE);

sw.addEventListener("install", (event) => {
  // `reload` skips the HTTP cache so a new build never stores stale bytes.
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE.map((path) => new Request(path, { cache: "reload" })))),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("mycel-shell-") && name !== SHELL_CACHE) await caches.delete(name);
      // Control the first visit's page too, so its font-store loads are kept.
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  if (precached.has(url.pathname)) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }
  if (url.pathname.startsWith(FONT_STORE)) event.respondWith(cacheFirst(request, FONT_CACHE));
});

/** The page from the network, or the cached shell when that fails (offline). */
async function networkFirst(request: Request): Promise<Response> {
  try {
    return await fetch(request);
  } catch (error) {
    const shell = await caches.match(INDEX, { cacheName: SHELL_CACHE, ignoreVary: true });
    if (shell) return shell;
    throw error;
  }
}

/** A cached response, else the network's (kept when it succeeds). */
async function cacheFirst(request: Request, cacheName: string): Promise<Response> {
  const cache = await caches.open(cacheName);
  // `ignoreVary`: servers send `Vary: Origin`, and module scripts carry an
  // `Origin` header that the install-time requests didn't.
  const hit = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone()).catch(() => {});
  return response;
}
