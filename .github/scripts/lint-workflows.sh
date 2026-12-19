#!/usr/bin/env bash
# Lints the workflows with a pinned, checksum-verified actionlint (the Actions
# policy allows GitHub-owned actions only) and the scripts with shellcheck.
# Linux amd64 only; runs from the repo root.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

curl -sSfLo "$TMP/actionlint.tar.gz" https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz
echo "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8  $TMP/actionlint.tar.gz" | sha256sum -c
tar xzf "$TMP/actionlint.tar.gz" -C "$TMP" actionlint

cd "$ROOT"
"$TMP/actionlint" -color
shellcheck .github/scripts/*.sh
