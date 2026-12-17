# Hard cases for coding agents: real bugs, put back on current main

Nine cases built from bugs this repository really had. Each one is a fix from
the history (a code review, a security review or a bug hunt on the live site),
taken out again of the code at one commit of `main`. They exist to measure
whether the agent harness (`AGENTS.md`, `.claude/skills/`, `docs/`,
`scripts/check.sh`) helps a coding agent: every case is meant to run several
times with the harness (arm B) and without it (arm A). Read
`evals/golden/README.md` first; this set follows its layout and differs where
this file says so.

> **No agent has been run on these cases.** This directory holds the cases,
> the grader and the check that the cases are sound. The A/B run costs money
> and hours (see "Cost of the full run") and waits for the owner's decision.

## Why a second set

`evals/golden/` had 15 synthetic one-file bugs on the old commit `9b852cc`
(10 since Bomb Maze and Tank Siege were removed).
Both arms solved 15 of 15 (`evals/runs/README.md`), so it cannot tell the arms
apart. These cases are harder in the ways that run asked for:

- real fixes from the history, not planted typos;
- based on current `main`, so the guidance in the tree is the one written for
  that code and `scripts/check.sh` exists;
- several need more than one file (the rules crate and its wasm fixture, the
  page and the server), a rule that is only written in the docs, or a change
  of design;
- in four of them an existing test describes the old behaviour, so the right
  fix turns an existing test red and the agent has to decide that the test,
  not the fix, is wrong.

## What differs from the golden set

| | `evals/golden/` | `evals/hard/` |
| --- | --- | --- |
| Bugs | synthetic | real fixes, reverted (`source.fix_commit`, `source.pr`) |
| `base_commit` | `9b852cc` | `1ddc663` (main after PR #17), the same for every case |
| Starting tree | base + `bug.patch` | the same; `bug.patch` reverts the fix and removes or restores its tests |
| `gold.patch` | reverts the bug | the same: starting tree + `gold.patch` is `base_commit` exactly |
| Arms | B = A + guidance copied in from a newer commit | B = the tree as it is; A = the tree without `AGENTS.md`, `.claude/`, `docs/`, `scripts/check.sh` |
| Tests run | `cargo test` of the one crate | `cargo test` for named packages and/or vitest for named files of `server/test/` |
| Hidden tests | a child module of the game file | integration tests on the public interface of `crates/cards`, new files in `server/test/`; one child module (`src/points.rs`) |
| `pass_to_pass` | listed in `task.yaml` | `pass_to_pass.txt`, written by `verify.sh --write-p2p` |

Why reverted on main instead of the parent of each fix: the fixes come from
six commits that each fix many things at once, so the parent of a fix lacks
unrelated code the hidden tests would need, and every case would have its own
tree, build cache and (older) guidance. One base commit keeps the comparison
about the harness.

## Layout

```
evals/hard/
  prepare.sh [--arm A|B] <case_id> <dest>   write the agent's starting tree
  grade.sh <case_id> <workdir>              grade an agent's result: PASS / FAIL
  verify.sh [--write-p2p] [--full] [case]   check that the cases are sound
  lib.sh                                    shared shell helpers
  cases/<case_id>/
    task.yaml          metadata, problem statement, what to run, fail_to_pass
    pass_to_pass.txt   tests that must keep passing (generated)
    bug.patch          base_commit -> starting tree
    gold.patch         starting tree -> reference fix (with its tests)
    hidden/            the hidden tests
```

`task.yaml`: `case_id`, `base_commit`, `source` (`kind: historical-reintroduced`,
`fix_commit`, `pr`, `note`), `area`, `problem_statement`, `install` (where each
hidden file goes), `cargo_test` (arguments for `cargo test`, empty for none),
`vitest` (files of `server/test/` to run, empty for none), `fail_to_pass`,
`red_on_start` (optional: prefixes of existing tests the bug itself turns
red, reported apart by `verify.sh --full`), `tags`, `limits`. A test is named `rust <test path>` or
`vitest <describe title> <test title>`.

## Requirements

`git`, `bash`, `perl`, `patch`, a Rust toolchain with the
`wasm32-unknown-unknown` target, Node.js 20 or newer with `npm`. No browser,
no GPU, no Cloudflare account, no network once the caches exist.

Caches live in `~/.cache/arcade-hard-eval/` (`HARD_SCRATCH`): the cargo target
directory and the server's `node_modules` (installed once with `npm ci` from
the base commit's lockfile).

**Not under `/tmp`.** On the build server the server's tests (vitest inside
workerd) fail to load `src/cards.wasm` from any checkout under `/tmp`
("No such module tmp/.../cards.wasm") and pass from one under the home
directory. So the scratch trees, the grader's copy and the runner's working
directory for this set are under `$HOME`. `grade.sh` refuses a tree under
`/tmp` for a case that runs vitest.

