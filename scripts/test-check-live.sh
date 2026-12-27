#!/usr/bin/env bash
# Tests the header and page reading in scripts/check-live.sh: no network.
# Run from anywhere: scripts/test-check-live.sh
set -euo pipefail

source "$(dirname "$0")/check-live.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

failures=0
expect() {
  [[ "$2" == "$3" ]] || { echo "FAIL $1: got '$2', expected '$3'"; failures=$((failures + 1)); }
}
age() { printf '%b' "$1" >"$work/headers"; max_age "$work/headers"; }

expect "Pages' default" "$(age 'HTTP/2 200\r\ncache-control: public, max-age=0, must-revalidate\r\n')" 0
expect "the custom domain's 4 h" "$(age 'HTTP/2 200\r\nCache-Control: public, max-age=14400, must-revalidate\r\n')" 14400
expect "no-cache" "$(age 'HTTP/2 200\r\ncache-control: no-cache\r\n')" 0
expect "no-store over a max-age" "$(age 'HTTP/2 200\r\ncache-control: no-store\r\ncache-control: max-age=600\r\n')" 0
expect "s-maxage only" "$(age 'HTTP/2 200\r\ncache-control: public, s-maxage=600\r\n')" unset
expect "no Cache-Control" "$(age 'HTTP/2 200\r\ncontent-type: text/javascript\r\n')" unset
expect "max-age in another header" "$(age 'HTTP/2 200\r\nx-note: max-age=60\r\n')" unset

cat >"$work/index.html" <<'HTML'
<link rel="preload" href="other.js">
  <script src="/gl-0123456789abcdef.js" integrity="sha384-x"></script>
  <script>
    load("retro-wasm-arcade.wasm");
  </script>
  <script defer src="./arcade_net.js"></script>
  <SCRIPT src="arcade_pics.js"></SCRIPT>
  <script src="https://accounts.example.com/client"></script>
  <script src="//cdn.example.com/x.js"></script>
HTML
expect "the page's scripts" "$(page_scripts "$work/index.html" | tr '\n' ' ')" "gl-0123456789abcdef.js arcade_net.js arcade_pics.js "

expect "hashed, kept 4 h" "$(stale_script gl-0123456789abcdef.js 14400)" ""
expect "plain, max-age 0" "$(stale_script arcade_net.js 0)" ""
expect "plain, kept 4 h" "$(stale_script arcade_net.js 14400)" "arcade_net.js: not content-hashed, and Cache-Control max-age is 14400: a browser can run it with a newer wasm"
expect "plain, no Cache-Control" "$(stale_script arcade_net.js unset)" "arcade_net.js: not content-hashed, and Cache-Control max-age is unset: a browser can run it with a newer wasm"
expect "Trunk 0.21's unpadded hash" "$(stale_script gl-fa3b2c1d0e9f87.js 14400)" ""
expect "a dash and no hash" "$(stale_script arcade-net.js 14400)" "arcade-net.js: not content-hashed, and Cache-Control max-age is 14400: a browser can run it with a newer wasm"
expect "a 17-digit suffix" "$(stale_script gl-0123456789abcdef0.js 14400)" "gl-0123456789abcdef0.js: not content-hashed, and Cache-Control max-age is 14400: a browser can run it with a newer wasm"

if [[ $failures -ne 0 ]]; then
  echo "$failures case(s) failed"
  exit 1
fi
echo "check-live.sh: every header and page case passes"
