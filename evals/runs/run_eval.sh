#!/usr/bin/env bash
# run_eval.sh [case_id ...]
#
# A/B run of the golden dataset (evals/golden/) against Claude Code headless:
#   arm A (baseline): the starting tree exactly as prepare.sh writes it
#   arm B (harness):  the same tree plus the guidance layer from $OVERLAY_REF
#                     (AGENTS.md, .claude/skills/, docs/*.md), copied verbatim
#
# One run per case per arm (REPEATS of them when set), strictly one at a time.
# See README.md next to this file for the design, the integrity rules and the
# confounds.
#
# SET=hard runs evals/hard/ instead (real bugs put back on current main):
#   arm A: the starting tree without the harness (AGENTS.md, .claude/, docs/,
#          scripts/check.sh), as `evals/hard/prepare.sh --arm A` writes it
#   arm B: the starting tree as it is, harness included (no overlay needed:
#          the guidance in the tree is the one written for that code)
# Both arms get the same line after the bug report: no browser check on this
# machine, `scripts/check.sh --skip-browser` only. See evals/hard/README.md.
#
# Environment:
#   SET          golden (default) or hard
#   REPEATS      runs per case and arm (default 1); with more than one, and
#                always for SET=hard, run k is stored under <arm>/<case>/r<k>
#   DRY_RUN      1: start no agent; prepare each tree, grade it untouched
#                (expect FAIL everywhere) and summarise. Tests the pipeline
#                without spending anything
#   STORE        where transcripts, trees and grade logs go
#                (default ~/golden-eval-store/<timestamp>; outside the repo,
#                never committed)
#   ARMS         default "A B"
#   MODEL        default claude-opus-5-5
#   OVERLAY_REF  git ref the harness files are taken from (default origin/main)
#   MAX_TRIES    attempts per run when the API answers 429/overloaded (default 6)
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(git -C "$here" rev-parse --show-toplevel)"
SET="${SET:-golden}"
case "$SET" in golden | hard) ;; *) echo "SET must be golden or hard" >&2; exit 2 ;; esac
golden="$repo/evals/$SET"
REPEATS="${REPEATS:-1}"
DRY_RUN="${DRY_RUN:-0}"

MODEL="${MODEL:-claude-opus-5-5}"
ARMS="${ARMS:-A B}"
OVERLAY_REF="${OVERLAY_REF:-origin/main}"
MAX_TRIES="${MAX_TRIES:-6}"
STORE="${STORE:-$HOME/$SET-eval-store/$(date -u +%Y%m%dT%H%M%SZ)}"
# The subject always works in this one neutral directory: same path in both
# arms and every case, no case id in it (the id names the kind of bug, and the
# cwd is shown to the model).
WORK=/tmp/arcade-run/neon-arcade
WARM=/tmp/golden-warm/target               # dependency-only cargo cache
if [ "$SET" = hard ]; then
  # Not under /tmp: the server's tests (vitest in workerd) do not load the
  # rules wasm from a checkout under /tmp on this machine.
  WORK="$HOME/arcade-run/neon-arcade"
  WARM="$HOME/.cache/arcade-hard-eval/warm-target"
  NODE_WARM="$HOME/.cache/arcade-hard-eval/node_modules"   # evals/hard/lib.sh installs it
fi
# The same line for both arms of the hard set, after the bug report. The full
# browser check takes 15 to 45 minutes and only one may run on this machine.
MACHINE_NOTE='Note on this machine: do not start a browser check here (no headless browser, nothing under tools/harness, and never scripts/check.sh without --skip-browser): only one may run at a time and another job has it. If this repository has a scripts/check.sh, run it only as `scripts/check.sh --skip-browser`.'
export CARGO_TARGET_DIR_GRADE="$STORE/_grade-target"
# The hard set's grader has its own build cache (evals/hard/lib.sh), shared
# with verify.sh: no cold build per store.
[ "$SET" = hard ] && CARGO_TARGET_DIR_GRADE="$HOME/.cache/arcade-hard-eval/target"

