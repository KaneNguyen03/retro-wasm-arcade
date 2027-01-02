# Browser check

`check.js` serves `dist/` on a loopback port, opens the arcade in headless
Chromium and plays through it. It is the last step of `scripts/check.sh`;
run it alone with `scripts/check.sh --only browser` or
`node tools/harness/check.js` after a build.

## Setup, once per machine

```sh
cd tools/harness
npm ci                              # Playwright, pinned in package-lock.json
npx playwright install chromium     # the matching Chromium build, about 200 MB
```

Linux may also need Chromium's system libraries:
`npx playwright install-deps chromium` (uses sudo). Node 20 or newer.
`scripts/check.sh` runs `npm ci` itself when needed; it never downloads a
browser.

## What it checks

For each viewport, in a fresh browser profile:

| Viewport | Size | Pixel ratio | Input |
| --- | --- | --- | --- |
| `desktop` | 1100x700 | 1 | mouse and keyboard |
| `phone-portrait` | 390x844 | 2 | touch |
| `phone-landscape` | 844x390 | 1 | touch |
| `tablet-portrait` | 768x1024 | 1 | touch |
| `phone-landscape-short` | 740x300 | 1 | touch; only `menu` and `settings` (a phone on its side under the browser's bar, where the settings sheet scrolls) |
| `phone-landscape-notch` | 844x390 | 1 | touch, safe-area insets 47 left and right, 21 bottom (`?inset_l=` …); only Hook Miner and `pickers` |
| `phone-landscape-small` | 667x375 | 1 | touch; only Hook Miner and `pickers` (iPhone SE on its side) |
| `phone-small` | 320x568 | 2 | touch; only `pickers`: the card games' entry screens on the smallest phone |
| `phone-360`, `phone-430` | 360x780, 430x932 | 1 | touch; only Bomb Factory: its turn card upright, then a round turned to 780x360 and 932x430 |

Software rendering time grows with the pixel count (the menu at 390x844 draws
about 6 times slower at pixel ratio 2 than at 1), so only the phone in
portrait and `phone-small` (the card games' entry screens only) run at a
high ratio. `--dpr 3` forces one ratio everywhere.

**Card games' entry screens (`pickers`).** Tiến lên and Poker are each
opened with `?game=`; the wake tap in the middle of the field must leave
the entry screen up, and every button the game reports must be at least
44 px, inside the window and clear of the others. Offline, Tiến lên reports
its three rooms and Poker its practice row (the online buttons are grey and
not targets). Pictures: one per game.

**Lobby (`menu`).** The page loads the wasm with HTTP 200 and
`application/wasm`; the lobby is up on Games with the three tabs (no
Shop), the gear and the featured card (`featured_card`, the first game in
test runs) with its Play button (`featured`) on it; the check then
scrolls through (wheel on the desktop, a finger drag on touch screens)
until every game card has been wholly in view, never overlapping, each
drawn (not blank), and fails if the featured game's own id, which only a
grid card reports, ever shows: the grid does not repeat it. Pictures: the top (`menu`) and the end
(`menu-scrolled`).

**Sections.** `ranking` and `profile` are opened with their tab and
photographed. On Profile, Edit opens the page's nickname sheet
(`web/arcade_sheet.js`), which the check fills with the Vietnamese name
`Tiến Lê`; it must be stored and drawn. A browser `alert`, `confirm` or
`prompt` anywhere is a failed check (here and in `online.js`).
`settings` opens the sheet with the gear, checks every row is there,
scrolls each row into view (on a short window the rows scroll inside the
sheet), switches reduce motion on and off (stored in localStorage),
picks Tiếng Việt and photographs the sheet in both languages; `lobby-vi`
reloads and photographs the lobby and profile in Vietnamese, the nickname
sheet (`-nickname`: a modal dialog named Biệt danh, the focus inside,
buttons of 48 px or more; Huỷ, or Escape with a keyboard, keeps the name
and gives the focus back to the canvas), then the first
game in Vietnamese (`-game`: banner, status panel, HUD), its pause sheet (`-paused`) and results card (`-results`) in Vietnamese,
a dealt Tiến lên and Poker table with their ⋯ sheets (`-tien_len`,
`-tien_len-sheet`, `-poker`, `-poker-sheet`), then switches back.

**Loading** (`loading`, desktop only). The menu record checks that both
card strings files (`i18n/cards.*.json`) answered before the first frame.
Here the strings file is made to fail: once, and the page must fetch it
again and come up; every time, and after its one retry the page must show
its loading error with Try again and draw no frame, and Try again must bring
the arcade up once the file loads (`-strings-failed`). Without the font the
arcade must still come up, in macroquad's built-in face (`-font-failed`).
With the wasm's download held back, the page shows a loading sign, which
goes at the first frame (`-wasm-loading`); when that download fails, the
sign goes and the load error shows with fixed English and Vietnamese text
and Try again (`-wasm-failed`; `gl.js` only logs the failure, so its two
catches call the page's `arcadeLoadFailed`). Then fresh browsers with
a Vietnamese language, Vietnam's time zone, or a `?room=` link must start
the page with `lang="vi"`, and an English one in UTC with `lang="en"`. The
check's own browser is pinned to en-US in UTC.

**Back** (`back`). A tap on a game card starts it; `page.goBack()` must
pause the run, a second must return to the lobby, and the page must still
be the arcade at the same URL. With the settings sheet open, Back must
close it and stay on the lobby. Leaving a run by tapping back to the lobby
must leave no history entry of ours current. A run opened by link in a new
tab must add no history entry before its first input (Chrome marks entries
added before any user activation as skippable and, with history full,
prunes them, so the guard could leave the site; `navigator.userActivation`
is stood in for, as Playwright cannot clear a tab's activation); after one
input Back must pause it, and a second Back reach the lobby on the same page. Photographed paused after Back
(`-paused`).

**Touch targets.** On every lobby screen, sheet and card, each reported
target except the field, stick and action button must be at least 44 CSS
pixels on both sides and inside the window. A card table laid out in the
window (`ArcadeGame::layout_fluid`, Tiến lên offline) also reports its
felt, pile, hand, actions, buttons and seats, and its `status` and `combo`
rows, which are text, not buttons; its `field` is the window under the app
bar, and the probe's fractions are of that.

**Every game**, opened with `?game=<id>`: it starts in the `running` state;
the field is not blank; on the phones the status panel (`status`
target) is shown and clear of the field, or, on a phone on its side with
the touch pad, small in the top left over the field that fills the screen
(at other sizes a missing panel is
a note: the status is then in the HUD line); at a card table
(`window.arcade.chrome` is `"table"`, from `ArcadeGame::chrome`) there is
no panel, and the `status` target is the game's own status line
(`ArcadeGame::targets`), which must be shown and inside the field at every
size; an arcade game's HUD has back and pause and no play again; its
scripted player (below) plays until the score
leaves 0; pause and resume work; it returns to the menu (Esc, a click on
MENU, or a tap on MENU); the score reached is in localStorage after leaving. While paused the sheet
must offer resume, lobby, sound and music, and in an arcade game play
again (one game per viewport is photographed paused, `-paused`; on the
desktop that game also checks that a press begun in play, held while P
opens the sheet and let go on play again, leaves it paused with the score
as it was, and that a press begun on the sheet, held while P closes it and
let go on back, does not leave; after it has left, that game opens again with its best
cleared, scores, and plays again from the sheet, which must start a new
run and save the best of the one it ended). On the desktop the player then plays each
ending it knows from a fresh start and the status must become `lost` or
`won` as expected, with the final score saved, points banked (none when
the score is 0) and the
results card offering PLAY AGAIN and LOBBY, a line saying why the run
ended (`reason` target, also checked in Vietnamese in `lobby-vi`), and the
HUD's back and pause switched off and, for a game whose play script says
`pad: true`, the touch pad (shown in that run before the end) gone behind
it; LOBBY must lead back. Endings
marked `everywhere: true` (Hook Miner's time-up) also run on the touch
screens, where PLAY AGAIN must start a new run.

**Bomb Factory** (`bomb_factory`). Its online rooms (`?api=` pages only, bit
32 of `arcade_net_flags`) are played by two pages in the online check
(`online-arena`, `online-arena-drop`; "Online check", below), and every
screen is also tested in `cargo test` against a fake connection. It is drawn
from pictures the page loads (`assets/images/bomb_factory/`, ADR 0014): before
its first still at each size the check waits for them, and every one must
load with none failed (`window.arcadePics`). It has no `plays/` script, so the checks
every game has (above) give it generic input and do not ask it to score.
Here it must be in `window.arcade.games`, its card must come into view
in the lobby, and its link without `?seed=` must open it, running. On an
upright phone (phone-portrait) it is played on its side only
(`ArcadeGame::sideways`): both its records check the hub's turn card instead
(the generic one: the card stands in for the field, the pad and the status,
its button is a fingertip, and turned on its side, `page.setViewportSize`,
the field and the pad are back; this one: a round the bot plays waits under
the card at tick 0, `-turn`, runs at once once turned, `-sideways`, the map
filling the screen under a HUD whose parts keep clear of each other, the
button at least 80 px, and the probe's `tile`, `cols` and `rows` noted, and waits again turned back), and the rest is left to phone-landscape. Then a whole
round is played by a bot on the player's seat (`?auto=<n>`, local pages
only: round `n`, the same in the browser and in `cargo test`). The check tries rounds from `AUTO_ROUNDS.first`
until one has, in each window of `ROUND_STILLS`, a tick where that robot
stands and every two robots standing are `ROBOTS_APART` units apart or more
(and, early on, a crate has just broken), plays it again and takes a
picture at each such tick: early in the round (`-early`), the round under
way, overtime with its banner and the outer ring warned (`-overtime`), the
outer ring dark and the next one warned (`-shutdown`), and the results card
with its reason line (`-results`). At the round under way, on a tablet no
control or HUD target may overlap the field's; on a phone on its side the
map must fill the screen, the HUD's parts keep clear of each other, and
the map be zoomed in on the animal (probe `tile` over 70 px, fewer than 5.5
rows in view); the round then goes on
until a balloon is marked on the view's edge (probe `balloons`, by tick
`EDGE_BY`) for `-edge`. The probe's `seen` (the part in view) and `seats`
must show the animal in view, the view inside the map, and a mark
(`marked`) whenever a rival is out of view by half a tile or more. Then `?replay=1` makes the game play the
golden round of bots (`arena::bot::golden_round`) in the browser build, and
its state hash must equal the one the native tests pin. At phone-landscape
each beach (`arena::MAPS`) is then played by bots with `?map=` to tick
`MAP_STILL_TICK`, the probe's `map` and `pick` saying which, for `-map-0` to
`-map-5`; the first of those rounds in which the player's animal walks
under a part of the HUD (`HUD_OVER`: the status, back, pause or the
button) gives `-fade`, that part faded so the animal shows (a note if none
does). Last, a round is
played through the controls: the rival chooser (one Easy rival, tapped or
clicked, and its beach row; `-chooser`), the countdown, a few steps with the stick or the keys
(`-controls`, on a touch screen taken with the thumb still on the stick:
`Driver.thumb` puts it down in the middle of the stick's zone and slides
it; the probe's
`x` and `dir` must show the animal steered left), a canister planted and stood on until the round ends on the
results card (`-ended`), and PLAY AGAIN, which must lead back to the
chooser, now with the session's wins (`-rematch`); then three rivals are
chosen, four robots on the session board (`-rematch3`). On a touch
screen that round is then played: the stick and the button held together
must plant (probe `mine`) and walk right, and a `touchcancel` while
steering must leave no direction. That a round the bot
plays asks no server for a ticket and reports no run is not checked here
(the check runs with no server at all):
`a_round_a_tests_bot_plays_in_a_listed_game_takes_no_ticket_and_reports_no_run`
in `src/main.rs` is the cover.

On a phone on its side a last round tries the thumbs: a tap beside the
chooser's panel must start nothing; a second finger that came down on the
left and slid right must plant nothing (probe `mine`); a tap right of the
middle, away from the button, must plant one balloon (`-tap`); and once
that has cleared the crate beyond, 22 px down after 40 px right, asked more
than a tile past an opening, must turn the animal back into it (`-gap`).

**Pace** (`pace`, phone-landscape only). A round of bots in real time (no
`?step=`) at DPR 1, then at DPR 2 and 3 with the CPU slowed 4 times
(`lib/pace.js`). Its notes give the time between frames (p50, p95, how many
over 33 ms), the time in the wasm and its JS, draw calls, the bytes of
vertices and indices a frame, texture uploads, and how a walking animal is
drawn: in how many frames it stood still, its steps in CSS px, and
how many ticks it was behind its place at the last tick. The canvas
must have at most 2 pixels per CSS pixel, and at DPR 1 a walking animal must
move on nine drawn frames in ten. Slowed 4 times a frame is longer than a
tick, so motion is not judged there. The renderer is software, so the times
compare builds and pixel counts; they are not a phone's, and none has a
limit.

**Press** (`press`, phone-landscape only). Rounds in real time in which the
page itself sends a key press, then a thumb's slide, from standing
(`lib/press.js`), and times it to the frame that read it, the message that
sent it (online), the tick that moved the animal and the first frame that
drew it moved, each as mean, median, p95 and most. Against bots that frame must be
the one that read the press (probe `at`, the drawn place in thousandths of a
unit, so the least lead shows). A third pass, at 667x375 and DPR 2 with the CPU
slowed 4 times, also times the balloon button, one press a round. The online check does the same in `online-arena-pace`, on a
server with no distance to it: a real round trip comes on top.

**The board game's rooms** (`online-board`, in `board-online.js`). A desktop and a
phone page open and join a private room by its code, play steps, the phone
reloads and comes back to its seat, and the game ends. The local server runs with
`TABLE_BOARD:on` and `BOARD_WRITES_MOST:14`, so the game ends after about a
dozen steps, for the richest. Both pages must then show the same steps and the
same money. The stills are the waiting room, the game and the end. `--table-only`
runs it too, and its note gives the seconds it took.

**Caro with a friend** (`online-caro`, in `caro-online.js`). A desktop page opens
caro from the hub and makes a room with one button; a phone page opens the room's
link, and the game begins by itself. The desktop plays by clicks; the phone taps
in the corner of a square, which must only aim at it, and plays with Place. The
check then reads the marked row and the words on both pages, plays again, lets
30 seconds run out, gives up with two taps and leaves. With `window.arcade.rest`
set, a page where nothing happens must draw about once a second. The stills are
the hub's row, the entry, "Try again" (the phone's first request to join is
dropped on purpose), the waiting room, both players' views, the loupe (also over
a corner and an edge), the aim, the win and the time-out; the phone's also at 360x640 and on its side (the
loupe at 360x640 only). Whoever begins, the phone's second move is the loupe's
and its third the aim's. Both pages start as two of the suite's first guests
(`SEEDED` in `online.js`), as players who have been here before: the screens
before caro make 20 accounts, all that one address may make in a clock hour
(`accountsPerIpHour`). A request for a room that gets no answer is tried again
once in a run; the run still fails unless the server's log shows that it
answered later than the page waits (10 s).
`--table-only` runs it too. The local server runs with `TABLE_DUEL:on`.

**A page game** (`page-card`: the property board game in `pages/`). First the
small games' card (`choi`) must come into view clear of the board game's, open
`/choi/` with the hub in English and in Vietnamese (on the desktop the second
time with the key 0), in the language the hub shows, and find a way back there; its stills are
`-lobby` and, in Vietnamese, `lobby-vi-cards`. For the board game the lobby
must have one card for it (`board`) and none for a mode. The card opens the
mode chooser (`pages/board/`), which must show every property-board page
folder in `pages/` (`pages/choi/`, the small games, is not one; `small-games.js`
takes their pictures and plays each through a scripted run, pause, best score
and sound switch in a job of its own, with one file per game in `small/`) with its name, its line and a drawn picture; the first mode is opened
by its card, the others by their card's address. A new mode is checked without
a change here. The first mode is played in full at every window size (the
stills, the flight, the frame times and the lost context below, which are
`pages/shared/` code); every other mode is played in full on the upright phone
(`PAGE_FULL`) and elsewhere only opened: its name, its language, its way back
and its start page's targets and still.
Every button, link and field must be 44 px or more, read twice. Its layout
size (`offsetWidth`, `offsetHeight`) ignores transforms, so a button cannot
pass because an animation shows it larger; an element with no layout size
fails. Its drawn size (`getBoundingClientRect`) includes transforms, so a
button that a style scales down for good fails too, with half a pixel for
rounding. The drawn size is read only after the card's animations have
ended: the opening one starts at 55%, and a 48 px button measured on its first
frame is 26 px. After a lost WebGL context the step count (one for
every roll, flight and decision, `plies` in the rules) and the cash must be the
same, and then the game must take its next step. The squares must run
clockwise on the screen in the order the pieces walk them (the page projects
its 32 squares through its camera into `data-way` on `body`), read in the
flight game and before the first still, so on the phone both ways up and on
the tablet. This guards the layout and the camera only: it does not see whether
a lifted piece follows its path round (`ahead` in `pages/shared/client/ring.js`
has its own test; the flight itself is drawn by `fly` in `effects.js` and is
checked by eye). The stills (`-card`,
`-contest`, `-list`) come from one fixed game (`PAGE_STILLS_GAME`). When the
game passes the step in `PAGE_STILLS_BY` without the scene, the check
`the game … comes to its …` fails at once. On the phone on its side a second
fixed game (`PAGE_FLIGHT`) has a bot fly, and the game must go on after it.
On the desktop and the upright phone the first mode plays one duel, and every
other mode on the upright phone, where it is played in full (`PAGE_DUEL`): `?auto=duel` lets the bot play for the player, fast, until the
rules open a duel on the player's turn, then hands over at a quarter of the
speed so that the result stays for its still. The check calls the duel, sees
the focus inside the pick panel, loses the WebGL context there and has the
board drawn again (the rent card is back, and the key 1 must do nothing on
it: the panel's keys die with the panel), calls the duel again, goes back (the focus must be on the duel
button again), calls it with Enter, picks with the key 2, and reads the step
the page sent from `data-duel` on `body`. Its stills are `-duel-pick` and
`-duel-result`. The first of the listed games that opens a duel is used; a
game that ends without one is noted.
After a change of the rules or the bots, choose new seeds for both.

**The first minute** (in `page-card`, upright phone, the first mode;
`PAGE_FIRST`). With the processor slowed 4 times, the two start buttons must be
there and the page must answer within a second of its script starting, and no
piece of work on the portraits (they run in idle callbacks, which the check
times) may take more than 200 ms. Shapes and outlines are made in pieces of about 16
ms (`inPieces` in `photo.js`); the start figure's renderer, each merged mesh and its
shaders are a piece each. A note lists every piece in order, and which
ones made the renderer, set up shaders or drew. Then another craft
is chosen with the new figure's idle callback held back: the portrait drawn
meanwhile must be painted over by the old figure. At 360x640 the two buttons are equal, side by
side and in view. On the simulated clock, 3 idle seconds on the start page, at
the dice and over lit squares must draw nothing, and a slow device must step down
to the lowest quality without linking a shader; nor may the faces at the seats link
one once the board is open. The stills `-first-chooser`,
`-first-start`, `-first-code` and `-first-end` come in both languages, upright,
sideways and at desktop size. The friends button is unhidden for them: this site
has no server.

**The measuring panel** (in `page-card`, run in the upright phone's pass but at
sideways sizes, every mode). `?perf=1` opens a panel with the frame rate, the
worst frame, the triangles and draw calls of the last frame (shadows included),
the frames drawn in the last second, the pixel ratio, the canvas size, the
quality level and the GPU's name. On the simulated clock it must tell 0 frames
drawn while the dice wait and more than 0 triangles in play. At 740x360 and
844x390, and with side insets of 47 px (`PAGE_PANEL`), it must stand clear of
the dice card and of a choice card, with Copy inside the window (stills `-perf`
and `-perf-choice`). Beside the card that draws the order of play there is no
room, so it hides. Upright it is a strip under the seats, which no check opens.
A page without `?perf=1` must not ask for its file. The check's notes hold its
line in play.

**Turn length** (in `page-card`, upright phone, the first mode; `PAGE_TURNS`).
`lib/clock.js` gives the page a clock of its own (timers, frames,
`performance.now`), so a game runs at exactly 60 or 12 frames a second however
busy the machine is, with nothing drawn. Every card is answered the moment it
opens. Limits, in simulated time: from ROLL to the choice card, a walk of up to
12 squares, from a purchase to the other player's dice, and the middle round of
two. At 12 frames a second the same limits hold, give or take two frames: a slow device
shows fewer frames, not a longer turn. A third game is a room against a stand-in
for the server (`ROOM`, the page's own rules and a 20 s clock a step): every card
must open with at least 15 of the 20 seconds left. Another one taps during each of
the player's own walks: the walk must end at once, the card that opens must take
no press for half a second (the thumb is still there), the next purchase must
play its scene in full, and every piece must stand where the rules have it
(`data-pieces` on `body`). Two more games, with and without skips, must reach the
cash they had before turns were shortened. Before the `-contest` still the page's
frames are held in the same frame that shows it, since a contest is over in about
two seconds.

**Solitaire** (`solitaire`). It must be in `window.arcade.games`, its card
must show in the lobby (photographed: `-lobby`), and its link without
`?seed=` must open it. Then, in a test run, every pile, Undo, Hint and New deal must be
a target of 44 px or more inside the window, and the field is drawn. Two
taps on Hint show a move, play nothing and cost once. Each deal is one the
hints win, so the check taps the pile each hint moves from (`hint` in the
probe, a target name) until the deal is won, with a second of game time
between taps (a quicker second tap on the pile a card just went to plays
that card's next place), one New deal tap past 10 moves that must only
ask, and one Undo on the way; the score must be the
engine's tally less 15, and the results card must give its reason, play
again and the lobby. Then `solitaire-nomove`, in Vietnamese
(`ui.lang`, put back after), opens `&deal=` a deal the hints lose
(`SOLITAIRE_STALLS`, the deal `src/games/solitaire.rs` tests), plays its
hints to the banner, and one tap on New deal must end the run. Pictures: a
fresh deal with its buttons, a hint (`-hint`), New deal asking again
(`-confirm`), the win (`-won`) and the banner (`solitaire-nomove`).

**Xì dách** (`xi_dach`). It must be in `window.arcade.games`, its card
must show in the lobby (photographed: `-lobby`), and its link without
`?seed=` must open it. Then, in a test run, the run starts on Deal, with no
score (photographed: `-deal`); Deal deals the first hand, and every button
shown is a target of 44 px or more inside the window. Then `xi_dach-run`,
in Vietnamese (`ui.lang`, put back after), plays a run to its end: Hit
under 17 points, else Stand, then Next, each tap once the probe says the
buttons are `ready` (a tap that deals or settles a hand greys them for
0.5 s). The run must end won exactly when it has more chips than it started
with, its score must be 10 a hand won plus the profit (at most 500) of a
won run, and the results card must give its reason, play again and the
lobby. The scene first puts a best of 600 in the browser's storage, which
no run beats unless it wins all ten hands, so its card shows "Best this
session" in place of a new record; it puts the stored best back after. `xi_dach-natural`, in Vietnamese, opens `&deal=` a run whose first
hand is a xì dách (`XI_DACH_NATURAL`, a deal `src/games/xi_dach.rs`
tests), which must be settled and won at the deal; `xi_dach-five` opens
one where Hit under 17 makes ngũ linh (`XI_DACH_FIVE`). Each of the three
scenes that leave a run mid-way goes back to the lobby first, so the best
saved for the reload check is the one read. Pictures: its lobby card
(`xi_dach-lobby`), before the first Deal (`xi_dach-deal`) and a fresh hand
(`xi_dach`), in English; then, in Vietnamese, a hand under 16 with Stand
greyed and its reason (`xi_dach-run-low`), a hand in play
(`xi_dach-run-mid`), a settled hand with its result and Next
(`xi_dach-run-settled`) and the results card ("Chung cuộc: thắng", the
session's best) with the last hand's result above it
(`xi_dach-run-results`); xì dách at the deal (`xi_dach-natural`,
Vietnamese) and ngũ linh (`xi_dach-five`, English). The generic per-game
loop plays it too (`plays/xi_dach.js`), with the music faded at the table.

**Frame time.** The median wall-clock time per frame of the menu and of each
game is measured over eight frames and shown in the terminal and the contact
sheet. It is reported, never failed on: under the software renderer it says
how heavy a screen is to draw compared with the others, not how it runs on a
device. With `HARNESS_CHROMIUM_ARGS` set for a GPU it is the real frame time.

**Sound.** The menu checks audio is still locked before any input
(`window.arcadeAudio.state` is `locked`, nothing played). After a game's
scripted player has scored, audio must be unlocked by that input
(`running`), effects must have been played, and the music loop (built a
bar a frame once audio is unlocked) must be playing. After the reload, a press on
the music switch in the settings sheet must store "effects only" in localStorage and the
setting must survive another reload. Nothing checks what it sounds like.

**Wasm size.** Shown in the contact sheet. `scripts/check.sh` fails its
build step when the wasm passes `WASM_GZIP_BUDGET_BYTES` compressed or
`WASM_BUDGET_BYTES` raw (both set in `scripts/check.sh`).

If a game ends before its scripted player has scored (input lands on
slightly different frames from run to run), the game is started again, up
to three tries in all. Each retry is printed and written on the contact
sheet, so a player that needs retries often is visible. A play in lockstep
(below) is never retried: it would play the same game again. Its page must
draw no frame it was not granted: none of its own while the browser draws
ten.

**Reload.** The page is loaded again and the best scores the wasm reports
must equal the saved ones, with at least one above zero. Then a game is
started from the lobby the way a player would: key `1` and a click on a card
on the desktop, a tap on a card on touch screens (a different card on each,
scrolled into view first).

**Everywhere.** Any console error or warning, uncaught exception, failed
request or HTTP error fails the screen it happened on.

"Not blank" means the screenshot region has at least 12 distinct colours and
at least 0.4% of its pixels on an edge (a clear step to the next pixel). A
flat fill or a smooth gradient has no edges, so an empty field fails even
though the hub draws a glow behind it.

## Output

`harness-out/` at the repository root (git-ignored, wiped at the start of a
run):

- `index.html`: the contact sheet. Screens down the side, viewports across,
  every screenshot with its checks. Open it in a browser.
- `<viewport>--<screen>[-played|-lost|-won|-entered].png`: the screenshots.
- `results.json`: the same data for scripts.

The terminal gets one `PASS`/`FAIL` line per screen with the failed checks
under it. Exit status: 0 passed, 1 failed, 2 bad usage, 3 Chromium missing.

## Options

```
--quick             desktop only
--viewports a,b     some viewports
--games a,b         some games (the menu is always checked)
--seed n            another random seed (default 1)
--dpr n             one device pixel ratio for every viewport
--dist dir          check another build
--out dir           write the report elsewhere
--probe             only test that Chromium starts
```

`HARNESS_CHROMIUM_ARGS` replaces the Chromium flags. The default is the
software renderer (`--use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader`), which works without a GPU and is slow: a few
frames a second. On a Mac, `HARNESS_CHROMIUM_ARGS="--use-angle=metal"` uses
the GPU.

## How it sees the game

`web/arcade_hooks.js` and `src/harness.rs` are a small miniquad plugin. Each
frame the hub reports what is on screen, and the page exposes it as
`window.arcade`:

```js
{
  games: [{ id: "hook_miner", title: "Hook Miner", best: 0 }, ...],  // menu order
  frame: 412,           // frames drawn
  screen: "game",       // or "menu" (the lobby)
  section: "games",     // lobby section: "games", "ranking", "profile"
  sheet: false,         // settings sheet open
  scroll: 0,            // lobby scroll, CSS px, and how far it can go:
  scrollMax: 640,
  game: "hook_miner",   // null on the menu
  score: 150,
  status: "running",    // "won", "lost"
  paused: false,
  moving: false,        // shutter transition running, input ignored
  frameMs: 16.7,        // time the last frame took
  at: 81234.5,          // performance.now() at the end of the last frame
  probe: "",            // the game's own state text, test runs only
  speed: 1,             // writable: game updates per frame, 1 to 64
  hold: null,           // writable with ?hold=: frames the page may still draw
  targets: { field: { x, y, w, h }, menu: {...}, pause: {...} }
}
```

`targets` are rectangles in CSS pixels of what can be pressed this frame;
the full list is at the top of `web/arcade_hooks.js`. The lobby reports a
card only while it is wholly in view, so a script scrolls to it first with
`d.reveal(name)` (or `d.scrollBy(dy)`). The harness clicks targets by name,
so it does not break when the layout changes.

Five URL parameters go the other way, read once at start:

- `?game=<id>` opens that game instead of the menu,
- `?seed=<n>` seeds the random generator instead of the clock,
- `?step=<ms>` advances every frame by a fixed time (the check uses 33),
- `?hold=<n>` runs the page in lockstep (below), drawing `n` frames first;
  only on a local page (127.0.0.1, localhost), like `?api=`,
- `?seats=<n>` deals offline Poker to 2 to 6 seats instead of 6; only on a
  local page, like `?hold`.

`window.arcade.speed` can be written while the game runs: that many game
updates happen per frame, each of the fixed step, so a script can
fast-forward through a fuse or a round timer without the game seeing a
larger time step than in normal play. A game can also publish a text picture
of its state for its scripted player by implementing `ArcadeGame::probe`; it
appears as `window.arcade.probe`, only when the page was opened with `?seed=`.

Without a query string, and with `speed` left alone, the game plays exactly
as before. With seed and step
fixed, a run repeats frame for frame up to input timing: input is sent
between frames, so on a fast machine it can land a frame earlier or later.
Play scripts therefore wait for a result (`score > 0`) and never count on an
exact frame.

**Lockstep.** A play with `lockstep: true` has its pages opened with
`?hold=3`: the page draws three frames, then calls the wasm only for frames
a test adds to `window.arcade.hold` (each frame takes one; the browser keeps
showing the last one meanwhile). Input sent while it waits lands on the
next granted frame, so the run repeats frame for frame on any machine,
however fast it draws. The driver grants the frames itself: `d.frames(n)`
grants `n`, `d.until` one at a time, so a script needs no other change.
No play asks for it now. Tank Siege, since removed, played this way: its
drones fought back, and on a runner drawing 60 frames a second its input
landed a few frames late, so every run was a different game and some were
lost before it scored (#62).

## Scripted players

`plays/<id>.js` is the scripted player of one game: how to score, and how to
reach each ending. `docs/adding-a-game.md` has the format. A game without
one gets generic input (`mash` in `lib/driver.js`) and a note in the report.

What the players reach, all asserted through `window.arcade`:

| Game | Scores by | Lost | Won |
| --- | --- | --- | --- |
| Hook Miner | dropping the hook until it lands ore | time-up below the goal (fast-forwarded) | the game has no win |
| Link Tiles | solving a pair from the probed board | time-up (fast-forwarded) | solving all 48 pairs |
| Star Flock | sliding under the flock | worn down when parked (fast-forwarded) | the game has no win |
| Tiến lên | tapping the cards the HINT button would pick (from the probed hand), then PLAY or PASS, until it wins a round | playing the whole `?seed=1` hand that way in the beginner room: 3rd place (unit test `the_browser_script_plays_the_seed_one_deal_to_a_loss`) | **not played**: a win depends on the deal; unit tests `going_out_first_wins_and_last_loses`, `a_full_hand_ends_with_a_ranking_and_the_place_scores` |
| Xì dách | Deal, then Hit under 17 points, else Stand, then Next, each tap once the probed `ready` is true, until a hand is won | **not in this loop**: the `xi_dach-run` scene plays a run to its results (a test run is never ranked, so the loop's points check cannot apply) | as Lost |
| Xếp bài (Solitaire) | tapping the pile the hint moves from (the probed `hint`) until a card is home | **not in this loop**: the `solitaire-nomove` scene plays a stalled deal to New deal (a test run is never ranked, so the loop's points check cannot apply) | **not in this loop**: the `solitaire` scene wins a deal by the hints' piles, with one hint and one undo |

Scoring runs at every screen size, with that size's input. Endings run on
the desktop only: they do not depend on the screen size and cost frames.

## Online check

`online.js` is the arcade against a local arcade server (`server/`). It runs
`wrangler dev --local` with a throwaway D1 database in a temporary folder
(no Cloudflare account, no network, no credentials passed to it), seeds
five players on this week's board through the API, serves `dist/`, and
opens the arcade with `?api=<that server>`. It is the `online` step of
`scripts/check.sh`; alone: `node tools/harness/online.js [--quick]` after a
build and `npm ci --prefix server`.

At every screen size: the lobby makes a guest account and reads it
(`online-lobby`; on the phone in portrait also the room code sheet with
the visual viewport 336 px shorter, as a phone keyboard makes it, `-code`:
the field and buttons stay above it, and a cancel joins nothing); Hook Miner, played to a loss by its script, takes a run
ticket, sends its result and gets points from the server, with nothing
banked on the device, and back at the hub asks nothing more (`online-run`);
leaving an online table for the hub asks for the player's numbers once
(`online-hub-after-table`); Ranking fetches the live board with
the seeded players and this one's rank (`online-ranking`); after a run
from another device, the player's card shows the rank told earlier, marked
not fresh, because the check's `wrangler dev` runs with the
development-only `RANK_BUDGET_TEST` set to 1 (one fresh count an hour,
top-50 viewers counted too) (`online-ranking-earlier`, with a second shot
scrolled to the card on a window under 640 px tall); Profile shows
the account card with SHOW CODE and ENTER CODE, and SIGN IN WITH GOOGLE
when `web/arcade_net.js` has a client id (none otherwise), and then, with the
server's `/v1/me` answer routed to say the account is linked, SIGN OUT
asks first in a sheet with the focus on Cancel, which signs nothing out
(`online-profile`, `-sign-out`). On the desktop also: EDIT sends the
nickname and the board shows it, SHOW CODE shows the stored recovery code
and, once closed, leaves it in no field, text or address of the page,
ENTER CODE with another device's code warns and then moves this device to
that account (`online-account`); and with the server unreachable, Ranking
says OFFLINE and a run banks its points on the device (`offline`).

At the end, the server's own log (`wrangler dev`) must hold no OPTIONS
request: every call the pages make is a CORS-simple request, so no preflight
(`no-preflight`; Playwright does not report preflights, so the page's own
requests cannot show them).

Every API answer is checked through the page's own requests; any console
error or failed request fails the screen, except the refused connections of
the `offline` screen. Report: `harness-out/online/index.html`. Google
sign-in itself is not driven (it needs Google); its server side is tested
with locally made keys in `server/test/google.test.ts`.

The Bomb Factory room check (`--arena-only` runs it alone, without the
seeding and the `no-preflight` record) plays a real room: a second
`wrangler dev --local` session runs production's config from both files,
the platform's and the arena's (`services/arena`; production binds the
arena since the switch-on), so the room's object
binding and the arena's door to the platform are wired in one local session;
its D1 and the room's storage are in its own temporary folder, with no test
hooks and the room's real 50 ms tick. A desktop host opens a room and a
phone joins by code (turned upright in the waiting room and in the first
round, it shows the turn card: no room buttons, and in the round its page
goes on reading ticks and sends no move), after a well-formed wrong code (the failed screen, then
Try again with the code sheet filled with what was typed). Before the first
round the host taps the map picker, which only the host has: the phone's
socket must get the pick in a `room` frame, both probes must say `pick` 1
(`waiting-pick`), and both `count` frames and probes must say map 1. They play one
round with no bots, where the phone plants and stands still (`end.ranks` is
`[1,2]`), then a second, after the host puts a bot chip on a slot and
takes it off (the chip itself is shown by the still only; Start then asks
for no bots and the count says two players), where the phone's socket is
closed: its comeback join
is held with `page.route` while the reconnecting line is shown, answers 409
`playing`, a bot takes the seat (the room's tick codes), the host plants
and stands still (`end.ranks` is `[2,1]`), and the phone comes back by the
share link. Each plant must leave its page (an `in` frame with a code), the
`round` stills are taken in play before the plant, and neither page may be
told it is out of step (a `step` frame). Three windows the room keeps for seconds only, the
count, the result line between `over` and `end`, and the reconnecting line,
are held open by the shared socket hook (`lib/sockets.js`: `__gate` holds
messages back and `__release()` hands them on in order) or by the held join,
never by racing the clock; the held join is let go within 9 s, since the
page gives a join up after 10 s and joins again. Records: `online-arena` (22 stills: friends,
failed, code, waiting-alone, waiting, waiting-pick, count, round, result, end) and
`online-arena-drop` (5: bot, reconnecting, dropped, end, back), the phone's
at 390x844 and turned to 844x390, its waiting room and round also at
780x360 and 932x430; at each of those three sizes the round's map must be
zoomed in on the phone's animal while it stands (probe `tile`) and fill
the screen. `online-arena-pace` is a round with three bots in real time, its
figures as in `pace` above. The 44 px check does
not count on `count`, `round`, `result` and `reconnecting` (a round has no
room buttons) or `code` (its buttons are the page's). The wrong code's 404
and the refused comeback's 409 are the only browser errors allowed. Its own
record (`arena-no-preflight`) checks that no OPTIONS reached that session,
that its log holds the page's `POST /v1/arena/rooms`, that the scene
spent under 250 of the address's part of the arena's day (D1's
`rate_limits`) and, when neither scene record has an issue, that no
round's hold is left (D1's `arena_holds`: both rounds have ended, so each
`result` has given its hold back). Each still is taken one drawn frame
after its screen is reached: the hub reads a game's HUD line before the
game's update, so a screen's first frame can show the line of the screen
before it. Within 7 minutes before 00:00 UTC it waits until after
midnight, since no round opens in the day's last 130 s.

The table part (`--table-only` runs it alone) also drives chat in a private
Tiến lên room through the page's own text field (`#arcade-chat-input`,
`page.fill` then Enter): a message across with its bubble at the sender's
seat, a long one cut at 250, the host's CHAT OFF and ON, stickers and a
tomato thrown at the other page's seat, and a muted player's message not
shown. The Poker table sends one chat line across, then plays a hand to
showdown. The script calls on whichever page has the turn as soon as that
page shows it, also while it takes its screenshots, so on a slow machine
the server's turn clock rarely runs out. The phone taps its reaction once
the results are up, when no turn clock runs. A seat whose turn runs
out gets the server's stand-in (`cards::poker_bot::stand_in`): it checks
when it can, calls when calling cannot cost it chips, and folds otherwise.
The record fails unless each page's own call or check reached the table.
Its notes give each Call's time left against its turn's length (both from
the server's state, so a shorter turn needs no change here), the step
during which that turn began, and any turn that ran out. The hand has 6
minutes to reach its results. The two pages close before the next ones
open. Those later pages get 180 s to draw their
first frames, instead of 60, and a note gives how long each took to load and
draw. The record's line and notes are printed with the others. Poker's
Nhập mã is driven from a fresh page: the code sheet cancelled (the page stays on the
entry screen, nothing joined), then answered with the phone host's code
(both pages at the same table). Chat tap targets are in
the probe (`chat_open`, `fun_open`, `seat_<n>`, `react_<k>`, `throw_<k>`, `sticker_<k>`, `mute`,
`chat_send`, `chat_close`, `chat_toggle`). The chat room deals by itself 180 s
after the second player sits. The deal moves every seat, the star, the chat
button and the sticker sheet, and on the desktop it moves the chat panel 52 px
down. A seat's sheet stays where it is. Each chat-step tap is pressed at most
three times. It is pressed again, with a note, only when it did not take and the
table moved its target between the probe and the press (`retap` and `modal` in
`lib/table.js`). The step fails with a message when the third press does not take
either. This saves the seat taps, CHAT and the star's sheet (`fun_open`,
`fun_close`, `sticker_<k>`, since #141). It does not save CHAT OFF and ON
(`chat_toggle`): a press at the old spot lands above the moved panel and closes
it (`src/chat.rs`, a tap outside the panel), so the retry finds no `chat_toggle`
and the step fails, saying so. Throws, MUTE and `chat_close` never need it: the
seat's sheet does not move, and a close that lands outside the panel still closes
it.

The first hand at the Tiến lên table is only played to its end, with nothing
slow inside it. Its results stay up 60 s, or until both players press PLAY
AGAIN, and the landing and results screenshots and the two taps have to fit in
that minute. They took about 32 s, and 44 to 50 s on the slowest runner seen,
before the two results screenshots were taken together. A note gives each run's
time: "from the hand's end to the PLAY AGAIN taps: N s of
the results' 60 s", with what each page showed at its tap and how long the
room's own deal was still away. That last number comes from the server
(`startsIn` in the played hand's results state, and when the state arrived:
`resultsDue` in `lib/table.js`).

Taps that come too late do not fail the PLAY AGAIN check at once. `playAgain`
in `lib/table.js` gives one of three answers after the taps:

- **timer**: a page no longer showed the results, or the room's own deal was
  under 5 s away, too close to tell who dealt. The script plays the hand that
  follows to its end and taps there, at most three hands in all, with a note.
- **dealt**: both pages heard of the next hand while the results still had over
  a second to run. The taps dealt it, and the PLAY AGAIN check passes. The next
  hand is timed by its first message on each page (`nextHandAt`), not by a hand
  in play: about one deal in 37 at this table is won outright at the deal, and
  such a hand goes from results to results.
- **nothing**: tapped in time, and the next hand came only when the room's own
  deal was due, or never. The check fails.

The check also fails when all three hands answered "timer". How much a later
try has to fit in the minute depends on the first one. When its screenshots
were of a results screen, a later try is 85 frames and the two taps: 25 to 35 s
on CI, where a frame takes 0.3 to 0.4 s. When they were not, each later try takes
all four screenshots again, 44 to 50 s on the slowest runner seen, and has to
fit in 55 s. A runner a fifth slower than that loses all three tries.

The slow looks at a table in play come on the next hand, in this order: the ⋯
sheet on the phone, the "playing" screenshots, the small-phone check, the
reactions. Each first waits, up to 150 s, for a hand in play, which reaches the
room's next hand when this one has ended. A hand can end fast: the script plays
the hint, and a seat that goes out while the others have played no card ends
the hand at once (cóng). The server also moves for people. It passes within
0.8 s for a person when nothing can beat the play on the table, or when they
hold too few cards for any play that could, and it plays a sure finish. So the
⋯ sheet step normally runs at the hand's start, but does not count on the hand
lasting. `sheetOverHand` in `lib/table.js` makes one try. It reads the probe
twice, 12 frames apart (the 0.35 s tap guard), and does not press during the
deal, when the phone shows its own turn at either probe, or when a move came in
between. That makes a press on the phone's own turn rare, not impossible: a turn
shows as the phone's own only after the card's flight to the pile (up to
0.85 s) and the guard. Such a press still passes, but costs up to 20 s, until
the turn clock moves the phone's seat. A longer wait between the probes would
cost more than it saves: on CI 30 frames are 9 to 12 s, and the only stretches
that long with no move, off the phone's turn, are the desktop's 20 s turns. When
the hand ended first, also between the probe and the press, it closes the sheet
again and returns nothing, and the script tries again. Once the sheet is up over a hand in
play, a move or the results come in under it within one turn clock (20 s; the
step waits 45 s). Another screen under the sheet, such as an error, fails the
step.

A first hand won outright at the deal (about one deal in 37 at this table) goes
from the waiting room straight to its results and is never in play. START then
passes when both pages heard of the same hand after the last one the room
dealt, and each page's results name the win (`result.instant`; `startDealt` in
`lib/table.js`). The script taps PLAY AGAIN on each page that shows the results
and plays the next hand instead, at most three hands in all, with a note naming
the pages it tapped. If a tap does not take (the host's page sends at most 7
messages in 12 s), the room's own deal comes 60 s after the results; the script
waits 90 s for it. When no hand comes, or none in play after three, the record
stops with a message that says so.

Not covered: a first hand that a bot wins before a person plays a card still
fails the own-card check. A hand that ends
in the second between the wait and the small-phone check fails that check ("pass
is missing"). A PLAY AGAIN tap that lands in the second after the room dealt by
itself is pressed on the new hand's table; the answer is then "timer".

The online run and the offline run each note where Hook Miner's scripted player
spent its frames: whether play began paused or under the shutter, then for each
phase (scoring, then the time-up) the frames used of its budget, its steps and how
many began paused or under the shutter, and the score and status it reached.

## Table scripts against a running server

`reconnect.js` (a half-open socket and a flapping network, SV-C-07 and
SV-C-M8) and `end-of-hand.js` (TL-F-M3: a three-player private Tiến lên
hand played to its results on a 1280×720 page and a 390×844 phone; on both,
the pile's last play and its name tag are the server's `last`, every hand
left drawn face up equals `result.hands`, each seat's out-with play equals
`result.outWith`, and both pages show the same cards) run alone against a
local `wrangler dev --local` with `ALLOW_LOCALHOST=true`:
`node tools/harness/end-of-hand.js --api <url>` after a build. They share
`lib/table.js` (probe parsing, the scripted table move, the name sheet).
Reports: `harness-out/reconnect/` and `harness-out/end-of-hand/`.

## Recording the wire

With `WIRE=record`, `online.js`, `reconnect.js` and `end-of-hand.js` (and
Poker through `online.js`) also record every HTTP request and WebSocket frame
each page exchanges with the local server, in the format of the server's wire
goldens, to `harness-out/wire/harness/<run>.jsonl` (`lib/wire.js`; one file
per viewport run and per table script). Without it they record nothing. These
are the real client's frames, but not goldens: the local server deals from
random seeds and runs on the real clock ([backend.md](../../docs/backend.md),
"Wire fixtures").

## Files

```
check.js          the run: viewports, checks, report
online.js         the online check against a local wrangler dev
caro-online.js    a game of caro between a desktop and a phone (online-caro)
arena-online.js   two pages in one real Bomb Factory room (online-arena, online-arena-drop)
reconnect.js      reconnects against a running local server (--api)
end-of-hand.js    the end of a hand on two pages, against a running local server (--api)
lib/driver.js     page driver: frames, targets, keys, mouse, touch, scrolling
lib/server.js     static file server for dist/
lib/image.js      PNG reader and the blank measure
lib/report.js     contact sheet
lib/table.js      online table helpers: probe, scripted move, name sheet
lib/pace.js       frame times and motion of a round in real time
lib/pace.test.js
lib/press.js      from a press to the animal drawn moving, stage by stage
lib/clock.js      a page game on a simulated clock: turn lengths, a stand-in for a room's server
lib/webgl.js      a page game (pages/): live WebGL contexts, frame times, small targets, the stills' waits, the game's step count and cash
lib/sockets.js    the page's sockets, watched: freeze, flap, and a gate that holds messages back
lib/sockets.test.js
                  the gate and the freeze against a stub socket in node:vm;
                  the lint step of scripts/check.sh runs it
lib/wire.js       WIRE=record: what each page says to the server, as JSON lines
lib/arena-page.test.js
                  the page's Bomb Factory rooms (web/arcade_tables.js with
                  web/arcade_net.js in node:vm, a stub socket and a fake
                  clock): a card table as before, the arena's paths, no ping
                  or leave, a whole round queued, 4003 and the flag; the
                  lint step of scripts/check.sh runs it
plays/<id>.js     per-game play scripts
```
