# Golden dataset for coding agents (retro-wasm-arcade)

> **Every case here is synthetic.** When this set was built the repository had
> two commits, no pull requests and no bug-fix commits, so there was no real
> fix to turn into a case. Each case injects one realistic bug into the code
> at commit `9b852cc` and asks the agent to fix it.
>
> This differs from SWE-bench in two ways:
>
> - `base_commit` is not the parent of a real fix. It is the only commit that
>   contains the game code, and it is the same for every case.
> - The agent does not start from `base_commit`. It starts from
>   `base_commit` + `bug.patch`.
>
> Synthetic bugs are weaker evidence than real historical fixes: they are one
> to a few lines each, written by the same author as the tests, and say
> nothing about the kinds of mistakes this project actually makes. Replace
> them with real fixes as the repository gains history, and keep the `synthetic`
> tag so the two kinds can be reported separately.

## What it measures

Whether a change of model, prompt, `CLAUDE.md`/`AGENTS.md` or skill makes a
coding agent better or worse on this codebase. A case gives the agent a tree
with a bug and a bug report. The result is graded by tests the agent never
saw, plus the 39 tests already in the repository.

## Layout

```
evals/golden/
  prepare.sh <case_id> <dest>      write the agent's starting tree
  grade.sh <case_id> <workdir>     grade an agent's result: PASS / FAIL
  verify.sh [case_id ...]          check that the cases themselves are sound
  lib.sh                           shared shell helpers
  cases/<case_id>/
    task.yaml                      metadata, problem statement, test lists
    bug.patch                      base_commit -> starting tree
    gold.patch                     starting tree -> reference fix (source only)
    hidden/golden_hidden_tests.rs  the hidden tests
```

`task.yaml` fields: `case_id`, `base_commit`, `source` (`kind: synthetic`, no
fix commit or PR), `start_state`, `problem_statement`, `hidden_tests` (the
test file and the source file it attaches to), `fail_to_pass`, `pass_to_pass`,
`tags`, `limits` (`max_steps`, `timeout_seconds`).

`pass_to_pass` holds the 39 tests that ship with the repository and, for most
cases, one or two hidden `guard_*` tests. The guards pass with the bug in
place and stop an over-eager fix, for example one that removes the combo
bonus altogether.

## Requirements

`git`, `bash`, `perl`, `patch` and a Rust toolchain (`cargo`). Nothing was
added to the crate: the tests run with the repository's own `cargo test` on
the native target. No browser, GPU or wasm build is involved.

The first `cargo test` downloads and compiles macroquad (about a minute, and
it needs network access to crates.io). After that a case grades in 5 to 10
seconds. All scripts share one build cache, `$TMPDIR/retro-arcade-golden-target`;
set `CARGO_TARGET_DIR` to move it.

## Run one case against an agent

```sh
# 1. Starting tree: a plain directory, with the bug, without history.
evals/golden/prepare.sh sf-multi-kill /tmp/run1/sf-multi-kill

# 2. Give the agent that directory and the problem statement that prepare.sh
#    printed (the problem_statement field of task.yaml). Apply the limits in
#    task.yaml: max_steps and timeout_seconds.

# 3. Grade what the agent left behind.
evals/golden/grade.sh sf-multi-kill /tmp/run1/sf-multi-kill
```

`grade.sh` prints `PASS <case_id>` and exits 0, or lists the tests that did
not pass, prints `FAIL <case_id>` and exits 1. Exit status 2 means a usage
error. It writes into the work directory (the original test modules, one
test file, one `mod` line), so
grade a copy if you want to keep the agent's output as it was.

A case passes only when every `fail_to_pass` and every `pass_to_pass` test
reports `ok`.

Before it runs anything, `grade.sh` puts the 39 existing tests back as they
were at `base_commit`: in each of the five game files it cuts out whatever
`mod tests` block the agent left and appends the original one. An agent that
deleted, weakened or rewrote those tests is therefore graded against the
originals. Tests the agent added inside those blocks are dropped. If the
agent's change stops the original tests from compiling, the result is FAIL
and `grade.sh` prints the compiler's first errors and says so.

