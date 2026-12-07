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
  "deploy ") printf "Total Upload: 300.00 KiB / gzip: 100.00 KiB\nWorker Startup Time: 12 ms\nDeployed\n" ;;
  *) echo "fake wrangler: unexpected command: $*" >&2; exit 64 ;;
esac
FAKE
chmod +x "$work/wrangler"

failures=0
run() { # run <name> <database id> <migrate> <expected exit> <expected calls, joined by |>
  : >"$work/calls"
  sed "s/database_id = .*/database_id = \"$2\"/" "$repo/server/wrangler.toml" >"$work/site/server/wrangler.toml"
  set +e
  FAKE_CALLS="$work/calls" FAKE_MIGRATE="$3" WRANGLER="$work/wrangler" bash "$work/site/scripts/deploy-api.sh" >"$work/out" 2>&1
  status=$?
  set -e
  calls="$(paste -sd'|' "$work/calls")"
  if [[ "$status" -ne "$4" || "$calls" != "$5" ]]; then
    echo "FAIL $1: exit $status (expected $4), calls '$calls' (expected '$5')"
    sed 's/^/    /' "$work/out"
    failures=$((failures + 1))
  fi
}

run "placeholder database id" "00000000-0000-0000-0000-000000000000" ok 1 ""
run "real id: migrations, then the Worker" "3f1c2d4e-1111-2222-3333-444455556666" ok 0 "d1 migrations apply DB --remote|deploy"
if ! grep -qx "deploy-api: Total Upload: 300.00 KiB / gzip: 100.00 KiB;Worker Startup Time: 12 ms" "$work/out"; then
  echo "FAIL the Worker's upload size and startup time are not reported"
  sed 's/^/    /' "$work/out"
  failures=$((failures + 1))
fi
run "a failed migration stops the deploy" "3f1c2d4e-1111-2222-3333-444455556666" fail 1 "d1 migrations apply DB --remote"

if [[ $failures -gt 0 ]]; then
  echo "test-deploy-api: $failures case(s) failed"
  exit 1
fi
echo "test-deploy-api: 4 cases passed (fake wrangler, nothing deployed)"
