#!/usr/bin/env bash
# Tests scripts/deploy.sh against a fake wrangler: no network, no Cloudflare
# account, nothing is deployed. Run from anywhere: scripts/test-deploy.sh
#
# The fake records every call and answers according to FAKE_LIST, FAKE_CREATE
# and FAKE_DEPLOY, so each case can check which wrangler commands deploy.sh
# chose to run.
set -euo pipefail

# Real credentials in the caller's environment must not reach the script.
unset CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# A throwaway copy of the tree deploy.sh needs, with a built site in it.
mkdir -p "$work/site/scripts" "$work/site/cloudflare" "$work/site/dist"
cp "$repo/scripts/deploy.sh" "$work/site/scripts/deploy.sh"
cp "$repo/cloudflare/_headers" "$work/site/cloudflare/_headers"
echo '<!doctype html>' >"$work/site/dist/index.html"

cat >"$work/wrangler" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_CALLS"
case "$1 $2 ${3:-}" in
  "pages project list")
    case "$FAKE_LIST" in
      has) printf 'Project Name | Domains\nother-site | x.pages.dev\nneon-arcade | neon-arcade-f2w.pages.dev\n' ;;
      lookalike) printf 'Project Name | Domains\nneon-arcade-2 | y.pages.dev\nmy-neon-arcade | z.pages.dev\n' ;;
      missing) printf 'Project Name | Domains\nother-site | x.pages.dev\n' ;;
      fail) echo "fetch failed" >&2; exit 1 ;;
    esac ;;
  "pages project create")
    case "$FAKE_CREATE" in
      ok) echo "Successfully created the project" ;;
      exists) echo "A project with this name already exists [code: 8000002]" >&2; exit 1 ;;
      fail) echo "Authentication error [code: 10000]" >&2; exit 1 ;;
    esac ;;
  "pages deploy dist")
    [[ "$FAKE_DEPLOY" == ok ]] || { echo "upload failed" >&2; exit 1; }
    echo "Deployment complete" ;;
  *) echo "fake wrangler: unexpected command: $*" >&2; exit 64 ;;
esac
FAKE
chmod +x "$work/wrangler"

failures=0
# run <name> <list> <create> <deploy> <expected exit> ; then check_calls
run() {
  name="$1"
  : >"$work/calls"
  set +e
  FAKE_CALLS="$work/calls" FAKE_LIST="$2" FAKE_CREATE="$3" FAKE_DEPLOY="$4" \
    WRANGLER="$work/wrangler" RETRY_DELAY=0 CLOUDFLARE_API_TOKEN=test-token CLOUDFLARE_ACCOUNT_ID=test-account \
    CF_PAGES_PROJECT=neon-arcade CF_PAGES_BRANCH=main \
    bash "$work/site/scripts/deploy.sh" --skip-build >"$work/out" 2>&1
  status=$?
  set -e
  if [[ "$status" -ne "$5" ]]; then
    echo "FAIL $name: exit $status, expected $5"; sed 's/^/    /' "$work/out"; failures=$((failures + 1))
  fi
}
# count <pattern>: how many recorded wrangler calls start with the pattern
count() { grep -c "^$1" "$work/calls" || true; }
expect() { # expect <description> <actual> <wanted>
  if [[ "$2" != "$3" ]]; then
    echo "FAIL $name: $1 is $2, expected $3"; sed 's/^/    /' "$work/calls"; failures=$((failures + 1))
  fi
}

run "project already there" has ok ok 0
expect "create calls" "$(count 'pages project create')" 0
expect "deploy calls" "$(count 'pages deploy dist --project-name neon-arcade --branch main')" 1

run "project missing" missing ok ok 0
expect "create calls" "$(count 'pages project create neon-arcade --production-branch main --force')" 1
expect "deploy calls" "$(count 'pages deploy')" 1

run "only look-alike names listed" lookalike ok ok 0
expect "create calls" "$(count 'pages project create')" 1

# The defect: a failed list used to be read as "no such project".
run "list fails" fail ok ok 0
expect "list attempts" "$(count 'pages project list')" 3
expect "create calls" "$(count 'pages project create')" 0
expect "deploy calls" "$(count 'pages deploy')" 1
grep -q "could not list Pages projects" "$work/out" || { echo "FAIL $name: no warning printed"; failures=$((failures + 1)); }

run "create loses a race" missing exists ok 0
expect "deploy calls" "$(count 'pages deploy')" 1

run "create fails outright" missing fail ok 1
expect "deploy calls" "$(count 'pages deploy')" 0

run "deploy keeps failing" has ok fail 1
expect "deploy attempts" "$(count 'pages deploy')" 3

# A token without an account ID stops before wrangler is run at all.
name="token without account id"
: >"$work/calls"
set +e
FAKE_CALLS="$work/calls" WRANGLER="$work/wrangler" CLOUDFLARE_API_TOKEN=test-token CLOUDFLARE_ACCOUNT_ID= \
  bash "$work/site/scripts/deploy.sh" --skip-build >"$work/out" 2>&1
status=$?
set -e
expect "exit status" "$status" 1
expect "wrangler calls" "$(wc -l <"$work/calls" | tr -d ' ')" 0

# The published tree gets the headers file.
[[ -f "$work/site/dist/_headers" ]] || { echo "FAIL: dist/_headers was not copied"; failures=$((failures + 1)); }

if [[ "$failures" -gt 0 ]]; then
  echo "test-deploy.sh: $failures check(s) failed"
  exit 1
fi
echo "test-deploy.sh: all checks passed"
