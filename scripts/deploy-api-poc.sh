#!/usr/bin/env bash
# Deploy the online tables' proof-of-concept environment ([env.poc] in
# server/wrangler.toml: Worker neon-arcade-api-poc, D1 neon-arcade-poc), never
# production: every wrangler call here passes --env poc. docs/online-tables.md,
# "The PoC environment". Auth as for scripts/deploy-api.sh.
#
#   D1_DATABASE_ID_POC=<the PoC database's id> scripts/deploy-api-poc.sh
#
# The id goes in as in scripts/deploy-api.sh: from the variable into
# server/wrangler.deploy.toml (git-ignored, removed on exit), never into a
# tracked file and never printed. WRANGLER replaces the wrangler command
# (tests use a fake).
set -euo pipefail
for arg in "$@"; do
  echo "usage: D1_DATABASE_ID_POC=<id> scripts/deploy-api-poc.sh" >&2
  echo "unknown option $arg" >&2
  exit 2
done
cd "$(dirname "$0")/../server"
PLACEHOLDER=00000000-0000-0000-0000-000000000001
id="${D1_DATABASE_ID_POC:-}"
if [[ ! "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ || "$id" == 00000000-0000-0000-0000-* ]]; then
  echo "deploy-api-poc: D1_DATABASE_ID_POC is missing or is not a D1 database id." >&2
  echo "Set it to the PoC database's id (docs/online-tables.md, \"The PoC environment\"): the repository holds only a placeholder. Nothing was deployed." >&2
  exit 1
fi
for var in TABLE_WRITES_DAY TABLE_WRITES_STOP_DAY TABLE_D1_ROWS_DAY TABLE_REQUESTS_DAY TABLE_REQUESTS_STOP_DAY; do
  value="$(awk -v name="$var" '/^\[/ { in_poc = ($0 == "[env.poc.vars]") } in_poc && $1 == name && $2 == "=" { gsub(/"/, "", $3); print $3 }' wrangler.toml)"
  if [[ ! "$value" =~ ^[1-9][0-9]*$ ]]; then
    echo "deploy-api-poc: [env.poc.vars] in server/wrangler.toml needs $var, a positive whole number: the PoC's tables share the account's quotas" >&2
    exit 1
  fi
done
config=wrangler.deploy.toml
trap 'rm -f "$config"' EXIT
sed "s/\"$PLACEHOLDER\"/\"$id\"/" wrangler.toml >"$config"
if ! grep -qxF "database_id = \"$id\"" "$config"; then
  echo "deploy-api-poc: server/wrangler.toml has no PoC placeholder database id ($PLACEHOLDER) to replace. Nothing was deployed." >&2
  exit 1
fi
../scripts/build-rules-wasm.sh
if [[ -z "${WRANGLER:-}" ]]; then
  [[ -x node_modules/.bin/wrangler ]] || npm ci --no-audit --no-fund
  WRANGLER=node_modules/.bin/wrangler
fi
read -r -a WRANGLER_CMD <<<"$WRANGLER"
export WRANGLER_SEND_METRICS=false
echo "deploy-api-poc: applying D1 migrations (env poc)"
"${WRANGLER_CMD[@]}" d1 migrations apply DB --remote --env poc --config "$config"
echo "deploy-api-poc: publishing neon-arcade-api-poc"
"${WRANGLER_CMD[@]}" deploy --env poc --config "$config"
echo "deploy-api-poc: done"
