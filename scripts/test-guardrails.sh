#!/usr/bin/env bash
# Tests scripts/guardrails.sh against throwaway repositories: each case puts
# a few files in a fresh git repo next to a copy of the script and checks
# that it passes or fails as it should. No network, nothing outside a
# temporary folder is touched. scripts/check.sh runs this in its lint step.
set -uo pipefail
cd "$(dirname "$0")/.."
SCRIPT="$PWD/scripts/guardrails.sh"

failures=0
cases=0
TMP="$(mktemp -d "${TMPDIR:-/tmp}/guardrails-test.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

# Usage: case_run <pass|fail> "<what>" then file arguments; a file argument
# "path::text" writes text into path.
case_run() {
  local want="$1" what="$2"
  shift 2
  cases=$((cases + 1))
  local repo="$TMP/case$cases"
  mkdir -p "$repo/scripts"
  cp "$SCRIPT" "$repo/scripts/guardrails.sh"
  git -C "$repo" init -q
  local spec path text
  for spec in "$@"; do
    path="${spec%%::*}"
    text=""
    [[ "$spec" == *::* ]] && text="${spec#*::}"
    mkdir -p "$repo/$(dirname "$path")"
    if [[ "$text" == "link to "* ]]; then
      ln -s "${text#link to }" "$repo/$path"
      continue
    fi
    printf '%s\n' "$text" >"$repo/$path"
  done
  local out status
  out="$(bash "$repo/scripts/guardrails.sh" 2>&1)"
  status=$?
  local got=pass
  [[ $status -ne 0 ]] && got=fail
  if [[ "$got" != "$want" ]]; then
    echo "  x guardrails self-test: $what: expected $want, got $got"
    sed 's/^/      | /' <<<"$out"
    failures=$((failures + 1))
  fi
}

