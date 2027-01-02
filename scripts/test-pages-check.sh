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
  if [[ "$budget" == syntax ]]; then
    out="$(cd "$TMP" && "$CHECK" syntax 2>&1)" || status=fail
  else
    out="$(cd "$TMP" && PAGE_GZIP_BUDGET_BYTES="$budget" "$CHECK" sizes 2>&1)" || status=fail
  fi
  if [[ "$status" != "$want" || "$out" != *"$text"* ]]; then
    echo "  x pages-check self-test: $what: expected $want naming \"$text\", got $status:"
    printf '%s\n' "$out" | sed 's/^/      /'
    failures=$((failures + 1))
  fi
}

BROKEN='const = ;'
expect fail "a tree with no pages/" "no page script under pages/" syntax
mkdir -p "$TMP/pages/choi"
put pages/choi/page.template.html
expect fail "pages/ with no script in it" "no page script under pages/" syntax
put pages/board/client/play.js
put pages/choi/build.mjs
put pages/choi/client/games.js
put "pages/choi/client/games/demo/main.js"
put "pages/choi/client/games/demo/two words.js"
put pages/choi/test/demo.rules.test.js
put pages/shared/client/town/bay.js
put pages/choi/node_modules/three/build/three.js "$BROKEN"
put pages/choi/client/games/demo/node_modules/dep/index.js "$BROKEN"
expect pass "good scripts, and nothing read in node_modules" "" syntax
put "pages/choi/client/games/demo/[m]ain.js" "$BROKEN"
expect fail "a broken [m]ain.js beside a good main.js" "[m]ain.js" syntax
rm "$TMP/pages/choi/client/games/demo/[m]ain.js"
put pages/choi/client/games/demo/parts/deep/wall.js "$BROKEN"
expect fail "a broken script several folders deep" "parts/deep/wall.js" syntax
put pages/choi/client/games/demo/parts/deep/wall.js
put pages/choi/site.mjs "$BROKEN"
expect fail "a broken .mjs at a page's root" "pages/choi/site.mjs" syntax
rm "$TMP/pages/choi/site.mjs"

put dist/board/index.html page
put dist/choi/index.html page
put dist/choi/404.html page
put dist/choi/demo/index.html page
expect fail "small games with no shared file" "not exactly one shared-<hash>.js" 1000
put dist/choi/shared-ONE.js shared
put dist/choi/shared-TWO.js shared
expect fail "two shared files" "not exactly one shared-<hash>.js" 1000
rm "$TMP/dist/choi/shared-TWO.js"
expect pass "every page is built and under the ceiling" "page size: dist/choi/demo/index.html" 1000
for page in demo/index.html 404.html; do
  head -c 4000 /dev/urandom | od -An -tx1 >"$TMP/dist/choi/$page"
  expect fail "dist/choi/$page over the ceiling" "dist/choi/$page is over its ceiling" 1000
  put "dist/choi/$page" page
