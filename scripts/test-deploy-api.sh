#!/usr/bin/env bash
# Tests scripts/deploy-api.sh and scripts/deploy-api-poc.sh against a fake
# wrangler: no network, no Cloudflare account, nothing is deployed.
set -euo pipefail

unset CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID D1_DATABASE_ID D1_DATABASE_ID_POC

repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/site/scripts" "$work/site/server"
cp "$repo/scripts/deploy-api.sh" "$repo/scripts/deploy-api-poc.sh" "$work/site/scripts/"
printf '#!/usr/bin/env bash\n' >"$work/site/scripts/build-rules-wasm.sh"
chmod +x "$work/site/scripts/build-rules-wasm.sh"

cat >"$work/wrangler" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_CALLS"
cp "${@: -1}" "$FAKE_SEEN" || { echo "fake wrangler: the last argument is not a config file: $*" >&2; exit 65; }
case "$1" in
  d1) [[ "$FAKE_MIGRATE" == ok ]] || { echo "migration failed" >&2; exit 1; } ;;
  deploy)
    [[ -p /dev/stdout ]] && { echo "fake wrangler: deploy's output is captured, so wrangler would not ask before it overwrites" >&2; exit 66; }
    [[ "$FAKE_DEPLOY" != fail ]] || { echo "deploy failed (fake)"; exit 1; }
    [[ "$FAKE_DEPLOY" == quiet || -z "${WRANGLER_LOG_PATH:-}" ]] || printf "Total Upload: 300.00 KiB / gzip: 100.00 KiB\nWorker Startup Time: 12 ms\n" >>"$WRANGLER_LOG_PATH"
    echo "Deployed" ;;
  *) echo "fake wrangler: unexpected command: $*" >&2; exit 64 ;;
esac
FAKE
chmod +x "$work/wrangler"

ID=11111111-2222-3333-4444-555555555555
failures=0
cases=0
flunk() { # flunk <case> <what went wrong>
  echo "FAIL $1: $2"
  sed 's/^/    /' "$work/out"
  failures=$((failures + 1))
}
run() { # run <name> <the variable's value, "" for unset> <migrate> <expected exit> <expected calls, joined by |> [deploy: ok, fail or quiet]
  cases=$((cases + 1))
  : >"$work/calls"
  rm -f "$work/seen"
  sed "${edit:-}" "$repo/server/wrangler.toml" >"$work/toml"
  cp "$work/toml" "$work/site/server/wrangler.toml"
  set +e
  env ${2:+"$var=$2"} FAKE_CALLS="$work/calls" FAKE_SEEN="$work/seen" FAKE_MIGRATE="$3" FAKE_DEPLOY="${6:-ok}" WRANGLER="$work/wrangler" bash "$work/site/scripts/$script" >"$work/out" 2>&1
  status=$?
  set -e
  calls="$(paste -sd'|' "$work/calls")"
  [[ "$status" -eq "$4" && "$calls" == "$5" ]] || flunk "$1" "exit $status (expected $4), calls '$calls' (expected '$5')"
  [[ ! -e "$work/site/server/wrangler.deploy.toml" ]] || flunk "$1" "the generated config was left behind"
  cmp -s "$work/toml" "$work/site/server/wrangler.toml" || flunk "$1" "the tracked config was changed"
  [[ -z "$2" ]] || ! grep -qF -- "$2" "$work/out" || flunk "$1" "the output holds the variable's value"
  [[ -z "$calls" ]] || sed "s/$2/$placeholder/" "$work/seen" | cmp -s - "$work/toml" || flunk "$1" "wrangler's config is not wrangler.toml with the id in the placeholder's place"
}

expect_line() { # expect_line <case> <line the script prints>
  grep -qxF "$2" "$work/out" || flunk "$1" "no line '$2'"
}

script=deploy-api.sh var=D1_DATABASE_ID placeholder=00000000-0000-0000-0000-000000000000
WITH_CONFIG="d1 migrations apply DB --remote --config wrangler.deploy.toml|deploy --config wrangler.deploy.toml"
run "no D1_DATABASE_ID: nothing reaches wrangler" "" ok 1 ""
expect_line "no D1_DATABASE_ID says what to set" "deploy-api: D1_DATABASE_ID is missing or is not a D1 database id."
run "the placeholder as the id" "$placeholder" ok 1 ""
run "a value that is not a database id" "$ID\"
name = \"other" ok 1 ""
run "the id from the variable: migrations, then the Worker, on the terminal so wrangler can still ask" "$ID" ok 0 "$WITH_CONFIG"
expect_line "the upload size and startup time" "deploy-api: Total Upload: 300.00 KiB / gzip: 100.00 KiB;Worker Startup Time: 12 ms"
run "a failed migration stops the deploy" "$ID" fail 1 "d1 migrations apply DB --remote --config wrangler.deploy.toml"
run "a failed Worker deploy fails the script" "$ID" ok 1 "$WITH_CONFIG" fail
expect_line "a failed Worker deploy shows wrangler's output" "deploy failed (fake)"
run "a log without the lines" "$ID" ok 0 "$WITH_CONFIG" quiet
expect_line "a log without the lines says so" "deploy-api: no upload size or startup time in the wrangler log"
edit="s/$placeholder/22222222-2222-3333-4444-555555555555/" run "a tracked config with an id where the placeholder belongs" "$ID" ok 1 ""

script=deploy-api-poc.sh var=D1_DATABASE_ID_POC placeholder=00000000-0000-0000-0000-000000000001
run "the PoC, no D1_DATABASE_ID_POC: nothing reaches wrangler" "" ok 1 ""
expect_line "no D1_DATABASE_ID_POC says what to set" "deploy-api-poc: D1_DATABASE_ID_POC is missing or is not a D1 database id."
var=D1_DATABASE_ID run "the PoC does not take production's variable" "$ID" ok 1 ""
run "the PoC: its own id, every call with --env poc" "$ID" ok 0 "d1 migrations apply DB --remote --env poc --config wrangler.deploy.toml|deploy --env poc --config wrangler.deploy.toml"

if [[ $failures -gt 0 ]]; then
  echo "test-deploy-api: $failures check(s) failed"
  exit 1
fi
echo "test-deploy-api: $cases cases passed (fake wrangler, nothing deployed)"
