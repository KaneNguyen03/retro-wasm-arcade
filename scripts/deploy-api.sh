#!/usr/bin/env bash
# Deploy the arcade server (server/, a Cloudflare Worker with a D1 database):
# apply new D1 migrations, then publish the Worker. docs/backend.md has the
# one-time provisioning this needs first.
#
#   D1_DATABASE_ID=<the production database's id> scripts/deploy-api.sh
#
# Auth as for scripts/deploy.sh: CLOUDFLARE_API_TOKEN and
# CLOUDFLARE_ACCOUNT_ID (CI), or a previous `npx wrangler login`. The token
# needs Workers Scripts: Edit and D1: Edit on the account.
#
# server/wrangler.toml holds only a placeholder database id. The real one
# comes from D1_DATABASE_ID and goes into a copy of the config,
# server/wrangler.deploy.toml (git-ignored, removed on exit), which every
# wrangler call here gets with --config. Refuses to run without the id, and
# never prints it. WRANGLER replaces the wrangler command (tests use a fake).
set -euo pipefail

for arg in "$@"; do
  echo "usage: D1_DATABASE_ID=<id> scripts/deploy-api.sh" >&2
  echo "unknown option $arg" >&2
  exit 2
done

cd "$(dirname "$0")/../server"

PLACEHOLDER=00000000-0000-0000-0000-000000000000
id="${D1_DATABASE_ID:-}"
if [[ ! "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ || "$id" == 00000000-0000-0000-0000-* ]]; then
  echo "deploy-api: D1_DATABASE_ID is missing or is not a D1 database id." >&2
  echo "Set it to the production database's id (docs/backend.md, \"Provisioning and deploy\"): the repository holds only a placeholder. Nothing was deployed." >&2
  exit 1
fi
config=wrangler.deploy.toml
logs="$(mktemp -d)"
trap 'rm -rf "$config" "$logs"' EXIT
sed "s/\"$PLACEHOLDER\"/\"$id\"/" wrangler.toml >"$config"
if ! grep -qxF "database_id = \"$id\"" "$config"; then
  echo "deploy-api: server/wrangler.toml has no placeholder database id ($PLACEHOLDER) to replace. Nothing was deployed." >&2
  exit 1
fi

if [[ -z "${WRANGLER:-}" ]]; then
  [[ -x node_modules/.bin/wrangler ]] || npm ci --no-audit --no-fund
  WRANGLER=node_modules/.bin/wrangler
fi
read -r -a WRANGLER_CMD <<<"$WRANGLER"
export WRANGLER_SEND_METRICS=false

# The card rules as WebAssembly, which the online tables' Durable Object
# loads (docs/online-tables.md); Wrangler bundles server/src/core.wasm.
if [[ -x ../scripts/build-rules-wasm.sh ]]; then
  echo "deploy-api: building the card rules (wasm)"
  ../scripts/build-rules-wasm.sh
fi

echo "deploy-api: applying D1 migrations"
"${WRANGLER_CMD[@]}" d1 migrations apply DB --remote --config "$config"
echo "deploy-api: publishing the Worker"
WRANGLER_LOG_PATH="$logs/wrangler.log" "${WRANGLER_CMD[@]}" deploy --config "$config"
echo "deploy-api: $(grep -hiE 'total upload|startup time' "$logs/wrangler.log" 2>/dev/null | paste -sd ';' - | grep . || echo 'no upload size or startup time in the wrangler log')"
echo "deploy-api: done"