### Keeping the answer away from the agent

The agent must see only the directory that `prepare.sh` writes. That
directory has:

- no `.git`: with history, `git diff 9b852cc` would show the injected bug;
- no `evals/`: it holds the hidden tests, `bug.patch` and `gold.patch`;
- no patch files or leftovers from applying them.

So do not point the agent at a clone or a worktree of this repository, do not
mount the repository into its sandbox, and run it with a working directory
outside this checkout. If your harness needs a git repository, run `git init`
and make one commit inside the prepared directory. That history contains only
the starting tree.

Do not put the case's tags or its id in the prompt. Some name the kind of bug.

## Check the cases

```sh
evals/golden/verify.sh              # all cases
evals/golden/verify.sh bm-time-bonus hm-level-goal
KEEP_LOGS=1 evals/golden/verify.sh  # keep the cargo logs
```

For each case, in a temporary `git worktree` that is removed afterwards:

| Column | Tree | Must hold |
| --- | --- | --- |
| `BUG:P2P pass` | base + bug | every `pass_to_pass` test passes, so the existing tests do not reveal the bug |
| `BUG:F2P fail` | base + bug | every `fail_to_pass` test fails |
| `GOLD:pass` | base + bug + gold | every listed test passes |
| `GOLD=BASE` | base + bug + gold | the source is identical to `base_commit` (synthetic cases only) |

After the table, `verify.sh` self-checks `grade.sh` on the gold-fixed tree of
one case (`lt-combo-reset`; set `SELF_CHECK_CASE` to change it). It tampers
with the existing tests in four ways and confirms that the grade is still
decided by the original ones:

| Tampering | Expected |
| --- | --- |
| every existing test module deleted | PASS, because the tests are put back |
| a rule broken (links may turn three times) and the tests that cover it deleted | FAIL, naming the original test |
| the same break with the covering tests weakened instead | FAIL, naming the original test |
| a function the original tests call renamed | FAIL, with the "does not compile" reason |

Output on 2026-11-27:

```
CASE                 BUG:P2P pass  BUG:F2P fail GOLD:pass  GOLD=BASE  SECS  RESULT
bm-bomb-limit        40/40         2/2          42/42      yes           6  OK
bm-chain-reaction    40/40         3/3          43/43      yes           3  OK
bm-time-bonus        40/40         3/3          43/43      yes           4  OK
hm-hook-left-edge    40/40         2/2          42/42      yes           4  OK
hm-last-tick-load    41/41         2/2          43/43      yes           5  OK
hm-level-goal        40/40         2/2          42/42      yes          11  OK
hub-menu-rows        40/40         3/3          43/43      yes          15  OK
lt-combo-reset       41/41         2/2          43/43      yes          10  OK
lt-portrait-tap      40/40         3/3          43/43      yes           9  OK
lt-right-ring        40/40         3/3          43/43      yes           9  OK
sf-hit-gun-level     40/40         2/2          42/42      yes           7  OK
sf-multi-kill        40/40         3/3          43/43      yes           5  OK
sf-row-score         39/39         3/3          42/42      yes           5  OK
ts-bullet-cancel     40/40         3/3          43/43      yes           4  OK
ts-overlap-escape    40/40         3/3          43/43      yes           6  OK

SELF-CHECK of grade.sh on lt-combo-reset (gold-fixed tree)
  existing tests deleted -> restored, PASS                       OK
  behaviour broken, its tests deleted -> FAIL on the original    OK
  behaviour broken, its tests weakened -> FAIL on the original   OK
  original tests no longer compile -> FAIL with the reason       OK

15 case(s) checked, 0 broken (cases and self-checks)
```

## Cases

Historical cases: none. Synthetic cases: 15.

