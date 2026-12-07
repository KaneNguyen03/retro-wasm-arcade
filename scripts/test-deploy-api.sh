#!/usr/bin/env bash
# Tests scripts/deploy-api.sh against a fake wrangler: no network, no
# Cloudflare account, nothing is deployed.
set -euo pipefail

unset CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/site/scripts" "$work/site/server"
cp "$repo/scripts/deploy-api.sh" "$work/site/scripts/"

cat >"$work/wrangler" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_CALLS"
case "$1 $2" in
  "d1 migrations") [[ "$FAKE_MIGRATE" == ok ]] || { echo "migration failed" >&2; exit 1; } ;;
  "deploy ")
    [[ -p /dev/stdout ]] && { echo "fake wrangler: deploy's output is captured, so wrangler would not ask before it overwrites" >&2; exit 66; }
    [[ "$FAKE_DEPLOY" != fail ]] || { echo "deploy failed (fake)"; exit 1; }
    [[ "$FAKE_DEPLOY" == quiet ]] || printf "Total Upload: 300.00 KiB / gzip: 100.00 KiB\nWorker Startup Time: 12 ms\n" >>"$WRANGLER_LOG_PATH"
    echo "Deployed" ;;
  *) echo "fake wrangler: unexpected command: $*" >&2; exit 64 ;;
esac
FAKE
chmod +x "$work/wrangler"

failures=0
run() { # run <name> <database id> <migrate> <expected exit> <expected calls, joined by |> [deploy: ok, fail or quiet]
  : >"$work/calls"
  sed "s/database_id = .*/database_id = \"$2\"/" "$repo/server/wrangler.toml" >"$work/site/server/wrangler.toml"
  set +e
  FAKE_CALLS="$work/calls" FAKE_MIGRATE="$3" FAKE_DEPLOY="${6:-ok}" WRANGLER="$work/wrangler" bash "$work/site/scripts/deploy-api.sh" >"$work/out" 2>&1
  status=$?
  set -e
  calls="$(paste -sd'|' "$work/calls")"
  if [[ "$status" -ne "$4" || "$calls" != "$5" ]]; then
    echo "FAIL $1: exit $status (expected $4), calls '$calls' (expected '$5')"
    sed 's/^/    /' "$work/out"
    failures=$((failures + 1))
  fi
}

expect_line() { # expect_line <case> <line the script prints>
  grep -qxF "$2" "$work/out" && return
  echo "FAIL $1: no line '$2'"
  sed 's/^/    /' "$work/out"
  failures=$((failures + 1))
}

run "placeholder database id" "00000000-0000-0000-0000-000000000000" ok 1 ""
run "real id: migrations, then the Worker, on the terminal so wrangler can still ask" "3f1c2d4e-1111-2222-3333-444455556666" ok 0 "d1 migrations apply DB --remote|deploy"
expect_line "the upload size and startup time" "deploy-api: Total Upload: 300.00 KiB / gzip: 100.00 KiB;Worker Startup Time: 12 ms"
run "a failed migration stops the deploy" "3f1c2d4e-1111-2222-3333-444455556666" fail 1 "d1 migrations apply DB --remote"
run "a failed Worker deploy fails the script" "3f1c2d4e-1111-2222-3333-444455556666" ok 1 "d1 migrations apply DB --remote|deploy" fail
expect_line "a failed Worker deploy shows wrangler's output" "deploy failed (fake)"
run "a log without the lines" "3f1c2d4e-1111-2222-3333-444455556666" ok 0 "d1 migrations apply DB --remote|deploy" quiet
expect_line "a log without the lines says so" "deploy-api: no upload size or startup time in the wrangler log"

if [[ $failures -gt 0 ]]; then
  echo "test-deploy-api: $failures case(s) failed"
  exit 1
fi
echo "test-deploy-api: 8 cases passed (fake wrangler, nothing deployed)"
