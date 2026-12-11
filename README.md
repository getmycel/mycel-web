# Mycel for the web

A self-hosted, **Typst-native** workspace for notes and documents. You write pages in a block
editor, Typst typesets them as you type, and every page is a plain `.typ` file underneath: it
compiles with the regular `typst` CLI and works with Typst Universe templates and packages.

This repository is Mycel's **web app**: Vue 3 and Tiptap in the browser, with Typst compiled to
WebAssembly and running in a Web Worker. It is also embeddable (`/embed`), and it ships inside
an OpenCloud app. The Linux desktop app, a native Native Shell (NSH) app, is
[getmycel/mycel](https://github.com/getmycel/mycel); the libraries both use are
[getmycel/mycel-core](https://github.com/getmycel/mycel-core).

> **Status: early.** The local single-user editor works offline in the browser.
> The server (sync, collaboration, accounts) is the next milestone.

## Get it

- **In the browser:** [app.getmycel.dev](https://app.getmycel.dev).
- **In OpenCloud:** the app in `integrations/opencloud` opens `.typ` files in Mycel.
- **On Linux:** the desktop app, from [getmycel/mycel](https://github.com/getmycel/mycel/releases/latest).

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
- **Themes.** Mycel Light and Dark plus the four Catppuccin flavours, chosen in Settings
  (Ctrl/⌘+,) or following the system. A theme is one JSON file in
  [mycel-themes](https://github.com/getmycel/mycel-themes),
  and every colour drawn as text is checked for 4.5:1 contrast.
- **Works offline.** Pages live in IndexedDB as Yjs documents, so sync can attach to the same
  data later.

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
bun run build:wasm && bun run fonts   # WASM engine, runtime fonts and the font store
bun run dev                           # web app on http://localhost:5174
```

Deploying app.getmycel.dev (a Cloudflare Worker with static assets; CI does it on every push to
`main`):

```sh
(cd apps/web-host && bun run deploy)
```

Tests:

```sh
bun run test
bun run dev & bun run smoke           # headless end-to-end test
(cd apps/web && bun run build && bun e2e/embed.ts)
```

## Layout

The libraries are in their own repository,
[mycel-core](https://github.com/getmycel/mycel-core), included here as the `core/` submodule.
Clone with `git clone --recurse-submodules` (or run `git submodule update --init`).

| Path | What |
|---|---|
| `apps/web` | The Vue 3 app, and `/embed` (`src/embed.ts`) for hosts that frame it |
| `apps/web-host` | app.getmycel.dev on Cloudflare Workers |
| `integrations/opencloud` | An OpenCloud app that opens `.typ` files in Mycel's `/embed` |
| `apps/site` | getmycel.dev, the landing page (a Cloudflare Worker with static assets; `bun run deploy:landing`) |
| `core/packages/editor` | The Tiptap editor schema and node views |
| `core/packages/engine`, `core/crates/engine-wasm` | The typed TypeScript engine API and its WebAssembly bindings |
| `core/packages/store` | Pages as Yjs documents |

The plugins ([mycel-plugins](https://github.com/getmycel/mycel-plugins)) and the colour themes
([mycel-themes](https://github.com/getmycel/mycel-themes)) are Bun dependencies of `apps/web`, pinned
to a tag; a new plugin or theme comes with a new tag there and the pin moved.

## License

- **The app** (`apps/web`, `apps/web-host`, `apps/site`, `integrations/opencloud`):
  [AGPL-3.0-or-later](LICENSE). You can self-host and change it; if you run a modified
  version as a service for others, you share your changes.
- **The libraries** ([mycel-core](https://github.com/getmycel/mycel-core): the crates and
  packages under `core/`), the `@mycel/sdk` Typst package, the plugins
  ([mycel-plugins](https://github.com/getmycel/mycel-plugins)), and the Typst files compiled with your documents (`default-template.typ`,
  `preview-checkboxes.typ`): [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option.
  The themes ([mycel-themes](https://github.com/getmycel/mycel-themes)) are MIT.

Your documents and everything you export are yours. Fonts in the font store and templates or
packages from Typst Universe keep their own licenses.
