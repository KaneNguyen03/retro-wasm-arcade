#!/usr/bin/env bash
# Deploy the arcade server (server/, a Cloudflare Worker with a D1 database):
# apply new D1 migrations, then publish the Worker. docs/backend.md has the
# one-time provisioning this needs first.
#
#   scripts/deploy-api.sh
#
# Auth as for scripts/deploy.sh: CLOUDFLARE_API_TOKEN and
# CLOUDFLARE_ACCOUNT_ID (CI), or a previous `npx wrangler login`. The token
# needs Workers Scripts: Edit and D1: Edit on the account.
#
# Refuses to run while server/wrangler.toml still has the placeholder
# database id. WRANGLER replaces the wrangler command (tests use a fake).
set -euo pipefail

for arg in "$@"; do
  echo "usage: scripts/deploy-api.sh" >&2
  echo "unknown option $arg" >&2
  exit 2
done

cd "$(dirname "$0")/../server"

if grep -q 'database_id = "00000000-0000-0000-0000-000000000000"' wrangler.toml; then
  echo "deploy-api: server/wrangler.toml still has the placeholder D1 database id." >&2
  echo "Create the database once (docs/backend.md, \"Provisioning\") and put its id there." >&2
  exit 1
fi

if [[ -z "${WRANGLER:-}" ]]; then
  [[ -x node_modules/.bin/wrangler ]] || npm ci --no-audit --no-fund
  WRANGLER=node_modules/.bin/wrangler
fi
read -r -a WRANGLER_CMD <<<"$WRANGLER"
export WRANGLER_SEND_METRICS=false

# The card rules as WebAssembly, which the online tables' Durable Object
# loads (docs/online-tables.md); Wrangler bundles server/src/cards.wasm.
if [[ -x ../scripts/build-rules-wasm.sh ]]; then
  echo "deploy-api: building the card rules (wasm)"
  ../scripts/build-rules-wasm.sh
fi

echo "deploy-api: applying D1 migrations"
"${WRANGLER_CMD[@]}" d1 migrations apply DB --remote
echo "deploy-api: publishing the Worker"
logs="$(mktemp -d)"
trap 'rm -rf "$logs"' EXIT
WRANGLER_LOG_PATH="$logs/wrangler.log" "${WRANGLER_CMD[@]}" deploy
echo "deploy-api: $(grep -hiE 'total upload|startup time' "$logs/wrangler.log" 2>/dev/null | paste -sd ';' - | grep . || echo 'no upload size or startup time in the wrangler log')"
echo "deploy-api: done"