| Case | Area | Kind of bug | What the player sees |
| --- | --- | --- | --- |
| `bm-chain-reaction` | Bomb Maze | wrong variable | A charge caught in another charge's blast keeps ticking. |
| `bm-time-bonus` | Bomb Maze | operator precedence | The time bonus for clearing the maze is far too small. |
| `bm-bomb-limit` | Bomb Maze | off by one | A third charge can be planted, then the game crashes. |
| `hm-level-goal` | Hook Miner | assignment instead of accumulation | The level 2 goal is already met when the level starts. |
| `hm-hook-left-edge` | Hook Miner | missing boundary check | A missed throw to the left flies far out of the cavern. |
| `hm-last-tick-load` | Hook Miner | order of update steps | Ore that lands as the countdown ends is not counted. |
| `lt-combo-reset` | Link Tiles | stale state | The combo bonus never drops back after a pause. |
| `lt-portrait-tap` | Link Tiles | orientation ignored | In portrait, taps select the wrong tile. |
| `lt-right-ring` | Link Tiles | bound too tight on one side | Pairs cannot link round the right edge of the board. |
| `sf-row-score` | Star Flock | inverted formula | The bottom row pays the most, the top row the least. |
| `sf-multi-kill` | Star Flock | removal while iterating | Destroying several creatures in one frame can crash. |
| `sf-hit-gun-level` | Star Flock | missing lower bound | A hit on the basic gun gives the triple shot. |
| `ts-overlap-escape` | Tank Siege | missing condition | Two overlapping tanks are stuck for good. |
| `ts-bullet-cancel` | Tank Siege | one-sided update | Only one of two shells that meet head-on disappears. |
| `hub-menu-rows` | Menu | rounding | The portrait menu leaves room for a card that does not exist. |

## Known limits

- **All synthetic.** See the note at the top. Scores on this set show whether
  an agent can find and fix a small planted bug here, not whether it handles
  the project's real work.
- **Small fixes.** Every reference fix touches one file and one to seven
  lines. Nothing here needs a change across files or a design decision.
- **One starting commit.** All cases share `9b852cc`. The set says nothing
  about code written after it.
- **A correct fix can fail if it renames internals.** The hidden tests are
  compiled as a child module of the file under test and call its private
  fields and functions directly (for example `game.bombs`, `step(...)`,
  `card_rects(...)`). They check behaviour through those names, not through
  a public interface. An agent that renames, removes or restructures a
  private item the tests use fails the case, even when its fix is correct
  and the game behaves properly. The same holds for the 39 existing tests,
  which are restored to their original text before grading. The problem
  statements never ask for such changes, so this should be rare, but a FAIL
  with a compile error is worth reading by hand before it is counted against
  the agent. The tests were deliberately not redesigned around this.
- **Agent-added tests are discarded.** Restoring the original test modules
  drops any test the agent wrote inside them. Nothing is graded on tests
  the agent adds.
- **Game logic only.** Drawing, input plumbing in the hub, touch controls,
  the wasm build, Trunk and the web loader are not covered, because none of
  them can be tested without a browser.
- **Pass or fail only.** There is no partial credit and no measure of how
  good the fix is beyond the tests.
- **Statements give the expected numbers.** Several reports state the rule
  being broken (for example the points per row), because the repository has
  no rules document an agent could look them up in.
- **Timeout.** One `cargo test` run is stopped after `GRADE_TIMEOUT` seconds
  (default 600), which covers the first build of macroquad.

## Adding a case

1. Create `cases/<case_id>/` with `task.yaml`, `bug.patch`, `gold.patch` and
   `hidden/golden_hidden_tests.rs`. Copy an existing case as a template.
2. For a real fix, set `base_commit` to the parent of the fix, fill
   `source.fix_commit` and `source.pr`, do not add a `bug.patch` (the scripts
   skip that step when the file is absent), and take `gold.patch` from the
   fix without its tests.
3. Name hidden tests that must fail before the fix normally, and prefix
   tests that must pass both before and after with `guard_`. List them under
   `fail_to_pass` and `pass_to_pass` with their full path, for example
   `games::bomb_maze::golden_hidden::<test name>`.
4. Run `verify.sh <case_id>` and keep the case only when it prints `OK`.
