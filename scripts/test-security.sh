#!/usr/bin/env bash
# Tests scripts/security.sh against throwaway git repositories: planted fake
# secrets, a script from another origin, a missing lockfile, a known
# vulnerable npm package and Rust crate must all fail it, and their clean or
# allow-listed twins must pass. scripts/check.sh runs this in its security
# step, after security.sh itself.
#
# The fake secrets are random and made at run time, so this file holds none
# and they never worked anywhere. Nothing outside a temporary folder is
# touched. The npm and Rust cases ask the registries about a known vulnerable
# version (as security.sh does for the real tree), so they need the network.
# A case whose tool is not installed is reported as skipped.
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
unset SECURITY_HISTORY
export PATH="$PATH:${SECURITY_TOOLS_BIN:-$HOME/.local/bin}"

failures=0
cases=0
skipped=()
TMP="$(mktemp -d "${TMPDIR:-/tmp}/security-test.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "$1"; }
FAKE_GITHUB="ghp_$(rand 36)"
FAKE_AWS_ID="AKIA$(LC_ALL=C tr -dc 'A-Z2-7' </dev/urandom | head -c 16)"

# A fresh repo with security.sh and its config, on a main branch with one
# commit, so the diff scan has something to compare with.
new_repo() {
  cases=$((cases + 1))
  REPO="$TMP/case$cases"
  mkdir -p "$REPO/scripts"
  cp "$ROOT/scripts/security.sh" "$REPO/scripts/"
  cp "$ROOT/.gitleaks.toml" "$REPO/"
  git -C "$REPO" init -q -b main
  git -C "$REPO" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m base
}

# write <path> <text>: a file in the current case's repo.
write() {
  mkdir -p "$REPO/$(dirname "$1")"
  printf '%s\n' "$2" >"$REPO/$1"
}

commit() { git -C "$REPO" add -A && git -C "$REPO" -c user.name=t -c user.email=t@example.com commit -q -m "$1"; }

# expect <pass|fail> "<what>" <check> [<text>]: runs security.sh --only
# <check>. With <text>, a failure counts only when the output names it (an
# advisory id, a rule): a check that fails for another reason, such as no
# network, does not pass the case.
expect() {
  local want="$1" what="$2" check="$3" must="${4:-}" out status got
  out="$(SECURITY_BASE=main bash "$REPO/scripts/security.sh" --only "$check" 2>&1)"
  status=$?
  case $status in 0) got=pass ;; 77) got=skipped ;; *) got=fail ;; esac
  if [[ $got == skipped ]]; then
    skipped+=("$what (its tool is not installed)")
  elif [[ $got != "$want" ]]; then
    echo "  x security self-test: $what: expected $want, got $got"
    sed 's/^/      | /' <<<"$out"
    failures=$((failures + 1))
  elif [[ $got == fail && -n "$must" ]] && ! grep -qF -e "$must" <<<"$out"; then
    echo "  x security self-test: $what: failed, but not because of $must"
    sed 's/^/      | /' <<<"$out"
    failures=$((failures + 1))
  fi
  # Whatever happened, the fake secrets must not be printed.
  if grep -qF -e "$FAKE_GITHUB" -e "$FAKE_AWS_ID" <<<"$out"; then
    echo "  x security self-test: $what: a planted secret was printed in the output"
    failures=$((failures + 1))
  fi
}

# --- secrets ------------------------------------------------------------------
new_repo
write src/main.rs 'fn main() {}'
expect pass "a clean tree" secrets

new_repo
write server/src/config.ts "export const token = \"$FAKE_GITHUB\";"
expect fail "a GitHub token in the tree, not committed" secrets github-pat

new_repo
write deploy/env.sh "export AWS_ACCESS_KEY_ID=$FAKE_AWS_ID"
commit "add env"
expect fail "an AWS key committed on the branch" secrets aws-access-token

new_repo
git -C "$REPO" checkout -q -b feature
write server/src/config.ts "export const token = \"$FAKE_GITHUB\";"
commit "add token"
rm "$REPO/server/src/config.ts"
commit "remove token"
expect fail "a token committed on the branch, then deleted" secrets github-pat

# Jenkins builds main itself: the branch has no commits of its own, so every
# commit of main is scanned.
new_repo
write server/src/config.ts "export const token = \"$FAKE_GITHUB\";"
commit "add token on main"
rm "$REPO/server/src/config.ts"
commit "remove token on main"
expect fail "a token added then removed on main itself" secrets github-pat

new_repo
write server/src/config.ts "export const token = \"$FAKE_GITHUB\";"
commit "add token on main"
rm "$REPO/server/src/config.ts"
commit "remove token on main"
SECURITY_HISTORY=1 expect fail "a token added then removed on main, with --history (as Jenkins)" secrets github-pat

