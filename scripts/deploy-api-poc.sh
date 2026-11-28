#!/usr/bin/env bash
# Deploy the online tables' proof-of-concept environment ([env.poc] in
# server/wrangler.toml: Worker neon-arcade-api-poc, D1 neon-arcade-poc), never
# production: every wrangler call here passes --env poc. docs/online-tables.md,
# "The PoC environment". Auth as for scripts/deploy-api.sh.
#
#   scripts/deploy-api-poc.sh
set -euo pipefail
for arg in "$@"; do
  echo "usage: scripts/deploy-api-poc.sh" >&2
  echo "unknown option $arg" >&2
  exit 2
done
cd "$(dirname "$0")/.."
scripts/build-rules-wasm.sh
cd server
[[ -x node_modules/.bin/wrangler ]] || npm ci --no-audit --no-fund
export WRANGLER_SEND_METRICS=false
echo "deploy-api-poc: applying D1 migrations (env poc)"
node_modules/.bin/wrangler d1 migrations apply DB --remote --env poc
echo "deploy-api-poc: publishing neon-arcade-api-poc"
node_modules/.bin/wrangler deploy --env poc
echo "deploy-api-poc: done"
