#!/usr/bin/env bash
# verify.sh [--write-p2p] [--full] [case_id ...]
#
# Checks every case (or the ones named) with the real grader, in scratch
# trees outside the checkout:
#   1. starting tree (base_commit + bug.patch): grade.sh says FAIL, every
#      fail_to_pass test fails, every pass_to_pass test passes, and no other
#      test that ran is red (the existing tests do not give the bug away)
#   2. starting tree + gold.patch: equal to base_commit, and grade.sh says PASS
#   3. leaks: no evals/, hidden test or hidden test name in the starting tree
#      of either arm; arm A has none of the harness; the problem statement
#      names no file, directory or identifier of the reference fix
# --write-p2p rewrites each case's pass_to_pass.txt from the two runs: every
# test that passed on both trees, less the fail_to_pass ones.
# --full runs every test of the workspace and of the server on the starting
# tree, not only the case's, so RED covers the whole suite: what an agent sees
# when it runs scripts/check.sh --skip-browser before touching anything.
# Exit status 0 only when every case is OK.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

write_p2p=0
full=0
while [ "${1:-}" = --write-p2p ] || [ "${1:-}" = --full ]; do
  if [ "$1" = --full ]; then full=1; else write_p2p=1; fi
  shift
done
mkdir -p "$HARD_SCRATCH"
scratch="$(mktemp -d "$HARD_SCRATCH/verify.XXXXXX")"
cleanup() { [ "${KEEP_LOGS:-0}" = 1 ] || rm -rf "$scratch"; }
trap cleanup EXIT
trap 'exit 130' INT TERM