case_run pass "a clean tree" "README.md::hello" "src/main.rs::fn main() {}"
case_run fail "an image in src/" "src/sprite.png"
case_run fail "an image with a non-ASCII name" "src/sprite-é.png"
case_run fail "a font with a non-ASCII name outside assets/" "src/fönt.ttf"
case_run fail "an image whose name holds a newline" $'src/evil\nname.png'
case_run fail "a sound with a newline in its folder name" $'web/a\nb/beep.wav'
case_run fail "an upper-case extension" "web/LOGO.PNG"
case_run pass "an image under docs/" "docs/screenshots/menu.png"
case_run fail "a font without a licence" "assets/fonts/Face.ttf"
case_run pass "a font next to its licence" "assets/fonts/Face.ttf" "assets/fonts/OFL.txt::licence"
case_run fail "a sound in the fonts folder" "assets/fonts/beep.wav" "assets/fonts/OFL.txt::licence"
case_run fail "a script in the fonts folder" "assets/fonts/run.js" "assets/fonts/OFL.txt::licence"
case_run fail "a font in a subfolder of assets/fonts/" "assets/fonts/extra/Face.ttf" "assets/fonts/OFL.txt::licence"
case_run fail "a file elsewhere in assets/" "assets/notes.txt::x"
case_run pass "strings as JSON in assets/i18n/" "assets/i18n/cards.vi.json::{}"
case_run fail "something else in assets/i18n/" "assets/i18n/notes.txt::x"
case_run fail "JSON in a subfolder of assets/i18n/" "assets/i18n/old/cards.vi.json::{}"
case_run pass "a sound next to its CC0 licence" "assets/sounds/beep.ogg" "assets/sounds/CC0.txt::licence"
case_run pass "a Bomb Factory picture next to its manifest" "assets/images/bomb_factory/rock.webp" "assets/images/bomb_factory/manifest.json::{}"
case_run fail "another game's picture next to a manifest" "assets/images/other_game/rock.webp" "assets/images/other_game/manifest.json::{}"
case_run fail "a Bomb Factory picture with no manifest" "assets/images/bomb_factory/rock.webp"
case_run fail "a picture in a subfolder of Bomb Factory's" "assets/images/bomb_factory/old/rock.webp" "assets/images/bomb_factory/manifest.json::{}"
case_run fail "a picture straight in assets/images/" "assets/images/rock.webp" "assets/images/manifest.json::{}"
case_run fail "a video next to the manifest" "assets/images/bomb_factory/clip.mp4" "assets/images/bomb_factory/manifest.json::{}"
case_run fail "a script in the pictures' folder" "assets/images/bomb_factory/run.js" "assets/images/bomb_factory/manifest.json::{}"
case_run fail "a Bomb Factory picture whose manifest is in another folder" "assets/images/bomb_factory/rock.webp" "assets/images/other/manifest.json::{}"
case_run fail "a data: URI in web/" "web/page.js::var a = 'data:image/png;base64,AAAA';"
case_run fail "a data: URI in pages/" "pages/game/client/play.js::const a = 'data:image/png;base64,AAAA';"
case_run fail "a picture in pages/" "pages/game/client/face.webp"
COVER_LIST='pages/choi/covers/manifest.json::{ "covers": [{ "file": "demo.webp" }] }'
case_run pass "a small game's cover that its manifest names" "pages/choi/covers/demo.webp::x" "$COVER_LIST"
case_run fail "a cover that the manifest does not name" "pages/choi/covers/other.webp::x" "$COVER_LIST"
case_run fail "a cover that is a link to a picture elsewhere" "docs/big.webp::x" "pages/choi/covers/demo.webp::link to ../../../docs/big.webp" "$COVER_LIST"
case_run fail "a cover whose name holds a newline" $'pages/choi/covers/de\nmo.webp::x' $'pages/choi/covers/manifest.json::{ "covers": [{ "file": "de\nmo.webp" }] }'
case_run fail "a cover with an upper-case name" "pages/choi/covers/Demo.webp::x" 'pages/choi/covers/manifest.json::{ "covers": [{ "file": "Demo.webp" }] }'
case_run fail "a cover with no manifest" "pages/choi/covers/demo.webp::x"
case_run fail "a cover of another type" "pages/choi/covers/demo.png::x" 'pages/choi/covers/manifest.json::{ "covers": [{ "file": "demo.png" }] }'
case_run fail "a cover in a folder below" "pages/choi/covers/old/demo.webp::x" "$COVER_LIST"
case_run fail "a cover in another page" "pages/board/covers/demo.webp::x" 'pages/board/covers/manifest.json::{ "covers": [{ "file": "demo.webp" }] }'
case_run fail "a cover over its size limit" "pages/choi/covers/demo.webp::$(head -c 40001 /dev/zero | tr '\0' x)" "$COVER_LIST"
PREVIEW_LIST='pages/choi/previews/manifest.json::{ "previews": [{ "file": "demo.jpg" }] }'
case_run pass "a small game's link preview that its manifest names" "pages/choi/previews/demo.jpg::x" "$PREVIEW_LIST"
case_run fail "a link preview that the manifest does not name" "pages/choi/previews/other.jpg::x" "$PREVIEW_LIST"
case_run fail "a link preview that is a link to a picture elsewhere" "docs/big.jpg::x" "pages/choi/previews/demo.jpg::link to ../../../docs/big.jpg" "$PREVIEW_LIST"
case_run fail "a link preview whose name holds a newline" $'pages/choi/previews/de\nmo.jpg::x' $'pages/choi/previews/manifest.json::{ "previews": [{ "file": "de\nmo.jpg" }] }'
case_run fail "a link preview with an upper-case name" "pages/choi/previews/Demo.jpg::x" 'pages/choi/previews/manifest.json::{ "previews": [{ "file": "Demo.jpg" }] }'
case_run fail "a link preview with no manifest" "pages/choi/previews/demo.jpg::x"
case_run fail "a link preview that only the covers' manifest names" "pages/choi/previews/demo.jpg::x" 'pages/choi/covers/manifest.json::{ "covers": [{ "file": "demo.jpg" }] }'
case_run fail "a link preview of a cover's type" "pages/choi/previews/demo.webp::x" 'pages/choi/previews/manifest.json::{ "previews": [{ "file": "demo.webp" }] }'
case_run fail "a cover of a link preview's type" "pages/choi/covers/demo.jpg::x" 'pages/choi/covers/manifest.json::{ "covers": [{ "file": "demo.jpg" }] }'
case_run fail "a link preview that ends in .jpeg" "pages/choi/previews/demo.jpeg::x" 'pages/choi/previews/manifest.json::{ "previews": [{ "file": "demo.jpeg" }] }'
case_run fail "a link preview in a folder below" "pages/choi/previews/old/demo.jpg::x" "$PREVIEW_LIST"
case_run fail "a link preview in another page" "pages/board/previews/demo.jpg::x" 'pages/board/previews/manifest.json::{ "previews": [{ "file": "demo.jpg" }] }'
case_run fail "a link preview over its size limit" "pages/choi/previews/demo.jpg::$(head -c 120001 /dev/zero | tr '\0' x)" "$PREVIEW_LIST"
case_run pass "include_bytes! of a licensed font" "assets/fonts/Face.ttf" "assets/fonts/OFL.txt::licence" \
  'src/common.rs::const F: &[u8] = include_bytes!("../assets/fonts/Face.ttf");'
case_run fail "include_bytes! of a docs/ image" "docs/pic.png" \
  'src/common.rs::const F: &[u8] = include_bytes!("../docs/pic.png");'
case_run fail "include_bytes! that climbs out of assets/fonts/" "docs/pic.png" "assets/fonts/OFL.txt::licence" \
  'src/common.rs::const F: &[u8] = include_bytes!("../assets/fonts/../../docs/pic.png");'
