# Progress

The web app's handoff log. Its history before 2026-12-11, the design (`PLAN.md`) and the
architecture page are in `getmycel/mycel`'s `docs/`.

## Current status

- **2026-12-11: split out of `getmycel/mycel`** with the history of its paths (`git filter-repo`):
  `apps/web`, `apps/web-host`, `integrations/opencloud`, `themes/`, the font scripts and the
  `core/` submodule. The desktop app (NSH) stayed in `getmycel/mycel`.
- **2026-12-11: themes, plugins and the landing page.** The themes are the `mycel-themes`
  package and the plugins the `mycel-plugins` package (both Bun dependencies of `apps/web`, tag
  v0.1.0), shared with the desktop app; `themes/` is gone and the plugin catalog no longer
  reads `core/plugins/` (which moves to mycel-plugins too). `apps/site`, the getmycel.dev
  landing page, moved here from `getmycel/mycel` (`bun run deploy:landing`).
- **Dead Tauri code:** `apps/web` still has the Tauri desktop and Android paths
  (`desktop.ts`, `native-host.ts`, `native-store.ts`, `selftest.ts`, `useDesktop`, `useAppUpdate`,
  `useMenuBar`, `@tauri-apps/api`). The Tauri shell is gone, so they never run; remove them.
- **Dependabot:** it bumps `apps/web/package.json` but the lockfile is the root `bun.lock`, so its
  pull requests fail `bun install --frozen-lockfile`. Batch the bumps by hand until that is fixed.

## Next

- Remove the dead Tauri code above.
- Move the font store list to a place both apps read (the desktop app keeps its own copy in
  `fonts/`), so the two lists can't drift.