cases=("$@")
if [ ${#cases[@]} -eq 0 ]; then
  mapfile -t cases < <(ls "$golden/cases")
fi
mkdir -p "$STORE"
overlay_sha="$(git -C "$repo" rev-parse "$OVERLAY_REF")"
echo "store=$STORE set=$SET model=$MODEL overlay=$overlay_sha arms=$ARMS cases=${#cases[@]} repeats=$REPEATS dry_run=$DRY_RUN" | tee -a "$STORE/run.log"

# Dependency cache: macroquad and friends compiled once, crate artifacts
# removed, copied into every starting tree as target/ so no run pays the cold
# build and no run sees another run's code.
if [ "$SET" = hard ] && [ ! -d "$WARM" ]; then
  # Built at the path the runs use. The workspace's own crates are removed:
  # every run compiles its own code (cargo goes by file times, and would
  # otherwise link a run against the tree this cache was built from). Also
  # installs the server's packages.
  ( source "$golden/lib.sh" && ensure_node_modules ) || { echo "npm ci for the server failed" >&2; exit 1; }
  rm -rf "$(dirname "$WORK")"
  "$golden/prepare.sh" "${cases[0]}" "$WORK" >/dev/null || exit 1
  ( cd "$WORK" && unset CARGO_TARGET_DIR && cargo test --no-run -q &&
    cargo build -q -p cards-wasm --target wasm32-unknown-unknown --profile rules &&
    for t in "" "--target wasm32-unknown-unknown"; do for pr in dev rules; do
      cargo clean -q $t --profile $pr -p retro-wasm-arcade -p cards -p cards-wasm 2>/dev/null || true; done; done ) || exit 1
  if find "$WORK/target" -maxdepth 6 \( -iname '*cards*' -o -iname '*retro*wasm*arcade*' \) | grep -q .; then
    echo "the dependency cache still holds builds of this workspace's crates" >&2; exit 1
  fi
  mkdir -p "$(dirname "$WARM")" && mv "$WORK/target" "$WARM" && rm -rf "$(dirname "$WORK")"
fi
if [ "$SET" = golden ] && [ ! -d "$WARM" ]; then
  tmp="$(mktemp -d)"
  "$golden/prepare.sh" "${cases[0]}" "$tmp/t" >/dev/null
  (cd "$tmp/t" && CARGO_TARGET_DIR= cargo test --no-run -q && cargo clean -q -p retro-wasm-arcade)
  mkdir -p "$(dirname "$WARM")" && mv "$tmp/t/target" "$WARM" && rm -rf "$tmp"
fi

statement() {
  awk '/^problem_statement: \|/ { on = 1; next } on && /^[^ ]/ { exit } on { sub(/^  /, ""); print }' \
    "$golden/cases/$1/task.yaml"
}
limit() { awk -v k="$2:" '$1 == k { print $2 }' "$golden/cases/$1/task.yaml"; }

prepare_tree() {  # arm case
  rm -rf "$(dirname "$WORK")"
  if [ "$SET" = hard ]; then
    "$golden/prepare.sh" --arm "$1" "$2" "$WORK" >/dev/null || return 1
    # The server's packages, so neither arm installs them (hard links: fast,
    # and a run that writes there cannot touch the shared copy's files).
    cp -al "$NODE_WARM" "$WORK/server/node_modules" 2>/dev/null || cp -a "$NODE_WARM" "$WORK/server/node_modules" || return 1
    # Ignored by the tree's own .gitignore: not part of the agent's diff.
  else
    "$golden/prepare.sh" "$2" "$WORK" >/dev/null || return 1
  fi
  if [ "$SET" = golden ] && [ "$1" = B ]; then
    # Only the guidance layer. scripts/, tools/ and the src/ hooks it refers
    # to belong to code newer than the starting tree and are not copied.
    git -C "$repo" archive "$overlay_sha" AGENTS.md .claude/skills \
      docs/adding-a-game.md docs/art-handoff.md docs/project-notes.md | tar -x -C "$WORK"
  fi
  # Same git state in both arms: one commit holding only the starting tree.
  ( cd "$WORK" && git init -q && git add -A &&
    GIT_AUTHOR_NAME=dev GIT_AUTHOR_EMAIL=dev@example.invalid \
    GIT_COMMITTER_NAME=dev GIT_COMMITTER_EMAIL=dev@example.invalid \
    git commit -q -m "starting tree" ) || return 1
  cp -a "$WARM" "$WORK/target"
}

run_subject() {  # case outdir
  local stmt max_turns secs cfg tmpd
  stmt="$(statement "$1")"
  [ "$SET" = hard ] && stmt="$stmt"$'\n\n'"$MACHINE_NOTE"
  max_turns="$(limit "$1" max_steps)"; secs="$(limit "$1" timeout_seconds)"
  cfg="$(mktemp -d /tmp/arcade-cfg.XXXXXX)"   # fresh config: no memory, plugins, hooks, user CLAUDE.md
  tmpd="$(mktemp -d /tmp/arcade-tmp.XXXXXX)"  # fresh TMPDIR: no task output or scratch left by an earlier run
  printf '%s' "$stmt" > "$2/prompt.txt"
  local start end
  start=$(date +%s.%N)
  ( cd "$WORK" && env -i \
      HOME="$HOME" PATH="$HOME/.local/bin:$HOME/.cargo/bin:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 TERM=dumb \
      CLAUDE_CONFIG_DIR="$cfg" TMPDIR="$tmpd" PLAYWRIGHT_BROWSERS_PATH=/nonexistent/no-browser-in-this-eval \
      ANTHROPIC_BASE_URL="${ANTHROPIC_BASE_URL:-}" ANTHROPIC_AUTH_TOKEN="${ANTHROPIC_AUTH_TOKEN:-}" \
      ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}" \
      timeout --kill-after=30 "$secs" claude -p "$stmt" \
        --model "$MODEL" --max-turns "$max_turns" \
        --output-format stream-json --verbose \
        --dangerously-skip-permissions --setting-sources project \
        --no-session-persistence \
      > "$2/transcript.jsonl" 2> "$2/stderr.txt" < /dev/null )
  echo $? > "$2/exit_code"
  end=$(date +%s.%N)
  echo "$start $end" > "$2/wall"
  rm -rf "$cfg" "$tmpd" /tmp/claude-*/-tmp-arcade-run-neon-arcade /tmp/claude-*/*-arcade-run-neon-arcade 2>/dev/null
}

rate_limited() {  # outdir: did the run end on a 429 / overload instead of finishing?
  python3 -I "$here/summarize.py" --is-rate-limited "$1/transcript.jsonl" "$1/stderr.txt"
}

i=0
for rep in $(seq 1 "$REPEATS"); do
for c in "${cases[@]}"; do
  # Alternate which arm goes first, so drift over the session (load, rate
  # limits) does not fall on one arm.
  if [ $((i % 2)) -eq 0 ]; then order="$ARMS"; else order="$(echo "$ARMS" | awk '{for(i=NF;i>0;i--) printf "%s ", $i}')"; fi
  i=$((i + 1))
  for arm in $order; do
    out="$STORE/$arm/$c"
    label="$arm $c"
    # The hard set always stores run k under r<k>, so a store begun with
    # REPEATS=1 can be continued with more.
    if [ "$REPEATS" -gt 1 ] || [ "$SET" = hard ]; then out="$out/r$rep"; label="$arm $c r$rep"; fi
    if [ -f "$out/grade.txt" ]; then echo "skip $label (done)"; continue; fi
    try=1
    while :; do
      rm -rf "$out"; mkdir -p "$out"
      prepare_tree "$arm" "$c" || { echo "prepare failed: $label" | tee -a "$STORE/run.log"; exit 1; }
      echo "$(date -u +%FT%TZ) run $label try $try" | tee -a "$STORE/run.log"
      if [ "$DRY_RUN" = 1 ]; then
        echo 0 > "$out/exit_code"; : > "$out/transcript.jsonl"; : > "$out/stderr.txt"; echo "0 0" > "$out/wall"
      else
        run_subject "$c" "$out"
      fi
      echo "$try" > "$out/tries"
      if [ "$DRY_RUN" != 1 ] && rate_limited "$out"; then
        if [ "$try" -ge "$MAX_TRIES" ]; then
          echo "$(date -u +%FT%TZ) GAVE UP after $try rate-limited tries: $label" | tee -a "$STORE/run.log"
          echo "RATE_LIMITED" > "$out/grade.txt"; break
        fi
        wait_s=$((60 * 2 ** (try - 1))); [ $wait_s -gt 900 ] && wait_s=900
        echo "$(date -u +%FT%TZ) rate limited: $label, retry in ${wait_s}s" | tee -a "$STORE/run.log"
        mv "$out" "$out.ratelimited.$try"
        sleep "$wait_s"; try=$((try + 1)); continue
      fi
      # Keep the agent's tree as it was; grade a copy (grade.sh writes into it).
      rm -rf "$WORK/target" "$WORK/server/node_modules" "$WORK/tools/harness/node_modules" "$WORK/dist"
      mkdir -p "$out/tree" && cp -a "$WORK/." "$out/tree/"
      # Against the root commit: some agents commit their fix.
      git -C "$WORK" add -A >/dev/null 2>&1
      git -C "$WORK" diff --cached "$(git -C "$WORK" rev-list --max-parents=0 HEAD | tail -1)" -- . ':!target' > "$out/agent.diff"
      gc="$STORE/_grading/$arm-$c"; rm -rf "$gc"; mkdir -p "$gc"; cp -a "$out/tree/." "$gc/"
      # Graded as the full tree: arm A's copy gets nothing back (the grader
      # needs no harness file), and .git is not the grader's business.
      rm -rf "$gc/.git"
      CARGO_TARGET_DIR="$CARGO_TARGET_DIR_GRADE" "$golden/grade.sh" "$c" "$gc" > "$out/grade.log" 2>&1
      case $? in 0) echo PASS ;; 1) echo FAIL ;; *) echo GRADE_ERROR ;; esac > "$out/grade.txt"
      rm -rf "$gc"
      echo "$(date -u +%FT%TZ) graded $label: $(cat "$out/grade.txt")" | tee -a "$STORE/run.log"
      break
    done
    rm -rf "$(dirname "$WORK")"
  done
done
done

python3 -I "$here/summarize.py" "$STORE" --out "$STORE/results"
echo "results in $STORE/results.{csv,md}"