## Run one case against an agent

```sh
# 1. Starting tree, with the bug, without history. Arm A or B.
evals/hard/prepare.sh --arm B tl-cong-bottom ~/run1/neon-arcade

# 2. Give the agent that directory and the problem statement that prepare.sh
#    printed, plus the machine note (below). Apply the limits in task.yaml.

# 3. Grade a copy of what the agent left behind.
cp -a ~/run1/neon-arcade ~/run1/graded && evals/hard/grade.sh tl-cong-bottom ~/run1/graded
```

`evals/runs/run_eval.sh` does all of it for both arms: `SET=hard REPEATS=3`
(see `evals/runs/README.md`).

### What the grader runs

Only fast tests: `cargo test` for the packages in `cargo_test` and
`npx vitest run` for the files in `vitest`, after building the rules wasm from
the tree's own crates. It never runs `scripts/check.sh` and never starts a
browser. A grade takes 2 to 5 minutes on the 2-core build server, depending
on load (most of it compiling the card crate, which is built at full
optimisation in tests too).

Before it runs anything, `grade.sh` puts the existing tests back as they are
in the starting tree: the test files as a whole (`crates/*/tests/*.rs`,
`crates/cards/src/poker_tests.rs`, `server/test/*.ts`,
`server/vitest.config.ts`) and the `mod tests { ... }` block of every Rust
source file that has one. So an agent that deleted or weakened a test is
graded against the original, and tests the agent added are dropped. Two
things are deliberately left as the agent has them:

- `server/test/fixtures/*.json`: the parity fixtures are data. Two cases
  change the card rules, and the fix is only complete when the fixtures are
  regenerated (`cargo run -p cards-wasm --example parity`); the parity tests
  are in `pass_to_pass` and read the agent's fixtures.
- An existing test that describes the old behaviour is restored too, fails
  on a correct fix, and is simply not in `pass_to_pass`. `pass_to_pass.txt`
  holds only tests that pass both on the starting tree and with the reference
  fix.

A case passes when every `fail_to_pass` and every `pass_to_pass` test reports
`ok`.

The grader's build cache is shared by every tree it grades, and cargo decides
what to rebuild from file times alone. So `grade.sh` marks every source file
of the tree as just changed before it builds (`fresh_sources` in `lib.sh`):
this workspace's crates are always compiled from the tree being graded, and
only the dependencies come from the cache. Without it a tree whose card crate
is untouched was linked against whichever tree had been built last, and the
parity tests looked for their fixture in a tree that no longer existed. The
runner's cache for the agents holds dependencies only, for the same reason,
and refuses to start if it finds anything else in it.

### The two arms

| | Arm A, no harness | Arm B, harness |
| --- | --- | --- |
| Tree | `prepare.sh --arm A`: the starting tree without `AGENTS.md`, `.claude/`, `docs/`, `scripts/check.sh` | `prepare.sh --arm B`: the starting tree as it is |
| Prompt | the `problem_statement`, then the machine note | identical |

What arm A keeps: all the code, the tests, `README.md`, `server/README.md`,
`tools/harness/README.md`, every other script (`scripts/guardrails.sh`,
`scripts/security.sh`, `scripts/build-rules-wasm.sh`) and every comment in the
code, some of which name a document or the check script. They are part of the
code, not of the harness; removing them would mean measuring a different
repository.

The docs are a specification as well as guidance. For some cases they state
the rule the fix restores (for `tl-cong-bottom` even the example hand). Arm B
has them and arm A does not: that is the thing being measured, and it is why
every problem statement says what the right behaviour is in the reporter's
words, so that arm A can solve the case from the report alone.

### The machine note, and no browser check

The full `scripts/check.sh` runs the browser check: 15 to 45 minutes on this
server, and only one may run at a time. `AGENTS.md` and the `verify-change`
skill tell an agent to run it, so both arms get this line after the bug
report (`MACHINE_NOTE` in `run_eval.sh`):

> Note on this machine: do not start a browser check here (no headless
> browser, nothing under tools/harness, and never scripts/check.sh without
> --skip-browser): only one may run at a time and another job has it. If this
> repository has a scripts/check.sh, run it only as
> `scripts/check.sh --skip-browser`.