case_run fail "include_str! of a renamed file" "src/data.txt::x" \
  'src/common.rs::const F: &str = include_str!("data.txt");'
case_run fail "include_bytes! of a computed path" \
  'src/common.rs::const F: &[u8] = include_bytes!(concat!("../assets/fonts/", "Face.ttf"));'
case_run fail "a secret-looking string" 'src/config.rs::let api_key = "abcdefghijklmnopqrstuvwxyz0123";' # guardrails:allow (a test fixture)
# The fake values below are assembled from pieces, so this file holds none.
Z20=abcdefghijKLMNOPQRST
case_run fail "a Google API key" "web/net.js::var k = \"AIza${Z20}0123456789uvwxyz_\";"
case_run fail "a Google OAuth client secret" "server/wrangler.toml::S = \"GOCSPX-${Z20}\""
case_run fail "a JSON Web Token" "server/test/a.ts::const t = \"eyJ${Z20}.eyJ${Z20}.${Z20}\";"
case_run fail "a private JSON Web Key" "server/test/k.json::{\"kty\": \"RSA\", \"d\": \"${Z20}${Z20}${Z20}\"}"
case_run fail "an arcade device key" "server/test/a.ts::const k = \"nak_${Z20}${Z20}xyz\";"
case_run fail "a URL with a password" "scripts/db.sh::DB=postgres://admin:${Z20}@db.example.com/x" # guardrails:allow (a test fixture)
case_run pass "the device key's pattern in code" 'server/src/index.ts::const m = /^Bearer (nak_[A-Za-z0-9_-]{43})$/.exec(h);'
case_run pass "a reviewed line marked guardrails:allow" "src/a.rs::let t = \"eyJ${Z20}.eyJ${Z20}.${Z20}\"; // guardrails:allow"
case_run fail "a token in a lockfile's resolved URL" "server/package-lock.json::{\"resolved\": \"https://registry.npmjs.org/x.tgz?token=ghp_${Z20}${Z20}\"}"
case_run fail "Wrangler's .dev.vars" "server/.dev.vars::GOOGLE_CLIENT_ID=x"
case_run fail "an .env file" ".env::A=b"
case_run fail "a private key file" "deploy/server.pem::x"
case_run pass "an example env file" "server/.dev.vars.example::GOOGLE_CLIENT_ID="
case_run fail "a development-only variable in the production vars" "server/wrangler.toml::RANK_BUDGET_TEST = \"1\""
case_run fail "a development-only variable in the PoC's vars" $'server/wrangler.toml::[env.poc.vars]\n  RANK_BUDGET_TEST = "0"'
case_run fail "the board game's test length in the PoC's vars" $'server/wrangler.toml::[env.poc.vars]\nBOARD_WRITES_MOST = "14"'
case_run fail "a development-only variable passed by the Jenkinsfile" "Jenkinsfile::sh 'npx wrangler deploy --var BOARD_WRITES_MOST:14'"
case_run fail "localhost origins turned on in a deploy config" "server/wrangler.toml::ALLOW_LOCALHOST = \"true\""
case_run fail "a development-only variable passed by a deploy script" "scripts/deploy-api.sh::npx wrangler deploy --var RANK_BUDGET_TEST:1"
case_run fail "a game service's deploy config with its room's test hooks on" $'services/arena/wrangler.toml::[vars]\nTEST_HOOKS = "1"'
case_run fail "a game service's deploy config with a test tick" "services/arena/wrangler.toml::TICK_MS = \"1\""
case_run pass "a deploy config without development-only variables" "server/wrangler.toml::ALLOWED_ORIGINS = \"https://arcade.example\"" "scripts/deploy-api.sh::npx wrangler deploy"
case_run pass "a development-only variable read by the code or the harness" "server/src/index.ts::if (env.RANK_BUDGET_TEST) {}" "tools/harness/online.js::args.push(\"--var\", \"RANK_BUDGET_TEST:1\");"
case_run fail "the browser's prompt in web/" "web/arcade_net.js::var code = window.prompt(\"Code\", \"\");"
case_run fail "a bare confirm in web/" "web/a.js::if (confirm (\"Sure?\")) go();"
case_run fail "an alert in the page's script" "web/index.html::<script>alert(\"x\")</script>"
case_run fail "a confirm in pages/" "pages/game/client/play.js::if (confirm('Sure?')) go();"
case_run fail "a dialog on leaving a page" "pages/game/client/play.js::addEventListener('beforeunload', stay);"
case_run pass "the page's own sheet, and the vendored loader's alert" "web/a.js::window.arcadeSheet.confirm(\"Sure?\"); sheet.prompt(1);" "web/gl.js::alert(message);"
case_run fail "a file under a node_modules folder" "pages/game/node_modules/pkg/pic.json::{}"

if [[ $failures -eq 0 ]]; then
  echo "guardrails self-test: $cases cases passed"
fi
exit $((failures > 0))
