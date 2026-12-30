# Art pass handoff

Branch `Kanenguyen03/arcade-build`, merged with `main` at 4880562. The art
pass was verified in a browser afterwards; see "Verification" below.

Goal of the pass: make all five games and the menu read as games rather than
geometry, still with zero asset files and with rules and tests unchanged.

Two of those five, Tank Siege and Bomb Maze, were removed on 2026-12-16; what
this page still says about them is history. Their code is in git history,
last at `56f31ea`.

## State per screen

All drawing code is written and compiles. Nothing is left half-drawn in the
source. What is missing is verification and review, not code.

| Screen | Redrawn | Animation and feel in place |
| --- | --- | --- |
| Menu (`main.rs`: `draw_hall`, `draw_marquee`, `Hub::menu`) | Arcade hall backdrop, marquee with chasing bulbs, cabinet-style cards | Live preview per card (`ArcadeGame::preview`), hover lift, shutter transition (`draw_shutter`) |
| HUD and overlays (`Hub::play`, `Pad::draw`, `kit.rs`) | Calm bar, score pill, a neutral frame with the game's colour as its 1 dp line, flat touch pad | Shake applied to the field view, clipped to the frame; the results card comes in after `LOSS_DELAY` / `WIN_DELAY`, the score counts up |
| Hook Miner | Dusk sky, gantry, cave strata, drone, claw, nuggets, gems, rocks | Rope sag (`HookMiner::sag`), jaw open/close, spool turn, lamp cone, fuse-style timer, pop-ups |
| Link Tiles | 16 symbols (`draw_symbol`), paper tiles, night-garden backdrop | Deal-in, select pulse, miss shake, travelling beam (`draw_beam`), reshuffle flip, fireworks on a win, tiles fall on time-up |
| Star Flock | Space backdrop with planet and three star layers, glider, four species | Banking, wing beats, flock entry swoop, tumbling power cell, shield |
| Bomb Factory (calm style, the palette of `theme.rs`, no glow) | An indigo felt floor of steel plates with rivets, darker toward the edge, inside a bumper rim; start pads painted in the seat colours; machine housings (pillars) in three kinds picked by the cell (vents, a gauge, bolts); cream packing crates; pickup chips told apart by their icon (a canister, a double arrow, two chevrons); the pressure canister (a cylinder with domed shoulders, a valve wheel in its owner's colour and a level strip that empties as the fuse runs); straight beams in the planter's seat colour; each robot on a disc ringed in its seat colour, the player's buddy and the hub's robots, with name tags. One function a thing in `src/games/bomb_factory.rs` (`floor`, `pad`, `dark`, `stripes`, `pillar`, `crate_box`, `chip`, `canister`, `beam`, `robot`, `tag`, `rim`) | Cream-and-dark hazard tape where `Arena::danger` says a beam or the shutdown is coming, up to the tick before the blast; a ring about to be switched off dims and brightens 2.5 times a second (steady under reduced motion; pillars excepted), then lies dark with two slats; the canister's strip empties over the fuse it was planted with and blinks in its last third; crates break into shards; a knocked-out robot shrinks and lifts off in 0.6 s, also after the round's end; robots on one spot are drawn fanned out; name tags are drawn under play, never wider than two tiles, and stack instead of overlapping; banners at the start and at overtime. The beach is the round's map (`arena::MAPS`): a `~` tile is drawn as the sea, with its surf where it meets sand, and each crate letter picks its picture (`c` crate, `b` barrel, `s` shell, `p` palm, `+` by the cell); the chooser and the waiting room show a beach as a small board of coloured tiles (`mini`: sand, rock, sea, wood, the start tiles in the seat colours) with its name, or a `?` for Random; its left half steps back and its right half on, each marked by an arrow at its end. A round starts from a chooser drawn with the kit's buttons on a dark plate (rivals 1 to 3, Easy or Normal, the beach, and in the last row the player's animal on a square button beside Start; the session's wins under it after a round, each name kept inside its column; before the first round on an upright tablet, a hint to turn it) and a 3-2-1 countdown on the shared banner, and ends with the places across the top of the field (1st to 4th, Nhất to Tư), drawn over the results card's scrim (`ArcadeGame::draw_over_results`) so they read at 4.5:1. The animal button, and in a room the player's own seat chip, open the picker (`BombFactory::draw_picker`): four large cards across the field over a dark scrim, each with the animal's picture on the player's seat colour, its name and three small bars of four cells with the pickup's icon and its word (speed counted from the slowest animal as 1, balloons, splash; `traits`). The picker opens on the animal the seat has (in a room the room's, not the last round's). A card's tap chooses and closes, the arrow keys step through the cards and the action key takes the one they are on; a tap beside the cards closes it, and closing on the animal the seat already has keeps and sends nothing. A choice is kept on the device (`bomb.animal`) and nothing is chosen until then (offline the Crab, in a room the seat's own animal). Offline the rivals are the other three animals in order; in a room the choice is sent as the animal's number (`proto::ArenaAnimal`) as the picker closes, one message a picker session however many cards the keys passed; it is sent again, 1.5 s (`ANIMAL_WAIT`) after the last send at the soonest, whenever the room shows the seat with another animal (a seat left and taken again, a reconnect), and at most eight times between two rounds so the start always has a message left. Two players may have the same animal: the picture is the animal's, while the disc behind an avatar, the ring under an animal on the sand, the balloons and the splash keep the seat's colour. In a round the status shows the player's three numbers as one item (`Stat::Trio`, "Stats 3 1 2": speed, balloons, splash, in the picker's order); on a phone on its side, where the status is a small plate over the field that must stay two lines (`common::overlaid`), they are a pill in the view's bottom left instead, each with its pickup's icon (`BombFactory::draw_traits`), and a pickup the player takes rings in the seat's colour with its word and what it gave rising from the tile, in the status's own numbers ("Speed +3", or "Speed max" at the cap; `pickup_line`, `Fx::popup`). The pill is shown from the countdown on and fades to a quarter, as the hub's plates do, while the player is within 30 px of it (`pill_fades`). In a room the player's own chip is drawn as a button. On a phone held upright the hub shows its turn card instead of the field and the pad (`ArcadeGame::sideways`, `hud::turn_card`: a phone turning on its side drawn in code, still under reduced motion, "Xoay ngang điện thoại để chơi", and a Full screen button where the page can lock the screen on its side); the round waits under it, online the room goes on with no input. On touch screens the hub's pad: a stick (a thumb coming down anywhere in the left half of the screen on a phone on its side, the left 45% on a tablet on its side, off the HUD and 24 px in from the side, clear of Android's Back swipe, takes it, measured from where it came down; on a phone on its side nothing is drawn but, under the thumb, a faint dot where it is measured from and an arrow the way it points; on a tablet its ring is drawn under the thumb; a thumb that came down elsewhere and slides in does not; the direction is the larger axis of the thumb's offset from that point, turning to the other axis once the thumb leads on it by `hud::TURN_LEAD`, about 49 degrees; a thumb that goes on past 0.58 radii (`hud::LEASH`, 30 px) pulls the point along; a turn is read from a second point 0.35 radii (`NEAR_LEASH`) behind the thumb, about 19 px of slide on a phone on its side; a direction held lets go only within 0.1 radii of the point, so a relaxing thumb keeps walking, and after a long lean the way to stop is to lift the thumb or pull it back about 26 to 36 px (further reverses); the first direction waits for 0.3 radii so a thumb rolling as it comes down gives none; a turn slid to before its corner is carried: the robot goes on until the corner opens, and remembers the way it walked until it has moved the way asked, `BombFactory::steer`; with the stick, the direction held is kept through up to 8 frames with none (`LULL`), and a turn asked where it is blocked walks to a lane where it is open and not under a beam and turns there (`BombFactory::opening`, below), sent as the direction still held so a room's rules are unchanged) and the action button with the canister drawn on it (it reads Start in the chooser, and a touch already on it when a run starts is no press); the player's robot leans the way it is steered. Sounds are clips the arcade already has: Knock (the player plants), Explosion (a beam), Pick (the player takes a chip), Hit (a knockout), YourTurn (overtime), TimerLast (a ring is warned); the hub plays win and lose |

