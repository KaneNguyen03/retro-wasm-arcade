#!/usr/bin/env bash
# The one command that says whether the arcade still works.
#
#   scripts/check.sh                 lint, unit tests, release build, browser check
#   scripts/check.sh --quick         the same, with the browser check on the desktop size only
#   scripts/check.sh --skip-browser  no browser: lint, security, tests, server tests and build
#                                    (skips the online step too: it uses Chromium)
#   scripts/check.sh --only browser  one step: lint, security, test, server, build, browser or online
#
# Steps, in order:
#   lint     shell and JavaScript syntax, the guardrails (no images, fonts and
#            sounds only in assets/ with a licence, no secret-looking strings)
#            and their self-test, the architecture check (tools/architecture:
#            forbidden dependencies between layers) and its self-test,
#            which leaves no folder behind (tools/architecture/cleanup.test.js),
#            the online check's own-play rule (tools/harness/lib/table.test.js),
#            the page's account rules (tools/harness/lib/net.test.js),
#            the page's Bomb Factory rooms (tools/harness/lib/arena-page.test.js),
#            the browser check's socket hook (tools/harness/lib/sockets.test.js),
#            its frame and motion figures (tools/harness/lib/pace.test.js),
#            the parts of the small games' pictures (tools/harness/lib/parts.test.js)
#            and their switch for drawing (tools/harness/lib/drawing.test.js),
#            the files generated from crates/proto are up to date
#            (scripts/gen-proto.sh --check),
#            every game has tests and is registered,
#            clippy for the native and wasm targets
#   security scripts/security.sh: Rust crates against the RustSec advisories,
#            npm audit of every package-lock.json, lockfiles committed,
#            scripts only from our origin, gitleaks over the tree and the
#            branch's commits; then its self-test (scripts/test-security.sh).
#            Needs the network. A check whose tool is not installed says so
#            (scripts/install-security-tools.sh installs them)
#   test     cargo test (game rules, plus the contract every game must meet;
#            Node.js too, for crates/proto's test of the page's flatten), the
#            3,000 rounds of bots behind the arena's cap on a seat's messages
#            (crates/core/tests/arena.rs), scripts/test-deploy.sh,
#            scripts/test-deploy-api.sh, scripts/test-deploy-arena.sh (the
#            deploy scripts against a fake wrangler) and
#            scripts/test-check-live.sh (its header and page reading)
#   server   the arcade server in server/: TypeScript check and its tests
#            (vitest inside workerd through Miniflare, a local D1 database; no
#            Cloudflare account, no network). SKIPPED with a message when
#            Node.js is not installed
#   build    trunk build --release, into dist/, and the wasm size budget (compressed)
#   browser  tools/harness/check.js: menu and every game in headless Chromium
#            at four screen sizes; report in harness-out/index.html. No
#            server is set in web/arcade_net.js, so this is the arcade as it
#            plays with no server at all
#   online   tools/harness/online.js: the arcade against a local
#            `wrangler dev --local` (online play, live ranking, the account
#            card, an unreachable server); report in harness-out/online/
#
# Options:
#   --skip-lint --skip-security --skip-test --skip-server --skip-build
#   --skip-browser (also skips online) --skip-online
#   --only <step>     run just that step
#   --quick           browser step: desktop viewport only
#   --fmt             lint step: also run cargo fmt --check (off by default,
#                     the tree is not rustfmt-clean yet)
#   --skip-missing    report a step as SKIPPED, not FAILED, when the tool it
#                     needs (clippy, Chromium, cargo-deny, gitleaks) is not
#                     installed; for CI agents
#   -- <args>         everything after -- goes to tools/harness/check.js
#
# Exit status: 0 when every step that ran passed, 1 otherwise, 2 for bad usage.
set -uo pipefail

# Plain variables, not an associative array: macOS ships bash 3.2.
STEPS=(lint security test server build browser online)
RUN_lint=1
RUN_security=1
RUN_test=1
RUN_server=1
RUN_build=1
RUN_browser=1
RUN_online=1
FMT=0
SKIP_MISSING=0
HARNESS_ARGS=()
ONLINE_ARGS=()

