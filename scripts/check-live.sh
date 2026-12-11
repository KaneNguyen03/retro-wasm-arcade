#!/usr/bin/env bash
# Check that a deployed arcade answers: the page loads, names the wasm, the
# wasm comes back as application/wasm and really is a wasm module, and both
# card strings files (i18n/cards.*.json) are served.
# Read-only: a few GET requests.
#
#   scripts/check-live.sh                     both production URLs
#   scripts/check-live.sh <url>...            other deployments, e.g. a preview
#   scripts/check-live.sh --match-dist        also require the served files to
#                                             be the ones in dist/ (after a deploy)
#
# LIVE_RETRIES (default 6) and LIVE_RETRY_DELAY (default 10 s) give a fresh
# deploy time to reach the edge.
set -uo pipefail

WASM=retro-wasm-arcade.wasm
MATCH_DIST=0
URLS=()
for arg in "$@"; do
  case "$arg" in
    --match-dist) MATCH_DIST=1 ;;
    http://* | https://*) URLS+=("${arg%/}/") ;;
    *) echo "usage: scripts/check-live.sh [--match-dist] [url ...]" >&2; exit 2 ;;
  esac
done
if [[ ${#URLS[@]} -eq 0 ]]; then
  URLS=("https://arcade.tropicalphim.com/" "https://neon-arcade-f2w.pages.dev/")
fi

cd "$(dirname "$0")/.."
if [[ $MATCH_DIST -eq 1 && ! -f "dist/$WASM" ]]; then
  echo "error: --match-dist needs dist/$WASM; build first." >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Prints the reasons one URL is not healthy; prints nothing when it is.
check_url() {
  local url="$1" status type
  status="$(curl -sS --max-time 30 -o "$tmp/index.html" -w '%{http_code}' "$url" 2>"$tmp/err")" || { echo "page: $(cat "$tmp/err")"; return; }
  [[ "$status" == 200 ]] || { echo "page: HTTP $status"; return; }
  grep -q "$WASM" "$tmp/index.html" || echo "page does not load $WASM"

  # The cache-buster keeps an old edge copy from answering for a new deploy.
  status="$(curl -sS --max-time 60 -o "$tmp/live.wasm" -D "$tmp/headers" -w '%{http_code}' "$url$WASM?check=$(date +%s)" 2>"$tmp/err")" || { echo "wasm: $(cat "$tmp/err")"; return; }
  [[ "$status" == 200 ]] || { echo "wasm: HTTP $status"; return; }
  type="$(tr -d '\r' <"$tmp/headers" | awk 'tolower($1) == "content-type:" { print tolower($2) }' | tail -n 1)"
  [[ "${type%%;*}" == application/wasm ]] || echo "wasm: Content-Type is '${type:-missing}', not application/wasm"
  # A wasm module starts with the bytes 00 61 73 6d ("\0asm").
  [[ "$(head -c 4 "$tmp/live.wasm" | od -An -tx1 | tr -d ' \n')" == 0061736d ]] || echo "wasm: the body is not a wasm module"
  if [[ $MATCH_DIST -eq 1 ]]; then
    cmp -s "$tmp/live.wasm" "dist/$WASM" || echo "wasm: differs from dist/$WASM, so this build is not what is being served"
  fi
  local strings
  for strings in i18n/cards.en.json i18n/cards.vi.json; do
    status="$(curl -sS --max-time 30 -o "$tmp/strings.json" -w '%{http_code}' "$url$strings?check=$(date +%s)" 2>"$tmp/err")" || { echo "$strings: $(cat "$tmp/err")"; continue; }
    [[ "$status" == 200 ]] || { echo "$strings: HTTP $status"; continue; }
    # Pages answers a missing path with index.html and 200: https://developers.cloudflare.com/pages/configuration/serving-pages/#single-page-application-spa-rendering
    [[ "$(head -c 1 "$tmp/strings.json")" == "{" ]] || echo "$strings: the body is not a strings file"
    if [[ $MATCH_DIST -eq 1 ]]; then
      cmp -s "$tmp/strings.json" "dist/$strings" || echo "$strings: differs from dist/$strings"
    fi
  done
}

failed=0
for url in "${URLS[@]}"; do
  problems=""
  for attempt in $(seq 1 "${LIVE_RETRIES:-6}"); do
    problems="$(check_url "$url")"
    [[ -z "$problems" ]] && break
    [[ "$attempt" -lt "${LIVE_RETRIES:-6}" ]] && sleep "${LIVE_RETRY_DELAY:-10}"
  done
  if [[ -z "$problems" ]]; then
    echo "PASS  $url  serves $WASM as application/wasm ($(wc -c <"$tmp/live.wasm" | tr -d ' ') bytes) and both card strings files"
  else
    echo "FAIL  $url"
    echo "$problems" | sed 's/^/      x /'
    failed=1
  fi
done
exit $failed
