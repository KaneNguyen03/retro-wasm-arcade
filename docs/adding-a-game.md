# Adding a game

A small game at `/choi/` is not added this way: see
[ADR 0018](adr/0018-small-games-in-one-package.md).

A game is one Rust file that implements `ArcadeGame`. The hub (`src/main.rs`)
owns the window, the lobby, the HUD bar, the pause sheet and results card, input, touch
controls and best scores; a game only keeps its rules and draws its field.

## The owner's rules

These are not negotiable, and `scripts/check.sh` enforces the second one.

1. **Original games.** A familiar genre and familiar mechanics are fine. The
   name, characters, art, levels and look of an existing commercial game are
   not, and renaming a copy does not make it original. Pick your own theme,
   your own cast and your own layout.
2. **No images.** Everything is drawn with shape and text calls. Fonts and
   sounds may be files only in `assets/fonts/` and `assets/sounds/` with an
   open licence next to them (`docs/assets.md`); a game should not need
   either: it uses the hub's font and the effects in `src/sound.rs`.
3. **Free services only**, and nothing that touches the apex domain
   `tropicalphim.com`.

## Quick start

```sh
scripts/new-game.sh ember_run "Ember Run"
scripts/check.sh --quick
```

The script writes `src/games/ember_run.rs` (a small playable placeholder: a
net that chases a spark), writes `tools/harness/plays/ember_run.js`, and adds
the game to `src/games/mod.rs`. Four more steps let the game earn points
and show in the hub, and the check fails until they are done:

1. Add the id to `GAME_IDS` in `crates/proto/src/lib.rs`, in the order of
   `all()`.
2. Run `scripts/gen-proto.sh` and commit the files it writes.
3. Give the game its limits in `GAME_RULES` in `crates/core/src/lib.rs`,
   at its place in `GAME_IDS` (`docs/backend.md` says how each number is
   chosen): `crates/core` does not build until then.
4. Give it one line for the hub's featured card: an `S::Line…` key in
   English and Vietnamese in `src/i18n.rs`, returned by `i18n::game_line`.

Then the check passes, and you replace the placeholder with your design.

Doing it by hand is the same three things: the game file, a `pub mod` line
and a `Box::new(...)` entry in `all()` in `src/games/mod.rs`. `all()` is the
only list of the hub's games. The menu, the best-score store, the test hooks and the browser
check all read it, and the order in it is the menu order.

The lobby lays the cards out for any number of games (`lobby::grid`). The number
keys are `1` to `9`, then `0` (the `keys` array in `Lobby::frame`): the games
in the order of `all()`, without cờ caro, which has a tile of its own, then the
page cards of `src/page_card.rs`. All ten are taken today, so one more game
moves the page cards on and leaves the last one to a click or tap; a test in
`src/page_card.rs` fails until you decide. The hint `S::HintKeys` names no
count. Update the table in `README.md`. Add the game's two controls
lines in Vietnamese to `game_hint_vi` in `src/i18n.rs`; without them the
desktop's featured card shows the English lines in both languages. Add its one line for the featured card
(an `S::Line…` key in English and Vietnamese) to `i18n::game_line`, and
return the day it joins from `added()` (`games::day(y, m, d)`) so the hub
tags it New for two weeks; `contract.rs` fails without the line.

## Words inside the game

Every word the game draws (banners, popups, the pad button, the status
names, the end reason) is an `S::` key in `src/i18n.rs` with English and
Vietnamese; only the title stays English. Numbers go in with `i18n::fill`
(`{}` in the template). Headlines over live play (a wave starting, the
game ending) use `common::banner`, which puts a dark plate behind them so
they read over anything; slide them in with `common::drop_in`, which rests
at once under reduced motion.

## The `ArcadeGame` trait

Defined in `src/games/mod.rs`.