new_repo
git -C "$REPO" checkout -q -b other
write server/src/config.ts "export const token = \"$FAKE_GITHUB\";"
git -C "$REPO" add server/src/config.ts
git -C "$REPO" -c user.name=t -c user.email=t@example.com commit -q -m "token on another branch"
git -C "$REPO" update-ref refs/remotes/origin/other other
git -C "$REPO" checkout -q main
git -C "$REPO" branch -q -D other
expect pass "a token only on another branch (origin/other), on main" secrets
SECURITY_HISTORY=1 expect pass "a token only on another branch (origin/other), on main with --history (as Jenkins)" secrets

new_repo
write tools/harness/package-lock.json "{\"packages\": {\"node_modules/x\": {\"resolved\": \"https://registry.npmjs.org/x/-/x-1.0.0.tgz?token=$FAKE_GITHUB\"}}}"
expect fail "a token in a lockfile's resolved URL" secrets github-pat

new_repo
write server/package-lock.json "{\"packages\": {\"node_modules/x\": {\"resolved\": \"https://registry.npmjs.org/x/-/x-1.0.0.tgz?token=$FAKE_GITHUB\"}}}"
commit "lockfile with a token"
write server/package-lock.json '{"packages": {}}'
commit "lockfile without it"
expect fail "a token in a lockfile, committed then removed" secrets "lockfile change"

new_repo
write tools/harness/package-lock.json '{"packages": {"node_modules/x": {
      "resolved": "https://registry.npmjs.org/x/-/x-1.0.0.tgz",
      "integrity": "sha512-Q2xvdWRmbGFyZSBpbnRlZ3JpdHkgaGFzaCBmb3IgYSB0ZXN0IG9ubHkgYWJjZGVmZ2hpams0NTY3ODk=",
      "license": "MIT"}}}'
write Cargo.lock 'checksum = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"'
expect pass "integrity hashes and checksums in lockfiles" secrets

new_repo
write server/test/fixtures/fake.ts "export const token = \"$FAKE_GITHUB\";"
commit "fixture"
expect pass "a fake token in a test/fixtures folder" secrets

new_repo
write server/test/a.ts "const t = \"$FAKE_GITHUB\"; // guardrails:allow (a test fixture)"
commit "allowed line"
expect pass "a line marked guardrails:allow" secrets

new_repo
write .gitignore "node_modules/"
write node_modules/pkg/index.js "var t = \"$FAKE_GITHUB\";"
expect pass "a token in an ignored folder (node_modules)" secrets

# --- origins ------------------------------------------------------------------
new_repo
write web/index.html '<script src="gl.js"></script><script src="arcade_net.js"></script>'
write web/arcade_net.js 'var GSI = "https://accounts.google.com/gsi/client"; var DEV = "http://127.0.0.1:8787";
// the Worker will live at https://neon-arcade-api.<subdomain>.workers.dev (a comment)'
expect pass "scripts from our origin, Google sign-in, loopback, a URL in a comment" origins

new_repo
write web/arcade_net.js 'var API = "https://anything.example.workers.dev";'
expect fail "a workers.dev host not named in the allow-list" origins anything.example.workers.dev

new_repo
write web/arcade_net.js 'var DOC = "https://developer.mozilla.org/x"; // guardrails:allow (a reviewed link)'
expect pass "a URL on a line marked guardrails:allow" origins

new_repo
write web/index.html '<script src="https://cdn.example.com/lib.js"></script>'
expect fail "a script tag loading from a CDN" origins "another origin"

new_repo
write web/index.html '<script src="//cdn.example.com/lib.js"></script>'
expect fail "a protocol-relative script tag" origins "another origin"

new_repo
write web/arcade_plugin.js 'import("https://evil.example.com/plugin.js");'
expect fail "code in web/ loading from an unknown host" origins evil.example.com

new_repo
write pages/game/client/play.js 'import("https://evil.example.com/plugin.js");'
expect fail "code in pages/ loading from an unknown host" origins evil.example.com

# --- lockfiles ----------------------------------------------------------------
new_repo
write Cargo.lock '# lock'
write server/package.json '{"name": "s", "version": "1.0.0"}'
commit "manifest without lock"
expect fail "a package.json without its package-lock.json" lockfiles "server/package-lock.json is not committed"

new_repo
write Cargo.lock '# lock'
write server/package.json '{"name": "s", "version": "1.0.0"}'
write server/package-lock.json '{"name": "s", "lockfileVersion": 3, "packages": {}}'
commit "manifest with lock"
expect pass "a package.json with its package-lock.json" lockfiles

lock_case() {
  new_repo
  write Cargo.lock '# lock'
  write pages/game/package.json '{"name": "g", "version": "1.0.0"}'
  write pages/game/package-lock.json "{\"name\": \"g\", \"lockfileVersion\": 3, \"packages\": {\"node_modules/a\": {\"resolved\": \"https://registry.npmjs.org/a/-/a-1.0.0.tgz\"}, \"node_modules/x\": {$1}}}"
  commit "lock"
}
lock_case '"resolved": "https://registry.npmjs.org/x/-/x-1.0.0.tgz"'
expect pass "a lockfile whose packages all come from the npm registry" lockfiles
for source in https://evil.example.com/x.tgz https://registry.npmjs.org.evil.example.com/x.tgz http://registry.npmjs.org/x/-/x-1.0.0.tgz git+ssh://git@github.com/x/x.git; do
  lock_case "\"resolved\": \"$source\""
  expect fail "a lockfile with a package from $source" lockfiles "does not come from"
