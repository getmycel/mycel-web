# AGENTS.md

Guidance for AI coding agents (and humans) working on **Mycel**: a self-hosted,
Typst-native workspace (Notion alternative). This repository is the **web app**; the desktop
app is `getmycel/mycel` and the libraries are `getmycel/mycel-core`.

## Start here

1. Read `docs/PROGRESS.md`, this repository's handoff log (status, next steps, gotchas), and add a
   dated `docs/DEVLOG.md` entry at the end of a session. The design (`docs/PLAN.md`), the options
   already evaluated (`docs/options/`) and the history before the split live in `getmycel/mycel`'s
   `docs/` (a checkout sits next to this one, at `../mycel`).
2. **Keep the architecture overview current.** `getmycel/mycel`'s `docs/architecture/mycel-architecture.html` explains how
   the layers fit together, with diagrams and recipes for extending Mycel. It is published as a private
   page at https://claude.ai/artifact/Wox8mVEA6CVz32M65p3UNH. Whenever a change alters what it
   describes, update the file in the same session and republish it to that URL. For example: a new
   layer, crate or package; a new engine message or capability; a change to storage or to how the
   engine runs per platform; a new extension point.

## Token budget

Delegate mechanical, well-specified work to subagents running **Haiku** (`model: "haiku"`).
Keep design and tricky code on the main model.

- Good for Haiku:
  - Searching the cargo registry or docs for an API signature.
  - Running `cargo clippy`/`cargo test` and summarizing the failures.
  - Writing extra test cases from a clear spec.
  - Boilerplate such as docs and config files.
  - Availability checks.
- Keep on the main model:
  - Architecture decisions.
  - The serializer/importer logic.
  - Debugging non-obvious failures.
  - Anything touching security.
- Pipe noisy output through `grep`/`tail` instead of reading full logs, and read files by line range.

## Project shape

The MIT/Apache libraries live in their own repository, `getmycel/mycel-core`, checked out here
as the **`core/` submodule**. Its paths are the same as before the split, under `core/`:

- `core/crates/doc-model` (`mycel-doc-model`): the block document model (Tiptap/ProseMirror JSON) and
  the conversion between blocks and `.typ`, in both directions.
- `core/crates/typst-world` (`mycel-world`): the Typst `World`: in-memory project, package store,
  fonts, and the virtual `@mycel/sdk` package (`request()`, `current-page()`…). Also
  `Engine` (compile → SVG pages, diagnostics, requests; PDF export).
- `core/crates/convert` (`mycel-convert`) + `core/crates/convert-wasm`: `.docx` and Markdown import.
- `core/sdk/`: Typst source of `@mycel/sdk:0.1.0`, built into the engine.
- `core/packages/editor` (`@mycel/editor`): the Tiptap 3 schema mirroring the Rust model.
- `core/crates/engine-wasm` + `core/packages/engine` (`@mycel/engine`): the WASM bindings and the typed TS API with the host
  loop (`compileSettled`).
- `core/packages/store` (`@mycel/store`): pages as Yjs documents.
- `core/examples/`: sample `.typ` documents and import fixtures.

This repository is AGPL:

- `apps/web`: the Vue 3 app (editor + live preview, engine in a Web Worker). `/embed`
  (`src/embed.ts`) is the same app for hosts that frame it: one file, in memory.
- `integrations/opencloud`: an OpenCloud web app that opens `.typ` files in Mycel's `/embed`, which it
  ships (`apps/web` `bun run build:embed`, copied to `dist/editor/`). It has its
  own `bun install` and is outside the Bun workspace.
- `apps/web-host`: serves the web build at app.getmycel.dev (a Cloudflare Worker with static assets).
- `apps/site`: getmycel.dev, the landing page (a Cloudflare Worker with static assets,
  `bun run deploy:landing`). Its `/download/<platform>` links go to its desktop app section (no release yet).

The plugins and the colour themes are Bun dependencies of `apps/web`, pinned to a tag:

- `mycel-plugins` (getmycel/mycel-plugins): Mycel's plugins, Typst packages with `[tool.mycel]`;
  `vite.config.ts` packs its `plugins/` into the app's plugin catalog.
- `mycel-themes` (getmycel/mycel-themes): the colour themes, `THEME_FILES` (read by
  `src/themes.ts`).

A change to either goes to its repository first, gets a tag, and then the pin here moves
(`bun install` updates `bun.lock`). The desktop app uses the same two repositories.