if [ $# -gt 0 ]; then cases=("$@"); else
  cases=()
  for d in "$CASES_DIR"/*/; do cases+=("$(basename "$d")"); done
fi

# leaks <case dir> <arm A tree> <arm B tree>: prints what it finds, nothing when clean.
leaks() {
  local case="$1" a="$2" b="$3" tree name p word
  for tree in "$a" "$b"; do
    [ ! -e "$tree/evals" ] || echo "evals/ in $(basename "$tree")"
    [ -z "$(find "$tree" -name '*hard_hidden*' -o -name '*hard-hidden*' -o -name '*.patch' | head -1)" ] || echo "a hidden test or patch file in $(basename "$tree")"
    ! grep -rqE 'hard_hidden|hard-hidden|evals/hard' "$tree" || echo "the hidden tests are named in $(basename "$tree")"
    # No hidden Rust fail_to_pass test is in the tree by its name.
    while IFS= read -r name; do
      [ "${name%% *}" = rust ] || continue
      word="${name##*::}"; word="${word#rust }"
      ! grep -rqF --include='*.rs' -- "fn $word(" "$tree" || echo "fail_to_pass test '$word' is in $(basename "$tree")"
    done < <(yaml_list "$case/task.yaml" fail_to_pass)
  done
  for p in "${HARNESS_PATHS[@]}"; do
    [ ! -e "$a/$p" ] || echo "arm A has $p"
    [ -e "$b/$p" ] || echo "arm B lacks $p"
  done
  # The statement is a report of what a player or the owner saw: no path, no
  # file name, no identifier.
  statement "$case" > "$scratch/statement.txt"
  ! grep -nE '(^|[^a-zA-Z])(src|crates|server|docs|scripts|web|tools|evals)/|\.(rs|ts|js|md|json|toml|sh)([^a-zA-Z]|$)|[a-z]+_[a-z_]+|[a-z]+[A-Z][a-zA-Z]+\(|::' "$scratch/statement.txt" | sed 's/^/statement names code: /'
  while IFS= read -r p; do
    ! grep -qF -- "$(basename "$p")" "$scratch/statement.txt" || echo "statement names $(basename "$p")"
  done < <(grep '^+++ [ab]/' "$case/gold.patch" | sed 's|^+++ [ab]/||')
}

printf '%-27s %-10s %-9s %-7s %-10s %-9s %-5s %5s  %s\n' CASE "START:P2P" "START:F2P" RED "GOLD:all" "GOLD=BASE" LEAKS SECS RESULT
failed=0
for id in "${cases[@]}"; do
  case="$(case_dir "$id")" || exit 2
  task="$case/task.yaml"
  start=$SECONDS
  mapfile -t f2p < <(yaml_list "$task" fail_to_pass)
  a="-"; b="-"; red="-"; c="-"; d="-"; leak="-"; note=""; expected_red=0
  w="$scratch/$id"
  rm -rf "$w"; mkdir -p "$w"

  if ! write_tree "$case" "$w/A" A 2>"$w/err" || ! write_tree "$case" "$w/B" B 2>>"$w/err"; then
    note="starting tree: $(tr '\n' ' ' < "$w/err")"
  else
    leaks "$case" "$w/A" "$w/B" > "$w/leaks.txt"
    leak="$(wc -l < "$w/leaks.txt" | tr -d ' ')"
    cp -a "$w/B" "$w/gold"
    # 1. The starting tree.
    GRADE_FULL="$full" GRADE_RESULTS="$w/start.tsv" "$HARD_DIR/grade.sh" "$id" "$w/B" > "$w/start.out" 2>&1
    start_status=$?
    # 2. With the reference fix.
    base="$(yaml_scalar "$task" base_commit)"
    if ! ( cd "$w/gold" && patch -p1 -s --no-backup-if-mismatch < "$case/gold.patch" ) >"$w/err" 2>&1; then
      note="gold.patch does not apply"
    else
      mkdir -p "$w/base" && git -C "$(repo_root)" archive "$base" | tar -x -C "$w/base" && rm -rf "$w/base/evals"
      if diff -r "$w/base" "$w/gold" > "$w/gold-vs-base.diff" 2>&1; then d="yes"; else d="NO"; fi
      GRADE_RESULTS="$w/gold.tsv" "$HARD_DIR/grade.sh" "$id" "$w/gold" > "$w/gold.out" 2>&1
      gold_status=$?
      if [ ! -s "$w/start.tsv" ] || [ ! -s "$w/gold.tsv" ]; then
        note="no test results (see $(tail -n 2 "$w/start.out" | tr '\n' ' ') / $(tail -n 2 "$w/gold.out" | tr '\n' ' '))"
      else
        if [ "$write_p2p" -eq 1 ]; then
          { echo "# Tests that pass on the starting tree and with the reference fix (verify.sh --write-p2p)."
            join -t $'\t' <(awk -F '\t' '$2 == "ok" { print $1 }' "$w/start.tsv" | sort) <(awk -F '\t' '$2 == "ok" { print $1 }' "$w/gold.tsv" | sort) |
              grep -vxF -f <(printf '%s\n' "${f2p[@]}"); } > "$case/pass_to_pass.txt"
        fi
        mapfile -t p2p < <(p2p_list "$case")
        n=0; for t in "${p2p[@]}"; do [ "$(status_of "$w/start.tsv" "$t")" = ok ] && n=$((n + 1)); done
        a="$n/${#p2p[@]}"
        n=0; for t in "${f2p[@]}"; do [ "$(status_of "$w/start.tsv" "$t")" = FAILED ] && n=$((n + 1)); done
        b="$n/${#f2p[@]}"
        # Red on the starting tree without being a hidden fail_to_pass test:
        # an existing test that gives the bug away.
        # Less the ones task.yaml says the bug itself turns red (red_on_start,
        # by prefix): reported in the note column, not counted.
        mapfile -t known < <(yaml_list "$task" red_on_start)
        unexpected() { awk -F '\t' '$2 != "ok" { print $1 }' "$w/start.tsv" | grep -vxF -f <(printf '%s\n' "${f2p[@]}") |
          { if [ ${#known[@]} -gt 0 ]; then grep -vF -f <(printf '%s\n' "${known[@]}"); else cat; fi; }; }
        red="$(unexpected | wc -l | tr -d ' ')"
        expected_red="$(awk -F '\t' '$2 != "ok" { print $1 }' "$w/start.tsv" | { if [ ${#known[@]} -gt 0 ]; then grep -F -f <(printf '%s\n' "${known[@]}"); fi; } | wc -l | tr -d ' ')"
        n=0; for t in "${p2p[@]}" "${f2p[@]}"; do [ "$(status_of "$w/gold.tsv" "$t")" = ok ] && n=$((n + 1)); done
        c="$n/$(( ${#p2p[@]} + ${#f2p[@]} ))"
        [ "$start_status" -eq 1 ] || note="${note:+$note; }grade.sh on the starting tree exited $start_status, not 1"
        [ "$gold_status" -eq 0 ] || note="${note:+$note; }grade.sh on the fixed tree exited $gold_status, not 0"
        [ "${#p2p[@]}" -gt 0 ] || note="${note:+$note; }no pass_to_pass tests"
        [ "$a" = "${#p2p[@]}/${#p2p[@]}" ] && [ "$b" = "${#f2p[@]}/${#f2p[@]}" ] && [ "${#f2p[@]}" -gt 0 ] || note="${note:+$note; }test lists"
        [ "$red" = 0 ] || note="${note:+$note; }$red existing test(s) red on the starting tree: $(unexpected | head -5 | tr '\n' ';')"
      fi
    fi
    [ "$d" = yes ] || note="${note:+$note; }the fixed tree is not base_commit"
    [ "$leak" = 0 ] || note="${note:+$note; }$(tr '\n' ';' < "$w/leaks.txt")"
  fi

  result="OK"
  [ "${expected_red:-0}" -gt 0 ] 2>/dev/null && result="OK ($expected_red listed in red_on_start)"
  if [ -n "$note" ]; then result="BROKEN ($note)"; failed=$((failed + 1)); fi
  [ "$full" -eq 0 ] || [ ! -s "$w/start.tsv" ] || red="$red/$(wc -l < "$w/start.tsv" | tr -d ' ')"
  printf '%-27s %-10s %-9s %-7s %-10s %-9s %-5s %5s  %s\n' "$id" "$a" "$b" "$red" "$c" "$d" "$leak" "$((SECONDS - start))" "$result"
  [ "${KEEP_LOGS:-0}" = 1 ] || rm -rf "$w/A" "$w/B" "$w/gold" "$w/base"
done

echo
echo "${#cases[@]} case(s) checked, $failed broken"
[ "${KEEP_LOGS:-0}" = 1 ] && echo "logs kept in $scratch"
[ "$failed" -eq 0 ]
