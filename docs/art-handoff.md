# Art pass handoff

Branch `Kanenguyen03/arcade-build`, merged with `main` at 4880562. The art
pass was stopped before its final verification round, so read "Not verified"
before trusting anything visual that is not listed under "Verified".

Goal of the pass: make all five games and the menu read as games rather than
geometry, still with zero asset files and with rules and tests unchanged.

## State per screen

All drawing code is written and compiles. Nothing is left half-drawn in the
source. What is missing is verification and review, not code.

| Screen | Redrawn | Animation and feel in place |
| --- | --- | --- |
| Menu (`main.rs`: `draw_hall`, `draw_marquee`, `Hub::menu`) | Arcade hall backdrop, marquee with chasing bulbs, cabinet-style cards | Live preview per card (`ArcadeGame::preview`), hover lift, shutter transition (`draw_shutter`) |
| HUD and overlays (`Hub::play`, `Pad::draw`, `Button::draw`) | Cabinet bar, score window, bezel round the field, domed touch pad | Shake applied to the field view, clipped to the bezel; end panel drops in after `LOSS_DELAY` / `WIN_DELAY`, score counts up, confetti and rays on a win |
| Hook Miner | Dusk sky, gantry, cave strata, drone, claw, nuggets, gems, rocks | Rope sag (`HookMiner::sag`), jaw open/close, spool turn, lamp cone, fuse-style timer, pop-ups |
| Tank Siege | Factory floor, containers, bulkheads, steam vents, reactor core, tank, hover drones | Tread scroll, barrel recoil, muzzle flash, arrival beam, steam billow, core wreck |
| Link Tiles | 16 symbols (`draw_symbol`), paper tiles, night-garden backdrop | Deal-in, select pulse, miss shake, travelling beam (`draw_beam`), reshuffle flip, fireworks on a win, tiles fall on time-up |
| Star Flock | Space backdrop with planet and three star layers, glider, four species | Banking, wing beats, flock entry swoop, tumbling power cell, shield |
| Bomb Maze | Flagstones, carved pillars, crates, sapper bot, wisps, pulse charge | Walk cycle, fuse spark that burns down, blast growth and fade (`draw_flame`), win hop |

## Not started

- Phone-portrait and phone-landscape screenshots of the new art.
- Before/after pairs per game. The old "before" images are in git history at
  9b852cc under `docs/screenshots/`.
- Any tuning from a human look at the result. No one but the author has seen it.
- Audio was never in scope.

## Conventions in `src/art.rs` and `common.rs`

- **Never call `draw_circle`, `draw_poly` or `draw_ellipse`.** They allocate
  per call. Use `art::disc`, `Frame::ellipse`, `Frame::blob`, `Frame::rrect`.
  These write stack arrays into macroquad's batch.
- **`Frame`** is the sprite transform: describe a sprite once in local units
  and draw it through `Frame::new(pos, angle, scale)`, `Frame::facing(pos, dir)`
  (+y points along `dir`), or `Frame::stretched` for squash and stretch.
  `Frame::sub` nests a child frame (wings, jaws).
- **Outline, then fill.** Sprites draw a dark shape slightly larger, then the
  body, then a lighter highlight up and to the left, then eyes or details.
  Each game has its own `OUTLINE`/`INK` constant and its own palette of
  `hex(0x...)` constants at the top of the file. `common::pal` is for the hub.
- **Glow** is `art::glow` (colour at the centre, transparent rim). Large glows
  are the main cost on software GL; keep them few.
- **Scenery that must stay put** uses `art::hash` / `hash2` on an index, never
  the random generator.
- **Timing**: idle bobs use `sin(t * 2.5..4)` with 1 to 2 units of travel;
  pops use `ease_back` over 0.25 to 0.4 s; fades use `ease_out`; banners last
  2 s. Explosions are `Fx::explosion(pos, color, size)` with size 20 to 46.
- **`Fx`** (one per game) holds particles, pop-ups, shake and flash. Call
  `fx.update(dt)` before the early return for a finished game, so effects keep
  running under the end panel. The hub keeps calling `update` with an empty
  `Input` after the game ends.
- **Text that changes every frame** goes through
  `label(format_args!(...), |s| ...)` to avoid a `format!` per frame. Do not
  nest `label` calls. Animated text uses `text_scaled(.., size, rest, ..)` so
  scaling does not fill the font atlas.
- **Previews** are pure functions of the menu clock, drawn in the game's own
  units into `(0,0)..(w, preview_height())`, reusing the game's sprite
  functions. They must not read or change game state.
