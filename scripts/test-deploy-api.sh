#!/usr/bin/env bash
# Tests scripts/deploy-api.sh and scripts/deploy-api-poc.sh against a fake
# wrangler: no network, no Cloudflare account, nothing is deployed.
set -euo pipefail

unset CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID D1_DATABASE_ID D1_DATABASE_ID_POC WRANGLER_LOG_PATH

repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/site/scripts" "$work/site/server"
cp "$repo/scripts/deploy-api.sh" "$repo/scripts/deploy-api-poc.sh" "$repo/scripts/deploy-api-d1.sh" "$work/site/scripts/"
printf '#!/usr/bin/env bash\n' >"$work/site/scripts/build-rules-wasm.sh"
chmod +x "$work/site/scripts/build-rules-wasm.sh"

cat >"$work/wrangler" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_CALLS"
config="${@: -1}"
cp "$config" "$FAKE_SEEN" || { echo "fake wrangler: the last argument is not a config file: $*" >&2; exit 65; }
echo "$(ls -l "$config" | cut -c1-10) ${WRANGLER_LOG_PATH:-}" >>"$FAKE_FACTS"
case "$1 $2" in
  "d1 list")
    cat "$FAKE_DATABASES"
    [[ "$FAKE_LIST" != fail ]] || { echo "fake wrangler: the account of $FAKE_PRIVATE said no" >&2; exit 1; } ;;
  "d1 migrations") [[ "$FAKE_MIGRATE" == ok ]] || { echo "migration failed" >&2; exit 1; } ;;
  "deploy "*)
    [[ -p /dev/stdout ]] && { echo "fake wrangler: deploy's output is captured, so wrangler would not ask before it overwrites" >&2; exit 66; }
    [[ "$FAKE_DEPLOY" != fail ]] || { echo "deploy failed (fake)"; exit 1; }
    [[ "$FAKE_DEPLOY" == quiet ]] || printf "Total Upload: 300.00 KiB / gzip: 100.00 KiB\nWorker Startup Time: 12 ms\n" >>"$WRANGLER_LOG_PATH"
    echo "Deployed" ;;
  *) echo "fake wrangler: unexpected command: $*" >&2; exit 64 ;;
esac
FAKE
chmod +x "$work/wrangler"

