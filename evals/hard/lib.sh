# Shared helpers for prepare.sh, grade.sh and verify.sh. Source, do not run.

HARD_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CASES_DIR="$HARD_DIR/cases"
# Scratch trees and caches. NOT under /tmp: the server's tests (vitest in
# workerd) cannot load src/cards.wasm from a checkout under /tmp on
# this machine ("No such module tmp/.../cards.wasm"); under $HOME they run.
HARD_SCRATCH="${HARD_SCRATCH:-$HOME/.cache/arcade-hard-eval}"
# One build cache for every case, so the dependencies are compiled once.
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HARD_SCRATCH/target}"
# The server's npm packages, installed once from the base commit's lockfile.
HARD_NODE_MODULES="${HARD_NODE_MODULES:-$HARD_SCRATCH/node_modules}"
# Seconds allowed for one cargo or vitest run.
GRADE_TIMEOUT="${GRADE_TIMEOUT:-1200}"
# What arm A does not get: the agent harness under test.
HARNESS_PATHS=(AGENTS.md .claude docs scripts/check.sh)

die() { echo "error: $*" >&2; exit 2; }

case_dir() {
  [ -f "$CASES_DIR/$1/task.yaml" ] || die "unknown case '$1' (see $CASES_DIR)"
  echo "$CASES_DIR/$1"
}

repo_root() { git -C "$HARD_DIR" rev-parse --show-toplevel; }

# yaml_scalar <task.yaml> <key>: value of a `key: value` line at any depth.
yaml_scalar() {
  awk -v k="$2" '{ line=$0; sub(/^ +/, "", line)
    if (index(line, k ": ") == 1) { print substr(line, length(k) + 3); exit } }' "$1"
}