## Not started

- Before/after pairs per game. The old "before" images are in git history at
  9b852cc under `docs/screenshots/`.
- Any tuning from a human look at the result. Only the authors and headless screenshots have seen it.
- Audio was not in scope for the art pass; the polish pass after it added
  synthesised sound (see "Font and sound" below).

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

## Font and sound (polish pass)

- **Font**: Be Vietnam Pro SemiBold (`assets/fonts/`, SIL OFL, credited in
  the README; `docs/assets.md`), one face for all text, fetched as a file
  (`fonts/`) by `common::load_files` before the first frame. Every text
  size is multiplied by `TEXT_SCALE` (1.02), so that "Bỏ lượt" at 16 is
  58 dp wide. Glyphs are rasterised by `prepare_fonts` at the start of a
  frame, as before, at the rung of `GLYPH_LADDER` (8 to 66 px, about 12%
  apart) nearest the on-screen size, for at most 2x the CSS pixel.
  Every rung holds all of ASCII in one atlas texture; a finer ladder up to
  96 px overflowed the GPU's texture limit on a tablet, so keep it short.
  Most such overflows came from a macroquad 0.4.16 atlas bug (a glyph one
  pixel short of a row's end doubled the atlas, and the repacking did it
  again: 2048 to 16384 px in one frame). `Cargo.toml` patches macroquad to
  the upstream commit that fixes it (issue #1054); since then the
  Oxanium display font's atlas stayed at 1024 px through a whole game.
- **Sound** (`src/sound.rs`, `web/arcade_audio.js`): ten effects and a
  17.8 s music loop, synthesised sfxr-style into float samples and played
  by Web Audio through a miniquad plugin. The effects are built at start-up
  (about 7 ms natively); the music (about 44 ms) only once audio is
  unlocked, one bar a frame (`sound::update`). Audio unlocks inside the
  event handler of the first click, tap or key (resume() is honoured there
  on iOS Safari); a context that stays suspended just leaves the game
  silent. The settings sheet (sound, music), the pause sheet or key
  **M** cycles music and effects, effects only, silent; kept in localStorage
  as `audio.mode`. The hub plays menu move/select/back, score and bonus (from
  the score going up), win and lose; `Fx::explosion` plays a bang sized to
  it; the games add their own shoot and hit. The card tables have their
  own sounds instead (`card_recipe`): a deal flick, a slap per card played
  (`sound::slap`), a knock for a pass or a check, chip clicks per big blind
  (`sound::chips`), a fold, a flip and a refused move, each played with up
  to 4% of rate variation (`sound::play_card`); and for the turn, a note up
  the scale for each card picked and a lower one for a card put back
  (`sound::pick`), a two-note chime when the player's turn comes, and a
  tick for each of the last five seconds of it online (a higher one for the
  last; Poker ticks once, at five). Every card recipe differs
  by more than 10% in start pitch, end pitch or length from every effect
  tone of the open-source card games studied for the redesign: newHoldem
  (`soundFx.ts`), DeskPark (`sound.ts`), taiwan-big-two-ai (`audio.js`) and
  pokerth-web-client (`sounds.mjs`), written down as (start Hz, end Hz,
  seconds) in `STUDIED` in the tests. A noise tone's pitch there is its
  re-draw rate, compared with the studied band-pass centre: a tripwire, not
  proof. The volumes follow the Bàn Êm spec (section 5), which keeps the
  card sounds below the arcade effects; the picks play at 0.4. Some spec
  recipes moved a little to clear `STUDIED`: the picks last 28 ms, the
  chime is 587 then 880 Hz (80 and 130 ms), the last tick 80 ms. Each recipe is a list of `Tone`s played `count` times in turn,
  every pass `gap` seconds later and `fall` quieter (`card_recipe`). While a card game is drawn (`sound::hush_music`, every frame) the
  music fades down, and it comes back two frames after the game leaves the
  screen (`window.arcadeAudio.hushed`).

## Review defects

| # | Defect | State |
| --- | --- | --- |
| 1 | Tank Siege lives underflow on two hits in one frame | Fixed, with test `two_hits_in_one_frame_on_the_last_life_leave_zero_lives` |
| 2 | Menu cards overlap on near-square portrait | Fixed in `card_rect` (two columns when a single column would be under `MIN_ROW_CARD`); tall cards drop the preview screen when it would be under `MIN_SCREEN` and PLAY narrows for a long score. Tests `menu_cards_never_overlap_*`, `menu_uses_one_column_*`, `tall_cards_keep_the_hints_clear_*`; checked in a browser at 768x1024 and nine other shapes |
| 3 | Space skips the game-over overlay | The panel appears after `LOSS_DELAY`/`WIN_DELAY` and ignores input for a further `PANEL_GRACE` (0.3 s). Test `end_panel_ignores_input_until_it_has_dropped_in`; in a browser, Space held through Hook Miner's time-up left the panel up |
| 4 | Hook Miner rule vs README | Rule kept. README, card hint and level banner reworded; a load on the hook at time-up is now scored, with test `a_load_on_the_hook_at_time_up_is_scored_and_can_meet_the_goal` |
| 5 | Storage plugin without name and version | Fixed: `web/arcade_storage.js` registers `arcade_storage` version 1 and the wasm exports `arcade_storage_crate_version`. Browser console confirmed clean |
| 6 | Hub checks `id == "bomb_maze"` | Fixed: `ArcadeGame::action_label` |
| 7 | `deploy.sh` read a failed project list as a missing project (fixed on `main`) | `scripts/test-deploy.sh` covers it against a fake wrangler; Jenkins runs it |

Other rule-adjacent changes: `LASER_TIME` in Link Tiles went from 0.32 s to
0.45 s (visual only, input is not blocked). Nothing else in the rules changed.

## Verification

See "Verified, and not" in `AGENTS.md` for what has been checked in a
browser since this pass (all five games, both wins, touch layouts, ten menu
shapes) and what has not (real GPUs, real phones, iOS Safari).

## Screenshots

`docs/screenshots/` was retaken for the UX audit fixes on 2026-11-28 from
the full browser check on PR #9 (headless Chromium, SwiftShader,
`?api=none`), with the glow pass that has since been removed: the pictures
show its bloom, the arcade no longer does. New pictures: the status panel in Vietnamese
(`phone-portrait-hook-miner-vi` and `phone-landscape-hook-miner-vi`) and
Tiến lên's status column and end reason (`phone-landscape-tien-len`,
`results-tien-len`). The eleven pictures of Tank Siege and Bomb Maze went
with the games. The earlier sets are in git history.

