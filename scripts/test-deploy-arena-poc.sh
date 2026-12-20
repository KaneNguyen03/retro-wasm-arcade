#!/usr/bin/env bash
# Tests scripts/deploy-arena-poc.sh against a fake wrangler: no network, no
# Cloudflare account, nothing is deployed.
set -euo pipefail

unset CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID D1_DATABASE_ID D1_DATABASE_ID_POC ARENA_POC_KEY WRANGLER_LOG_PATH

repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/site/scripts" "$work/site/server" "$work/site/services/arena-poc"
cp "$repo/scripts/deploy-arena-poc.sh" "$repo/scripts/deploy-api-d1.sh" "$work/site/scripts/"
cp "$repo/server/wrangler.toml" "$work/site/server/"
cp "$repo/services/arena-poc/wrangler.toml" "$repo/services/arena-poc/platform-bindings.toml" "$work/site/services/arena-poc/"
printf '#!/usr/bin/env bash\n' >"$work/site/scripts/build-rules-wasm.sh"
chmod +x "$work/site/scripts/build-rules-wasm.sh"

cat >"$work/wrangler" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_CALLS"
config="${@: -1}"
[[ "$config" == wrangler.deploy.*.toml ]] && cp "$config" "$FAKE_SEEN"
case "$1 $2" in
  "d1 list") printf '[{"uuid": "%s", "name": "neon-arcade-poc"}]\n' "$FAKE_ID" ;;
  "d1 migrations") ;;
  "deploy "*) echo "Deployed" ;;
  *) echo "fake wrangler: unexpected command: $*" >&2; exit 64 ;;
esac
FAKE
chmod +x "$work/wrangler"

ID=11111111-2222-3333-4444-555555555555
KEY=0123456789abcdef0123456789abcdef
failures=0
flunk() {
  echo "FAIL $1"
  sed 's/^/    /' "$work/out"
  failures=$((failures + 1))
}
run() { # run <key> <id>: sets status and calls
  : >"$work/calls"
  rm -f "$work/seen"
  set +e
  env ${1:+"ARENA_POC_KEY=$1"} ${2:+"D1_DATABASE_ID_POC=$2"} FAKE_CALLS="$work/calls" FAKE_SEEN="$work/seen" FAKE_ID="$ID" WRANGLER="$work/wrangler" bash "$work/site/scripts/deploy-arena-poc.sh" >"$work/out" 2>&1
  status=$?
  set -e
  calls="$(sed -E 's/ wrangler\.deploy\.[A-Za-z0-9]+\.toml$/ CONFIG/' "$work/calls" | paste -sd'|' -)"
}

run "" "$ID"
[[ "$status" -eq 1 && -z "$calls" ]] || flunk "no key: nothing reaches wrangler"
run "short" "$ID"
[[ "$status" -eq 1 && -z "$calls" ]] || flunk "a short key: nothing reaches wrangler"
run "$KEY" ""
[[ "$status" -eq 1 && -z "$calls" ]] || flunk "no database id: nothing reaches wrangler"

run "$KEY" "$ID"
want="d1 list --json --env poc --config CONFIG|deploy --config ../services/arena-poc/wrangler.toml|d1 migrations apply DB --remote --env poc --config CONFIG|deploy ../services/arena-poc/platform.ts --env poc --var ARENA_POC:on --var ARENA_POC_KEY:$KEY --config CONFIG"
[[ "$status" -eq 0 && "$calls" == "$want" ]] || flunk "the Arena PoC Worker first, then the PoC platform, every platform call with --env poc: exit $status, calls '$calls'"
! grep -v -- '--env poc' "$work/calls" | grep -q 'wrangler\.deploy\.' || flunk "a call with the platform's config and no --env poc"
sed "s/^database_id = \"00000000-0000-0000-0000-000000000001\"\$/database_id = \"$ID\"/" "$repo/server/wrangler.toml" | cat - "$repo/services/arena-poc/platform-bindings.toml" | cmp -s - "$work/seen" || flunk "the platform's config is not wrangler.toml with the PoC id and the two bindings added"
cmp -s "$repo/server/wrangler.toml" "$work/site/server/wrangler.toml" || flunk "the tracked config was changed"
[[ "$(ls "$work/site/server")" == wrangler.toml ]] || flunk "left behind in server/"
! grep -qF -e "$KEY" -e "$ID" "$work/out" || flunk "the output holds the key or the id"

if [[ $failures -gt 0 ]]; then
  echo "test-deploy-arena-poc: $failures check(s) failed"
  exit 1
fi
echo "test-deploy-arena-poc: ok"