done
lock_case '"\u0072esolved": "https://evil.example.com/x.tgz"'
expect fail "a lockfile that hides the key behind an escape" lockfiles "does not come from"
lock_case $'"resolved"\n: "https://evil.example.com/x.tgz"'
expect fail "a lockfile with a line break before the colon" lockfiles "does not come from"
lock_case $'"resolved"\r\n: "https://evil.example.com/x.tgz"'
expect fail "a lockfile with a CRLF before the colon" lockfiles "does not come from"
lock_case $'"resolved":\n"https://evil.example.com/x.tgz"'
expect fail "a lockfile with a line break after the colon" lockfiles "does not come from"
lock_case '"version": "1.2.3-beta.1+build"'
expect pass "a lockfile with a plain version and no source" lockfiles
for source in https://evil.example.com/x.tgz git+ssh://git@github.com/x/x.git github:x/x x/x file:../x; do
  lock_case "\"version\": \"$source\""
  expect fail "a lockfile whose version is the source $source" lockfiles "does not come from"
done
lock_case '"version": "git+https\u003a\u002f\u002fevil.example.com\u002fx.git"'
expect fail "a lockfile whose version hides a source behind escapes" lockfiles "does not come from"
lock_case '"resolved": "https://registry.npmjs.org/\u002e\u002e/x.tgz"'
expect fail "a lockfile whose registry address holds an escape" lockfiles "does not come from"
lock_case $'"version"\n: "https://evil.example.com/x.tgz"'
expect fail "a lockfile with a line break between version and its source" lockfiles "does not come from"
for version in 1 2 30; do
  lock_case '"version": "1.0.0"'
  sed -i.bak "s/\"lockfileVersion\": 3/\"lockfileVersion\": $version/" "$REPO/pages/game/package-lock.json"
  expect fail "a lockfile of version $version" lockfiles "lockfileVersion is not 3"
done
for setting in 'registry=https://evil.example.com/' '@scope:registry = https://evil.example.com/' $'registry\t=https://evil.example.com/'; do
  lock_case '"version": "1.0.0"'
  write pages/game/.npmrc "$setting"
  commit "npmrc"
  expect fail "a committed .npmrc with $setting" lockfiles "sets a registry"
done
lock_case '"version": "1.0.0"'
write .npmrc 'ignore-scripts=true'
commit "npmrc"
expect pass "a committed .npmrc that sets no registry" lockfiles

# --- npm ----------------------------------------------------------------------
# minimist 1.2.5: prototype pollution, critical (GHSA-xvch-5gv4-984h).
npm_case() {
  local section="$1"
  new_repo
  write server/package.json "{\"name\": \"s\", \"version\": \"1.0.0\", \"$section\": {\"minimist\": \"1.2.5\"}}"
  local dev=""
  [[ $section == devDependencies ]] && dev='"dev": true,'
  write server/package-lock.json "{\"name\": \"s\", \"version\": \"1.0.0\", \"lockfileVersion\": 3, \"requires\": true, \"packages\": {
    \"\": {\"name\": \"s\", \"version\": \"1.0.0\", \"$section\": {\"minimist\": \"1.2.5\"}},
    \"node_modules/minimist\": {\"version\": \"1.2.5\", $dev \"resolved\": \"https://registry.npmjs.org/minimist/-/minimist-1.2.5.tgz\", \"license\": \"MIT\"}}}"
  commit "npm"
}
if command -v npm >/dev/null 2>&1; then
  npm_case dependencies
  expect fail "a critical advisory in a production npm dependency" npm GHSA-xvch-5gv4-984h
  npm_case devDependencies
  expect pass "the same advisory in a dev dependency only (reported, not failed)" npm
else
  skipped+=("npm cases (npm is not installed)")
fi

# --- rust ---------------------------------------------------------------------
# smallvec 1.6.0: buffer overflow in insert_many (RUSTSEC-2021-0003).
if cargo deny --version >/dev/null 2>&1; then
  new_repo
  write Cargo.toml '[package]
name = "t"
version = "0.1.0"
edition = "2021"

[dependencies]
smallvec = "=1.6.0"'
  write src/main.rs 'fn main() {}'
  if (cd "$REPO" && cargo generate-lockfile -q 2>/dev/null); then
    expect fail "a Rust crate with a RustSec advisory" rust RUSTSEC-2021-0003
  else
    skipped+=("the Rust case (cargo could not resolve the test crate: offline?)")
  fi
else
  skipped+=("the Rust case (cargo-deny is not installed)")
fi

for what in ${skipped[@]+"${skipped[@]}"}; do
  echo "  SKIPPED security self-test: $what"
done
if [[ $failures -eq 0 ]]; then
  echo "security self-test: $((cases - ${#skipped[@]})) of $cases cases ran and passed"
fi
exit $((failures > 0))