## Traps

- The hub clamps `dt` to 1/30 s. On a slow renderer the game runs in slow
  motion (Bomb Factory only under 10 frames a second: it takes the real
  frame, `common::real_dt`, up to 0.1 s), so scripts that wait in wall-clock time see a transition half done.
- The first build in this session was killed (exit 137) while the machine was
  loaded. A second run passed unchanged.
- `Camera2D::from_display_rect` and the font-atlas deletion bug from the
  first report still apply; see `View::apply` and `prepare_fonts`.
- `clip` takes a rectangle in the *current* view's coordinates. Call it while
  the hub view is applied, then apply the field or preview view.
- Larger `draw_call_*_capacity` values cut draw calls but made SwiftShader
  slower, probably because each batch re-uploads a larger buffer.

## Lobby UI (new UI pass)

Branch `KaneNguyen03/arcade-new-ui`, on top of the polish pass. Replaces the
cabinet menu, the old HUD bar, the end panel and the shutter.

- **Units.** `ui::view` maps one hub unit to one CSS pixel (scaled up only
  when the short side passes 820 px), so sizes are real: buttons are at
  least `ui::MIN_TARGET` (44), body text 15 to 19, titles 22 to 34 (every
  size still goes through `TEXT_SCALE`). Safe-area insets come from
  `web/arcade_device.js` (`env(safe-area-inset-*)`) as `ui::Insets`. The
  canvas has the screen's own pixels, but on a phone (short side under
  `hud::SHORT`) at most 2 per CSS pixel (`device::phone_canvas`): filling is
  what a frame costs, and 3 would be 2.25 times as many.
