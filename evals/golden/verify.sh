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
# Prints one table row per case. Exit status 0 only when every case is OK.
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

echo
echo "${#cases[@]} case(s) checked, $failed broken"
[ "${KEEP_LOGS:-0}" = 1 ] && echo "logs kept in $scratch"
[ "$failed" -eq 0 ]
