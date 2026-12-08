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
for var in TABLE_WRITES_DAY TABLE_WRITES_STOP_DAY TABLE_D1_ROWS_DAY TABLE_REQUESTS_DAY TABLE_REQUESTS_STOP_DAY; do
  value="$(awk -v name="$var" '/^\[/ { in_poc = ($0 == "[env.poc.vars]") } in_poc && $1 == name && $2 == "=" { gsub(/"/, "", $3); print $3 }' server/wrangler.toml)"
  if [[ ! "$value" =~ ^[1-9][0-9]*$ ]]; then
    echo "deploy-api-poc: [env.poc.vars] in server/wrangler.toml needs $var, a positive whole number: the PoC's tables share the account's quotas" >&2
    exit 1
  fi
done
scripts/build-rules-wasm.sh
cd server
[[ -x node_modules/.bin/wrangler ]] || npm ci --no-audit --no-fund
export WRANGLER_SEND_METRICS=false
echo "deploy-api-poc: applying D1 migrations (env poc)"
node_modules/.bin/wrangler d1 migrations apply DB --remote --env poc
echo "deploy-api-poc: publishing neon-arcade-api-poc"
node_modules/.bin/wrangler deploy --env poc
echo "deploy-api-poc: done"
