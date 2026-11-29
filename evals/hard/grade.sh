#!/usr/bin/env bash
# grade.sh <case_id> <path-to-agent-workdir>
#
# Puts the tests that ship with the repository back as they are in the case's
# starting tree, copies the case's hidden tests in, runs the case's fast tests
# (cargo test for the packages named in task.yaml, vitest for the files named
# there; never scripts/check.sh, never a browser) and prints PASS when every
# fail_to_pass and pass_to_pass test passed, otherwise FAIL.
# Exit status: 0 PASS, 1 FAIL, 2 usage error.
#
# The work directory is modified (tests restored, hidden tests added, the
# rules wasm built into it). Grade a copy to keep the agent's output as it
# was, and keep the copy out of /tmp (see lib.sh).
#
# GRADE_RESULTS=<file>  also write every test's status there ("id<TAB>status")
# GRADE_FULL=1          run every test of the workspace and of the server, not
#                       only the case's (verify.sh --full: does any existing
#                       test give the bug away?). Slow.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

[ $# -eq 2 ] || die "usage: grade.sh <case_id> <path-to-agent-workdir>"
case="$(case_dir "$1")" || exit 2
[ -f "$2/Cargo.toml" ] || die "$2 is not a checkout of the repository (no Cargo.toml)"
work="$(cd "$2" && pwd)"
task="$case/task.yaml"
mkdir -p "$HARD_SCRATCH"
tmp="$(mktemp -d "$HARD_SCRATCH/grade.XXXXXX")"
results="$tmp/results.tsv"
: > "$results"

finish() { # <status>
  [ -n "${GRADE_RESULTS:-}" ] && cp "$results" "$GRADE_RESULTS"
  if [ "$1" -eq 0 ] || [ "${KEEP_LOGS:-0}" != 1 ]; then rm -rf "$tmp"; fi
  exit "$1"
}
fail() {
  echo "$1"
  echo "FAIL $(basename "$case")$([ "${KEEP_LOGS:-0}" = 1 ] && echo "   (logs: $tmp)")"
  finish 1
}

write_tree "$case" "$tmp/start" B 2>"$tmp/err" || fail "the starting tree could not be written: $(cat "$tmp/err")"
restore_visible "$tmp/start" "$work" 2>"$tmp/err" || fail "the existing tests could not be restored: $(cat "$tmp/err")"
install_hidden "$case" "$work" 2>"$tmp/err" || fail "the hidden tests could not be installed: $(cat "$tmp/err")"
rm -rf "$tmp/start"
fresh_sources "$work"

cargo_args="$(yaml_scalar "$task" cargo_test)"
vitest_files="$(yaml_scalar "$task" vitest)"
server=0
[ -z "$vitest_files" ] || server=1
if [ "${GRADE_FULL:-0}" = 1 ]; then
  cargo_args="--workspace"
  vitest_files=""   # no file named: vitest runs them all
  server=1
fi

if [ -n "$cargo_args" ]; then
  # shellcheck disable=SC2086
  run_rust "$work" "$tmp/cargo.log" $cargo_args
  [ $? -ne 124 ] || fail "cargo test timed out after ${GRADE_TIMEOUT}s"
  if ! grep -q '^test result:' "$tmp/cargo.log"; then
    grep -m 5 '^error' "$tmp/cargo.log" | sed 's/^/  /'
    fail "the Rust code does not compile with the existing tests and the hidden tests put back; a change that breaks the tests' build is a failure"
  fi
  rust_results "$tmp/cargo.log" >> "$results"
fi

if [ "$server" -eq 1 ]; then
  # shellcheck disable=SC2086
  run_vitest "$work" "$tmp/vitest.log" "$tmp/vitest.json" $vitest_files
  status=$?
  [ $status -ne 124 ] || fail "the server's tests timed out after ${GRADE_TIMEOUT}s"
  if [ $status -eq 3 ] || [ ! -s "$tmp/vitest.json" ]; then
    tail -n 5 "$tmp/vitest.log" | sed 's/^/  /'
    fail "the server's tests could not run (the rules wasm does not build, or a test file does not load)"
  fi
  vitest_results "$tmp/vitest.json" >> "$results"
fi

bad=0
while IFS= read -r name; do
  got="$(status_of "$results" "$name")"
  [ "$got" = ok ] || { echo "  fail_to_pass  $got  $name"; bad=$((bad + 1)); }
done < <(yaml_list "$task" fail_to_pass)
while IFS= read -r name; do
  got="$(status_of "$results" "$name")"
  [ "$got" = ok ] || { echo "  pass_to_pass  $got  $name"; bad=$((bad + 1)); }
done < <(p2p_list "$case")

[ "$bad" -eq 0 ] || fail "$bad required test(s) did not pass"
echo "PASS $(basename "$case")"
finish 0
