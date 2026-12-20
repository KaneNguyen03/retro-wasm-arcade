#!/usr/bin/env bash
# Deploys the Arena measurement kit to the PoC, never to production
# (docs/arena-poc.md): the Arena PoC Worker (services/arena-poc, no public
# address), then the PoC platform (neon-arcade-api-poc) with the kit's entry
# and its two bindings to that Worker. Every platform call here passes
# --env poc. Auth as for scripts/deploy-api-poc.sh.
#
#   D1_DATABASE_ID_POC=<the PoC database's id> ARENA_POC_KEY=<a key you make> scripts/deploy-arena-poc.sh
#
# The bindings and the switch exist only in this deploy: server/wrangler.toml
# is not changed, and scripts/deploy-api-poc.sh puts the PoC platform back as
# it was. The key is what the driver must show; it is in no file. Wrangler
# prints it, and the database id, on the terminal: do not paste a deploy's
# output anywhere public. WRANGLER replaces the wrangler command (tests use a
# fake).
set -euo pipefail
for arg in "$@"; do
  echo "usage: D1_DATABASE_ID_POC=<id> ARENA_POC_KEY=<key> scripts/deploy-arena-poc.sh" >&2
  echo "unknown option $arg" >&2
  exit 2
done
if [[ ! "${ARENA_POC_KEY:-}" =~ ^[A-Za-z0-9_-]{24,64}$ ]]; then
  echo "deploy-arena-poc: ARENA_POC_KEY is missing or is not 24 to 64 characters of A-Z, a-z, 0-9, - and _ (for example: openssl rand -hex 16). Nothing was deployed." >&2
  exit 1
fi
cd "$(dirname "$0")/../server"
. ../scripts/deploy-api-d1.sh
d1_deploy_config deploy-arena-poc D1_DATABASE_ID_POC D1_DATABASE_ID 00000000-0000-0000-0000-000000000001 neon-arcade-poc 'docs/arena-poc.md' --env poc
cat ../services/arena-poc/platform-bindings.toml >>"$config"
../scripts/build-rules-wasm.sh
echo "deploy-arena-poc: publishing neon-arcade-arena-poc (no public address)"
"${WRANGLER_CMD[@]}" deploy --config ../services/arena-poc/wrangler.toml
echo "deploy-arena-poc: applying D1 migrations (env poc)"
"${WRANGLER_CMD[@]}" d1 migrations apply DB --remote --env poc --config "$config"
echo "deploy-arena-poc: publishing neon-arcade-api-poc with the measurement routes"
"${WRANGLER_CMD[@]}" deploy ../services/arena-poc/platform.ts --env poc --var ARENA_POC:on --var "ARENA_POC_KEY:$ARENA_POC_KEY" --config "$config"
echo "deploy-arena-poc: done. Put the PoC platform back with scripts/deploy-api-poc.sh before deleting neon-arcade-arena-poc."
