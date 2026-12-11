# Progress

The web app's handoff log. Its history before 2026-12-11, the design (`PLAN.md`) and the
architecture page are in `getmycel/mycel`'s `docs/`.

## Current status

- **2026-12-11: split out of `getmycel/mycel`** with the history of its paths (`git filter-repo`):
  `apps/web`, `apps/web-host`, `integrations/opencloud`, `themes/`, the font scripts and the
  `core/` submodule. The desktop app (NSH) stayed in `getmycel/mycel`.
- **Dead Tauri code:** `apps/web` still has the Tauri desktop and Android paths
  (`desktop.ts`, `native-host.ts`, `native-store.ts`, `selftest.ts`, `useDesktop`, `useAppUpdate`,
  `useMenuBar`, `@tauri-apps/api`). The Tauri shell is gone, so they never run; remove them.
- **Dependabot:** it bumps `apps/web/package.json` but the lockfile is the root `bun.lock`, so its
  pull requests fail `bun install --frozen-lockfile`. Batch the bumps by hand until that is fixed.

## Next

- Remove the dead Tauri code above.
- `themes/` may move to a repository of its own, shared with the desktop app.