| Method | What the hub expects |
| --- | --- |
| `id()` | Stable snake_case name. It is the best-score storage key and the `?game=` URL parameter, so never rename it after release. |
| `title()`, `accent()` | Title case, in letters the font draws (`common::drawable`; `src/games/contract.rs` checks it). The accent is the 1 dp line round the field; the HUD, the status panel, the pad and the results card stay calm. |
| `controls_hint()` | Two short lines on the keyboard and mouse controls. The hub shows them, joined, only on a desktop's wide featured card; phones show the game's one line (`i18n::game_line`) and nothing about controls, so a touch game must make its controls plain on its own field. Keep each under about 28 characters. |
| `touch_controls()` | `Pointer`: played by tapping or dragging on the field. `Pad`: the hub shows a stick that takes a thumb coming down anywhere in the left of the screen, measured from where it came down (on a phone on its side, over a field that fills the screen, only a faint dot and arrow under the thumb; elsewhere its ring under the thumb), its direction marked `Input::stick`, and one action button, labelled by `action_label()` (default `tr(S::Fire)`; translated, like every word the game draws). `sideways()` (default false): played on its side on a phone; upright, the hub shows a card asking to turn the phone instead of the field and the pad, and does not run the game (with no input if it is `live_while_paused`). |
| `layout(portrait)` | Size of the field in the game's own units; called every frame before `update` and `draw`. The hub scales and centres it. Return a different size in portrait if the game should turn (see Link Tiles). |
| `reset()` | Start a fresh run: status `Running`, score 0. Called every time the game is entered or restarted. |
| `update(dt, input)` | Advance by `dt` seconds (at most 1/30). `Input` already merges keyboard, mouse and touch: `dx`/`dy`, `action_pressed`, and `pointer` in field units with `pointer_pressed`/`pointer_down`. The hub keeps calling `update` with an empty `Input` after the game ends, so effects can finish. |
| `draw()` | Draw the field into `(0,0)..layout`. The view is set and clipped to the field. Takes `&self`: no state changes. |
| `shake()` | Screen-shake offset in field units; normally `self.fx.offset()`. |
| `focus()` | Default `None`. On a phone on its side the hub's camera (`hud::Camera`) zooms the field in by `hud::ZOOM` and follows this point (field units) while it is `Some`, never showing past the field's edges, and shows the whole field again when it is `None` (Bomb Factory: the player's animal while it plays; the chooser, the countdown, a knockout and the end show it all). Whatever must be read over play is then drawn in the part in view, `common::seen()`; `common::edge` places a mark for something out of view. |
| `draw_over_results()` | Default nothing. Once the game is over, draws in field units over the results card's scrim and under the card: what the player must still read on the field (Bomb Factory's places). |
| `preview_height()`, `preview(t, w)` | A small looping scene for the menu card, drawn into `(0,0)..(w, preview_height)`. A pure function of the clock `t`: it must not read or change game state. |
| `score()`, `status()` | `Running`, `Won` or `Lost`. When the status leaves `Running` the hub banks the score and drops the end panel. |
| `hud_stats(out)` | One to four `Stat`s, most important first: `Lives(n)` (drawn as hearts), `Time { secs, down }` (a countdown turns red in its last 10 s), `Goal { score, target }` (a bar), `Stage(S::Flock, n)`, `Count(S::PairsLeft, n)`, `Ping(ms)` (an online round's round trip). The hub draws them large in the status panel beside or under the field, or as one line in the HUD bar when there is no room (`games::write_line`, at most 48 characters). Names are `S::` keys from `src/i18n.rs`. |
| `end_reason(out)` | Once the run is over, the detail under the results headline, in the current language, without repeating it: `fill(out, tr(S::WhyTimeUp), &[score, target])` gives "0 of 600 points" under "Time up". Nothing while running. |
| `end_word()` | The results headline, the game's own word for how it ended (`S::TimeUp`, `S::GliderLost`). Default `S::Won` or `S::Lost`. The card is the one place it is written: the field draws no end banner of its own. |
| `probe(out)` | Optional test hook: a compact text picture of the state for the game's scripted player. Default: nothing. |
| `added()` | The day the game joined (`games::day(2026, 11, 28)`): the hub tags it New for `games::NEW_DAYS` days. Default 0: never New. |
| `listed()` | Default `true`. A game that returns `false` is in the build but in no lobby list, takes no run ticket and reports no run; only a test run opens it, with `?game=<id>&seed=…`. It is for a game whose id the deployed server does not know yet (the client goes live on every merge, the server when the owner deploys it). Unlisted games come last in `all()`; listing one is the one line that removes the override. |
| `chrome()`, `targets(out)` | Card tables only; the defaults are right for an arcade game. `chrome()` returns `Chrome::Table` for a calm frame: one background (`theme::BG`), no bezel or status panel, and a field that takes the panel's room (`hud_stats` may then be empty). `targets(out)` names rectangles in field units for the browser check, such as a table's `status` line; names unique, each inside the field (`contract.rs`). A card table also gives its app bar's `name()` (marks and all) and `bar_line(out)` (where the table is; the hand in play and the session's result); online, `live_while_paused()` keeps it updated, with no input, under the pause sheet, and `leave_asks()` makes the hub ask before a hand in play is left. A table that plays hand after hand offline hands each finished hand over once, through `take_hand_result()`: the hub banks it as a run of its own and tells the game what it earned in words (`hand_points(words)`) for its results; `take_hand_dealt()` says when the next hand is dealt, and the hub starts that hand's run then. The status stays `Running` until the player leaves, and that end banks nothing more. |
| `interrupted()` | Optional, for any game: runs on each frame the pause sheet holds the game. A card table drops the press under way there (`kit::Press::cancel`), so a release after resume fires nothing; Link Tiles hides its board until the next `update`, so a pause cannot be used to study it. |

## Tests a game must have

`scripts/check.sh` fails if a game file has no `#[cfg(test)]` module. Tests
run natively with `cargo test`, so they can call `new`, `reset` and `update`
but not `draw`. Cover at least:

- **Scoring**: the action that earns points earns the stated amount.
- **Every way the game ends**: each route to `Lost`, and the route to `Won`
  if there is one. The browser check plays to an ending only where a script
  can reach it reliably, so the unit test is the proof that always runs.