- **Calm hub** (Bàn Êm PR9, "Sảnh dịu"): one background, `theme::BG`
  (#121628) with a soft light (`theme::HEADER_GLOW`) behind the header, no
  skyline or grid (`ui::backdrop`). Tiles, cards and rows are flat
  `kit::surface`s: `s1` inside a 1 px `line`, radius 16, no per-game colour
  and no glow. Text is `text_hi`, `text_mid` or `text_low` from
  `theme::CHROME`; the one accent marks the open tab, the Play button and the
  New tag; gold only the points number. The player is drawn as their buddy
  (`ui::buddy`: a small robot head whose hue `ui::buddy_hue` picks from
  `theme::BUDDY_HUES` by nickname).
- **Shell** (`lobby::shell`): a top bar (buddy, nickname and rank, the
  points pill, a 44 px gear) and either a bottom tab bar (phones held
  upright) or a side rail (from 700 px wide, or any landscape phone).
  Three sections: Games, Ranking, Profile (the Shop, not built yet, has no
  tab). The open tab is in the accent with a 3 px bar on the edge that
  faces the content (above it in the tab bar, on the rail's inner edge); the
  others `text_low`. Each section scrolls (`ui::Scroll`: drag with fling,
  wheel, soft ends); tab changes slide and fade in 0.28 s.
- **Games**: a featured card (one game a day; the first in test runs): its
  live preview, the title, one line about the game (`i18n::game_line`), the
  best score once there is one ("Best {n}"), and a Play button
  (`kit::button`, primary); the whole card starts the game. Then "More
  games" and `lobby::grid` (two columns under 520 px of room, else three)
  of every other game: preview, the game's `title()`, "Best {n}" only
  when above 0, a New tag (`kit::tag`) for `games::NEW_DAYS` days from
  `ArcadeGame::added`, the key number on desktop. The featured game is not
  repeated in the grid. On a phone on its side the featured card is one
  strip 120 px tall with its text beside the preview, so the first row of
  cards shows.
- **Ranking**: shows the live weekly board when the server
  answers (`online::draw_board`). Otherwise it opens with a card right
  under the header saying why the board is empty and how to get on it,
  then a still preview (a podium of unknown players, empty rows at 40 %, no
  shimmer: a skeleton would say "loading") and the player's own row with
  this week's points and no rank ("–"). (Not `Ledger::board()` in the nav:
  asking for the board starts fetching it.) The board and its rows keep
  the earlier look for now; calming them, with the player's own row
  pinned as a footer, is a follow-up.
- **Profile**: the buddy, nickname with Edit (the page's own sheet, `web/arcade_sheet.js`, so
  phones get their own keyboard; `common::clean_nickname` and `clean` in `web/arcade_device.js`
  apply one rule: ASCII letters and digits, `proto::NAME_LETTERS` (Latin-1
  and Vietnamese), space, dot, dash, underscore, 16 characters at most), rank progress,
  points, this week and runs as three tiles of one style, then the best
  score and plays per game, or "Not played yet".
- **Settings sheet** (gear, or `,`): sound effects, music, reduce
  motion, language. A bottom sheet on phones, a centred card on wide
  screens, inside the safe area (`sheet_geometry`); on a window too short
  for five rows of 50 px (under about 380 px, a phone on its side under the
  browser's bar) the rows scroll inside the sheet. Esc, the X or a tap
  outside closes it. Sound and music map onto
  `sound::Setting` by stepping `sound::cycle` (`lobby::set_audio`); reduced motion (`ui.motion`, default from
  `prefers-reduced-motion`) stills the buddy's blink, card previews, slides,
  shake, rays and confetti; language (`ui.lang`, default from the browser).
- **In a game** (`src/hud.rs`, `hud::Layout`): a 56 px bar (back, title, a
  score pill with the best under it, pause), or on a phone on its
  side (landscape under 480 px tall) the same controls in a column on each
  side, so the field gets the full height (370 instead of 320 px at
  844x390). A game with the pad on a phone on its side has no columns
  (`Layout::overlay`): the field fills the safe area, edge to edge; back
  and the status (rows of 30, name and value on one line) sit small on a
  see-through plate (s1 at 80%) in the top left, pause and the score in the
  top right, the action button (92 px, a rim over s1 at 40%) low on the
  right, and the stick is not drawn until a thumb holds it. A plate or the
  button fades to 25% while the player's animal is under it, and the
  game's marks on the view's edge (`common::edge`) step out from under
  them. There the hub's camera (`hud::Camera`)
  zooms the field in while the game gives it a point to follow
  (`ArcadeGame::focus`): `hud::ZOOM` (1.8) times the whole field's size,
  or more where that is what it takes for the field to cover the screen, so
  no edge of the screen is empty. Bomb Factory's tiles go from 43.3 px to
  78 at 844x390, 40 to 72 at 780x360 and 740x360, 41.7 to 75 at 667x375,
  47.8 to 86 at 932x430 and 33.3 to 60 at 740x300: 5 of its 9 rows in view,
  the animal's and the two its first splashes reach each way, by 9 to 12 of
  its 13 columns. It keeps the player's animal a little right of the
  view's middle and above it (`AIM` in `src/hud.rs`, 12% and 10% of the
  view), clear of the left thumb wherever the field's edge allows, a
  twelfth of a second behind, never showing past the field's edges, and
  zooms in or out in 0.35 s; under reduced motion it cuts instead, the
  zoom at once and the view only once the animal is a quarter of a view
  off its middle. The round steps 20 times a second; between ticks each
  animal glides to its place at the last tick over one tick, so it is never
  drawn more than one behind (`BombFactory::stands`); online, a tick that
  comes late holds it in place until it does. Against bots the player's own
  animal is drawn ahead instead, on its way to where the direction held
  takes it at the next tick (`BombFactory::lead`), and its balloon from the
  frame of the press (`planting`): a press shows on the frame that reads
  it. This one drawing reaches the round: a direction let go between two
  ticks is still that seat's input for the tick it was drawn in, so letting
  go never pulls the animal back, and a tap shorter than a tick walks one
  tick against bots where online it walks none. The animal is pulled back
  up to a tick's walk (a fifth of a tile at the starting speed) in two
  cases: a bot plants, earlier in the same tick, on the tile being entered,
  or the direction is reversed just before a tick. Online nothing of this
  applies: the drawing never reaches the arena, its hash or the inputs
  sent. The camera follows the drawn place. The chooser, the countdown, the player knocked out
  (offline and online alike) and the end show the whole field. A balloon or
  a splash up to two tiles out of view, and a balloon further off in line
  with the view whose splash can come into it, gets a small mark on the
  field's edge (the balloon on a dark disc, a splash as a ring in its planter's
  colour), and each rival standing out of view its face with a pointer.
  Tablets and desktops show the whole field as before. The game's status
  (`ArcadeGame::hud_stats`) is drawn large in the status panel: under the
  field on upright screens (the field sits at the top of the play area
  instead of floating in the middle), beside it on wide ones, in the left
  column on a phone on its side (in the top left with the pad); only without room does it fall back to a
  line in the bar. The chrome is the calm one of the card rooms (Bàn Êm,
  `theme::CHROME`): the bar, columns, status panel and the frame round the
  field are flat s1 and s2 with 1 dp hairlines, the game's own colour is
  only the 1 dp line round the field, and the pad is flat.
  Pause (the button, P, Back) opens a `kit::Sheet` titled Paused: resume,
  sound and music switches, then play again and back to the lobby. Play
  again is nowhere else (no restart button, no R key), so a stray tap in
  play cannot start the run over. Link Tiles hides its tiles under the sheet. The results card,
  over a scrim on the whole window, shows the game's own end word
  (`ArcadeGame::end_word`), one line saying why the run ended
  (`ArcadeGame::end_reason`), the score counting up, the best or a new
  best, the points earned with "on this device" (no line when nothing was
  earned), and play again (the accent) and back to the lobby. Behind it
  the HUD is off and the touch pad gone. `LOSS_DELAY`, `WIN_DELAY` and
  `PANEL_GRACE` are unchanged. The touch pad is sized in CSS pixels
  (`hud::Pad::place`, `Pad::columns`) and keeps clear of the safe area: the
  stick's ring at least 104 px across (only a faint dot and arrow on a
  phone on its side), the action button at least 80 px (92 on a phone on
  its side) and it answers 1.4 times its radius out. On a phone on its side,
  while the game gives the camera a point to follow, a finger coming down
  anywhere right of the middle, 12 px clear of the HUD and off the screen's
  edge, presses it too (`Pad::wide`): once for each touch, never the stick's finger or
  one that came down on the left. The stick reads a turn from the thumb's
  last 18 px (`NEAR_LEASH`), a reversal and a stop from its last 30
  (`LEASH`). With the stick, a turn asked where a wall is goes to an
  opening up to two lanes ahead, else one lane behind, else the next one
  ahead (`BombFactory::opening`), chosen once for the turn and again only
  when that lane is blocked (`aim`): online the page's place for the animal
  is old, and choosing on every tick swung it between two. While no opening
  is open the animal faces the wall and waits; it goes on when one opens,
  such as behind a crate just blown up, or when the thumb goes another way. A
  press in the stick's zone also reaches the field, so a game's own buttons
  there still work.
