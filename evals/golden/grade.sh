#!/usr/bin/env bash
# grade.sh <case_id> <path-to-agent-workdir>
#
# Restores the tests that ship with the repository to their content at the
# case's base_commit, copies the case's hidden tests into the work directory,
# runs `cargo test` there and prints PASS when every fail_to_pass and
# pass_to_pass test passed, otherwise FAIL. Exit status: 0 PASS, 1 FAIL,
# 2 usage error.
#
# The work directory is modified: the `mod tests` blocks are replaced by the
# original ones, one test file is added and one `mod` line is appended to the
# source file under test. Grade a copy to keep the agent's output untouched.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

[ $# -eq 2 ] || die "usage: grade.sh <case_id> <path-to-agent-workdir>"
case="$(case_dir "$1")" || exit 2
[ -f "$2/Cargo.toml" ] || die "$2 is not a checkout of the crate (no Cargo.toml)"
work="$(cd "$2" && pwd)"
task="$case/task.yaml"
log="$(mktemp "${TMPDIR:-/tmp}/golden-grade.XXXXXX")"

fail() {
  echo "$1"
  echo "FAIL $(basename "$case")   (cargo output: $log)"
  exit 1
}

base="$(yaml_scalar "$task" base_commit)"
restore_visible "$base" "$work" || fail "the existing tests could not be restored"
install_hidden "$case" "$work" || fail "the file the hidden tests attach to is gone"
run_tests "$work" "$log"
status=$?
[ "$status" -ne 124 ] || fail "cargo test timed out after ${GRADE_TIMEOUT}s"
if ! grep -q '^test result:' "$log"; then
  grep -m 5 '^error' "$log" | sed 's/^/  /'
  fail "the crate does not compile with the original existing tests and the hidden tests put back; a change that breaks the tests' build is a failure"
fi

bad=0
for kind in fail_to_pass pass_to_pass; do
  while IFS= read -r name; do
    got="$(test_status "$log" "$name")"
    if [ "$got" != "ok" ]; then
      echo "  $kind  $got  $name"
      bad=$((bad + 1))
    fi
  done < <(yaml_list "$task" "$kind")
done

[ "$bad" -eq 0 ] || fail "$bad required test(s) did not pass"
rm -f "$log"
echo "PASS $(basename "$case")"
