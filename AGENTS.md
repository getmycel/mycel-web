# AGENTS.md

Guidance for AI coding agents (and humans) working on **Mycel**: a self-hosted,
Typst-native workspace (Notion alternative) for desktop, web and mobile.

## Start here

1. Read `docs/PROGRESS.md`, the handoff log with the current status, next steps and gotchas.
   `docs/DEVLOG.md` has dated session notes and measurements (append there, not to `PLAN.md`).
2. Read `docs/PLAN.md` for the full design and milestones, if needed, and `docs/options/` for
   technology options already evaluated (don't re-research them).
3. At the end of a session (or when tokens/context run low), **update `docs/PROGRESS.md`** and add a dated `docs/DEVLOG.md` entry
   so the next session can resume without re-deriving anything.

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

- `crates/doc-model` (`mycel-doc-model`): the block document model (Tiptap/ProseMirror JSON) and
  the conversion between blocks and `.typ`, in both directions.
- `crates/typst-world` (`mycel-world`): the Typst `World`: in-memory project, package store,
  fonts, and the virtual `@mycel/sdk` package (`request()`, `current-page()`…). Also
  `Engine` (compile → SVG pages, diagnostics, requests; PDF export).
- `crates/typst-world/sdk/`: Typst source of `@mycel/sdk:0.1.0`.
- `packages/editor` (`@mycel/editor`): the Tiptap 3 schema mirroring the Rust model.
- `crates/engine-wasm` + `packages/engine` (`@mycel/engine`): the WASM bindings and the typed TS API with the host
  loop (`compileSettled`).
- `apps/web`: the Vue 3 demo (editor + live preview, engine in a Web Worker).
- `examples/`: sample `.typ` documents.

The full architecture and milestones are in the planning doc. Key decisions:
- Server: Rust/axum + Postgres, with optional Valkey/Redis.
- Sync: Yjs/yrs.
- Frontend: Vue 3 + Tiptap.
- Shell: Tauri 2 on every platform.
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
- Workspace lints live in the root `Cargo.toml` (`[workspace.lints]`). Every crate opts in
  with `[lints] workspace = true`. `clippy.toml` allows unwrap/expect in tests.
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

### Typst
- Typst output must stay **portable**. A `.typ` exported by Mycel must compile with the plain
  `typst` CLI. The exception is documents that explicitly import `@mycel/sdk`.
- Inside a `#let` in markup, a method chain does not continue onto the next line. Wrap
  multi-line expressions in `{ ... }` or `( ... )`.

## Commands

```sh
cargo clippy --workspace --all-targets -j 6 -- -D warnings   # lint (must be clean)
cargo test --workspace -j 6                                  # tests
cargo run -p mycel-world --release --example compile -- examples/repo-card.typ out.pdf
cargo run -p mycel-doc-model --release --example templates -- charged-ieee ilm   # template gate
bun run fixtures                                             # regenerate editor fixtures
(cd packages/editor && bun test && bunx tsc -p .)            # editor schema tests
bun run build:wasm && bun run fonts                          # WASM engine + runtime fonts + font store
bun run test                                                 # editor + engine (WASM) tests
bun run dev   # then, in another terminal: bun run smoke     # web demo + headless smoke test
# desktop app with the native engine: self-test (report in apps/web/selftest-results.json)
(cd apps/desktop-mobile && cargo tauri dev --release --config '{"build":{"devUrl":"http://localhost:5174/?selftest","beforeDevCommand":""}}')
```

## Git

- Remote: `git@github.com:getmycel/mycel.git` (GitHub org `getmycel`).
- Commit only when asked. Use atomic, logically separated commits.