usage() {
  echo "usage: scripts/check.sh [--quick] [--fmt] [--skip-missing] [--skip-lint] [--skip-security] [--skip-test] [--skip-server] [--skip-build] [--skip-browser] [--skip-online] [--only lint|security|test|server|build|browser|online] [-- harness args]" >&2
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-browser)
      # The online step drives Chromium as well.
      RUN_browser=0
      RUN_online=0
      ;;
    --skip-lint | --skip-security | --skip-test | --skip-server | --skip-build | --skip-online) eval "RUN_${1#--skip-}=0" ;;
    --only)
      [[ $# -ge 2 ]] || usage
      case "$2" in lint | security | test | server | build | browser | online) ;; *) usage ;; esac
      for step in "${STEPS[@]}"; do eval "RUN_$step=0"; done
      eval "RUN_$2=1"
      shift
      ;;
    --quick)
      HARNESS_ARGS+=(--quick)
      ONLINE_ARGS+=(--quick)
      ;;
    --fmt) FMT=1 ;;
    --skip-missing) SKIP_MISSING=1 ;;
    --)
      shift
      HARNESS_ARGS+=("$@")
      break
      ;;
    -h | --help)
      sed -n '2,/^set -uo/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'
      exit 0
      ;;
    *) usage ;;
  esac
  shift
done

cd "$(dirname "$0")/.."

# A Homebrew rustup keeps its shims out of PATH; see docs/build-and-deploy.md "Requirements".
if command -v brew >/dev/null 2>&1 && rustup_prefix="$(brew --prefix rustup 2>/dev/null)" \
  && [[ -d "$rustup_prefix/bin" ]]; then
  export PATH="$rustup_prefix/bin:$PATH"
fi

# Return status 77 from a step means "the tool for this is not installed";
# 78 means the step skipped itself and said why.
MISSING=77
SKIPPED=78

# The wasm may not grow past these without someone deciding so: it is what
# every player downloads. The budget that matters is the compressed size
# (gzip -9), close to what Cloudflare Pages sends. Both are a temporary
# bridge: the owner raised them on 2026-12-18, from 420,000 compressed and
# 1,000,000 raw, so that Bomb Factory and the next card game can ship. The
# wasm was 418,075 bytes compressed (909,180 raw) that day, about 418 KB.
# When the client is split, one ceiling per game bundle replaces the bridge.
# Raise either on purpose, in its own commit.
WASM=dist/retro-wasm-arcade.wasm
export WASM_GZIP_BUDGET_BYTES=520000
export WASM_BUDGET_BYTES=1200000
# The server's own wasm counts toward the Worker's size and startup limits
# (https://developers.cloudflare.com/workers/platform/limits/).
export SERVER_WASM_BUDGET_BYTES=262144
export PAGE_GZIP_BUDGET_BYTES=345000

say() { printf '%s\n' "$*"; }
fail() { say "  x $*"; }

