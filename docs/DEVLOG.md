# Devlog

Dated session notes, newest last. Entries before 2026-12-11 are in `getmycel/mycel`'s `docs/DEVLOG.md`.

## 2026-12-11: Split out of getmycel/mycel

- Made with `git filter-repo` from `getmycel/mycel` at `45f9fce`, keeping the web paths and their
  history (260 commits). Dropped here: the desktop release workflow, the CI jobs for the desktop app
  and `apps/web/e2e/csp.ts` (it tested the build under the removed Tauri app's CSP).

## 2026-12-11: Themes and plugins as packages, the landing page

- `themes/` became getmycel/mycel-themes (MIT, tag v0.1.0): the files unchanged (ids are paths),
  `index.ts` exporting `THEME_FILES`, and its own contrast and schema test. `src/themes.ts` imports
  `THEME_FILES` instead of `import.meta.glob` over `../../../themes/`, the dev server's theme
  watcher is gone (the files no longer change under the app), and `test/themes.test.ts` reads the
  package.
- Mycel's plugins moved from `core/plugins/` to getmycel/mycel-plugins (MIT/Apache, tag v0.1.0):
  the Typst packages, a Rust crate that builds them into the desktop app, and a `package.json` so
  this app's catalog (`vite.config.ts`) packs `node_modules/mycel-plugins/plugins/`.
- `apps/site` (getmycel.dev) came over from `getmycel/mycel` as files (its history stays there);
  `bun run deploy:landing` deploys it.
- Checked: `bun test test/themes.test.ts` (22 pass) and `vue-tsc --noEmit` in `apps/web`.
