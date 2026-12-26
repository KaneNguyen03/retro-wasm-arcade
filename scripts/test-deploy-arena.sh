#!/usr/bin/env bash
# Tests scripts/deploy-arena.sh against a fake wrangler and a fake rules
# build: no network, nothing is built or deployed. Run by scripts/check.sh
# (the test step).
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
site="$work/site"
mkdir -p "$site/scripts" "$site/services/arena" "$site/server"
cp "$repo/scripts/deploy-arena.sh" "$site/scripts/"

cat >"$site/scripts/build-rules-wasm.sh" <<'FAKE'
#!/usr/bin/env bash
echo "build" >>"$FAKE_CALLS"
[[ "$FAKE_BUILD" != fail ]] || { echo "build failed (fake)"; exit 1; }
FAKE
cat >"$work/wrangler" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_CALLS"
[[ "$PWD" == */services/arena && -f wrangler.toml ]] || { echo "fake wrangler: not run from the service's folder" >&2; exit 65; }
[[ -n "${WRANGLER_LOG_PATH:-}" && "${WRANGLER_SEND_METRICS:-}" == false ]] || { echo "fake wrangler: its log is not sent to a folder of the script's, or metrics are on" >&2; exit 66; }
[[ "$FAKE_DEPLOY" != fail ]] || { echo "deploy failed (fake)"; exit 1; }
echo "Deployed"
FAKE
chmod +x "$site/scripts/build-rules-wasm.sh" "$work/wrangler"

cases=0
failures=0
flunk() {
  failures=$((failures + 1))
  echo "FAIL  $1: $2"
  sed 's/^/      /' "$work/out"
}

run() { # run <name> <expected exit> <expected calls, joined by |> [argument...]; set before it: edit, platform, deploy, build, wrangler
  local name="$1" want="$2" calls="$3"
  shift 3
  cases=$((cases + 1))
  : >"$work/calls"
  sed "${edit:-}" "$repo/services/arena/wrangler.toml" >"$site/services/arena/wrangler.toml"
  sed "${platform:-}" "$repo/server/wrangler.toml" >"$site/server/wrangler.toml"
  set +e
  FAKE_CALLS="$work/calls" FAKE_DEPLOY="${deploy:-ok}" FAKE_BUILD="${build:-ok}" WRANGLER="${wrangler-$work/wrangler}" bash "$site/scripts/deploy-arena.sh" "$@" >"$work/out" 2>&1
  local status=$?
  set -e
  [[ $status -eq $want ]] || flunk "$name" "exit $status, expected $want"
  [[ "$(paste -sd '|' "$work/calls")" == "$calls" ]] || flunk "$name" "calls '$(paste -sd '|' "$work/calls")', expected '$calls'"
}

expect_line() { # expect_line <case> <line the script prints>
  grep -qxF "$2" "$work/out" || flunk "$1" "no line '$2'"
}

DEPLOY="deploy --env poc --config wrangler.toml"
run "--poc: the rules built, then one call from the service's folder" 0 "build|$DEPLOY" --poc
expect_line "--poc" "deploy-arena: done"
run "no option reaches nothing" 2 ""
run "--production: the rules built, then one call without an env" 0 "build|deploy --config wrangler.toml" --production
expect_line "--production" "deploy-arena: publishing the production service neon-arcade-arena"
run "--prod reaches nothing" 2 "" --prod
expect_line "--prod" "unknown option --prod"
run "both options reach nothing" 2 "" --poc --production
edit='s/^service = "neon-arcade-api"$/service = "neon-arcade-api-poc"/' run "production's service that calls the PoC's platform: nothing is built or deployed" 1 "" --production
expect_line "production calling the PoC" "deploy-arena: services/arena/wrangler.toml's production service calls 'neon-arcade-api-poc', not the platform 'neon-arcade-api' of server/wrangler.toml alone. Nothing was deployed."
edit='0,/^name = "neon-arcade-arena"$/s//name = "neon-arcade-arena-poc"/' run "production's service named as the PoC's twin: nothing is built or deployed" 1 "" --production
expect_line "production named as the twin" "deploy-arena: services/arena/wrangler.toml's production service is named 'neon-arcade-arena-poc', which is not a name of its own. Nothing was deployed."
run "an option after --poc reaches nothing" 2 "" --poc x
expect_line "an option after --poc" "unknown option x"
build=fail run "a failed rules build: no wrangler call" 1 "build" --poc
deploy=fail run "a failed deploy fails the script" 1 "build|$DEPLOY" --poc
expect_line "a failed deploy" "deploy failed (fake)"
grep -qxF "deploy-arena: done" "$work/out" && flunk "a failed deploy" "it says done"
edit='s/^service = "neon-arcade-api-poc"$/service = "neon-arcade-api"/' run "a PoC twin that calls production's platform: nothing is built or deployed" 1 "" --poc
expect_line "a PoC twin that calls production" "deploy-arena: services/arena/wrangler.toml's PoC twin calls 'neon-arcade-api', not the PoC platform 'neon-arcade-api-poc' of server/wrangler.toml alone. Nothing was deployed."
edit='/^\[\[env.poc.services\]\]$/,$d' run "a PoC twin with no platform: nothing is built or deployed" 1 "" --poc
edit='/^\[\[env.poc.services\]\]$/,$d' platform='/^name = "neon-arcade-api-poc"$/d' run "neither names a PoC platform: nothing is built or deployed" 1 "" --poc
edit='$a\
[[env.poc.services]]\
binding = "OTHER"\
service = "neon-arcade-api"' run "a PoC twin with a second binding, to production's platform: nothing is built or deployed" 1 "" --poc
expect_line "a second binding" "deploy-arena: services/arena/wrangler.toml's PoC twin calls 'neon-arcade-api neon-arcade-api-poc', not the PoC platform 'neon-arcade-api-poc' of server/wrangler.toml alone. Nothing was deployed."
edit='s/^name = "neon-arcade-arena-poc"$/name = "neon-arcade-arena"/' run "a PoC twin named as production's arena: nothing is built or deployed" 1 "" --poc
expect_line "a twin named as production's" "deploy-arena: services/arena/wrangler.toml's PoC twin is named 'neon-arcade-arena', which is not a name of its own. Nothing was deployed."
wrangler="" run "no pinned wrangler: no install, nothing is built or deployed" 1 "" --poc
expect_line "no pinned wrangler" "deploy-arena: the pinned wrangler is missing; run: npm ci --prefix server. Nothing was deployed."

if [[ $failures -gt 0 ]]; then
  echo "test-deploy-arena: $failures check(s) failed"
  exit 1
fi
echo "test-deploy-arena: $cases cases passed (fake wrangler and rules build, nothing deployed)"
