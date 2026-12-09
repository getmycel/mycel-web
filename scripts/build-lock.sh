#!/usr/bin/env bash
# Runs a command while holding Mycel's one machine-wide build lock, so only one
# cargo, nsh or WASM build runs at a time (the dev machine has 14 GB; two builds
# run it out). Every worktree and every agent uses the same lock file.
#
#   scripts/build-lock.sh cargo test -j 6
#   scripts/build-lock.sh nsh-vue check
set -euo pipefail
lock="${MYCEL_BUILD_LOCK:-$HOME/.cache/mycel-build.lock}"
mkdir -p "$(dirname "$lock")"
exec 9>"$lock"
if ! flock -n 9; then
  echo "build-lock: waiting for another build to finish…" >&2
  flock 9
fi
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
"$@"