- **At a card table** (`Chrome::Table`, `hud::Layout::bar`): an app bar
  instead of the HUD, 52 px tall (44 on an upright phone under 720 px, 40
  on a phone on its side), with the field right under it: back, the game's
  name (`ArcadeGame::name`) and a line under it (the room or room code and
  the hand, `ArcadeGame::bar_line`), the session's result as a chip once a
  hand has ended, and ⋯. No score, best, stats, timer, restart or pause.
  Offline Tiến lên shows each hand's results itself and the hub banks each
  hand as a run of its own (`ArcadeGame::take_hand_result`), its weekly
  points on a line off the sheet; its results card comes only when the
  player leaves, with the session's points. Poker banks its five-hand run as
  one and its card comes at the run's end. Neither card shows the score or
  the best.
  ⋯, P and Back open the ⋯ sheet (back to the table, sound, music, leave);
  over an online table it says the table does not stop, and the table is
  still read under it (`ArcadeGame::live_while_paused`). R does nothing.
  The back button, Esc and the sheet's leave row leave, but a hand in play
  online asks first in a leave sheet (`ArcadeGame::leave_asks`). A second
  Back (with a sheet up) leaves at once, without asking. Leaving an online
  table during a hand keeps the seat, and the lobby says so in a toast;
  with no hand in play it gives the table up as its LEAVE does
  (`ArcadeGame::left`). Sheets are `kit::Sheet`: a full-window scrim, a bottom sheet at
  most 480 wide, rows of 44 to 56.