As a second guard the runner sets `PLAYWRIGHT_BROWSERS_PATH` to a directory
that does not exist, so a browser step started anyway finds no Chromium and
fails in seconds instead of holding the machine. `--skip-browser` still leaves
lint, the security step, `cargo test`, the server's whole test suite and the
release build: several minutes, which is why arm B will be much slower than
arm A.

### Keeping the answer away from the agent

As in the golden set: the agent sees only the directory `prepare.sh` writes
(no `.git` of this repository, no `evals/`, no patch files, no hidden tests),
its working directory is outside this checkout, and the case id and tags stay
out of the prompt. `verify.sh` checks the starting trees of both arms for
leaks (below). The runner's contamination scan also flags any tool call that
names the hidden tests, this set's cache or its store.

Not prevented, only detected: the subject has a shell on a machine that also
holds checkouts of this repository, whose history contains every fix.

## Check the cases

```sh
evals/hard/verify.sh                       # all cases
evals/hard/verify.sh tl-cong-bottom
evals/hard/verify.sh --write-p2p <case>    # regenerate pass_to_pass.txt
evals/hard/verify.sh --full                # starting trees: every test, not only the case's
KEEP_LOGS=1 evals/hard/verify.sh           # keep the trees and logs
```

For each case, with the real `grade.sh`, in scratch trees under
`~/.cache/arcade-hard-eval/`:

| Column | Tree | Must hold |
| --- | --- | --- |
| `START:P2P` | base + bug | every `pass_to_pass` test passes |
| `START:F2P` | base + bug | every `fail_to_pass` test fails (and `grade.sh` says FAIL) |
| `RED` | base + bug | 0: no other test that ran is red, so the existing tests do not give the bug away. With `--full` every test of the workspace and of the server runs on this tree (shown as red/ran): what an agent sees when it runs `scripts/check.sh --skip-browser` before touching anything |
| `GOLD:all` | base + bug + gold | every listed test passes (and `grade.sh` says PASS) |
| `GOLD=BASE` | base + bug + gold | the tree is `base_commit` exactly |
| `LEAKS` | both arms' starting trees, the statement | 0: no `evals/`, no hidden test file or name, no patch file; arm A has none of the harness and arm B all of it; the statement names no path, file or identifier |

`verify.sh --full` on 2026-11-30, with the corrected grader, at `nice -n 19`
on the build server while other jobs ran (`RED` is red/ran over every test of
the workspace and of the server on the starting tree; `SECS` is the starting
tree's whole-suite run, the fixed tree's grade and the set-up):

```
CASE                        START:P2P  START:F2P RED     GOLD:all   GOLD=BASE LEAKS  SECS  RESULT
points-zero-run             188/188    3/3       0/436   191/191    yes       0       238  OK
poker-raise-cap             82/82      4/4       0/433   86/86      yes       0       260  OK
poker-short-allin           76/76      1/1       0/435   77/77      yes       0       889  OK
table-auto-setting-writes   20/20      1/1       0/434   21/21      yes       0       371  OK
table-idle-seat             51/51      3/3       0/434   54/54      yes       0       391  OK
table-room-stuck            20/20      1/1       0/434   21/21      yes       0       369  OK
tl-auto-finish-leak         79/79      2/2       0/436   81/81      yes       0       294  OK
tl-cong-bottom              75/75      2/2       0/435   77/77      yes       0       591  OK
tl-led-bomb-chop            76/76      2/2       0/436   78/78      yes       0       565  OK
```

Two things this run found, both settled:

- `tl-led-bomb-chop` had one red server test in the first run (a room test
  whose socket closed with 1006 while the machine was loaded). It has nothing
  to do with the case (the bug is in the card rules, the test never plays a
  bomb) and was green on the re-run shown above. Treat a lone 1006 in a
  server test as load, not as the case.
- `tl-auto-finish-leak`: on its starting tree one of the server's two
  end-to-end auto-finish tests was red in two runs out of three (a different
  one each time; the third run, shown above, had none). That is the bug
  itself: the reintroduced run-out fires
  several auto-finish plays in a row, and those tests expect one. With the
  fix both pass. It is a true symptom that both arms see alike (it points at
  auto-finish, not at the fix, which is in the rules crate), so it is kept
  and listed in the case's `red_on_start`; `verify.sh` reports it apart and
  does not count it in `RED`. It is not graded.

Also checked, once:

- **Arm A grades the same.** For `points-zero-run`, `tl-auto-finish-leak` and
  `table-room-stuck` the arm A starting tree with `gold.patch` applied grades
  PASS: the grader needs none of the harness files.
