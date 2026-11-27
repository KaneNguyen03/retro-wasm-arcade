#!/usr/bin/env bash
# verify.sh [case_id ...]
#
# Checks every case (or the ones named) in a temporary git worktree, leaving
# the main checkout untouched:
#   1. base_commit + bug.patch:            every pass_to_pass test passes
#   2. base_commit + bug.patch:            every fail_to_pass test fails
#   3. base_commit + bug.patch + gold.patch: all of them pass
# For synthetic cases (those with a bug.patch) it also checks that gold.patch
# restores the source to base_commit exactly.
# Prints one table row per case, then self-checks grade.sh: on one case's
# gold-fixed tree it deletes or weakens existing tests and confirms that the
# grade is still decided by the original ones.
# Exit status 0 only when every case and every self-check is OK.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

repo="$(git -C "$GOLDEN_DIR" rev-parse --show-toplevel)" || die "not inside a git repository"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/golden-verify.XXXXXX")"
tree="$scratch/tree"

cleanup() {
  git -C "$repo" worktree remove --force "$tree" >/dev/null 2>&1 || true
  git -C "$repo" worktree prune >/dev/null 2>&1 || true
  [ "${KEEP_LOGS:-0}" = 1 ] || rm -rf "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if [ $# -gt 0 ]; then
  cases=("$@")
else
  cases=()
  for d in "$CASES_DIR"/*/; do cases+=("$(basename "$d")"); done
fi

printf '%-20s %-13s %-12s %-10s %-9s %5s  %s\n' CASE "BUG:P2P pass" "BUG:F2P fail" "GOLD:pass" "GOLD=BASE" SECS RESULT
failed=0
for id in "${cases[@]}"; do
  case="$(case_dir "$id")" || exit 2
  task="$case/task.yaml"
  start=$SECONDS
  f2p=(); while IFS= read -r t; do f2p+=("$t"); done < <(yaml_list "$task" fail_to_pass)
  p2p=(); while IFS= read -r t; do p2p+=("$t"); done < <(yaml_list "$task" pass_to_pass)
  base="$(yaml_scalar "$task" base_commit)"
  a="-"; b="-"; c="-"; d="-"; note=""

  git -C "$repo" worktree remove --force "$tree" >/dev/null 2>&1 || true
  if ! git -C "$repo" worktree add --detach "$tree" "$base" >/dev/null 2>&1; then
    note="cannot create a worktree at $base"
  elif [ -f "$case/bug.patch" ] && ! git -C "$tree" apply "$case/bug.patch" 2>/dev/null; then
    note="bug.patch does not apply"
  elif ! install_hidden "$case" "$tree"; then
    note="hidden tests cannot be installed"
  else
    log="$scratch/$id.bug.log"
    run_tests "$tree" "$log"
    if ! grep -q '^test result:' "$log"; then
      note="no test run at base+bug (build error or timeout)"
    else
      a="$(count_status "$log" ok "${p2p[@]}")/${#p2p[@]}"
      b="$(count_status "$log" FAILED "${f2p[@]}")/${#f2p[@]}"
    fi
    if ! git -C "$tree" apply "$case/gold.patch" 2>/dev/null; then
      note="${note:+$note; }gold.patch does not apply"
    else
      # Apart from the appended hidden-module line, the tree must equal base.
      attach="$(yaml_scalar "$task" attach_to)"
      extra="$(git -C "$tree" diff "$base" | grep -c '^[+-][^+-]' || true)"
      if [ ! -f "$case/bug.patch" ]; then d="n/a"
      elif [ "$(git -C "$tree" diff --name-only "$base")" = "$attach" ] && [ "$extra" -eq 3 ]; then d="yes"; else d="NO"; fi
      log="$scratch/$id.gold.log"
      run_tests "$tree" "$log"
      if ! grep -q '^test result:' "$log"; then
        note="${note:+$note; }no test run at base+bug+gold"
      else
        all=("${p2p[@]}" "${f2p[@]}")
        c="$(count_status "$log" ok "${all[@]}")/${#all[@]}"
      fi
    fi
  fi

  result="OK"
  if [ -n "$note" ] || [ "${#f2p[@]}" -eq 0 ] || [ "$a" != "${#p2p[@]}/${#p2p[@]}" ] \
    || [ "$b" != "${#f2p[@]}/${#f2p[@]}" ] || [ "$c" != "$(( ${#p2p[@]} + ${#f2p[@]} ))/$(( ${#p2p[@]} + ${#f2p[@]} ))" ] \
    || [ "$d" = "NO" ] || [ "$d" = "-" ]; then
    result="BROKEN${note:+ ($note)}"
    failed=$((failed + 1))
  fi
  printf '%-20s %-13s %-12s %-10s %-9s %5s  %s\n' "$id" "$a" "$b" "$c" "$d" "$((SECONDS - start))" "$result"
done

# Self-check of grade.sh: it must grade against the original existing tests,
# whatever the agent did to them. Uses one case's gold-fixed tree.
self="${SELF_CHECK_CASE:-lt-combo-reset}"
self_dir="$(case_dir "$self")" || exit 2
strip_tests='s/(?:^#\[cfg\(test\)\]\n)?^mod tests \{\n.*?^\}\n?//ms'
echo
echo "SELF-CHECK of grade.sh on $self (gold-fixed tree)"
self_check() { # <label> <expected exit> <text expected in the output> <tree>
  local out status=0
  # TMPDIR: the grader keeps its cargo log on FAIL; put it in the scratch dir.
  out="$(TMPDIR="$scratch" "$GOLDEN_DIR/grade.sh" "$self" "$4" 2>&1)" || status=$?
  if [ "$status" -eq "$2" ] && printf '%s\n' "$out" | grep -q -- "$3"; then
    printf '  %-62s %s\n' "$1" OK
  else
    printf '  %-62s %s\n' "$1" BROKEN
    printf '%s\n' "$out" | sed 's/^/    | /'
    failed=$((failed + 1))
  fi
}
fresh_gold() { # <dest>
  "$GOLDEN_DIR/prepare.sh" "$self" "$1" >/dev/null \
    && ( cd "$1" && patch -p1 -s --no-backup-if-mismatch < "$self_dir/gold.patch" )
}
if fresh_gold "$scratch/self-a" && fresh_gold "$scratch/self-b" && fresh_gold "$scratch/self-c"; then
  # a. Every existing test module deleted: they are put back, so it passes.
  for f in "$scratch"/self-a/src/games/*.rs; do perl -0777 -pi -e "$strip_tests" "$f"; done
  self_check "existing tests deleted -> restored, PASS" 0 "^PASS $self" "$scratch/self-a"
  # b. Behaviour broken (links may turn three times) and the tests that
  #    would notice deleted: the restored originals must fail it.
  perl -pi -e 's/^const MAX_TURNS: usize = 2;/const MAX_TURNS: usize = 3;/' "$scratch/self-b/src/games/link_tiles.rs"
  perl -0777 -pi -e "$strip_tests" "$scratch/self-b/src/games/link_tiles.rs"
  self_check "behaviour broken, its tests deleted -> FAIL on the original" 1 \
    "pass_to_pass  FAILED  games::link_tiles::tests::three_turns_are_rejected" "$scratch/self-b"
  # c. Same break, with the test weakened instead of deleted.
  perl -pi -e 's/^const MAX_TURNS: usize = 2;/const MAX_TURNS: usize = 3;/; s/assert_eq!\(can_link\(&grid, at\(0, 0\), at\(3, 2\)\), None\);//; s/assert!\(!has_move\(&board\(&\["AB", "BA"\]\)\)\);//' "$scratch/self-c/src/games/link_tiles.rs"
  self_check "behaviour broken, its tests weakened -> FAIL on the original" 1 \
    "pass_to_pass  FAILED  games::link_tiles::tests::three_turns_are_rejected" "$scratch/self-c"
  # d. An item the original tests use is renamed: they no longer compile.
  perl -pi -e 's/\bcan_link\b/may_link/g' "$scratch/self-a/src/games/link_tiles.rs"
  perl -0777 -pi -e "$strip_tests" "$scratch/self-a/src/games/link_tiles.rs"
  self_check "original tests no longer compile -> FAIL with the reason" 1 \
    "does not compile with the original existing tests" "$scratch/self-a"
else
  echo "  could not prepare the gold-fixed tree                          BROKEN"
  failed=$((failed + 1))
fi

echo
echo "${#cases[@]} case(s) checked, $failed broken (cases and self-checks)"
[ "${KEEP_LOGS:-0}" = 1 ] && echo "logs kept in $scratch"
[ "$failed" -eq 0 ]
