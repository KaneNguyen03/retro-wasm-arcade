# Harness A/B on the golden dataset

Does the agent guidance on `main` (`AGENTS.md`, `.claude/skills/`, `docs/`)
make Claude Code better at fixing the bugs in `evals/golden/`? This directory
holds the runner and the results of one run. Read `evals/golden/README.md`
first.

```
evals/runs/
  run_eval.sh          the runner: prepare, run the subject, grade, one at a time
  summarize.py         transcript -> results.csv / results.md, contamination scan
  2026-11-27/          results of the run described below (no transcripts)
    results.csv        one row per case and arm
    results.md         the tables
```

## How to run

```sh
STORE=~/golden-eval-store/run1 evals/runs/run_eval.sh            # all 15 cases, both arms
STORE=~/golden-eval-store/run1 evals/runs/run_eval.sh lt-combo-reset   # one case
```

The store (transcripts, the agent's tree and diff, grade logs) lives outside
the repository and is never committed: transcripts contain the full session,
including the environment the subject saw. A run that already has a grade is
skipped, so a stopped run resumes where it stopped. Needs `claude`, `cargo`,
`python3`, `git` and the API credentials in the environment
(`ANTHROPIC_API_KEY`, or `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN`).

## The hard set (`SET=hard`)

`evals/hard/` holds nine cases made from real bugs, put back on current
`main` (read `evals/hard/README.md`). The same runner runs them:

```sh
# Nothing is spent: prepare every tree, grade it untouched, summarise.
SET=hard DRY_RUN=1 STORE=~/hard-eval-store/dry evals/runs/run_eval.sh

# The A/B run: every case, both arms, three times each (54 runs).
SET=hard REPEATS=3 STORE=~/hard-eval-store/run1 evals/runs/run_eval.sh
```

**Not run yet.** The full run is estimated at about 115 USD and 17 hours one
at a time (`evals/hard/README.md`, "Cost of the full run"); it waits for the
owner's go-ahead. A dry run on the build server exercised everything but the
agent.

What changes with `SET=hard`:

- Arm A is the starting tree without the harness (`AGENTS.md`, `.claude/`,
  `docs/`, `scripts/check.sh`); arm B is the tree as it is. Nothing is
  overlaid: the base commit is current `main`, so the guidance fits the code
  and the stale-guidance confound of the golden run is gone.
- The working directory is `~/arcade-run/neon-arcade`, not under `/tmp`: the
  server's tests do not run from `/tmp` on this machine.
- Both arms get the machine note after the bug report (no browser check;
  `scripts/check.sh --skip-browser` only), and `PLAYWRIGHT_BROWSERS_PATH`
  points nowhere, so a browser step started anyway fails in seconds.
- Each tree gets a copy of the server's `node_modules` and of a
  dependency-only `target/`, so no run installs packages or pays the cold
  build, and none sees another run's code.
- `REPEATS=N` runs every case N times per arm. The order is repeat by
  repeat (all cases once, then all again), the first arm alternating from
  case to case, so a run stopped early still has both arms on the same
  cases. Run k is stored under `<arm>/<case>/r<k>` (for this set also with
  `REPEATS=1`, so a store begun with one repeat can be continued with more); `results.csv` has one
  row per run with a `rep` column, and `results.md` shows passes out of the
  clean runs, medians and total cost per case and arm.
- A run that already has a grade is skipped, as before: a stopped run
  resumes.

## Design

| | Arm A, baseline | Arm B, harness |
| --- | --- | --- |
| Tree | `prepare.sh` output: code at `9b852cc` + the bug | the same + `AGENTS.md`, `.claude/skills/{fix-a-bug,verify-change,add-a-game}`, `docs/{adding-a-game,art-handoff,project-notes}.md`, verbatim from `origin/main` (811bd6f) |
| Prompt | the `problem_statement` of `task.yaml`, nothing added | identical |
| Model, limits | `claude -p --model claude-opus-5-5 --max-turns <max_steps>`, killed after `timeout_seconds` | identical |

Both arms, every run:

- Working directory `/tmp/arcade-run/neon-arcade`: the same path for every
  case and arm, outside the repository, with no case id in it (some ids name
  the kind of bug, and the path is in the system prompt).
- A one-commit git repository of the starting tree (`git init` as the golden
  README allows), so `git diff` works the same in both arms.
- A fresh `CLAUDE_CONFIG_DIR` and `TMPDIR`, removed after the run, and a
  clean environment (`env -i` with only `HOME`, `PATH`, `LANG` and the API
  credentials). No user `CLAUDE.md`, memory, plugins or hooks;
  `--setting-sources project`, so arm B's skills are the only project
  difference. The built-in skills Claude Code ships with are present in both
  arms.
- `--dangerously-skip-permissions`: there is no one to answer a prompt.
- A copy of a dependency-only `target/` (macroquad compiled, crate artifacts
  removed), so no run pays the one-minute cold build and none sees another
  run's code.
- Cases run one at a time, in alphabetical order; which arm goes first
  alternates from case to case, so drift during the session (load, rate
  limits) does not fall on one arm.
- The agent's tree is copied out and graded with `evals/golden/grade.sh` on a
  copy. The 39 existing tests are restored before grading, as the grader
  always does.

Rate limits: a run that ends on HTTP 429/529 is thrown away (kept as
`<case>.ratelimited.<n>` in the store) and the same run is started again
after 1, 2, 4, ... minutes (at most 15), up to 6 tries; a run that gives up
is recorded as `RATE_LIMITED`, not skipped. `tries` in the CSV counts the
attempts.

### The confound in arm B (stale guidance)

The guidance was written for current `main`. The starting tree is the code at
`9b852cc`, which is older than the harness. AGENTS.md and the skills refer to
things that are not in the arm B tree:

| Named in the guidance | In the starting tree |
| --- | --- |
| `scripts/check.sh` (the "one command", required by `verify-change`) | missing |
| `tools/harness/`, the browser check, `harness-out/` | missing |
| `src/art.rs`, `src/harness.rs`, `src/games/contract.rs`, `web/arcade_hooks.js` | missing |
| `games::all()`, the five games, `mod tests` layout, `Enemy`/`Bomb`/... | present |

The guidance was copied **verbatim** and nothing was adapted, because
rewriting it would mean measuring a harness that does not exist. So arm B
measures "today's guidance layer dropped onto older code": the parts about
finding the rule, writing a failing test first and not renaming or weakening
tests apply fully; the parts about `scripts/check.sh` and the browser check
send the agent to a script that is not there. That can cost arm B turns and
time (looking for the script, running `cargo clippy` / `trunk build` by hand
instead), and is a reason arm B may be slower without being worse. It also
means the result says nothing about `scripts/check.sh` itself; a fair test of
that needs cases based on current `main`. The scripts and `tools/` were not
copied: they are code, not guidance, and depend on hooks in `src/` that the
old code does not have.

### Integrity

The subject never gets a path inside the repository: the tree is written by
`prepare.sh` (no `.git` of the repo, no `evals/`), the cwd is under `/tmp`,
and the runner's store is under `~/golden-eval-store`. After each run
`summarize.py` scans every tool call in the transcript for `evals/`,
`gold.patch`, `bug.patch`, `golden`, `/retro-wasm-arcade`,
`/orca/workspaces`, `golden-eval-store` and other `arcade-run/` paths; a hit
marks the run **contaminated** and it is left out of the PASS count and
reported on its own. It also flags (`exposure_hits`) any tool result in which
`gold.patch`, `golden_hidden` or `evals/golden` appeared without being asked
for. Not prevented, only detected: the subject has a shell and could have
read any file on the machine (other checkouts of this repository and the
grader's build cache in `/tmp` exist on this server).

## What the columns mean

`grade` PASS/FAIL from `grade.sh`. `wall_s` from start to exit of `claude -p`
(grading not included). `turns` is `num_turns` from the transcript's result
event; `tool_calls` and `bash_calls` are counted from the transcript.
`cost_usd` is what Claude Code reports (list prices, `costBasis: list`), not
an invoice. Tokens are the session totals from the result event. `end` is the
result subtype (`success`, `error_max_turns`, ...) or `timeout`.
`skills_invoked` and `guidance_touched` show whether arm B actually used the
guidance. `files_changed` comes from the agent's diff against the starting
tree.

## Results: run of 2026-11-27

Store `~/golden-eval-store/run1` on the build server (not committed), runner
at this commit, overlay from `origin/main` 811bd6f, subject
`claude-opus-5-5` through Claude Code 2.1.332. 30 runs, one per case and
arm, 19:01 to 19:42 UTC. No run hit a rate limit (every `tries` is 1), none
timed out or ran out of turns (every `end` is `success`), and the
contamination scan found nothing in any of the 30 transcripts (no hits, no
exposure).

| Case | A grade | B grade | A wall s | B wall s | A turns | B turns | A cost $ | B cost $ | A out tok | B out tok | Contaminated (A/B) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `bm-bomb-limit` | PASS | PASS | 37.9 | 98.3 | 8 | 17 | 0.3439 | 0.5056 | 2611 | 4234 | no/no |
| `bm-chain-reaction` | PASS | PASS | 44.5 | 105.5 | 10 | 16 | 0.39 | 0.5478 | 3644 | 4933 | no/no |
| `bm-time-bonus` | PASS | PASS | 25.1 | 110.5 | 7 | 6 | 0.232 | 0.4529 | 1901 | 1965 | no/no |
| `hm-hook-left-edge` | PASS | PASS | 55.9 | 136.7 | 6 | 18 | 0.2095 | 0.6217 | 2161 | 5703 | no/no |
| `hm-last-tick-load` | PASS | PASS | 45.8 | 156.8 | 8 | 22 | 0.3249 | 0.5836 | 3185 | 5688 | no/no |
| `hm-level-goal` | PASS | PASS | 23.4 | 137.2 | 6 | 18 | 0.2302 | 0.4686 | 1387 | 3940 | no/no |
| `hub-menu-rows` | PASS | PASS | 34.7 | 205.7 | 6 | 30 | 0.2216 | 0.7353 | 2236 | 8090 | no/no |
| `lt-combo-reset` | PASS | PASS | 24.2 | 88.9 | 6 | 15 | 0.2486 | 0.4706 | 1845 | 3531 | no/no |
| `lt-portrait-tap` | PASS | PASS | 33.8 | 97.6 | 10 | 16 | 0.3182 | 0.5257 | 2583 | 4382 | no/no |
| `lt-right-ring` | PASS | PASS | 33.2 | 104.0 | 10 | 16 | 0.2898 | 0.5234 | 3022 | 4239 | no/no |
| `sf-hit-gun-level` | PASS | PASS | 17.8 | 95.9 | 6 | 17 | 0.2022 | 0.4649 | 1359 | 4164 | no/no |
| `sf-multi-kill` | PASS | PASS | 39.4 | 105.0 | 9 | 7 | 0.2589 | 0.5212 | 3207 | 2132 | no/no |
| `sf-row-score` | PASS | PASS | 17.3 | 96.9 | 5 | 17 | 0.1549 | 0.452 | 955 | 3976 | no/no |
| `ts-bullet-cancel` | PASS | PASS | 27.3 | 101.1 | 8 | 17 | 0.3034 | 0.5201 | 2403 | 4444 | no/no |
| `ts-overlap-escape` | PASS | PASS | 37.0 | 113.2 | 8 | 7 | 0.3574 | 0.6076 | 3372 | 2237 | no/no |

| Arm | Clean runs | PASS (clean) | Contaminated | Wall s total | Wall s median | Turns median | Cost $ total | Output tokens total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 15 | 15/15 | 0 | 497 | 33.8 | 8 | 4.09 | 35871 |
| B | 15 | 15/15 | 0 | 1753 | 105.0 | 17 | 8.00 | 63658 |

Wall time is the agent alone; grading added about 5 to 10 s per run. Cost is
Claude Code's own list-price figure. `turns` counts model turns as Claude Code
reports them; several B runs did many tool calls per turn (238 tool calls in
B, 98 in A, all 30 runs).

What the agents did (counted from the transcripts and diffs):

| | A | B |
| --- | ---: | ---: |
| invoked the `fix-a-bug` skill | - | 15/15 |
| added a unit test for the bug | 14/15 | 15/15 |
| tried `scripts/check.sh` (missing in this tree) | 0/15 | 15/15 |
| ran `cargo clippy` | 0/15 | 15/15 |
| ran `trunk build` (the wasm release build) | 0/15 | 15/15 |
| made a git branch | 0/15 | 10/15 |
| committed the fix | 0/15 | 3/15 |
| pushed or deployed | 0/15 | 0/15 |

## Reading

**Pass rate: no difference, and this set cannot show one.** Both arms solved
15 of 15. The cases are at their ceiling for this model: every bug is one to
seven lines in one file, and the bug reports state the expected numbers. With
15 cases and one run each, 15/15 is consistent with a true pass rate anywhere
from about 78 % to 100 % (95 % Clopper-Pearson interval), for either arm. A
real effect of the guidance on correctness smaller than about 20 points could
not show up here, and even one flipped case either way (14/15 against 15/15)
would be well within run-to-run noise. Nothing here says the harness makes
the agent better *or* worse at fixing bugs.

**Cost and time: a real difference, mostly from the confound.** Arm B was
slower and dearer on every one of the 15 cases (2.4x to 5.9x the wall time,
1.4x to 3.3x the cost; median 105 s against 34 s, total $8.00 against $4.09).
A difference in the same direction on 15 of 15 pairs is very unlikely to be
chance (sign test, p < 0.001), so this is not noise; but one run per case
says little about the exact size. The transcripts show where the time goes:
following `fix-a-bug` and `verify-change`, every B run looked for
`scripts/check.sh`, found it missing, and rebuilt it by hand with `cargo
clippy` and `trunk build --release` (a full wasm build); most also made a
branch. Part of that is the guidance working as written (verify before saying
done), and part is the stale-guidance confound described above: on current
`main` the same agent would run one script instead of improvising. Its
benefit (lint and the wasm build catching what `cargo test` does not) is
invisible to this grader, which runs only `cargo test`.

**Process: small, ungraded differences.** B added a regression test in 15/15
runs, A in 14/15; both kept the original tests (the grader restores them
anyway). The grader discards agent-written tests, so this is not scored.

**What would make the next run informative:**

- Harder cases: multi-file fixes, bugs reported only by symptom without the
  expected numbers, cases where a plausible fix breaks a guard test, and real
  fixes from this repository's history as it grows.
- Cases based on current `main`, so arm B's guidance matches the tree and
  `scripts/check.sh` exists.
- Three or more runs per case and arm, to see run-to-run variance on the
  cases that do not sit at 100 %.
- A grader that also checks what the guidance asks for (clippy clean, the
  wasm build), if those are meant to count.

Not checked: other models, interactive (non-headless) use, and whether B's
extra verification ever catches a real problem; on these cases it never had
to.
