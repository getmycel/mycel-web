# Mycel

A self-hosted, **Typst-native** workspace for notes and documents. You write pages in a block
editor, Typst typesets them as you type, and every page is a plain `.typ` file underneath: it
compiles with the regular `typst` CLI and works with Typst Universe templates and packages.

Mycel runs in the browser (Typst compiled to WebAssembly, in a Web Worker), and as a native
Linux desktop app built with [Native Shell](https://github.com/longbridge/nsh) (NSH): native GTK
views instead of a WebView, its screens written in Vue through
[nsh-vue](https://github.com/Snoozyman/nsh-vue), and the native Typst engine. macOS, Windows and
Android come later.

> **Status: early.** The local single-user editor works offline in the browser and on the Linux desktop.
> The server (sync, collaboration, accounts) is the next milestone.

## Get it

- **In the browser:** [app.getmycel.dev](https://app.getmycel.dev).
- **On Linux:** an AppImage, `.deb` or `.rpm` from the
  [latest release](https://github.com/getmycel/mycel/releases/latest). The app updates itself
  from the releases.

![Editing a page with the Typst preview beside it](docs/images/split.png)

## What it does

- **Block editor that round-trips to Typst.** Headings, lists, tasks, tables, math, code, images
  and raw Typst are blocks; any Typst call becomes a block you can edit as source. Math and
  calls render in place, with the document's template.
- **Live preview.** Edit, split or preview-only. Click anything in the preview to jump to its
  block.
- **Templates.** Start a page from any of the ~900 templates on
  [Typst Universe](https://typst.app/universe), or upload your own. A template's options appear
  as fields at the top of the page.
- **References and backlinks.** `@` inserts citations from the page's `.bib` files and
  references to labels; pages link to each other and show what links to them.
- **Plugins** are Typst packages with a `[tool.mycel]` section: commands in the `#` menu, and
  network access only to the hosts they declare.
- **Export** to PDF, HTML, portable `.typ` (or a `.zip` with its files), or a `.mycel` bundle
  that carries the page, its files and every package it uses, so it compiles offline.
- **Desktop:** open and save `.typ` and `.mycel` files, which reload when they change on disk;
  system fonts; native menus.
- **Themes.** Mycel Light and Dark plus the four Catppuccin flavours, chosen in Settings
  (Ctrl/⌘+,) or following the system. A theme is one JSON file in [`themes/`](themes/README.md),
  and every colour drawn as text is checked for 4.5:1 contrast.
- **Works offline.** Pages live in IndexedDB (browser) or SQLite (desktop) as Yjs documents, so
  sync can attach to the same data later.

<table>
  <tr>
    <td><img src="docs/images/editor.png" alt="The editor with the contents panel"></td>
    <td><img src="docs/images/split-dark.png" alt="Dark mode"></td>
  </tr>
  <tr>
    <td><img src="docs/images/split-catppuccin.png" alt="The Catppuccin Mocha theme"></td>
    <td align="center" rowspan="2"><img src="docs/images/mobile.png" alt="The phone layout" width="260"></td>
  </tr>
  <tr>
    <td><img src="docs/images/gallery.png" alt="Starting a page from a Typst Universe template"></td>
  </tr>
</table>

## Building

You need Rust (stable), [Bun](https://bun.sh), the `wasm32-unknown-unknown` target and
`wasm-bindgen-cli` matching the version in `core/Cargo.lock`.

```sh
git submodule update --init           # the libraries, in core/
bun install
cargo fetch
bun run build:wasm && bun run fonts   # WASM engine, runtime fonts and the font store
bun run dev                           # web app on http://localhost:5174
```

The desktop app is in `apps/desktop`. It needs nsh 0.9 and the nsh-vue compiler; its
[README](apps/desktop/README.md) has the setup and the commands to run, test and package it
(`nsh-vue dev`, `nsh-vue test`, `nsh-vue package`). A `v*` tag builds the Linux release
(`.github/workflows/release.yml`). The Tauri shell in `apps/desktop-mobile` is kept for Android,
which isn't released for now.

**Linux AppImage on NVIDIA:** the AppImage bundles its own WebKitGTK (from Ubuntu 24.04).
On the NVIDIA driver, that WebKit's DMA-BUF renderer used gigabytes of memory and VRAM
while a window or split was resized. So the AppImage turns that renderer off on NVIDIA
(`WEBKIT_DISABLE_DMABUF_RENDERER=1`), which also turns off WebKit's GPU compositing there.
To keep DMA-BUF on, start it with `WEBKIT_DISABLE_DMABUF_RENDERER=0`. The deb and rpm
packages use the system's WebKitGTK and aren't affected.

Website (Cloudflare Workers with static assets, deployed with Wrangler):

```sh
(cd apps/site && bun run deploy)       # getmycel.dev, the landing page
(cd apps/web-host && bun run deploy)   # app.getmycel.dev, the web app
```

Tests:

```sh
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
bun run test
bun run dev & bun run smoke           # headless end-to-end test
```

## Layout

The libraries are in their own repository,
[mycel-core](https://github.com/getmycel/mycel-core), included here as the `core/` submodule.
Clone with `git clone --recurse-submodules` (or run `git submodule update --init`).

| Path | What |
|---|---|
| `core/crates/doc-model` | The block document model and the conversion between blocks and `.typ` |
| `core/crates/typst-world` | The Typst `World`, package store, fonts and the compile engine |
| `core/crates/convert` | `.docx` and Markdown import |
| `core/sdk`, `core/plugins` | The `@mycel/sdk` Typst package plugins build on, and plugins (Typst packages with `[tool.mycel]`) |
| `core/crates/engine-wasm`, `core/packages/engine` | WebAssembly bindings and the typed TypeScript engine API |
| `core/packages/editor` | The Tiptap editor schema and node views |
| `core/packages/store` | Pages as Yjs documents |
| `apps/web` | The Vue 3 app |
| `apps/desktop` | The desktop app: Native Shell + nsh-vue, with the native Typst engine |
| `apps/desktop-mobile` | The Tauri 2 shell, kept for Android (not released for now) |
| `apps/site`, `apps/web-host` | getmycel.dev (landing page) and app.getmycel.dev (the web app) on Cloudflare Workers |

Design notes are in [`docs/PLAN.md`](docs/PLAN.md) and the current state in
[`docs/PROGRESS.md`](docs/PROGRESS.md).

## License

- **The app** (`apps/web`, `apps/desktop`, `apps/desktop-mobile`, and the server to come):
  [AGPL-3.0-or-later](LICENSE). You can self-host and change it; if you run a modified
  version as a service for others, you share your changes.
- **The libraries** ([mycel-core](https://github.com/getmycel/mycel-core): the crates and
  packages under `core/`), the `@mycel/sdk` Typst package, the
  built-in plugins, and the Typst files compiled with your documents (`default-template.typ`,
  `preview-checkboxes.typ`): [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option.

Your documents and everything you export are yours. Fonts in the font store and templates or
packages from Typst Universe keep their own licenses.
