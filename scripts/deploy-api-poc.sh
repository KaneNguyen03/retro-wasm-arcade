#!/usr/bin/env bash
# Deploy the online tables' proof-of-concept environment ([env.poc] in
# server/wrangler.toml: Worker neon-arcade-api-poc, D1 neon-arcade-poc), never
# production: every wrangler call here passes --env poc. docs/online-tables.md,
# "The PoC environment". Auth as for scripts/deploy-api.sh.
#
#   D1_DATABASE_ID_POC=<the PoC database's id> scripts/deploy-api-poc.sh
#
# The id goes in as in scripts/deploy-api.sh: scripts/deploy-api-d1.sh checks
# that it is the id of the account's database named neon-arcade-poc, and not
# production's. This script never prints it. Wrangler does, on the terminal,
# when it applies migrations: do not paste a deploy's output anywhere
# public. WRANGLER replaces the wrangler command (tests use a fake).
set -euo pipefail
for arg in "$@"; do
  echo "usage: D1_DATABASE_ID_POC=<id> scripts/deploy-api-poc.sh" >&2
  echo "unknown option $arg" >&2
  exit 2
done
cd "$(dirname "$0")/../server"
for var in TABLE_WRITES_DAY TABLE_WRITES_STOP_DAY TABLE_D1_ROWS_DAY TABLE_REQUESTS_DAY TABLE_REQUESTS_STOP_DAY TABLE_REQUESTS_GUEST_DAY TABLE_REQUESTS_SIGNED_IN_DAY TABLE_REQUESTS_ADDRESS_DAY ARENA_REQUESTS_DAY ARENA_OUTSIDE_DAY ARENA_D1_ROWS_DAY ARENA_OPENS_DAY ARENA_OPENS_KEY_DAY; do
  value="$(awk -v name="$var" '/^\[/ { in_poc = ($0 == "[env.poc.vars]") } in_poc && $1 == name && $2 == "=" { gsub(/"/, "", $3); print $3 }' wrangler.toml)"
  if [[ ! "$value" =~ ^[1-9][0-9]*$ && "$var=$value" != "ARENA_REQUESTS_DAY=0" ]]; then
    echo "deploy-api-poc: [env.poc.vars] in server/wrangler.toml needs $var, a positive whole number (ARENA_REQUESTS_DAY may be 0): the PoC's tables share the account's quotas" >&2
    exit 1
  fi
done
. ../scripts/deploy-api-d1.sh
d1_deploy_config deploy-api-poc D1_DATABASE_ID_POC D1_DATABASE_ID 00000000-0000-0000-0000-000000000001 neon-arcade-poc 'docs/online-tables.md, "The PoC environment"' --env poc
../scripts/build-rules-wasm.sh
echo "deploy-api-poc: applying D1 migrations (env poc)"
"${WRANGLER_CMD[@]}" d1 migrations apply DB --remote --env poc --config "$config"
echo "deploy-api-poc: publishing neon-arcade-api-poc"
"${WRANGLER_CMD[@]}" deploy --env poc --config "$config"
echo "deploy-api-poc: done"
