#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/.."
CHECK="$PWD/scripts/pages-check.sh"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/pages-check-test.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
failures=0
cases=0

put() {
  mkdir -p "$TMP/$(dirname "$1")"
  printf '%s\n' "${2:-export const a = 1;}" >"$TMP/$1"
}

expect() {
  local want="$1" what="$2" text="$3" budget="$4" out status=pass
  cases=$((cases + 1))
  out="$(cd "$TMP" && PAGE_GZIP_BUDGET_BYTES="$budget" "$CHECK" sizes 2>&1)" || status=fail
  if [[ "$status" != "$want" || "$out" != *"$text"* ]]; then
    echo "  x pages-check self-test: $what: expected $want naming \"$text\", got $status:"
    printf '%s\n' "$out" | sed 's/^/      /'
    failures=$((failures + 1))
  fi
}

put pages/board/client/play.js
put pages/choi/build.mjs
put pages/choi/client/games.js
put pages/choi/client/games/demo/main.js
put pages/choi/client/games/demo/parts/deep/wall.js
put pages/choi/test/demo.rules.test.js
put pages/choi/node_modules/three/build/three.js
put pages/choi/client/games/demo/node_modules/dep/index.js
put pages/choi/page.template.html
put pages/shared/client/town/bay.js
cases=$((cases + 1))
got="$(cd "$TMP" && "$CHECK" files | tr '\n' ' ')"
want="pages/board/client/play.js pages/choi/build.mjs pages/choi/client/games.js pages/choi/client/games/demo/main.js pages/choi/client/games/demo/parts/deep/wall.js pages/choi/test/demo.rules.test.js pages/shared/client/town/bay.js "
if [[ "$got" != "$want" ]]; then
  echo "  x pages-check self-test: files lists every page script at any depth and nothing in node_modules: got $got"
  failures=$((failures + 1))
fi

put dist/board/index.html page
put dist/choi/index.html page
put dist/choi/404.html page
put dist/choi/demo/index.html page
expect pass "every page is built and under the ceiling" "page size: dist/choi/demo/index.html" 1000
for page in demo/index.html 404.html; do
  head -c 4000 /dev/urandom | od -An -tx1 >"$TMP/dist/choi/$page"
  expect fail "dist/choi/$page over the ceiling" "dist/choi/$page is over its ceiling" 1000
  put "dist/choi/$page" page
done
rm "$TMP/dist/choi/demo/index.html"
expect fail "a small game with no page" "dist/choi/demo/index.html is missing or empty" 1000
put dist/choi/demo/index.html page
rm "$TMP/dist/board/index.html"
expect fail "a page with no index.html" "dist/board/index.html is missing or empty" 1000

if [[ $failures -eq 0 ]]; then
  echo "pages-check self-test: $cases cases passed"
fi
exit $((failures > 0))
