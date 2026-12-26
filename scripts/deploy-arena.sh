#!/usr/bin/env bash
# Deploy the bomb arena's game service (services/arena: a Worker with one
# Durable Object class and no D1, secret, address or route), by hand, by
# the owner (docs/online-tables.md, "The PoC environment", step 3b).
#
#   scripts/deploy-arena.sh --poc          the PoC's twin (neon-arcade-arena-poc)
#   scripts/deploy-arena.sh --production   production's service (neon-arcade-arena)
#
# Auth as for scripts/deploy-api.sh; the token needs Workers Scripts: Edit.
#
# The first time for a deployment, in this order: its platform that exports
# ArenaCalls and does not yet bind the rooms, then this, then its platform
# that binds them (production: docs/game-services.md, "Deploying the
# switch-on"). After that, either first.
#
# It refuses a config whose service calls any platform but its own
# deployment's, or whose two names are not two: a PoC room bound to
# production would write production's points. It passes
# no --var and runs no d1 or secret command. Every wrangler call gets
# --config wrangler.toml: wrangler takes a wrangler.json or wrangler.jsonc
# before a wrangler.toml, searching upward from where it runs. WRANGLER
# replaces the wrangler command (tests use a fake).
set -euo pipefail

if [[ $# -ne 1 || ( "$1" != "--poc" && "$1" != "--production" ) ]]; then
  echo "usage: scripts/deploy-arena.sh --poc | --production" >&2
  for arg in "$@"; do
    [[ "$arg" == "--poc" || "$arg" == "--production" ]] || { echo "unknown option $arg" >&2; break; }
  done
  exit 2
fi
if [[ "$1" == "--poc" ]]; then
  section="env.poc" other="" label="PoC twin" target="PoC platform" envargs=(--env poc)
else
  section="" other="env.poc" label="production service" target="platform" envargs=()
fi

cd "$(dirname "$0")/.."

values() { # values <file> <section> <key>: the quoted value of <key> in every [<section>] or [[<section>]], one a line; "" is the top level
  awk -v want="$2" -v key="$3" '
    /^\[/ { name = $0; gsub(/[][ ]/, "", name); inside = (name == want); next }
    (inside || (want == "" && name == "")) && $1 == key && $2 == "=" { v = $3; gsub(/"/, "", v); print v }
  ' "$1"
}
platform="$(values server/wrangler.toml "$section" name)"
called="$(values services/arena/wrangler.toml "${section:+$section.}services" service | sort -u | paste -sd ' ' -)"
if [[ -z "$platform" || "$called" != "$platform" ]]; then
  echo "deploy-arena: services/arena/wrangler.toml's $label calls '$called', not the $target '$platform' of server/wrangler.toml alone. Nothing was deployed." >&2
  exit 1
fi
twin="$(values services/arena/wrangler.toml "$section" name)"
if [[ -z "$twin" || "$twin" == "$(values services/arena/wrangler.toml "$other" name)" ]]; then
  echo "deploy-arena: services/arena/wrangler.toml's $label is named '$twin', which is not a name of its own. Nothing was deployed." >&2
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
echo "deploy-arena: publishing the $label $twin"
"${WRANGLER_CMD[@]}" deploy ${envargs[@]+"${envargs[@]}"} --config wrangler.toml
echo "deploy-arena: done"