done
head -c 30000 /dev/urandom | od -An -tx1 >"$TMP/dist/choi/index.html"
expect fail "the small games' home page over its own ceiling" "over the 15000 of the small games' home page" 100000
put dist/choi/index.html page
random() { head -c "$1" /dev/urandom >"$TMP/$2"; }
random 231000 dist/choi/shared-ONE.js
expect fail "the shared file over its ceiling" "over the 230000 of the small games' shared file" 345000
random 41000 dist/choi/demo/index.html
put dist/choi/shared-ONE.js shared
expect fail "a game's own part over its ceiling" "over the 40000 of a small game's own part" 345000
random 3000 dist/choi/demo/index.html
random 3000 dist/choi/shared-ONE.js
expect fail "a game and the shared file over the ceiling together" "bytes compressed together, over 5000" 5000
expect pass "a game and the shared file under every ceiling" "shared file of the small games: dist/choi/shared-ONE.js" 7000
put dist/choi/demo/index.html page
put dist/choi/shared-ONE.js shared
put pages/choi/covers/demo.webp cover
expect fail "a cover that the build did not copy" "dist/choi/covers/demo.webp is missing" 1000
put dist/choi/covers/demo.webp cover
expect pass "a cover that is built" "covers of the small games: 6 bytes" 1000
for n in $(seq 21); do head -c 39000 /dev/zero >"$TMP/pages/choi/covers/big$n.webp"; put "dist/choi/covers/big$n.webp" cover; done
expect fail "covers over their ceiling together" "over 800000" 1000
rm "$TMP"/pages/choi/covers/big*.webp
picture() {
  mkdir -p "$TMP/dist/choi/previews"
  { printf "\\xff\\xd8\\xff\\xc0\\x00\\x11\\x08$1"; head -c "${2:-10}" /dev/zero; } >"$TMP/dist/choi/previews/demo.jpg"
  mark="$(node -p 'require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex").slice(0, 8)' "$TMP/dist/choi/previews/demo.jpg")"
}
tagged() {
  sed -e "${2:-}" >"$TMP/dist/choi/$1" <<HTML
<head>
<meta name="robots" content="noindex">
<meta property="og:title" content="Demo">
<meta property="og:description" content="A line">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Neon Arcade">
<meta property="og:locale" content="vi_VN">
<meta property="og:image" content="https://arcade.example/choi/previews/demo.jpg?v=$mark">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="A picture">
<meta name="twitter:card" content="summary_large_image">
</head>
HTML
}
SIZE='\x02\x76\x04\xb0'
mkdir -p "$TMP/pages/choi/previews"
picture "$SIZE"
tagged index.html
tagged demo/index.html
expect pass "pages with every tag and their picture" "link previews of the small games: 2 pages" 1000
for key in robots og:title og:description og:type og:site_name og:locale og:image og:image:type og:image:width og:image:height og:image:alt twitter:card; do
  tagged demo/index.html "/\"$key\"/d"
  expect fail "a game's page without $key" "dist/choi/demo/index.html has no ${key/robots/noindex}" 1000
done
tagged demo/index.html 's/"1200"/"600"/'
expect fail "a page with another width" 'og:image:width is "600"' 1000
tagged demo/index.html 's|</head>|<meta property="og:url" content="x"></head>|'
expect fail "a page with og:url" "dist/choi/demo/index.html has og:url" 1000
tagged demo/index.html 's|</head>|<link rel="canonical" href="x"></head>|'
expect fail "a page with canonical" "dist/choi/demo/index.html has canonical" 1000
tagged demo/index.html 's/demo\.jpg/gone.jpg/'
expect fail "a page whose picture is not built" "previews/gone.jpg, which is not in the build" 1000
tagged demo/index.html "s/v=$mark/v=00000000/"
expect fail "a page whose picture has an old address" "with v=00000000, which is not its sha256" 1000
tagged demo/index.html
tagged index.html '/og:title/d'
expect fail "the small games' home page without a tag" "dist/choi/index.html has no og:title" 1000
tagged index.html
tagged 404.html
expect fail "a 404 page with preview tags" "404.html has preview tags" 1000
put dist/choi/404.html '<link rel="canonical" href="x">'
expect fail "a 404 page with canonical" "404.html has canonical" 1000
put dist/choi/404.html page
picture '\x04\xb0\x02\x76'
tagged index.html
tagged demo/index.html
expect fail "a picture of another size" "is 630 by 1200, not 1200 by 630" 1000
picture "$SIZE" 120000
tagged index.html
tagged demo/index.html
expect fail "a picture over its limit" "bytes, over 120000" 1000
rmdir "$TMP/pages/choi/previews"
put dist/choi/index.html page
rm "$TMP/dist/choi/demo/index.html"
expect fail "a small game with no page" "dist/choi/demo/index.html is missing or empty" 1000
put dist/choi/demo/index.html page
rm "$TMP/dist/board/index.html"
expect fail "a page with no index.html" "dist/board/index.html is missing or empty" 1000

if [[ $failures -eq 0 ]]; then
  echo "pages-check self-test: $cases cases passed"
fi
exit $((failures > 0))