### Working with the `core/` submodule

- Clone with `git clone --recurse-submodules`, or run `git submodule update --init` after a
  clone or a pull, in the main checkout. A pull that moves the submodule pointer doesn't update
  `core/` by itself.
- **In a new worktree, `core/` is a symlink to your one `mycel-core` clone:** `bun run core:link`
  (`scripts/core-link.ts`; the clone is `../mycel-core` next to the main checkout, or
  `MYCEL_CORE`). Run it in place of `git submodule update --init`, and again after any merge
  or reset that moves the `core` pointer (git puts an empty folder back). It marks `core`
  skip-worktree, so `git status` stays clean and `git add -A` never touches the pointer. Don't
  run `git submodule` commands in a linked worktree.
  - **Every linked worktree sees the same core checkout**, at whatever the clone has checked out,
    not at its own pointer. `bun run core:status` shows the clone's commit, the pointer and the
    claim.
  - **One session works on core at a time.** Before changing anything in `core/` (editing,
    switching its branch, committing, `cargo clean`), run `bun run core:claim`; it refuses
    while another worktree holds core. Run `bun run core:release` when core's change is pushed
    and merged. A claim whose worktree is gone counts as free. Without the claim, treat `core/`
    as read-only.
  - To record core's commit in the app, `bun run core:pin` (stages the clone's HEAD as the
    pointer); CI still needs that commit pushed.
- `core/` is a Cargo workspace of its own (excluded from this one) and its packages are in this
  Bun workspace. `bun run build:wasm`, `fonts`, `fixtures` and `test` here also run core's.
  The WASM engine builds in `core/target/`.
- **A change to core** (a new engine message, a schema change) is two commits: commit and push
  it in `core/` on a branch of `mycel-core`, then commit the new `core` pointer here. CI can only
  check out a core commit that is pushed. Merge core's branch before the app's, and point the
  app at core's `main`.
- Core has its own `AGENTS.md`; its rules (Rust, Typst) are the same as below.

The full architecture and milestones are in the planning doc. Key decisions:
- Server: Rust/axum + Postgres, with optional Valkey/Redis.
- Sync: Yjs/yrs.
- Frontend: Vue 3 + Tiptap.
- Desktop: Native Shell (NSH) with nsh-vue, in `getmycel/mycel`.
- Auth: OIDC.
- Self-hosted first, with all data scoped by `workspace_id`.

## Conventions

