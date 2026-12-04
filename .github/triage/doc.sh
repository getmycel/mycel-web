#!/usr/bin/env bash
#
# Prints one of the user-facing documents, the only files triage may read.
#
#   .github/triage/doc.sh readme
set -euo pipefail

root="$(dirname "$0")/../.."
case "${1:-}" in
  readme) file=README.md ;;
  contributing) file=CONTRIBUTING.md ;;
  security) file=SECURITY.md ;;
  opencloud) file=integrations/opencloud/README.md ;;
  *) echo "usage: doc.sh readme|contributing|security|opencloud" >&2; exit 2 ;;
esac
cat "$root/$file"
