---
name: verify-change
description: Prove that a change to the Neon Arcade works before calling it done. Use after any edit to src/, web/, scripts/, tools/ or the build files, and before a commit, push or pull request. Covers the one check command, reading the contact sheet, and what to report as not checked.
---

# Verify a change

## 1. Run the check

```sh
scripts/check.sh
```

It runs lint and guardrails, `cargo test`, `trunk build --release`, then the
browser check (menu and every game in headless Chromium at four screen sizes).
It prints one `PASS`/`FAIL` line per step and exits non-zero on any failure.

While iterating, use the cheap parts and finish with the full run:

| You changed | Fast loop | Before you say done |
| --- | --- | --- |
| Game rules or logic | `cargo test` (seconds) | `scripts/check.sh` |
| Drawing, layout, input, the hub | `scripts/check.sh --quick` (desktop only) | `scripts/check.sh` |
| Scripts, docs, CI | `scripts/check.sh --skip-browser` | the same |

First use on a machine: `(cd tools/harness && npm ci && npx playwright install chromium)`.
If Chromium cannot be installed, the browser step fails; do not pass
`--skip-missing` to make it green, say that the browser check did not run.

## 2. Read a failure

- `lint`: the line starting `x` names the file. A guardrail hit means an
  image file, a font or sound outside `assets/` or without its licence
  (`docs/assets.md`), or a secret-looking string; fix it, do not silence it.
- `test`: fix the code, not the test. Never delete, weaken or `#[ignore]` an
  existing test to get to green; if a test is wrong, say so and why.
- `build`: includes the wasm size budget. Do not raise the budget to pass.
- `browser`: each failing screen lists its failed checks. Open
  `harness-out/index.html` and look at that cell's screenshots.
  `harness-out/results.json` has the same data.

## 3. Look at the contact sheet

The check proves the arcade loads, draws, takes input, scores, ends and saves.
It cannot see whether a screen looks right. Open `harness-out/index.html`
(rows are screens, columns are screen sizes) and look at every screen you
touched, in all four columns:

- text that is clipped, overlapping, or running under a button
- anything cut off at the field edge or hidden behind the touch pad
- the phone-portrait and phone-landscape columns, not only the desktop
- the `-played`, `-lost` and `-won` pictures: HUD, end panel, score
- frame time per screen compared with the other games (report it; under the
  software renderer it is not a pass or fail)

## 4. Report honestly

Say what you ran and what it printed. Then list what was **not** checked.
The harness never covers:

- real phones and tablets, and any browser other than Chromium (iOS Safari
  in particular)
- 60 fps on a real GPU: the check uses a software renderer
- endings the play scripts do not reach (see the table in
  `tools/harness/README.md`); those rest on unit tests
- how the sound sounds: the check proves audio unlocks on the first input
  and effects are played (`window.arcadeAudio`), not that they sound right;
  listen in a browser, and on iOS Safari if you touched `web/arcade_audio.js`
- how the glow looks on a real GPU (the check pins it on with `?glow=1`;
  real devices switch it off by themselves when frames are slow)
- anything about how the game feels to play

"Verified" means: `scripts/check.sh` exited 0 on this commit and you looked
at the affected screens. Anything less is "not verified", with the reason.

Do not deploy and do not merge to `main` as part of verifying.
