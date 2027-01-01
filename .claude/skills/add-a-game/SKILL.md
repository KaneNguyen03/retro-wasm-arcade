---
name: add-a-game
description: Add a new mini-game to the Neon Arcade, from idea to a pull request that is ready to merge. Use when asked for a new game, a game idea for the hub, or a big rework of an existing game. Starts with the originality rule, then the scaffold, the ArcadeGame trait, tests, drawing and touch, and ends with verify-change.
---

# Add a game

A small game at `/choi/` is not added this way: see `docs/adr/0018-small-games-in-one-package.md`.

The reference is `docs/adding-a-game.md`. This is the order to work in.

## 1. Originality first

The owner's rule, before any code: the games are original games in familiar
genres. Do not recreate a specific existing game: not its name, characters,
art, music, levels or look, and not under a new name either. If the request
names an existing game ("make X", "like X but ..."), keep the genre and the
mechanic, invent your own theme, cast, layout and title, and say in your
report that you did. A closer look-alike has been asked for before and was
declined.

Write three lines before coding: what the player does, how it scores, how it
ends (lost, and won if it can be won). The check will hold you to them.

Also fixed: no image files (everything is drawn in code; fonts and sounds
only as `docs/assets.md` allows, and a game should need neither), free
services only.

## 2. Scaffold

```sh
scripts/new-game.sh <snake_id> "<Title In Title Case>"
scripts/check.sh --quick
```

This creates `src/games/<id>.rs` (a playable placeholder),
`tools/harness/plays/<id>.js`, and registers the game in `all()` in
`src/games/mod.rs`, the only list of the hub's games. The check turns green after the
four steps in `docs/adding-a-game.md` ("Quick start": the id in
`proto::GAME_IDS`, `scripts/gen-proto.sh`, limits in `GAME_RULES` in `crates/core`,
the featured card's line in `i18n::game_line`);
keep it green as you replace the placeholder.

## 3. Rules, with tests as you go

Implement `ArcadeGame` (table in `docs/adding-a-game.md`). Keep rules in
`update` and helpers that take plain data, so tests can call them. For each
rule write the test first, then the code:

- scoring: the amount each scoring action pays
- every ending: each way to `Lost`, and `Won` if there is one
- the core rule and its edge cases
- each control moves or acts, and nothing leaves the field

`cargo test` runs them in seconds, plus `src/games/contract.rs`, which holds
every game to what the hub needs (unique id, both orientations, a clean
`reset`, no panic under arbitrary input).

## 4. Drawing

Follow `docs/art-handoff.md`, "Conventions": `art::Frame` sprites, outline
then fill then highlight, a palette of `hex(0x...)` constants at the top of
the file, `art::hash` for scenery, few large glows, `label(...)` for text
that changes, one `Fx` for effects. `preview` is a pure function of its
clock. Never `draw_circle`, `draw_poly` or `draw_ellipse`.

Sound: the hub covers menu, score, win and lose, and `fx.explosion` bangs.
Add `sound::play(Sfx::Shoot)` for the player's action and `Sfx::Hit` for a
hit; `docs/adding-a-game.md`, "Sound".

## 5. Touch and both orientations

Choose `TouchControls::Pointer` (tap or drag on the field) or `Pad` (d-pad
and one button, labelled by `action_label`). `Input` already merges keys,
mouse and touch; do not read the keyboard or mouse yourself. If the field
should turn in portrait, return a different size from `layout(portrait)`.

## 6. Teach the check to play it

Edit `tools/harness/plays/<id>.js`: a `score` phase that makes the score
leave 0, and an `endings` entry for each ending a script can reach reliably.
If the script needs to see the board, implement `ArcadeGame::probe`. For an
ending you cannot script, set `unreached` to the reason and name the unit
test that covers it. Format and driver calls: `tools/harness/README.md`.

## 7. The places that say "five"

The `keys` array in `Lobby::frame` (`src/lobby.rs`) and `S::HintKeys` in
`src/i18n.rs`, the Vietnamese controls lines in `game_hint_vi` (`src/i18n.rs`),
the game table in `README.md`, and the wasm size budget in `scripts/check.sh`
if the new game needs it raised (its own commit, with the new size).

## 8. Verify

Follow the `verify-change` skill. Look at your game's row of the contact
sheet in all four columns, and its card in the lobby (the `menu` row; scroll pictures in `-scrolled`). Open a pull request;
do not merge to `main` and do not deploy.