step_lint() {
  local bad=0 file

  for file in scripts/*.sh; do
    bash -n "$file" || { fail "$file: shell syntax"; bad=1; }
  done
  if command -v node >/dev/null 2>&1; then
    for file in web/*.js tools/harness/*.js tools/harness/lib/*.js tools/harness/plays/*.js tools/harness/small/*.js tools/architecture/*.js; do
      node --check "$file" || { fail "$file: JavaScript syntax"; bad=1; }
    done
    scripts/pages-check.sh syntax || { fail "a page script: JavaScript syntax (above)"; bad=1; }
    node tools/architecture/check.js || { fail "architecture check (above)"; bad=1; }
    node tools/architecture/test.js || { fail "architecture self-test (above)"; bad=1; }
    node --test --test-reporter=dot tools/architecture/cleanup.test.js || { fail "the architecture self-test leaves its folder behind (tools/architecture/cleanup.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/table.test.js || { fail "the online check's own-play rule (tools/harness/lib/table.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/net.test.js || { fail "the page's account rules (tools/harness/lib/net.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/arena-page.test.js || { fail "the page's Bomb Factory rooms (tools/harness/lib/arena-page.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/sockets.test.js || { fail "the browser check's socket hook (tools/harness/lib/sockets.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/pace.test.js || { fail "the browser check's frame and motion figures (tools/harness/lib/pace.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/parts.test.js || { fail "the parts of the small games' pictures (tools/harness/lib/parts.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/headers.test.js || { fail "the site's headers (cloudflare/_headers, tools/harness/lib/headers.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/drawing.test.js || { fail "the small games' switch for drawing (tools/harness/lib/drawing.test.js, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/webgl.test.js || { fail "the browser check's page figures (tools/harness/lib/webgl.test.js, above)"; bad=1; }
    node --test --test-reporter=dot pages/*/test/*.test.js || { fail "a page's own tests (pages/*/test/, above)"; bad=1; }
    node --test --test-reporter=dot tools/harness/lib/ws-frames.test.js || { fail "the closed-socket probe's frames (tools/harness/lib/ws-frames.test.js, above)"; bad=1; }
  else
    fail "node is not installed"
    bad=1
  fi

  # The asset rule and the scan for secret-looking strings, and the
  # guardrail's own tests (odd file names, include_bytes!, licences).
  scripts/guardrails.sh || bad=1
  scripts/test-guardrails.sh || bad=1
  scripts/test-pages-check.sh || bad=1

  scripts/gen-proto.sh --check || { fail "a file generated from crates/proto is out of date (above)"; bad=1; }

  local wasm want
  for wasm in "server/test/trap.wasm 0061736d010000000124066000017f60017f0060037f7f7f017f60017c017c60047f7c7f7c017f60037f7f7c017f030807000102030400050771090e746c5f6162695f76657273696f6e000007746c5f6672656500010a72756e5f706f696e7473000206766e5f646179000307766e5f7765656b00030d766e5f7765656b5f737461727400030972756e5f6a7564676500040973745f696e5f70747200050a73745f7061796f75747300060a1e07040041170b0300000b0300000b0300000b0300000b0300000b0300000b" \
    "server/test/echo.wasm 0061736d010000000124066000017f60017f0060037f7f7f017f60017c017c60047f7c7f7c017f60037f7f7c017f030807000102030400050771090e746c5f6162695f76657273696f6e000007746c5f6672656500010a72756e5f706f696e7473000206766e5f646179000307766e5f7765656b00030d766e5f7765656b5f737461727400030972756e5f6a7564676500040973745f696e5f70747200050a73745f7061796f75747300060a1f07040041170b0300000b0300000b0300000b040020000b0300000b0300000b" \
    "server/test/paytrap.wasm 0061736d010000000111036000017f60017c017c60037f7f7c017f030504000100020503010001074706066d656d6f727902000e746c5f6162695f76657273696f6e000006766e5f646179000107766e5f7765656b00010973745f696e5f70747200020a73745f7061796f75747300030a1404040041170b040020000b040041000b0300000b" \
    "server/test/abi6.wasm 0061736d010000000109026000017f60017f000303020001071c020e746c5f6162695f76657273696f6e000007746c5f6672656500010a0a02040041060b0300000b"; do
    want="${wasm#* }"
    wasm="${wasm%% *}"
    [[ "$(od -An -v -tx1 "$wasm" | tr -d ' \n')" == "$want" ]] || { fail "$wasm is not the module its bytes in scripts/check.sh say (server/test/core.test.ts)"; bad=1; }
  done

  # Every game file has its own tests and is in the list the hub reads.
  local id
  for file in src/games/*.rs; do
    id="$(basename "$file" .rs)"
    [[ "$id" == mod || "$id" == contract ]] && continue
    grep -q '^#\[cfg(test)\]' "$file" || { fail "$file has no #[cfg(test)] module: a game needs tests for its rules"; bad=1; }
    grep -q "^pub mod $id;" src/games/mod.rs || { fail "$file is not declared in src/games/mod.rs"; bad=1; }
    grep -q "Box::new($id::" src/games/mod.rs || { fail "$id is not in all() in src/games/mod.rs, so the menu will not show it"; bad=1; }
  done

  if cargo clippy --version >/dev/null 2>&1; then
    # -D warnings: compiler warnings count too. The lints that are switched
    # off are listed in Cargo.toml.
    cargo clippy --quiet --all-targets -- -D warnings || { fail "clippy (native, with tests)"; bad=1; }
    cargo clippy --quiet --target wasm32-unknown-unknown -- -D warnings || { fail "clippy (wasm32)"; bad=1; }
  else
    fail "clippy is not installed: rustup component add clippy"
    [[ $bad -eq 0 ]] && return $MISSING
  fi

  if [[ $FMT -eq 1 ]]; then
    cargo fmt --check || { fail "cargo fmt --check"; bad=1; }
  fi
  return $bad
}

step_security() {
  # .claude/skills/security-review is the other half: a review by hand.
  scripts/security.sh
  local status=$?
  scripts/test-security.sh || return 1
  return $status
}

step_test() {
  cargo test || return 1
  cargo test -p arcade-core --test arena -- --ignored || return 1
  # deploy.sh and deploy-api.sh against a fake wrangler: no network,
  # nothing is deployed.
  scripts/test-deploy.sh || return 1
  scripts/test-deploy-api.sh || return 1
  scripts/test-deploy-arena.sh || return 1
  scripts/test-check-live.sh
}

step_server() {
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    say "  Node.js is not installed: the server's tests did not run (install Node 20 or newer)."
    return $SKIPPED
  fi
  # Install the pinned packages when absent or when the lockfile moved on.
  local stamp=server/node_modules/.package-lock.json
  if [[ ! -f "$stamp" || server/package-lock.json -nt "$stamp" ]]; then
    say "Installing the server's npm packages (npm ci)"
    npm ci --prefix server --no-audit --no-fund || { fail "npm ci in server"; return 1; }
  fi
  # The card rules as WebAssembly, which the tables' Durable Object loads.
  scripts/build-rules-wasm.sh || { fail "server: building the rules wasm"; return 1; }
  local size
  size="$(wc -c <server/src/core.wasm | tr -d ' ')"
  if [[ $size -gt $SERVER_WASM_BUDGET_BYTES ]]; then
    fail "server/src/core.wasm is $size bytes, over the ceiling of $SERVER_WASM_BUDGET_BYTES (SERVER_WASM_BUDGET_BYTES in scripts/check.sh)"
    return 1
  fi
  say "server wasm size: $size bytes, ceiling $SERVER_WASM_BUDGET_BYTES"
  (cd server && npx tsc --noEmit) || { fail "server: TypeScript check"; return 1; }
  (cd server && WIRE= npx vitest run) || { fail "server: tests"; return 1; }
  scripts/wire-fixtures.sh --check || { fail "server: the wire goldens (above; docs/backend.md, \"Wire fixtures\")"; return 1; }
}

step_build() {
  trunk build --release || return 1
  local file size gz
  for file in index.html retro-wasm-arcade.wasm fonts/BeVietnamPro-SemiBold.ttf fonts/OFL-BeVietnamPro.txt i18n/cards.en.json i18n/cards.vi.json; do
    [[ -s "dist/$file" ]] || { fail "dist/$file is missing or empty after the build"; return 1; }
  done
  for file in web/*.js; do
    file="$(basename "$file" .js)"
    grep -qE "<script src=\"([^\"]*/)?$file-[0-9a-f]{1,16}\.js\"" dist/index.html && compgen -G "dist/$file-*.js" >/dev/null \
      || { fail "dist/index.html does not load web/$file.js under a content-hashed name (<script data-trunk src> in web/index.html; cloudflare/_headers says why)"; return 1; }
  done
  scripts/pages-check.sh sizes || return 1
  size="$(wc -c <"$WASM" | tr -d ' ')"
  gz="$(gzip -9 -c "$WASM" | wc -c | tr -d ' ')"
  if [[ $gz -gt $WASM_GZIP_BUDGET_BYTES ]]; then
    fail "$WASM is $gz bytes compressed, over the budget of $WASM_GZIP_BUDGET_BYTES (WASM_GZIP_BUDGET_BYTES in scripts/check.sh)"
    return 1
  fi
  if [[ $size -gt $WASM_BUDGET_BYTES ]]; then
    fail "$WASM is $size bytes, over the raw ceiling of $WASM_BUDGET_BYTES (WASM_BUDGET_BYTES in scripts/check.sh)"
    return 1
  fi
  say "wasm size: $gz bytes compressed (gzip -9), $((gz * 100 / WASM_GZIP_BUDGET_BYTES))% of the $WASM_GZIP_BUDGET_BYTES byte budget; $size bytes raw, ceiling $WASM_BUDGET_BYTES"
}