- **Presentation-only fields** sit under a `// Presentation only.` comment in
  each game struct. Test literals build `Enemy`, `Bullet`, `Bomb`, `Monster`
  and `Item` directly, so do not add fields to those structs.

## Review defects

| # | Defect | State |
| --- | --- | --- |
| 1 | Tank Siege lives underflow on two hits in one frame | Fixed, with test `two_hits_in_one_frame_on_the_last_life_leave_zero_lives` |
| 2 | Menu cards overlap on near-square portrait | Fixed in `card_rect` (two columns when a single column would be under `MIN_ROW_CARD`). **Not checked in a browser at 768x1024.** |
| 3 | Space skips the game-over overlay | Covered by the redesign: the panel appears after `LOSS_DELAY`/`WIN_DELAY` and ignores input for a further 0.3 s. Not separately tested |
| 4 | Hook Miner rule vs README | Rule kept. README, card hint and level banner reworded; a load on the hook at time-up is now scored, with test `a_load_on_the_hook_at_time_up_is_scored_and_can_meet_the_goal` |
| 5 | Storage plugin without name and version | Fixed: `web/arcade_storage.js` registers `arcade_storage` version 1 and the wasm exports `arcade_storage_crate_version`. Not rerun in a browser, so the console is unconfirmed |
| 6 | Hub checks `id == "bomb_maze"` | Fixed: `ArcadeGame::action_label` |

Other rule-adjacent changes: `LASER_TIME` in Link Tiles went from 0.32 s to
0.45 s (visual only, input is not blocked). Nothing else in the rules changed.

## Verified in a browser

Headless Chromium on this Mac, 1280x720, before the defect fixes and the
delay tuning (so one build behind the commit):

- Menu and all five games render and take input; shutter transition works.
- Link Tiles: played to a win by a script that reads the board from pixels.
  A two-turn laser and the win panel were captured. Score 4345, no console errors.
- Frame rate, measured as rAF callbacks over 3 s on an Apple M4 through
  ANGLE Metal: 60 in every game and on the menu in the last run (one earlier
  run showed 50 on the menu). 18 to 30 draw calls per frame in games, about
  60 on the menu, 5k to 29k triangles.
- Software GL (SwiftShader) dropped to 3 to 8 fps, against 45 before the art
  pass. Script time was about 2 ms a frame, so the cost is rasterising, not
  the wasm. The machine was heavily loaded at the time (load average near 30),
  so that figure is unreliable in both directions.

## Not verified

- **The committed build itself has not been opened in a browser.** Changes
  since the last browser run: the six defect fixes, `WIN_DELAY`/`LOSS_DELAY`,
  fainter win rays, batch sizes 12000/18000.
- Bomb Maze win: a bot (`docs/tools/bomb.js`) lost six attempts out of six.
  The win path is covered by the unit test only.
- Touch layouts, DPR 3, phone portrait and landscape, and `clip` (scissor)
  at a device pixel ratio other than 1.
- Tablet portrait menu (defect 2).
- Hook Miner game over, Tank Siege and Star Flock end animations, pause panel.
- Real phones, and any browser other than Chromium.

## Screenshots

`docs/screenshots/` is mixed. New art: `menu.png`, `hook-miner.png`,
`tank-siege.png`, `link-tiles.png`, `link-tiles-laser.png`,
`link-tiles-win.png`, `star-flock.png`, `bomb-maze.png`,
`bomb-maze-blast.png`. `menu.png` still shows the old Hook Miner hint line.
**Old art, to be retaken:** every `phone-*.png`, `menu-after-reload.png`,
`star-flock-game-over.png`.

## Traps

- `docs/tools/*.js` are the browser scripts. `lib.js` has this Mac's paths
  for playwright-core and the Chromium headless shell hard-coded; change them
  first. Pass `GLARGS="--use-gl=angle --use-angle=metal ..."` or the
  equivalent for a real GPU, otherwise timing-based scripts drift.
- The hub clamps `dt` to 1/30 s. On a slow renderer the game runs in slow
  motion, so scripts that wait in wall-clock time see a transition half done.
- The first build in this session was killed (exit 137) while the machine was
  loaded. A second run passed unchanged.
- `Camera2D::from_display_rect` and the font-atlas deletion bug from the
  first report still apply; see `View::apply` and `prepare_fonts`.
- `clip` takes a rectangle in the *current* view's coordinates. Call it while
  the hub view is applied, then apply the field or preview view.
- Larger `draw_call_*_capacity` values cut draw calls but made SwiftShader
  slower, probably because each batch re-uploads a larger buffer.
