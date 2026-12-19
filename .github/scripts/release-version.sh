#!/usr/bin/env bash
# Computes or validates the release version (release HLD §3).
# Env: INPUT_VERSION (optional X.Y.Z), GITHUB_OUTPUT (file, required).
# Works on the git repo in the current directory; prints the version.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GIT_CLIFF="$ROOT/node_modules/.bin/git-cliff"
SEMVER="$ROOT/node_modules/.bin/semver"

: "${GITHUB_OUTPUT:?GITHUB_OUTPUT must be set}"

LAST="$(git describe --tags --abbrev=0 --match 'v[0-9]*.[0-9]*.[0-9]*' 2>/dev/null || true)"

if [ -n "${INPUT_VERSION:-}" ]; then
  VERSION="$INPUT_VERSION"
else
  VERSION="$("$GIT_CLIFF" --config "$ROOT/cliff.toml" --bumped-version)"
  VERSION="${VERSION#v}"
  if [ "$VERSION" = "${LAST#v}" ]; then
    echo "::error::Nothing to release since $LAST"
    exit 1
  fi
fi

if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::error::Version '$VERSION' is not X.Y.Z"
  exit 1
fi

if [ -n "$LAST" ] && [ -z "$("$SEMVER" -r ">${LAST#v}" "$VERSION")" ]; then
  echo "::error::Version $VERSION is not greater than $LAST"
  exit 1
fi

if git rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null; then
  echo "::error::Tag v$VERSION already exists"
  exit 1
fi

echo "version=$VERSION" >>"$GITHUB_OUTPUT"
echo "$VERSION"