step_browser() {
  if ! command -v node >/dev/null 2>&1; then
    fail "node is not installed"
    return $MISSING
  fi
  # Install the pinned Playwright package when it is absent or the lockfile
  # has moved on. This does not download a browser.
  local stamp=tools/harness/node_modules/.package-lock.json
  if [[ ! -f "$stamp" || tools/harness/package-lock.json -nt "$stamp" ]]; then
    say "Installing the harness's npm packages (npm ci)"
    npm ci --prefix tools/harness --no-audit --no-fund || { fail "npm ci in tools/harness"; return 1; }
  fi
  node tools/harness/check.js --probe
  local status=$?
  [[ $status -eq 3 ]] && return $MISSING
  [[ $status -ne 0 ]] && return 1
  if [[ ! -f dist/index.html ]]; then
    fail "dist/index.html is missing: run the build step first"
    return 1
  fi
  node tools/harness/check.js ${HARNESS_ARGS[@]+"${HARNESS_ARGS[@]}"}
}

step_online() {
  if ! command -v node >/dev/null 2>&1; then
    fail "node is not installed"
    return $MISSING
  fi
  [[ -x server/node_modules/.bin/wrangler ]] || npm ci --prefix server --no-audit --no-fund || { fail "npm ci in server"; return 1; }
  local stamp=tools/harness/node_modules/.package-lock.json
  if [[ ! -f "$stamp" || tools/harness/package-lock.json -nt "$stamp" ]]; then
    npm ci --prefix tools/harness --no-audit --no-fund || { fail "npm ci in tools/harness"; return 1; }
  fi
  node tools/harness/check.js --probe >/dev/null
  local status=$?
  [[ $status -eq 3 ]] && { fail "Chromium is not installed (see tools/harness/README.md)"; return $MISSING; }
  [[ -f dist/index.html ]] || { fail "dist/index.html is missing: run the build step first"; return 1; }
  # On a shared machine, run the whole check under the browser lock
  # (`flock /tmp/arcade-browser.lock scripts/check.sh`); taking it here as
  # well would wait for that same lock forever.
  node tools/harness/online.js ${ONLINE_ARGS[@]+"${ONLINE_ARGS[@]}"}
  status=$?
  [[ $status -eq 3 ]] && return $MISSING
  return $status
}

