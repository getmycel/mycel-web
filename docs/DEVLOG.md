# Devlog

Dated session notes, newest last. Entries before 2026-12-11 are in `getmycel/mycel`'s `docs/DEVLOG.md`.

## 2026-12-11: Split out of getmycel/mycel

- Made with `git filter-repo` from `getmycel/mycel` at `45f9fce`, keeping the web paths and their
  history (260 commits). Dropped here: the desktop release workflow, the CI jobs for the desktop app
  and `apps/web/e2e/csp.ts` (it tested the build under the removed Tauri app's CSP).