- **Back** (browser button, Android's back gesture): `web/arcade_device.js`
  keeps history entries of its own on top (`device::guard_back(depth)`,
  every frame): two in a run, pushed right after the tap that started it,
  one on the pause sheet, results card or settings sheet. None are pushed
  before the page's first tap or key: a run opened from a room link (or a
  seat rejoin) gets its entries at its first input, and a Back before that
  leaves the page, as Chrome would anyway. Back in a run
  pauses; Back on the pause sheet or results card goes to the lobby; Back
  with the sheet open closes it. A used entry is only pushed again after a
  tap (Resume), because Chrome lets Back skip entries pushed without a user
  gesture. Leaving by tap removes the entries again, so the site's history
  is as it was. A Back during a transition waits for it to end.
- **Status in landscape**: on a phone on its side the status goes in the
  left column, in rows down to 30 px (name and value on one line); with
  the pad, in rows of 30 on a see-through plate beside back. `hud.rs` tests
  this with notch insets at 844x390, 667x375 and 740x300, and with the pad
  that the field fills the safe area, the HUD and the button keep clear of
  each other and the safe area's edges, and the stick has the left half at
  844x390, 780x360, 932x430, 667x375 and 740x300.
- **Text sizes** (`ui::size`): `CAPTION` 12 is the floor (small print,
  chips), `LABEL` 13 for anything a player has to read, then `BODY` 15,
  `TITLE` 18, `HEAD` 24, `HERO` 30. `ui::fit` never shrinks under 11;
  `ui::fitted` cuts with "…" instead. Content is at most `CONTENT_MAX`
  (900) wide on every tab.
- **Transitions** between lobby and game: a fade through the night with a
  bloom of the game's colour (0.2 s in, 0.28 s out; plain and shorter with
  reduced motion). `window.arcade.moving` is true meanwhile.
- **Pressed states**: every control sinks or darkens while held and fires
  on release over itself; a drag of more than 10 px cancels it (so
  scrolling over a card does not start the game).
- **Points** (the rule is `points_for` in `crates/proto`, the ledger
  `src/points.rs`): a run that scores 0 earns 0; otherwise
  half the square root of the score (1 to 50), +15 for a win, +5 for a new
  best. The `Ledger` trait is shaped for a server: `submit` a run, read
  `earned(id)` (`Pending`, `Done`, `Failed`), balances are `Option` (shown as
  "…" until known), `busy` lights a dot on the points pill, `poll` runs once
  a frame. The results card shows "Saving…" or "Not saved"; the "on this
  device" labels and notes follow `is_local`. Weeks start on the player's
  local Monday (`device::local_now`).
- **Not translated**: game titles (names), and what each game writes itself
  (its HUD status line, in-field banners). The keyboard hints a desktop's
  featured card shows have Vietnamese versions in `i18n::game_hint_vi`.