SUMMARY=()
FAILED=0
BUILD_FAILED=0
BROWSER_RAN=0
started=$SECONDS
for step in "${STEPS[@]}"; do
  wanted="RUN_$step"
  if [[ ${!wanted} -eq 0 ]]; then
    SUMMARY+=("SKIP  $step  (not requested)")
    continue
  fi
  if [[ ( $step == browser || $step == online ) && $BUILD_FAILED -eq 1 ]]; then
    # dist/ would be a stale build, and a pass on it would mean nothing.
    SUMMARY+=("FAIL  $step  (not run: the build failed)")
    continue
  fi
  say ""
  say "==> $step"
  t0=$SECONDS
  "step_$step"
  status=$?
  took=$((SECONDS - t0))
  # Only a browser step that ran to a verdict wrote a fresh report.
  [[ $step == browser && ( $status -eq 0 || $status -eq 1 ) ]] && BROWSER_RAN=1
  if [[ $status -eq 0 ]]; then
    SUMMARY+=("PASS  $step  ${took} s")
  elif [[ $status -eq $SKIPPED ]]; then
    say "==> $step SKIPPED (see above)."
    SUMMARY+=("SKIP  $step  (Node.js is not installed)")
  elif [[ $status -eq $MISSING && $SKIP_MISSING -eq 1 ]]; then
    say "==> $step SKIPPED: a tool it needs is not installed on this machine (see above)."
    SUMMARY+=("SKIP  $step  (tool not installed, --skip-missing)")
  else
    SUMMARY+=("FAIL  $step  ${took} s")
    FAILED=1
    [[ $step == build ]] && BUILD_FAILED=1
  fi
done

say ""
say "==> Summary"
for line in "${SUMMARY[@]}"; do say "$line"; done
if [[ $BROWSER_RAN -eq 1 && -f harness-out/index.html ]]; then
  say "Contact sheet: $PWD/harness-out/index.html"
fi
if [[ -f harness-out/online/index.html ]]; then
  say "Online contact sheet: $PWD/harness-out/online/index.html"
fi
if [[ $FAILED -eq 0 ]]; then
  say "CHECK PASSED in $((SECONDS - started)) s"
else
  say "CHECK FAILED in $((SECONDS - started)) s"
fi
exit $FAILED
