#!/usr/bin/env bash
# One-command local setup. Idempotent: safe to re-run; never overwrites existing values.
# See CONTRIBUTING.md for what each step does.
#
# Usage: npm run setup -- [--yes] [--skip-install] [--skip-build]
#   --yes           non-interactive: never prompt, skip anything that needs input
#   --skip-install  skip `npm install`
#   --skip-build    skip the final build
#
# Env overrides (used by tests): STILLHUNT_DIR (default ~/.stillhunt), ENV_FILE (default .env.local),
# BUILD_CMD (default `npm run build`)
set -euo pipefail

cd "$(dirname "$0")/.."

KEY_DIR="${STILLHUNT_DIR:-$HOME/.stillhunt}"
KEY_PEM="$KEY_DIR/key.pem"
ENV_FILE="${ENV_FILE:-.env.local}"
BUILD_CMD="${BUILD_CMD:-npm run build}"
INTERACTIVE=1
DO_INSTALL=1
DO_BUILD=1

for arg in "$@"; do
  case "$arg" in
    --yes | -y) INTERACTIVE=0 ;;
    --skip-install) DO_INSTALL=0 ;;
    --skip-build) DO_BUILD=0 ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done
[ -t 0 ] || INTERACTIVE=0

step() { printf '\n==> %s\n' "$1"; }

# env_get NAME -> value from $ENV_FILE ("" if unset); one pair of surrounding quotes is stripped
env_get() {
  [ -f "$ENV_FILE" ] || return 0
  awk -v k="$1" '
    index($0, k "=") == 1 {
      v = substr($0, length(k) + 2)
      if (length(v) >= 2) {
        f = substr(v, 1, 1); l = substr(v, length(v), 1)
        if ((f == "\"" || f == "\047") && f == l) v = substr(v, 2, length(v) - 2)
      }
      print v; exit
    }' "$ENV_FILE"
}

# env_set NAME VALUE -> upsert in $ENV_FILE (awk, so base64 "/+=" needs no escaping).
# The value goes through the environment, not awk -v: awk -v would eat backslash escapes.
env_set() {
  local tmp
  tmp="$(mktemp)"
  ENV_SET_VALUE="$2" awk -v k="$1" '
    index($0, k "=") == 1 { print k "=" ENVIRON["ENV_SET_VALUE"]; done = 1; next }
    { print }
    END { if (!done) print k "=" ENVIRON["ENV_SET_VALUE"] }
  ' "$ENV_FILE" >"$tmp"
  mv "$tmp" "$ENV_FILE"
}

# derive_extension_id -> EXT_ID from the exported WXT_EXTENSION_KEY;
# prints the reason and returns 1 when tools/extension-id.ts fails.
derive_extension_id() {
  local out
  if ! out="$(node --experimental-strip-types tools/extension-id.ts)"; then
    echo "Could not derive the extension ID from WXT_EXTENSION_KEY." >&2
    return 1
  fi
  EXT_ID="$(printf '%s\n' "$out" | tail -n 1)"
}

# ask NAME PROMPT -> prompt for an empty variable (interactive only)
ask() {
  [ -z "$(env_get "$1")" ] || return 0
  [ "$INTERACTIVE" = 1 ] || return 0
  local answer
  read -r -p "$2 (Enter to skip): " answer || true
  [ -z "$answer" ] || env_set "$1" "$answer"
}

step "Checking Node (22.9+ required)"
if ! command -v node >/dev/null 2>&1; then
  echo "Node is not installed. Install Node 22.9 or newer." >&2
  exit 1
fi
node_version="$(node -p 'process.versions.node')"
node_major="${node_version%%.*}"
node_minor="${node_version#*.}"
node_minor="${node_minor%%.*}"
# 22.9 added --env-file-if-exists, which the npm scripts use.
if [ "$node_major" -lt 22 ] || { [ "$node_major" -eq 22 ] && [ "$node_minor" -lt 9 ]; }; then
  echo "Node $node_version found; Node 22.9 or newer is required." >&2
  exit 1
fi

if [ "$DO_INSTALL" = 1 ]; then
  step "Installing dependencies"
  npm install
fi

step "Preparing $ENV_FILE"
if [ ! -f "$ENV_FILE" ]; then
  cp .env.example "$ENV_FILE"
  echo "Created $ENV_FILE from .env.example"
else
  echo "$ENV_FILE exists, keeping it"
fi

step "Extension key"
command -v openssl >/dev/null 2>&1 || {
  echo "openssl is required to read or generate the extension key." >&2
  exit 1
}
if [ ! -f "$KEY_PEM" ]; then
  mkdir -p "$KEY_DIR"
  (
    umask 077
    openssl genrsa 2048 2>/dev/null | openssl pkcs8 -topk8 -nocrypt -out "$KEY_PEM"
  )
  echo "Generated $KEY_PEM (never share or commit it)"
else
  echo "Using existing $KEY_PEM"
fi
if [ -z "$(env_get WXT_EXTENSION_KEY)" ]; then
  pub_der="$(mktemp)"
  if ! openssl rsa -in "$KEY_PEM" -pubout -outform DER -out "$pub_der" </dev/null; then
    rm -f "$pub_der"
    echo "Could not read the public key from $KEY_PEM (corrupt or encrypted?). Fix or remove it, then re-run." >&2
    exit 1
  fi
  pub_key="$(base64 <"$pub_der" | tr -d '\n')"
  rm -f "$pub_der"
  if [ -z "$pub_key" ]; then
    echo "Could not read the public key from $KEY_PEM. Fix or remove it, then re-run." >&2
    exit 1
  fi
  env_set WXT_EXTENSION_KEY "$pub_key"
  echo "Wrote WXT_EXTENSION_KEY to $ENV_FILE"
fi

# `export`ed so the node tools below see it; an already-set shell variable wins.
export WXT_EXTENSION_KEY="${WXT_EXTENSION_KEY:-$(env_get WXT_EXTENSION_KEY)}"
derive_extension_id
echo "Extension ID: $EXT_ID"

step "Google credentials (see CONTRIBUTING.md, 'Google setup', step 2)"
echo "Create the OAuth client with item ID: $EXT_ID"
ask WXT_GOOGLE_CLIENT_ID "WXT_GOOGLE_CLIENT_ID"
ask WXT_PICKER_API_KEY "WXT_PICKER_API_KEY"
ask WXT_PICKER_APP_ID "WXT_PICKER_APP_ID (Google Cloud project number)"
ask WXT_PICKER_URL "WXT_PICKER_URL (https://…, where the Picker page is hosted)"

if [ "$DO_BUILD" = 1 ]; then
  step "Building"
  picker_url="${WXT_PICKER_URL:-$(env_get WXT_PICKER_URL)}"
  case "$picker_url" in
    https://*) $BUILD_CMD ;;
    *) echo "Skipped: set WXT_PICKER_URL=https://… in $ENV_FILE, then run: npm run build" ;;
  esac
fi

cat <<EOF

Done. Next:
  - npm run dev            start the extension in a fresh Chrome profile
  - npm run picker:serve   serve the Picker page on http://localhost:5174/
  - Missing Google values: fill them in $ENV_FILE (CONTRIBUTING.md, 'Google setup')
EOF