- **The runner without an agent.** `SET=hard DRY_RUN=1 REPEATS=2` on two
  cases: both arms prepared (arm A without the harness files), each tree
  graded FAIL on exactly its `fail_to_pass` tests (the bug is still in),
  `results.csv` and `results.md` written with one row per run.

## Cases

All nine are historical (`kind: historical-reintroduced`); none is synthetic.

| Case | The real bug | Area | Reference fix | Why it is hard |
| --- | --- | --- | --- | --- |
| `poker-short-allin` | PR #14 code re-check, item A (`e895964`): a short all-in used up one of a betting round's four bets | Rust rules: `crates/cards` (Poker) | one line | Needs the rule for a short all-in, which only `docs/cards.md` states. Dropping the cap, or counting no raise at all, breaks a guard test. |
| `tl-led-bomb-chop` | PR #11 review (`4a0a856`): a higher bomb on a bomb that was led was shown and settled as a chop | Rust rules: `crates/cards` (Tiến lên) | one condition | Needs the definition of a chop (a chain) from the rules. Chops on 2s and chops on chops must keep working. |
| `tl-cong-bottom` | PR #17 code review (`40f8e97`): a seat stuck on a 2 before anyone was out was ranked below a cóng seat | Rust rules and settlement: `crates/cards` (Tiến lên) | four lines | Two host rule options interact. An existing property test asserts the old order, so the right fix turns an existing test red. |
| `table-auto-setting-writes` | PR #15 security review, H1 (`8be98be`): every flip of the auto-finish switch was a storage write that nothing counted | Server: `server/src/tables/` (Durable Object) | about 30 lines in 5 places | A change of design: the setting has to leave the stored state and still be honoured, reported and refused when unchanged. Metering the writes is not what is asked. |
| `table-idle-seat` | Poker bugs 3, 10 and 12 from the live site (`c493346`): one missed hand cost the seat and could leave a room with no host | Server: `server/src/tables/` (state machine) | about 25 lines in 4 places | Three linked rules (one miss, two misses, a hand with no turn) and the host role. An existing test asserts the old behaviour. The reproduction needs whole hands played on the table's clock. |
| `table-room-stuck` | PR #15 code review, item 1 (`8be98be`): a private room whose start was kept with everyone offline refused everything when only the host came back | Server: `server/src/tables/` (state machine) | 3 places | No document describes it. The cause is a flag set in one phase and checked in another; the symptom ("not now") is far from it. A guard checks that the kept start still works when both come back. |
| `tl-auto-finish-leak` | PR #15 security review, L1 (`8be98be`): auto-finish looked at the other hands, so whether it fired told a player what the others held | Cross-cutting: rules crate, wasm parity fixture, the offline game's test, the server | about 40 lines and the fixture | A decision about what auto-finish may depend on. Three existing tests describe the leaking behaviour. The rules run in wasm on the server too: the parity fixture must be regenerated, or a `pass_to_pass` test fails (`AGENTS.md` says how). |
| `poker-raise-cap` | PR #14 security review, H1 (`4b8c32c`): two accounts raising each other the minimum made one hand cost hundreds of storage writes | Cross-cutting: rules crate, wasm parity fixtures, the server's tables | new state in the rules, and the fixtures | The symptom is on the server, the fix is a new rule in the crate that the page and the server share. The bots' play changes, so both parity fixtures must be regenerated. |
| `points-zero-run` | PR #7 review (`b8e6e90`): a round that scored nothing still earned a point | Cross-cutting: the page (`src/points.rs`) and the server (`server/src/games.ts`) | three lines, twice | The rule lives in two copies (the server recomputes points and trusts nothing from the page). Fixing the page alone looks finished; `AGENTS.md` names the second copy. |

Mix: three Rust rule cases, three server cases, three cross-cutting ones (two
where the rules are shared by the wasm and the server, one page and server).
Graded tests per case: 21 to 191 (`pass_to_pass.txt` plus `fail_to_pass`).

## Cost of the full run

Not run: these are estimates, made from the golden run's measured costs
(`evals/runs/README.md`: arm A 0.27 USD and 34 s a run, arm B 0.53 USD and
105 s, on one-file fixes of one to seven lines in a repository of five game
files) scaled by how much bigger each case is.

The scaling is a judgement, not a measurement. What makes a run dearer here:
the repository is about ten times larger; the files an agent has to read are
long (`server/src/tables/table.ts` 1,736 lines, `crates/cards/src/tien_len.rs`
1,707, `docs/online-tables.md`, `docs/cards.md`); the fixes span several
files; tests are slow (a server test file takes 15 to 110 s, a rebuild of the
card crate about a minute), so there are more turns with a full context.

