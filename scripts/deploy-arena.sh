#!/usr/bin/env bash
# Deploy the bomb arena's game service (services/arena: a Worker with one
# Durable Object class and no D1, secret, address or route), by hand, by
# the owner (docs/online-tables.md, "The PoC environment", step 3b).
#
#   scripts/deploy-arena.sh --poc
#
# Only the PoC's twin (neon-arcade-arena-poc): production's arena is
# deployed at the switch-on (PR 11), and this script then gains its option.
# Auth as for scripts/deploy-api.sh; the token needs Workers Scripts: Edit.
#
# The first time, in this order: the PoC platform that exports ArenaCalls
# and does not yet bind the rooms (scripts/deploy-api-poc.sh), then this,
# then the PoC platform that binds them. After that, either first.
#
# It refuses a config whose PoC twin calls any platform but the PoC's, or
# has production's name: a PoC room bound to production would write
# production's points. It passes
# no --var and runs no d1 or secret command. Every wrangler call gets
# --config wrangler.toml: wrangler takes a wrangler.json or wrangler.jsonc
# before a wrangler.toml, searching upward from where it runs. WRANGLER
# replaces the wrangler command (tests use a fake).
set -euo pipefail

if [[ $# -ne 1 || "$1" != "--poc" ]]; then
  echo "usage: scripts/deploy-arena.sh --poc" >&2
  for arg in "$@"; do
    [[ "$arg" == "--poc" ]] || { echo "unknown option $arg" >&2; break; }
  done
  exit 2
fi

cd "$(dirname "$0")/.."

values() { # values <file> <section> <key>: the quoted value of <key> in every [<section>] or [[<section>]], one a line; "" is the top level
  awk -v want="$2" -v key="$3" '
    /^\[/ { name = $0; gsub(/[][ ]/, "", name); inside = (name == want); next }
    (inside || (want == "" && name == "")) && $1 == key && $2 == "=" { v = $3; gsub(/"/, "", v); print v }
  ' "$1"
}
platform="$(values server/wrangler.toml env.poc name)"
called="$(values services/arena/wrangler.toml env.poc.services service | sort -u | paste -sd ' ' -)"
if [[ -z "$platform" || "$called" != "$platform" ]]; then
  echo "deploy-arena: services/arena/wrangler.toml's PoC twin calls '$called', not the PoC platform '$platform' of server/wrangler.toml alone. Nothing was deployed." >&2
  exit 1
fi
twin="$(values services/arena/wrangler.toml env.poc name)"
if [[ -z "$twin" || "$twin" == "$(values services/arena/wrangler.toml "" name)" ]]; then
  echo "deploy-arena: services/arena/wrangler.toml's PoC twin is named '$twin', which is not a name of its own. Nothing was deployed." >&2
  exit 1
fi

if [[ -n "${WRANGLER:-}" ]]; then
  read -r -a WRANGLER_CMD <<<"$WRANGLER"
elif [[ -x server/node_modules/.bin/wrangler ]]; then
  WRANGLER_CMD=("$PWD/server/node_modules/.bin/wrangler")
else
  echo "deploy-arena: the pinned wrangler is missing; run: npm ci --prefix server. Nothing was deployed." >&2
  exit 1
fi
logs="$(mktemp -d)"
trap 'rm -rf "$logs"' EXIT
export WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH="$logs/wrangler.log"

echo "deploy-arena: building the rules (wasm), which the room loads"
scripts/build-rules-wasm.sh

cd services/arena
echo "deploy-arena: publishing the PoC's twin"
"${WRANGLER_CMD[@]}" deploy --env poc --config wrangler.toml
echo "deploy-arena: done"
