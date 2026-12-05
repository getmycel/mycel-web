# Mycel for OpenCloud

An [OpenCloud](https://opencloud.eu) web app that opens Typst (`.typ`) and Mycel (`.mycel`) files in
Mycel. Either opens in Mycel's editor with a live preview, and **New → Typst document** and
**New → Mycel document** create one. Inside the editor, the top bar's ⋮ menu has **New Mycel document**: it asks for a file name, creates the file next to the open one (in your personal space when that folder is read-only) and opens it. Saving writes the file back to OpenCloud through OpenCloud's own
editor wrapper, with its version checks and autosave.

Mycel also has an entry in OpenCloud's app drawer. It opens a start page that lists your `.typ` and
`.mycel` files (found with OpenCloud's search, newest first, so it needs the search service) with
buttons that create a new document in your personal space.

A `.mycel` file is one page with everything it needs, like a `.docx`: a zip with `main.typ`, the
files it uses (images, a `.bib`, chapters), the Typst packages it imports and a `mycel.json`
manifest. Mycel's desktop and web apps export and open the same files. Use it when a document is
more than one `.typ`.

The app ships Mycel itself. The editor, its Typst engine (WebAssembly) and its fonts are in the app's
`editor/` folder and run from OpenCloud's own server, so no Mycel host is needed. The editor runs in an
iframe, and the two sides exchange the file's contents with `postMessage` (a `.typ` as text, a
`.mycel` as bytes); the protocol is described in [`apps/web/src/embed.ts`](../../apps/web/src/embed.ts).

## Build

Mycel's engine and fonts must be built first, once, from the repository root:

```sh
bun install
bun run build:wasm && bun run fonts
```

Then, here:

```sh
bun install
bun run check:types
bun run build      # → dist/ (builds Mycel's embed into dist/editor/)
bun run test       # the built app under OpenCloud's CSP, in headless Chromium
bun run package    # → web-app-mycel.zip (a folder named mycel/)
```

`bun run test` serves `dist/` the way OpenCloud does (under `/assets/apps/mycel/`, with OpenCloud's
default CSP plus this app's `csp.yaml`) and checks that a `.typ` and a `.mycel` (with a file it
uses) open, compile, edit and save with
no CSP violations and no requests outside the app's folder. It also checks that without `csp.yaml`
the engine is refused. Set `CHROMIUM` if Chromium isn't at `/usr/bin/chromium`.

The app is about 46 MB: the engine is 26 MB and the fonts 21 MB.

## Install

1. Copy `dist/` into OpenCloud's web apps directory as a folder named `mycel`. That is
   `$OC_DATA_DIR/web/assets/apps/mycel` by default, or `WEB_ASSET_APPS_PATH`, or
   `opencloud-compose/config/opencloud/apps/mycel` with opencloud-compose.
2. Let OpenCloud run the engine. OpenCloud's CSP blocks WebAssembly by default. The app's
   `csp.yaml` adds `'wasm-unsafe-eval'` to `script-src`, Typst Universe
   (`packages.typst.org`, for templates and packages) and `api.github.com` (the GitHub card
   plugin) to `connect-src`, and `packages.typst.org` (template thumbnails) to `img-src`.

   **OpenCloud 9.2.0 and earlier** (every release as of 2026-12-03): `PROXY_CSP_CONFIG_FILE_LOCATION`
   takes one file, so add these sources to the same directives in your own CSP file (the one it
   names, usually `/etc/opencloud/csp.yaml`). That file is merged into OpenCloud's defaults, so list
   only the additions.

   **Later releases:** OpenCloud's main branch (not released yet) takes a comma-separated list with
   glob patterns, so the app's own file can be merged as is. In the official image the apps folder
   is `/var/lib/opencloud/web/assets/apps`:

   ```
   PROXY_CSP_CONFIG_FILE_LOCATION=/var/lib/opencloud/web/assets/apps/*/csp.yaml,/etc/opencloud/csp.yaml
   ```
3. Restart OpenCloud. The proxy reads CSP files only at startup.

**Updating:** copy the new `dist/` over the old one, then restart OpenCloud again. The web
service reads app manifests only at startup. Until it restarts, it keeps pointing browsers at
the old `js/remoteEntry-<hash>.mjs`, and browsers keep running their cached copy of the old
version. Copy without deleting the old files (for example `rsync` without `--delete`) so the
running version keeps loading until the restart. The bundled editor itself is loaded as
`editor/embed.html?v=<version>` (from `editor/version.json`), so browsers don't keep an old one.

OpenCloud sends one CSP for its whole web UI, so these additions apply to all of OpenCloud, not only
to Mycel's frame. `'wasm-unsafe-eval'` lets scripts compile WebAssembly; it does not allow
JavaScript `eval`.

## What the editor can reach

The editor runs on OpenCloud's origin, so treat it like OpenCloud's own code:

- It shares OpenCloud's browser storage. It keeps the document in memory only, and stores small
  UI preferences (zoom, panel widths) in `localStorage` under `mycel:` keys.
- A Typst document can fetch data with `@mycel/sdk`'s `request()`, after you allow the host in
  the editor. The editor refuses requests to OpenCloud's own host, and sends none of them with
  cookies, so a redirect to OpenCloud would arrive without your session. A host
  must also be in the CSP's `connect-src`; only Typst Universe and `api.github.com` are by default,
  so add others to your CSP file if documents need them.

## A hosted Mycel instead

To frame a Mycel web app served elsewhere (`apps/web`, built) instead of the bundled copy:

1. Set its URL in `$OC_CONFIG_DIR/apps.yaml`:

   ```yaml
   mycel:
     config:
       url: https://mycel.example.org
   ```

2. Allow that origin in `frame-src` in your CSP file:

   ```yaml
   directives:
     frame-src:
       - 'https://mycel.example.org/'
   ```

Your Mycel host must serve `/embed` with a CSP whose `frame-ancestors` allows your OpenCloud origin.
See `apps/web-host/_headers` for the public app's headers. The editor then runs on its own origin
and shares nothing with OpenCloud's.

## Limits

- A `.typ` opens on its own: files next to it in OpenCloud (`#include`d chapters, images, a `.bib`)
  are not loaded, and an image or file you add in the editor isn't saved, only the `.typ` that refers
  to it. Use a `.mycel` for those: its files are loaded and saved with it.
- In a `.mycel`, an edit to a chapter or other text file (not `main.typ`) reaches OpenCloud's
  autosave only with the next edit to the main document or the next save (Ctrl+S).
- Mycel saves the document in its own Typst formatting. The first save after an edit can therefore
  change spacing in parts you didn't touch. Opening a file and closing it without editing never
  writes it.
- Tested against a stand-in for OpenCloud (`bun run test`), not yet in a running OpenCloud.