- **The core rule** that makes the game what it is (the path rule in Link
  Tiles, the load on the hook at time-up in Hook Miner), including its edge cases.
- **Input**: each control does something, and nothing leaves the field.

`src/games/contract.rs` then checks every game in `all()` for the things the
hub relies on: a unique snake_case id, a title in letters the font draws and ASCII controls hints, a usable layout in both
orientations, `reset` giving a fresh running game, two minutes of
arbitrary input without a panic, and the status and end reason in both
languages with letters the fonts draw. You get those for free; they do not replace
tests of your rules.

Build test fixtures by setting fields on a game made with `new()`, as the
existing tests do. Keep fields that exist only for drawing under a
`// Presentation only.` comment.

## The browser check and your game

`tools/harness/check.js` reads the game list from the running wasm, so a
registered game is opened, drawn, poked and screenshotted at every screen
size without any edit to the harness. What it cannot guess is how to score.
`tools/harness/plays/<id>.js` tells it:

```js
module.exports = {
  lockstep: true,
  // Every screen size: fail unless the score leaves 0 within `frames` frames.
  score: {
    frames: 120,
    async step(d, i, state) {       // called repeatedly while the score is 0
      await d.pad(1, 0, 4, true);   // hold right and the action button for 4 frames
    },
  },
  // Desktop only: each ending is played from a fresh start of the game and
  // must finish with that status within its frames.
  endings: [
    { expect: "lost", frames: 120, async step(d) { await d.speed(8); await d.frames(4); } },
  ],
  // An ending no script reaches reliably: say why, and name its unit test.
  unreached: "the win needs ...; covered by the unit test ...",
};
```

`d` is the driver in `tools/harness/lib/driver.js`. `d.pad`, `d.action` and
`d.point(fx, fy)` use keys and mouse on the desktop and the on-screen pad and
taps on touch screens, so one script covers both. Time is counted in frames,
never in seconds: under software rendering a frame can take a second.
`d.speed(n)` runs `n` game updates per frame, to fast-forward through a wait
(a fuse, a timer); steer at speed 1 or 2, wait at 8 or more. `state` is
`window.arcade`: score, status, and `probe`.

`lockstep: true` is optional. The game's pages then draw only the frames the
driver grants, so input lands on the same frame and the run repeats on any
machine; it suits a game whose enemies fight back
(`tools/harness/README.md`, "Lockstep"). Such a play is never retried.

A script that has to see the board implements the optional
`ArcadeGame::probe`, which writes a compact text picture of the state; it
arrives as `state.probe` in test runs only. Link Tiles does this, and its
script solves the board. Without a play file the game still gets generic
input, and the report says that scoring was not asserted.

The check runs the game with `?seed=1&step=33` (fixed random seed, fixed
33 ms of game time per frame), so a run repeats. Take all randomness from
`rnd`, `rnd_index`, `chance` and `shuffle` in `common.rs`, and all time from
`dt`; a game that reads the clock or its own random source will not repeat.

## Drawing conventions

`docs/art-handoff.md` has the full list. The ones that bite:

- Never call `draw_circle`, `draw_poly` or `draw_ellipse`: they allocate on
  every call. Use `art::disc`, `art::ring`, and `art::Frame` for sprites.
- Outline, then fill, then a highlight up and to the left. Each game has its
  own palette of `hex(0x...)` constants at the top of the file; `common::pal`
  belongs to the hub.
- Scenery that must stay put uses `art::hash` on an index, never `rnd`.
- Large `art::glow` calls are the main cost on slow GPUs. Keep them few.
- Text that changes every frame goes through `label(format_args!(...), |s| ...)`.
- One `Fx` per game for particles, pop-ups, shake and flash; call
  `fx.update(dt)` before the early return for a finished game.
- Design for both orientations: look at the phone-portrait and
  phone-landscape columns of the contact sheet, not only the desktop.

## Sound

The hub already plays the menu sounds, a tick when the score goes up (a
fanfare for a jump of 250 or more), and the win and lose stings. Every
`fx.explosion(...)` makes a bang sized to it. A game adds only its own
moments, with `crate::sound::{self, Sfx}`:

- `sound::play(Sfx::Shoot)` for the player's action (fire, drop, plant);
- `sound::play(Sfx::Hit)` when the player is hit, or something bounces off;
- `sound::play_with(sfx, volume, pitch)` to vary one (pitch 2.0 is an octave
  up and half as long).
- card games use the card sounds instead (`Sfx::CardDeal`, `sound::slap`,
  `Sfx::Knock`, `sound::chips`, `Sfx::Fold`, `Sfx::Flip`, `Sfx::Invalid`,
  through `sound::play_card`) and call `sound::hush_music()` from `draw`.

Repeats of one effect within 50 ms play once, so calling it per enemy is
fine. New kinds of sound go in `effect()` in `src/sound.rs`, synthesised;
see `docs/assets.md` before adding a file.

## Done

`scripts/check.sh` passes, and you have looked at your game's row in
`harness-out/index.html` at all four screen sizes.