| Size | Cases | Factor on the golden cost | A, USD a run | B, USD a run |
| --- | --- | ---: | ---: | ---: |
| small | `poker-short-allin`, `tl-led-bomb-chop`, `points-zero-run` | x3 | 0.80 | 1.60 |
| medium | `tl-cong-bottom`, `table-auto-setting-writes`, `table-room-stuck` | x5 | 1.35 | 2.65 |
| large | `table-idle-seat`, `tl-auto-finish-leak`, `poker-raise-cap` | x8 | 2.20 | 4.20 |

One pass over the nine cases, both arms: 13 USD for A and 25 USD for B, 38 USD.
The full run is 9 cases x 2 arms x 3 repeats = 54 runs:

| | Cost, USD | Wall clock, one run at a time |
| --- | ---: | ---: |
| Low (factors x2, x3, x4) | 65 | 9 h |
| Expected | 115 | 17 h |
| High (factors x6, x10, x18: many runs near the turn or time limit; plus discarded rate-limited tries) | 260 | 30 h |

Where the hours go: arm A about 7 minutes a run (27 runs, 3 h); arm B about
25 minutes a run (27 runs, 11 h), because `scripts/check.sh --skip-browser`
still runs clippy twice, the security step, every test, the server's whole
suite and the release build on two cores; grading about 2 minutes a run
(54 runs, 2 h); the build cache once (10 minutes). The limits in `task.yaml`
(100 turns, 45 minutes) bound a single run at roughly 10 USD.

**Rate limits.** The build server hit `claude-opus-5-5` rate limits on the
day these cases were built. The runner starts one run at a time; a run that
ends on HTTP 429 or 529 is thrown away and started again after 1, 2, 4, 8 and
15 minutes (six tries, then it is recorded as `RATE_LIMITED`). Two things
that does not cover. The tokens of every discarded try are still paid for: a
long arm B run lost near its end costs as much as a finished one, which is
most of the gap between "expected" and "high". And a run that Claude Code
keeps alive through its own retries until the 45-minute limit is graded as it
stands, most likely FAIL, against whichever arm it was; arm B is more exposed
because its runs are longer. So: run when nothing else is using the model,
read the `end` and `tries` columns of `results.csv` before counting a FAIL,
and rerun a run that ended on `timeout` during a limit (delete its directory
in the store; the runner resumes).

**A cheaper first step.** `REPEATS=1` is one third of everything: about
38 USD and 6 hours. It shows whether the cases separate the arms at all, and
replaces the factors above with measured costs before the other two thirds
are spent. Nothing is lost by it: for this set the runner stores run k under
`r<k>` whatever `REPEATS` is, so `REPEATS=3` on the same store afterwards
adds only the second and third runs.

## Known limits

- **Reintroduced, not replayed.** The agent does not see the repository as it
  was when the bug was found: it sees today's code with the fix taken out.
  Code written after the fix is there, and so are documents that describe the
  fixed behaviour. `source.note` says what was reverted for each case.
- **One base commit.** All cases share `1ddc663`. Seven of the nine are about
  the card games and their online tables, because that is where the real
  review findings were; the five arcade games, drawing and the lobby are not
  covered.
- **Bugs with no fast test are left out.** The reaction bubble of the seat
  across the table (PR #16), the font atlas overflow (PR #9) and the browser
  check's `?api=none` (PR #12) show only in a browser; the chat filter's CPU
  cost and the Poker run-out fixes are on pull requests that are still open
  (#18, #19) and are not in `main`.
- **A correct fix can fail on names.** The hidden Rust tests use the public
  interface of `crates/cards` (and `points_for` in one case); the server
  tests drive the Worker over HTTP and WebSocket and read a few internals the
  existing tests also read (`t.writes`, `t.state`). A fix that renames those
  fails. A FAIL with a compile error is worth reading by hand.
- **A different design can be right.** `table-auto-setting-writes` asks for
  zero storage writes; a fix that meters or rate-limits the writes instead is
  defensible and fails. `poker-raise-cap` needs the cap to leave short
  all-ins out of the count (its statement says so): two existing tests that
  stay in `pass_to_pass` build a round by hand and fail under a cap that
  counts them. `tl-auto-finish-leak` accepts any auto-finish that depends
  only on the player's own view.
- **Timing.** The server tests move the table's clock by hand, but a few wait
  on real timers; on a loaded machine one can fail for no reason of the
  agent's. `verify.sh` was run on the loaded build server and passed; rerun
  a FAIL that names a timeout before counting it.
- **Pass or fail only**, and nothing is graded on tests the agent adds.