# yaml_list <task.yaml> <key>: items of a top-level block list, one per line.
yaml_list() {
  awk -v k="$2" '
    /^[^ #]/ { inside = ($0 == k ":") ; next }
    inside && /^  - / { print substr($0, 5) }' "$1"
}

statement() {
  awk '/^problem_statement: \|/ { on = 1; next } on && /^[^ ]/ { exit } on { sub(/^  /, ""); print }' "$1/task.yaml"
}

# p2p_list <case dir>: the tests that must keep passing, one per line.
p2p_list() { grep -v '^\s*\(#\|$\)' "$1/pass_to_pass.txt" 2>/dev/null || true; }

# write_tree <case dir> <dest> [A|B]: the tree an agent starts from. Arm B
# (the default) is the repository at base_commit with the case's bug; arm A
# is the same without the harness (HARNESS_PATHS). Never evals/, never .git.
write_tree() {
  local case="$1" dest="$2" arm="${3:-B}" base repo p
  repo="$(repo_root)" || return 1
  base="$(yaml_scalar "$case/task.yaml" base_commit)"
  git -C "$repo" cat-file -e "$base^{commit}" 2>/dev/null || { echo "commit $base is not in this repository" >&2; return 1; }
  mkdir -p "$dest"
  git -C "$repo" archive "$base" | tar -x -C "$dest" || return 1
  [ -f "$dest/Cargo.toml" ] || { echo "export of $base is empty" >&2; return 1; }
  # The older dataset and its runner: nothing an agent fixing a bug needs.
  rm -rf "$dest/evals"
  if [ -f "$case/bug.patch" ]; then
    ( cd "$dest" && patch -p1 -s --no-backup-if-mismatch < "$case/bug.patch" ) || { echo "bug.patch did not apply" >&2; return 1; }
  fi
  find "$dest" \( -name '*.orig' -o -name '*.rej' \) -delete
  if [ "$arm" = A ]; then
    for p in "${HARNESS_PATHS[@]}"; do rm -rf "${dest:?}/$p"; done
  fi
}

# Files that are tests as a whole: put back from the starting tree before
# grading. Fixtures (server/test/fixtures) are data the agent may have to
# regenerate and are left as the agent has them.
whole_test_files() { # <tree>
  ( cd "$1" && ls crates/*/tests/*.rs crates/cards/src/poker_tests.rs server/test/*.ts server/vitest.config.ts 2>/dev/null )
}

# restore_visible <start tree> <workdir>: puts the tests that ship with the
# repository back as they are in the starting tree: test files as a whole,
# and in every source file with a top-level `mod tests { ... }` that block.
restore_visible() {
  local start="$1" work="$2" path
  while IFS= read -r path; do
    mkdir -p "$(dirname "$work/$path")" && cp "$start/$path" "$work/$path" || return 1
  done < <(whole_test_files "$start")
  while IFS= read -r path; do
    if [ ! -f "$work/$path" ]; then
      echo "$path, which carries existing tests, is missing" >&2
      return 1
    fi
    perl -0777 -e '
      my $block = qr/(?:^#\[cfg\(test\)\]\n)?^mod tests \{\n.*?^\}\n?/ms;
      open(my $o, "<", $ARGV[0]) or die; my $orig = <$o>; close $o;
      open(my $w, "<", $ARGV[1]) or die; my $work = <$w>; close $w;
      $orig =~ /($block)/ or die "no test module in the original\n";
      my $tests = $1;
      $work =~ s/$block//g;
      $work =~ s/\s+\z//;
      open($w, ">", $ARGV[1]) or die;
      print $w $work, "\n\n", $tests;
      close $w;
    ' "$start/$path" "$work/$path" || return 1
  done < <(cd "$start" && grep -rl --include='*.rs' '^mod tests {' src crates)
}

# install_hidden <case dir> <workdir>: copies each hidden test file to its
# place. An `install` item is "<file in the case> <path in the tree>", with
# " child-of <source file>" when the test is a child module of that file.
install_hidden() {
  local case="$1" work="$2" from to word parent
  while read -r from to word parent; do
    [ -n "$from" ] || continue
    mkdir -p "$(dirname "$work/$to")" && cp "$case/$from" "$work/$to" || return 1
    if [ "$word" = child-of ]; then
      [ -f "$work/$parent" ] || { echo "missing $parent in the work directory" >&2; return 1; }
      grep -q "mod hard_hidden;" "$work/$parent" ||
        printf '\n#[cfg(test)]\n#[path = "%s"]\nmod hard_hidden;\n' "$(basename "$to")" >> "$work/$parent"
    fi
  done < <(yaml_list "$case/task.yaml" install)
}

# fresh_sources <workdir>: marks every source file of the workspace as just
# changed. The build cache is shared by every tree that is graded, and cargo
# decides what to rebuild from file times alone: without this, a tree whose
# card crate is untouched (file times of the base commit) would be linked
# against whatever tree was built last, and a test binary would keep the path
# of that tree (the parity tests read their fixture through it). With it,
# this workspace's crates are always built from the tree being graded; only
# the dependencies come from the cache.
fresh_sources() {
  find "$1/src" "$1/crates" "$1/Cargo.toml" "$1/Cargo.lock" -type f -exec touch {} + 2>/dev/null
  [ ! -f "$1/build.rs" ] || touch "$1/build.rs"
}

# ensure_node_modules: the server's pinned packages, installed once.
ensure_node_modules() {
  [ -d "$HARD_NODE_MODULES/.bin" ] && return 0
  local tmp repo base
  repo="$(repo_root)" || return 1
  base="$(yaml_scalar "$(ls "$CASES_DIR"/*/task.yaml | head -1)" base_commit)"
  tmp="$(mktemp -d "$HARD_SCRATCH/npm.XXXXXX")" || return 1
  mkdir -p "$tmp/server"
  git -C "$repo" show "$base:server/package.json" > "$tmp/server/package.json" &&
    git -C "$repo" show "$base:server/package-lock.json" > "$tmp/server/package-lock.json" &&
    npm ci --prefix "$tmp/server" --no-audit --no-fund >/dev/null 2>&1 &&
    mv "$tmp/server/node_modules" "$HARD_NODE_MODULES"
  local status=$?
  rm -rf "$tmp"
  return $status
}

# with_timeout <seconds> <command...>: perl's alarm survives exec.
with_timeout() { perl -e 'alarm shift; exec @ARGV or die "exec: $!\n"' "$@"; }

# run_rust <workdir> <log> <cargo test arguments...>: 124 on timeout.
run_rust() {
  local work="$1" log="$2" status=0
  shift 2
  ( cd "$work" && with_timeout "$GRADE_TIMEOUT" cargo test --locked --no-fail-fast "$@" -- --test-threads=2 ) > "$log" 2>&1 || status=$?
  [ "$status" -eq 142 ] && return 124
  return "$status"
}

# run_vitest <workdir> <log> <json> <test files...>: builds the rules wasm
# from the work tree's crates (as scripts/build-rules-wasm.sh does), then runs
# those files of the server's tests. 124 on timeout, 3 when nothing could run.
run_vitest() {
  local work="$1" log="$2" json="$3" status=0
  shift 3
  case "$work" in /tmp/*) echo "the server's tests cannot run from a tree under /tmp on this machine: $work" > "$log"; return 3 ;; esac
  ensure_node_modules || { echo "npm ci failed" > "$log"; return 3; }
  ( cd "$work" && with_timeout "$GRADE_TIMEOUT" cargo build --quiet --locked -p cards-wasm --target wasm32-unknown-unknown --profile rules ) > "$log" 2>&1 || return 3
  cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/rules/cards_wasm.wasm" "$work/server/src/cards.wasm" || return 3
  cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/rules/cards_wasm.wasm" "$work/server/src/tables/cards.wasm" || return 3
  rm -rf "$work/server/node_modules" "$work/server/.wrangler"
  cp -al "$HARD_NODE_MODULES" "$work/server/node_modules" 2>/dev/null || cp -a "$HARD_NODE_MODULES" "$work/server/node_modules" || return 3
  rm -rf "$work/server/node_modules/.vite" "$work/server/node_modules/.vite-temp"
  ( cd "$work/server" && with_timeout "$GRADE_TIMEOUT" npx vitest run "$@" --reporter=json --outputFile="$json" ) >> "$log" 2>&1 || status=$?
  rm -rf "$work/server/node_modules"
  [ "$status" -eq 142 ] && return 124
  return "$status"
}

# rust_results <log>: "rust <test name>\t<ok|FAILED>" per test; a name that
# ran in several test binaries is ok only when every one of them was.
rust_results() {
  awk '$1 == "test" && $3 == "..." && ($4 == "ok" || $4 == "FAILED") {
         if (!($2 in s) || $4 == "FAILED") s[$2] = $4 }
       END { for (t in s) printf "rust %s\t%s\n", t, s[t] }' "$1" | sort
}

# vitest_results <json>: "vitest <full test name>\t<ok|FAILED>" per test.
vitest_results() {
  [ -s "$1" ] || return 0
  node -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const f of r.testResults || []) for (const a of f.assertionResults || [])
      console.log("vitest " + a.fullName + "\t" + (a.status === "passed" ? "ok" : "FAILED"));
  ' "$1" | sort
}

# status_of <results file> <test id>: ok, FAILED or missing.
status_of() {
  awk -F '\t' -v t="$2" '$1 == t { s = $2 } END { print (s == "" ? "missing" : s) }' "$1"
}