### Rust
- **Follow the `rust-best-practices` skill** (Apollo GraphQL's Rust handbook) for all Rust
  code: load it before writing or reviewing Rust. In short:
  - Borrow instead of cloning. Take `&str` and `&[T]` parameters.
  - No `unwrap()` and no unjustified `expect()` in library code. Use
    `#[expect(lint, reason = "...")]` instead of `#[allow]`.
  - Library errors use `thiserror` enums. `anyhow` is only for binaries and examples.
  - Name tests by behaviour (`thing_should_do_x_when_y`).
  - Public items get `///` docs, with `# Errors` / `# Panics` sections where relevant.
- This repository has no Rust of its own: the Rust is core's (`core/Cargo.toml` holds its lints).
- **Use the Rust LSP (rust-analyzer)** through the LSP tool for navigation, hover/types,
  references and symbol search before grepping the registry. Its index can lag right after
  an edit, so confirm with `cargo check`/`clippy` when it disagrees.
- Typst crates are pinned to **0.15.1**. Check their APIs in `~/.cargo/registry/src/*/typst-*-0.15.1`
  or via the LSP, not from memory: Typst's API changes between minor versions.
- Memory is limited on the dev machine, so build with `-j 6`.

### JavaScript / TypeScript
- Use **Bun** as the package manager, script runner and test runner (`bun install`, `bun test`,
  `bunx`). Do not use npm, pnpm or yarn.
- Frontend: Vue 3 (Composition API) + Vite + Pinia, with Tiptap via `@tiptap/vue-3`.
- **Follow the `vue-best-practices` skill** for Vue code in `apps/web/`: load it before
  writing or reviewing `.vue` files or composables.

### Typst
- Typst output must stay **portable**. A `.typ` exported by Mycel must compile with the plain
  `typst` CLI. The exception is documents that explicitly import `@mycel/sdk`.
- Inside a `#let` in markup, a method chain does not continue onto the next line. Wrap
  multi-line expressions in `{ ... }` or `( ... )`.

## Commands

```sh
(cd core && cargo clippy --workspace --all-targets -j 6 -- -D warnings && cargo test --workspace -j 6)   # the libraries
(cd core && cargo run -p mycel-world --release --example compile -- examples/repo-card.typ out.pdf)
(cd core && cargo run -p mycel-doc-model --release --example templates -- charged-ieee ilm)   # template gate
bun run fixtures                                             # regenerate editor fixtures (in core)
(cd core/packages/editor && bun test && bunx tsc -p .)       # editor schema tests
bun run build:wasm && bun run fonts                          # WASM engine + runtime fonts + font store
bun run test                                                 # editor + engine (WASM) + store + web tests
bun run dev   # then, in another terminal: bun run smoke     # web demo + headless smoke test (MYCEL_PORT moves both)
bun run offline                                              # production build + service worker offline test (vite preview :4174)
(cd apps/web && bun run build && bun e2e/embed.ts)           # /embed: framed from another origin, message protocol, _headers CSPs
(cd integrations/opencloud && bun install && bun run check:types && bun run build && bun run test)   # OpenCloud app with Mycel bundled → dist/, tested under OpenCloud's CSP
```

## CI

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`, with the `core/`
submodule checked out: a web job (WASM build, `bun run test`, the web build with vue-tsc, the embed e2e, and
the OpenCloud app's types, build and e2e). On pushes to `main`, once it passes, `deploy-app` deploys
that web build to app.getmycel.dev (`apps/web-host`, Wrangler, repo secrets `CLOUDFLARE_API_TOKEN`
and `CLOUDFLARE_ACCOUNT_ID`). Cloudflare's own Git builds can't make the app: they have no Rust.
`smoke` and `offline` need a dev or preview server and
are not in CI; run them locally. A change to the commands above may need the same change there.

Other workflows: `triage.yml` and `claude.yml` (Claude on new issues and on
`@claude`, on the maintainer's quota; new labels go in `.github/triage/label.sh` and on GitHub),
and `outside-prs.yml` (closes pull requests from non-collaborators: code contributions aren't
accepted yet, see `CONTRIBUTING.md`).

## Git

- Remote: `git@github.com:getmycel/mycel-web.git` (GitHub org `getmycel`). The `core/` submodule
  is `getmycel/mycel-core`; `.gitmodules` uses its https URL so CI can fetch it without a key.
- Commit only when asked. Use atomic, logically separated commits.

### Parallel work in worktrees

Several sessions work at once, each in its own worktree under `.claude/worktrees/`.

- **One worktree, one branch, one session.** Name the worktree after its branch. Never
  `git checkout` or `git switch` inside a worktree: make another worktree for the other branch.
  Start new work from a fresh `origin/main`, then `bun run core:link` (a new worktree's
  `core/` is empty). When the branch is merged, `cargo clean` there (never in the shared
  `core/`), release core if you hold it, then `git worktree remove --force` it (git refuses a
  worktree with a submodule without `--force`, so check `git status` first; it removes the
  symlink, not the clone) and delete the branch.
- **After merging a `main` that moved `core`:** `bun run core:link` again, then `bun install`.
  Bring the clone to the new pointer only while holding the claim; `bun run build:wasm`
  after that.
- **Only the branch's owner rewrites its history.** While working, merge `origin/main` into the
  branch instead of rebasing. Rebase once, just before merging, and push with
  `--force-with-lease`. A branch someone else rebased is reset onto the remote, not merged.
- **Shared docs:** in `docs/PROGRESS.md` a branch edits only its own section under "Current
  status". `docs/DEVLOG.md` gets new dated entries at the end and nothing else. Republish the
  architecture page from `main`, after the merge.
- **One heavy build at a time**, across this repository and `getmycel/mycel`. The dev machine has
  14 GB of memory: two `cargo` or WASM builds at once run it out. Run them through
  `scripts/build-lock.sh` (one machine-wide lock). Each worktree keeps its own `target/` (a shared one makes builds wait on
  each other and rebuild on every switch); sccache shares compiled dependencies between them.
- **Ports:** `bun run dev` uses 5174. In a second worktree, set
  `MYCEL_PORT` (e.g. `MYCEL_PORT=5184 bun run dev`, then `MYCEL_PORT=5184 bun run smoke`). The
  self-serving e2e scripts have fixed ports (`offline` 4174, `embed` 4176), so run
  each in one worktree at a time.
- **Merge in small pieces.** Merge a branch once CI passes and it has been tried by hand.

