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
# comes from D1_DATABASE_ID: scripts/deploy-api-d1.sh checks that it is the
# id of the account's database named neon-arcade, and not the PoC's, and
# puts it in a copy of the config that every wrangler call here gets with
# --config. This script never prints the id. Wrangler does, on the terminal,
# when it applies migrations: do not paste a deploy's output anywhere
# public. WRANGLER replaces the wrangler command (tests use a fake).
set -euo pipefail

for arg in "$@"; do
  echo "usage: D1_DATABASE_ID=<id> scripts/deploy-api.sh" >&2
  echo "unknown option $arg" >&2
  exit 2
done

cd "$(dirname "$0")/../server"

if grep -q REQUEST_SPLIT wrangler.toml; then
  echo "deploy-api: server/wrangler.toml sets REQUEST_SPLIT. The split of the account's requests is chosen in code (REQUEST_SPLIT in server/src/limits/budgets.ts), not by a variable. Nothing was deployed." >&2
  exit 1
fi

. ../scripts/deploy-api-d1.sh
d1_deploy_config deploy-api D1_DATABASE_ID D1_DATABASE_ID_POC 00000000-0000-0000-0000-000000000000 neon-arcade 'docs/backend.md, "Provisioning and deploy"'

# The card rules as WebAssembly, which the online tables' Durable Object
# loads (docs/online-tables.md); Wrangler bundles server/src/core.wasm.
if [[ -x ../scripts/build-rules-wasm.sh ]]; then
  echo "deploy-api: building the card rules (wasm)"
  ../scripts/build-rules-wasm.sh
fi

echo "deploy-api: applying D1 migrations"
"${WRANGLER_CMD[@]}" d1 migrations apply DB --remote --config "$config"
echo "deploy-api: publishing the Worker"
"${WRANGLER_CMD[@]}" deploy --config "$config"
echo "deploy-api: $(grep -hiE 'total upload|startup time' "$logs/wrangler.log" 2>/dev/null | paste -sd ';' - | grep . || echo 'no upload size or startup time in the wrangler log')"
echo "deploy-api: done"
