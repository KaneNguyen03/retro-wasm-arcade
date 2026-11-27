---
name: fix-a-bug
description: Fix a bug in the Neon Arcade (a game rule, scoring, an ending, input, the hub, a script). Use when given a bug report, a failing behaviour or a wrong rule. Reproduce it with a failing unit test first, fix the cause, keep existing tests intact, then verify.
---

# Fix a bug

## 1. Find the rule before touching code

- Read the report twice. Write down the expected behaviour in one sentence.
- Find where the rule lives. Game rules are in `src/games/<game>.rs`
  (`update` and its helpers); the menu, HUD, pause, end panel, input merging
  and best scores are in `src/main.rs`; `HighScore`, `Fx`, text and the
  random helpers are in `src/common.rs`.
- Check what the docs promise: the game table in `README.md`, the hint lines
  on the menu card, and the doc comment at the top of the game file. If code
  and docs disagree, the report says which one is wrong; fix that one and
  bring the other in line.

## 2. Reproduce with a failing test

Add a unit test to the `#[cfg(test)] mod tests` of the file that owns the
rule, and watch it fail for the reason in the report:

```sh
cargo test <name_of_the_test>
```

- Name it as a sentence about the behaviour
  (`two_hits_in_one_frame_on_the_last_life_leave_zero_lives`).
- Build the situation by setting fields on `Game::new()`, then call `update`
  with a small `dt` and an `Input`, as the neighbouring tests do. Tests run
  natively: `new`, `reset` and `update` work, `draw` does not.
- Test the behaviour from the report, including its edge: the last life, the
  frame the timer hits zero, two events in one frame, the border of the
  board, zero and maximum values.
- If the bug only shows in a browser (layout, touch, the wasm loading), a
  unit test may be impossible. Reproduce it with
  `node tools/harness/check.js --quick --games <id>` and the screenshots, and
  say that there is no unit test and why.

## 3. Fix the cause

- Change the rule where it is wrong, not the place where the symptom shows.
  Look for the same mistake in sibling code paths (the other axis, the other
  player, the other end of the range) and in the other games.
- Keep the fix small. No refactoring, renaming or reformatting on the way
  (`cargo fmt` is not used here; it would rewrite the whole file).
- Keep the shape of the code stable: do not rename or remove functions,
  constants, struct fields or enum variants, and do not add fields to
  `Enemy`, `Bullet`, `Bomb`, `Monster` or `Item`. Existing and external tests
  build these by name; put new presentation state in the game struct under
  `// Presentation only.`.
- Randomness comes from `common::rnd*`, time from `dt`. Do not read the
  clock.

## 4. Keep every existing test

```sh
cargo test
```

All of it must pass, with the tests as they were. Do not delete, weaken or
`#[ignore]` a test to make room for the fix. If an old test encoded the bug,
change only the assertion that was wrong and say so in the report.

## 5. Verify and report

Follow the `verify-change` skill: `scripts/check.sh`, then the contact sheet
for the screens the fix touches. Report the cause in one sentence, the test
that now covers it, and what was not checked.