ID=11111111-2222-3333-4444-555555555555
OTHER=99999999-8888-7777-6666-555555555555
PRIVATE=another-project
failures=0
cases=0
flunk() {
  echo "FAIL $1: $2"
  sed 's/^/    /' "$work/out"
  failures=$((failures + 1))
}
databases() {
  printf '[\n'
  [[ -z "$1" ]] || printf '  {\n    "uuid": "%s",\n    "name": "%s",\n    "version": "production"\n  },\n' "$ID" "$1"
  printf '  {\n    "uuid": "%s",\n    "name": "%s",\n    "version": "production"\n  }\n]\n' "$OTHER" "$PRIVATE"
}
run() { # run <name> <the variable's value, "" for unset> <expected exit> <expected calls, joined by |, the generated config as CONFIG>; set before it: other, edit, named, list, migrate, deploy
  cases=$((cases + 1))
  : >"$work/calls"
  : >"$work/facts"
  rm -f "$work/seen"
  sed "${edit:-}" "$repo/server/wrangler.toml" >"$work/toml"
  cp "$work/toml" "$work/site/server/wrangler.toml"
  databases "${named-$database}" >"$work/databases"
  set +e
  env ${2:+"$var=$2"} ${other:+"$other_var=$other"} FAKE_CALLS="$work/calls" FAKE_FACTS="$work/facts" FAKE_SEEN="$work/seen" FAKE_DATABASES="$work/databases" FAKE_PRIVATE="$PRIVATE" \
    FAKE_LIST="${list:-ok}" FAKE_MIGRATE="${migrate:-ok}" FAKE_DEPLOY="${deploy:-ok}" WRANGLER="$work/wrangler" bash "$work/site/scripts/$script" >"$work/out" 2>&1
  status=$?
  set -e
  calls="$(sed -E 's/ wrangler\.deploy\.[A-Za-z0-9]+\.toml$/ CONFIG/' "$work/calls" | paste -sd'|' -)"
  [[ "$status" -eq "$3" && "$calls" == "$4" ]] || flunk "$1" "exit $status (expected $3), calls '$calls' (expected '$4')"
  [[ "$(ls "$work/site/server")" == wrangler.toml ]] || flunk "$1" "left behind in server/: $(ls "$work/site/server" | grep -vx wrangler.toml | paste -sd' ' -)"
  cmp -s "$work/toml" "$work/site/server/wrangler.toml" || flunk "$1" "the tracked config was changed"
  for kept in "$2" "${other:-}" "$OTHER" "$PRIVATE"; do
    [[ -z "$kept" ]] || ! grep -qF -- "$kept" "$work/out" || flunk "$1" "the output holds '$kept'"
  done
  [[ -n "$calls" ]] || return 0
  sed "s/^database_id = \"$2\"\$/database_id = \"$placeholder\"/" "$work/seen" | cmp -s - "$work/toml" || flunk "$1" "wrangler's config is not wrangler.toml with the id on the placeholder's line and nowhere else"
  facts="$(sort -u "$work/facts")"
  [[ "$facts" != *$'\n'* && "${facts%% *}" == "-rw-------" ]] || flunk "$1" "the generated config was not readable by its owner only in every call: $facts"
  log="${facts#* }"
  [[ "$log" == /*/wrangler.log && ! -e "$(dirname "$log")" ]] || flunk "$1" "wrangler's log file was not, in every call, in one temporary folder that is gone: $facts"
}

expect_line() { # expect_line <case> <line the script prints>
  grep -qxF "$2" "$work/out" || flunk "$1" "no line '$2'"
}

guards() {
  run "no $var: nothing reaches wrangler" "" 1 ""
  expect_line "no $var says what to set" "$name: $var is missing or is not a D1 database id."
  run "the placeholder as the id" "$placeholder" 1 ""
  run "a value that is not a database id" "$ID\"
name = \"other" 1 ""
  other="$ID" run "the same id in both variables" "$ID" 1 ""
  expect_line "the same id in both variables says so" "$name: $var and $other_var hold the same id. Production and the PoC each have a database of their own. Nothing was deployed."
  edit="s/$placeholder/$OTHER/" run "a tracked config with an id where the placeholder belongs" "$ID" 1 ""
  edit="\$a\\
SPARE = \"$placeholder\"" run "a tracked config with the placeholder on a second line" "$ID" 1 ""
  expect_line "a second placeholder line says so" "$name: server/wrangler.toml must hold the placeholder database id ($placeholder) on exactly one line, a database_id line. Nothing was deployed."
  named="$wrong" run "the other database's id: its name is asked, then nothing more" "$ID" 1 "$LIST"
  expect_line "the other database's id says so" "$name: $var is not the id of the database named $database in this Cloudflare account. Nothing was deployed."
  named="" run "an id that is not in the account" "$ID" 1 "$LIST"
  list=fail run "the account's databases cannot be read" "$ID" 1 "$LIST"
  expect_line "an unread list says so" "$name: could not read the account's D1 databases from Cloudflare. Nothing was deployed."
  expect_line "an unread list's hint writes no log file" "Run \`WRANGLER_WRITE_LOGS=false npx wrangler d1 list\` in server/ to see why. Its output names every database of the account: keep it to yourself, and without that variable wrangler also keeps it in a log file."
  run "the right database's id: its name is asked, then migrations, then the Worker, on the terminal so wrangler can still ask" "$ID" 0 "$ALL"
}

script=deploy-api.sh name=deploy-api var=D1_DATABASE_ID other_var=D1_DATABASE_ID_POC placeholder=00000000-0000-0000-0000-000000000000 database=neon-arcade wrong=neon-arcade-poc
LIST="d1 list --json --config CONFIG"
ALL="$LIST|d1 migrations apply DB --remote --config CONFIG|deploy --config CONFIG"
guards
expect_line "the upload size and startup time" "deploy-api: Total Upload: 300.00 KiB / gzip: 100.00 KiB;Worker Startup Time: 12 ms"
migrate=fail run "a failed migration stops the deploy" "$ID" 1 "$LIST|d1 migrations apply DB --remote --config CONFIG"
deploy=fail run "a failed Worker deploy fails the script" "$ID" 1 "$ALL"
expect_line "a failed Worker deploy shows wrangler's output" "deploy failed (fake)"
deploy=quiet run "a log without the lines" "$ID" 0 "$ALL"
expect_line "a log without the lines says so" "deploy-api: no upload size or startup time in the wrangler log"
edit='$a\
REQUEST_SPLIT = "at-switch-on"' run "a tracked config that sets REQUEST_SPLIT: nothing reaches wrangler" "$ID" 1 ""
expect_line "a config that sets REQUEST_SPLIT says so" "deploy-api: server/wrangler.toml sets REQUEST_SPLIT. The split of the account's requests is chosen in code (REQUEST_SPLIT in server/src/limits/budgets.ts), not by a variable. Nothing was deployed."

script=deploy-api-poc.sh name=deploy-api-poc var=D1_DATABASE_ID_POC other_var=D1_DATABASE_ID placeholder=00000000-0000-0000-0000-000000000001 database=neon-arcade-poc wrong=neon-arcade
LIST="d1 list --json --env poc --config CONFIG"
ALL="$LIST|d1 migrations apply DB --remote --env poc --config CONFIG|deploy --env poc --config CONFIG"
guards
other="$ID" run "the PoC does not take production's variable" "" 1 ""
migrate=fail run "the PoC: a failed migration stops the deploy" "$ID" 1 "$LIST|d1 migrations apply DB --remote --env poc --config CONFIG"
edit='/^ARENA_OUTSIDE_DAY/d' run "the PoC without its line for the arena outside a round: nothing reaches wrangler" "$ID" 1 ""
expect_line "the PoC without ARENA_OUTSIDE_DAY says so" "deploy-api-poc: [env.poc.vars] in server/wrangler.toml needs ARENA_OUTSIDE_DAY, a positive whole number (ARENA_REQUESTS_DAY may be 0): the PoC's tables share the account's quotas"
edit='s/^ARENA_D1_ROWS_DAY = .*/ARENA_D1_ROWS_DAY = "0"/' run "the PoC with no row line for the arena: nothing reaches wrangler" "$ID" 1 ""
expect_line "the PoC without ARENA_D1_ROWS_DAY says so" "deploy-api-poc: [env.poc.vars] in server/wrangler.toml needs ARENA_D1_ROWS_DAY, a positive whole number (ARENA_REQUESTS_DAY may be 0): the PoC's tables share the account's quotas"

if [[ $failures -gt 0 ]]; then
  echo "test-deploy-api: $failures check(s) failed"
  exit 1
fi
echo "test-deploy-api: $cases cases passed (fake wrangler, nothing deployed)"
