#!/usr/bin/env bash
# Writes the release notes for <version> to <outfile> (release HLD §4) and,
# when GITHUB_STEP_SUMMARY is set, appends them there under a title.
# Usage: release-notes.sh <version> <outfile>
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: release-notes.sh <version> <outfile>" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
VERSION="$1"
OUT="$2"

"$ROOT/node_modules/.bin/git-cliff" --config "$ROOT/cliff.toml" \
  --unreleased --tag "v$VERSION" --strip all |
  sed '/./,$!d' >"$OUT"

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "## v$VERSION"
    echo
    cat "$OUT"
  } >>"$GITHUB_STEP_SUMMARY"
fi
