#!/usr/bin/env bash
# Sets the version fields in package.json and package-lock.json of the current
# directory (release HLD §6). Usage: bump-version.sh <version>
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "usage: bump-version.sh <version>" >&2
  exit 2
fi

VERSION="$1"

jq --arg v "$VERSION" '.version = $v' package.json >package.json.tmp
mv package.json.tmp package.json
jq --arg v "$VERSION" '.version = $v | .packages[""].version = $v' package-lock.json >package-lock.json.tmp
mv package-lock.json.tmp package-lock.json
