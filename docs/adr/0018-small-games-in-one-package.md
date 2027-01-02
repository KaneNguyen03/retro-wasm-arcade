# 0018. Small games live in one package at `/choi/`

- Status: Accepted; amended 2027-01-01 (the home page and its covers, one shared
  file, and the bar in a round for two, below) and 2027-01-02 (link previews,
  set rounds, the card in the lobby)
- Date: 2026-12-31
- Source: the owner's approval of the small-games plan on 2026-12-31; the pull request that adds `pages/choi/`

## Context

The owner wants many small original games in the hub: one tap from a link to
playing, no login. A game in the Rust client costs a place in `games::all()`,
strings in `src/i18n.rs`, limits in `crates/core` and a share of the one
wasm's size budget. A page of its own as in
[ADR 0015](0015-property-game-as-its-own-page.md) costs a folder, a
`package.json` and a lockfile per game. Neither fits a game that takes a day
to make. Adding one must cost one folder, one list entry and one cover.

## Decision

Small games live in one package, `pages/choi/`, served at `/choi/`. It has one
`package.json` and one `package-lock.json` (`three` and `esbuild`, at the
versions the other pages pin). `pages/choi/client/games.js` is the only list
of small games, `{ id, vi, en, listed, how, players, minutes }` (see the amendment on the
home page); `listed: false` marks a draft, whose
page is built and which the home page does not show. It is a second list of
games beside `games::all()`: the lobby, the server and the points rule do not
read it. A game is the folder `client/games/<id>/` with a `main.js`. The build
(`build.mjs`, over `site.mjs`) bundles each into `dist/choi/<id>/index.html`,
puts what they share into one `dist/choi/shared-<hash>.js` (see the amendment
on the shared file) and writes `dist/choi/index.html` and `dist/choi/404.html`; it stops when the
list and the folders disagree. A small game may use the drawing kit of
`pages/shared/`: `client/kit.js`, `client/parts.js`, `client/quality.js` and
`client/bake.js`, and no other file of it.

A small game's rules are plain JavaScript that advance in fixed ticks, on
whole numbers, from a seed, so a test can replay a run and get the same
result. Each game has `test/<id>.rules.test.js`. Best scores stay on the
device. A small game has no points, no coins, no account and calls no server.

Small games share the lobby's origin, and so its localStorage, which holds the
player's device key and recovery code (`web/arcade_net.js`). A small game
reads and writes only keys under `retro-wasm-arcade:choi.<id>`, and the sound
switch of all small games is `retro-wasm-arcade:choi.sound`. One file does it,
`pages/choi/client/store.js`; `checkPages` refuses `localStorage`,
`sessionStorage`, `indexedDB`, a cookie and the hub's account key anywhere
else under `pages/choi/client/` and in the files of `pages/shared/client/`
that a small game may import, by name and inside a string; inside `store.js`
it refuses the text `net.` and the name `clear`. A browser that refuses
storage gets the values kept for the visit.

What every small game shares lives in `pages/choi/client/`, so that no game
copies it:

- `play.js` runs a game on its page. It holds the language, the seed and the
  test hook `window.choi` (only with `?seed=`), the common page (the canvas,
  the bar at the top, the hint and the live status line, the meters a game
  asks for, the panel for a lost picture), the loop with fixed ticks and its
  cap on owed ticks, the pause (button, Escape, P, a hidden tab, a lost
  focus), the best score (kept at the end and on a pause, never for a seeded
  run), the beat before the results card and the guard on the press that
  would close it, and the presses. `frame.js` (the pause button and panel,
  the results card) is its part.
- `screen.js` holds the renderer, the camera, the quality steps and the lost
  picture. `child.js`, `settle.js` and `ease.js` are shapes and easing that
  more than one game uses.
- `rng.js` is the seeded draw of the rules, without an import, so a game's
  `rules.js` stays free of the page. `sound.js` is Web Audio made in code (no
  sound file), with the sound of a new best score. `store.js` is the only
  storage. `words.js` has the shell's own words (pause, sound, play again,
  best, the lost picture); a game's `text.js` holds only its own, and cannot
  overwrite the shell's.

A game's `main.js` calls `play()` with: its `id`, its words and its CSS;
`stage` (its picture); `create(seed, { round, two, query })`; `tick` (one tick
of its rules); `score` (a number, or null for a round without a best score);
`result` (the title and the rows of the card; the shell adds the best score);
`hud` and `draw`; `renew` (optional, just before "play again" makes the next
round); and its presses, `press`, `move`, `release` and `drop`, with `keys`
for the keyboard. A press reaches the game only when it counts: the
round runs, no panel is up, it is not on a button (but for the pause button
in a round for two, see the amendment on the bar). A game that gives `move`
or `release` follows one finger, and one that gives `move` also gets the
touch that starts the round; a game that gives neither gets every finger.
Every key of `keys` has its own press and release. `drop` tells the game to
let go when a pause begins, and on a lost focus only while a round runs.
"Play again" opens round + 1. With `pair` the page asks before the round
whether one or two people play; two people get no best score. Before the
start the page shows the game's line `how`. `play()` returns what a game may
read and ask: its words `t`, `calm`, `top`, `lines`, `view`, `held`,
`started`, `told`, `two`, `round`, `noted`, `note(text)`, `meter(label)` and
`letGo()`. `pages/choi/test/play.test.js` holds each of these rules.

Every page under `/choi/` carries `<meta name="robots" content="noindex">`:
search engines are asked to leave it out, and the way in is a link from a player
or the card in the lobby (see the amendment on the card). `dist/choi/404.html` answers unknown paths
under `/choi/` only, because Cloudflare Pages serves the closest `404.html` up
the tree; there is no top-level one, so the lobby keeps its behaviour
(`docs/build-and-deploy.md`).

## Consequences

- A new small game adds: its folder `client/games/<id>/`, its entry at the top
  of `games.js`, its rules test `test/<id>.rules.test.js` (which also compares
  its words in both languages through `test/words.js`; a test fails when the
  call is missing), its file `tools/harness/small/<id>.js`, its cover with
  the entry in `covers/manifest.json` and its link preview with the entry in
  `previews/manifest.json`. That takes two pushes: the first with
  `listed: false`, whose `pictures` job makes the cover and the preview; the
  second commits both with their entries and `listed: true` (the amendment on
  link previews). Nothing else needs an edit: no new
  package, no change in `src/`, `crates/` or `server/`, in the shell, in
  another game or in the check.
- The browser check plays any game. A game's file in `tools/harness/small/`
  gives `pictures`, `play` (one seeded round to its end with real presses),
  `far` and `card` (how far that round must get and what its card must show),
  `score` (which row of the card is the score, held against the best score
  shown and stored), `still` (what "go on" may not change), `free` (one round
  without a seed that scores), `lose` (a quick end) and, when it has no best
  score, `best: false` in place of `score`. The check fails a file whose
  `far` is true at the start or whose `still` is the same at the start and
  at the end of that round. The scripted round is played on after a lost
  focus with Escape and a pause with "go on" in that same round, so a game
  that is deaf or stopped after a pause fails.
- The checks: `checkPages` covers the package as any page, lets it import only
  `client/kit.js`, `client/parts.js`, `client/quality.js` and
  `client/bake.js` of `pages/shared/`, and lets no page's `client/` import a
  file outside a `client/` folder; `scripts/check.sh`
  syntax-checks page scripts at any depth and holds the 404 page, and every
  `dist/choi/<id>/index.html` together with the shared file, to
  `PAGE_GZIP_BUDGET_BYTES` (`scripts/pages-check.sh`, with its self-test; the
  limits of each part are in the amendment on the shared file); a test in `pages/choi/test/`
  fails when a listed game has no rules test.
- The pull request check has a second job, `pictures`, that builds only the
  small games and runs `tools/harness/small-games.js`: it opens every game of
  `games.js` in headless Chromium, takes the pictures its file in
  `tools/harness/small/` asks for, and fails on a page or console error, a
  lost picture, a page that scrolls, a game that does not start at the first
  tap, a frame in which nothing was drawn, a canvas with no size on the page,
  a flash that is not clear at the time of a picture, or an empty list of
  games. Its eight parts share the games out by their place in `games.js`; a part
  without a game passes and says so. It also plays: one seeded run by a scripted player through real presses
  up to the results card, a pause by the button, by a hidden tab and by a lost
  focus, a best score that is stored, shown after a reload and not stored for
  a run opened with `seed`, and a sound switch that is remembered. It is red
  as well when the press on "go on" moves the player, when a held Space closes
  the results card, when the pause button does not open before the first press
  or under the card, when the card with a new best does not fit 844 by 390,
  when the hub's account key changes or the game keeps a key that is not its
  own, and when the hold does not end at the gate. For a game with two buttons
  before the round it starts a round for two upright and on its side, taps once
  on the middle of everything in the bar, and is red when a tap leaves the
  page, pauses or stops the round, when the link back is on show or takes the
  focus, when a held pause button or a click of a mouse on it does not open
  the panel, or when a finger that slides off it does. While a script only
  plays (`play`, `free`, `lose`, a page that `checks` opens, the taps of a
  round for two), the draw calls are not carried out
  (`tools/harness/lib/drawing.js`): the software renderer took most of the
  job's time. The presses, the frames and the time stay real. Every picture is
  taken with drawing on, two full frames after the switch, and the check is red
  when it is not; calls that were not carried out never count as drawn.
- An automatic pause (a hidden tab, a lost focus) forgives a loose tile under
  the child and the mynah's count, so that a phone call costs nothing. It does
  so without limit, which is fine while the best score stays on the device;
  before any shared ranking, allow it once per noon.
- A small game follows the hub's test hooks: with `?seed=<n>` in its address,
  and only then, it plays that seed, opens the noon or level a second value
  names (`&noon=<n>` in Trốn Ngủ Trưa), keeps its drawing at the best level,
  and puts its state and a switch that stops the rule ticks on one object,
  `window.choi`. A run opened with `seed` never counts as a best score.
- Every small game's page holds only its own part; three.js, the shell and the
  shape kit are in the one shared file (the amendment below).
- The server cannot judge a small game's score: its rules are not in Rust. A
  server ranking of small games later needs the rules in Rust, as
  `crates/core` has them for the hub's games, or accepts that a forged,
  plausible score passes. Either way it needs a security review
  (`docs/security.md`) before it is built.
- Revisit when a small game needs an account, points or a server.

## Amendment (2027-01-01): the home page and its covers

`/choi/` is a page of tiles: the listed small games first (`client/games.js`),
then the hub games that one person can play alone (`client/hub.js`), and no
card game. A hub tile opens its game by the id the hub already knows
(`/?game=<id>`, `web/arcade_hooks.js`); a test in `pages/choi/test/` holds
each hub tile to an id in `games::all()`, to the game's title and to its line
in `src/i18n.rs`, so a renamed or unlisted game fails there, and to a source
that is no card table. An entry of `games.js` carries what its tile shows:
`how` (one line in both languages), `players` (a whole number, or a rising pair
such as `[1, 2]` for a game that one or two people play on one device; the tile
then says "1–2 người") and `minutes`. The newest game
goes first in `games.js`: the first tile is drawn large and carries the mark
"Mới" because it is first, not by a field, so a new game adds its own entry
at the top and touches no other. The hub's own games follow the hub's language
setting, not `?lang=`, so only the small games and the board get it passed on.
The page reads
Vietnamese without a script; its script adds the other language, the links'
`?lang=` and the player's own best scores through `store.js`.

**Covers are picture files, the one exception for `pages/`.** The owner
allowed screenshots of our own games as covers. A cover is a square of 480
px, WebP, at most 40,000 bytes, in `pages/choi/covers/` and nowhere else,
named in `pages/choi/covers/manifest.json` with its game, the commit it was
taken from, how it was made and its sha256. All covers together stay under
800,000 bytes (20 tiles of at most 40,000: covers near the window load at
once, those far below on scrolling, so this is the most a visit can cost) and
the home page without them under 15,000 compressed
(`scripts/pages-check.sh`). They are made by the checks themselves, so no
image tool and no hand is needed: `tools/harness/lib/cover.js` cuts a square
from a screenshot and lets the check's Chromium encode it; the hub games'
come from the pictures of the browser check (`harness-out/covers/` of a run),
a small game's from a cover pose in its pictures file (`covers/` in the
artifact `small-games-pictures-<part>`). No cover shows a name, a logo or a picture
from elsewhere.

`scripts/guardrails.sh` lets a picture into `pages/` only as such a cover
(the folder, a real file and no link, a plain lower-case name, the type, the
size, a name in the manifest). `checkPages` turns the rule round for all of
`pages/`: outside `node_modules` a file is `.js`, `.mjs`, `.json` or `.html`,
or a `.webp` in `pages/choi/covers/` with the sha256 its manifest records, and
anything else is refused, whatever its ending; it also refuses a text file
with a NUL byte in it (a picture under another ending), a link, a manifest
that is no list and a manifest entry whose file is missing. What is under a
`node_modules` folder no check reads, so `scripts/guardrails.sh` refuses any
such path in git. Each
limit has a failing self-test case. A test in `pages/choi/test/` holds the
manifest to the tiles, one cover a tile and nothing else in the folder.

The `pictures` job opens `/choi/` at four window sizes in both languages:
every cover loads, nothing scrolls sideways, every link is at least 44 px high
and its text keeps 4 px to its box (the lobby link also at 160 px wide), every
link inside `/choi/` answers, the first tile opens its game and its way back returns. The hub
games' links are followed in the full check (`choi-links`), where the hub is
built.

## Amendment (2027-01-01): one shared file

What the games share (three.js, the shell, the shape kit) is one file,
`/choi/shared-<hash>.js`, with a hash of its content in its name. A game's page
holds its own part inline and imports that file, so the second game a player
opens downloads only its own part. Nobody lists what is shared: the build asks
esbuild which files outside `client/games/` the games use and makes every game
and one empty entry import all of them, so code splitting puts them into one
file. The build stops if it ever makes more or fewer than one.

A new game alone does not give the file a new name, so returning players keep
the one they have. For that the empty entry exports everything of our own
common files, used or not, and the files are imported in the order of their
names. The build makes the shared file a second time without the games and
stops when the two names differ. Three things do that, each with its cure: a
game imports more from a package by itself (a file in `client/` exports it for
the game); a game passes on a whole module, `import * as x`, its own or a
common one, as a value (it imports the names, or the module exports one
object); two common files export the same name (one is renamed). The name changes with an edit to
the shell, the kit, three.js or esbuild, or when a game is the first to use a
common file; the games of today use them all.

Measured with gzip -9 on seven games: plain code splitting gave three shared
files, because a helper that only some games use gets a file of its own, and
none at all with one game. One shared entry gives one file, 0.8 KB larger than
the largest of those three, and 1.7 KB more with every export kept. Three.js is
whole in it either way, because the shape kit hands it on as a namespace. With
ten games a first game (Trốn Ngủ Trưa) is 220,193 bytes in two files where it
was 216,579 in one; all ten are 317,985 bytes where they were 2,141,136.

- The first picture needs two round trips one after the other: the page, then
  the shared file, which the page names first thing in its body
  (`modulepreload`).
- `cloudflare/_headers` lets a browser keep the shared file for a year
  (`immutable`). Nothing else under `/choi/` has a hash in its name, and no
  other file of the site gets such a header.
- When the shared file does not load, the page shows one line, "Tải lại" and
  the way back, in its language. `client/guard.js` does it, inline in every
  game's page and without an import at run time: when the page has loaded and
  the shell has made no canvas, the game did not start. When the page is still
  loading after 15 seconds, the same panel says that the network is slow and
  the game is still on its way, since a first game needs longer than that under
  about 117 kbit/s. Its line changes when the load ends without a game, and the
  panel goes when the game comes.
- `/choi/` and its 404 page do not use the shared file.
- Limits, compressed (`scripts/pages-check.sh`): the shared file 230,000 bytes,
  a game's own part 40,000, both together `PAGE_GZIP_BUDGET_BYTES`.
- The `pictures` job serves the site with the rules of `cloudflare/_headers`
  (`tools/harness/lib/headers.js`) and fails when the second game asks the
  server for the shared file again, or when, with that file blocked, the panel
  does not appear at the load or its button does not load the game, or when,
  with that file held back, the panel does not say that the network is slow or
  stays after the game has come.
- A change to the shell or the kit gives the file a new name, and every player
  downloads it once more.

## Amendment (2027-01-01): the bar in a round for two

On an upright phone the bar at the top lies under the far player's thumbs. In
every `pair` game, without an option, while a round of two people runs and no
panel is up:

- The link back is hidden, out of the tab order and not pressable; the bar
  keeps its layout. It stays away until the results card is up, so also in the
  beat between the end and the card. The pause panel has the same link.
- The pause button needs a finger for 400 ms and fills while it
  is held; with "reduce motion" it changes its colour at once. Letting go
  earlier, sliding off it or a cancelled touch opens nothing. Escape, P, Enter
  or Space on the focused button, a mouse, a screen reader's press, a hidden
  tab and a lost focus pause at once. The time is the sum of the
  frames' time, at most 100 ms a frame, so a tap in a picture that stutters
  never becomes a hold. The first frame after the touch counts whole, so a hold
  can be up to one frame, at most 100 ms, shorter than 400 ms.
- The hold is asked only of a real touch, and the click decides: one whose
  `pointerType` is "touch" opens nothing, any other pauses at once. A click
  with `detail` 0 always pauses at once: a key, or the press of an older screen
  reader. Any other `detail` does not tell: browsers send a screen reader's press as a click with detail
  1, some after a mouse press, WebKit on iOS after a touch it makes up. That
  touch counts as a press of the game and may bring the line about holding;
  the panel opens all the same. A browser whose click has no `pointerType`
  counts as a touch for 500 ms after a finger left the button.
- A touch on the pause button is also a press of the game at its place, once,
  on the way down, so the far player loses nothing to it. That includes the
  first touch of a hold that opens the panel: nobody can know yet that it will
  be a hold. `drop` follows with the pause as always.
- After a short tap the status line says to hold the button.

One person, and every game without `pair`, pauses with one tap as before. Not
done: the button in the middle of a long edge (in Rải Thóc it would lie on the
board) and a results card turned to the far player in the shell (Giật Dây
turns its own words).

## Amendment (2027-01-02): link previews

Players send links by Zalo and Messenger, which showed a bare address. Every
game's page and `/choi/` now carry Open Graph tags and `twitter:card` in the
HTML as sent, written by `site.mjs` from `games.js` (the Vietnamese name and
`how`); `404.html` has none. The tags are Vietnamese also for a link with
`lang=en`, because the page is one static file. Width and height of the
picture are given: without them the first person who sends an address sees no
picture, and a link that carries a round is a new address each time.

**No page under `/choi/` names its own address**: no `og:url`, no
`rel=canonical`. A static page could only name it without the query, and
Facebook, Safari and Chrome would pass that one on and lose the round.

**The pictures are the second exception for picture files in `pages/`.** A
link preview is a JPEG of 1200 by 630, at most 120,000 bytes, in
`pages/choi/previews/` and nowhere else, `<id>.jpg` for a listed game and
`choi.jpg` for the home page, named in the folder's `manifest.json` with the
same fields as a cover. `preview()` in `tools/harness/lib/cover.js` composes
it from covers in the check's Chromium: the paper and the checkered strip of
`/choi/`, one cover in the middle square, or for `choi.jpg` eight in two rows
of four, of which a square cut keeps the four in the middle.
It has no text. The rules for covers did not change.

- The part of the `pictures` job that plays a game makes its cover and, from
  that very file, its preview, also for a draft: `covers/<id>.webp` and
  `previews/<id>.jpg` in one artifact. Commit the two together. A cover made
  again is seldom the same byte for byte, so a pair from two runs does not fit:
  the preview's entry records the sha256 of its cover (`cover`), and a test
  fails when `covers/<id>.webp` is another. A draft's page shows the picture of
  `/choi/`; a listed game without its preview fails a test that names the file.
- The last part also composes every preview from the committed covers, in
  `committed/previews/` of its artifact: what the committed pictures come to
  after a change to `preview()`.
- `choi.jpg` shows the eight ids that its manifest entry lists (`covers`),
  whatever the order of `games.js`, and is not held against their covers. A new
  game leaves it alone. For a fresh one, change the list, push, and commit
  `committed/previews/choi.jpg` of that run. Removing a listed game that is in
  the list needs the same: another id in its place and the new `choi.jpg`.
- The tag names the picture by its public address, one constant in `site.mjs`,
  with `?v=` and the first 8 characters of its sha256, because Facebook keeps
  a picture by its address. A trial deployment names the live picture too.
- The guards are those of the covers: `scripts/guardrails.sh` (folder, real
  file, plain lower-case name, type, size, a name in the manifest) and
  `checkPages` (the sha256). `scripts/pages-check.sh` holds every built page to
  its tags, to `noindex`, to having no address of its own, and to a picture
  that is in the build at the right size (`pages/choi/previews.mjs`).
- What Zalo and Facebook show cannot be checked here; it is looked at by hand
  after a deploy. The score is not in the preview: that would need a server
  call for each link.

## Amendment (2027-01-02): set rounds, the round of the day and a challenge

Players send links, and had no reason to come back. A **set round** is a round
whose start is given by the address. Every game has it, without an option:

- `?ngay` is today's round of the game, the same for everyone. The day is the
  number of days since 1970 in Vietnam (UTC+7), read once when the page opens.
  Its seed is a hash of the game's id and the day, its round number is 2 (in
  round 1 the court of Cầu Bay is the same for every seed).
- `?thach=<seed>.<round>.<score>` is a friend's round with the score to beat:
  three whole numbers in plain digits, the seed below 2^32, the round 1 to 999,
  the score 1 to 9,999,999. Any other value is ignored as a whole.
- `seed` goes before `thach`, `thach` before `ngay`; other parameters change
  nothing. With `?seed=` a challenge adds only its score to beat and takes the
  two buttons of a `pair` game away.

For the game a set round is a free round: `query` is null, there is no
`window.choi`, and the best score is kept. "Play again" plays the same seed and
round number again. It is for one person. Every round, also a free one, has a
seed below 2^32, cut before `create`, so that the link on the results card
("Thách bạn") holds exactly what the game got. `client/daily.js` has the day,
the hash, the game of the day and the reader of `thach`.

The best score of the day is one key per game, `choi.<id>.ngay`, with
`{ v, day, best }`, so nothing piles up. It counts only on its own day, and an
earlier day never overwrites a later one. A device whose clock once ran ahead
therefore keeps no record of the day until that day has come.

`/choi/` shows the game of the day in a band above the tiles. The listed games
are split in two halves by a hash of their id, for even and for odd days; of
the half whose day it is, the one with the highest hash of id and day is
chosen. So no game comes two days in a row, and a new game changes a day only
by being chosen. Day modulo the length of the list, and the highest hash
alone, each fail one of the two.

**A score in a link can be forged, and that is accepted**: nothing is counted
from it, it is only the number a friend tries to beat. There is still no
server, no account, no leaderboard and no name in a link. A link made before
the rules of a game change opens another round afterwards.

What differs between two players with the same link must come from the seed,
the round number and the state, never from a variable beside them.
`test/same-round.test.js` plays every game of `games.js` through its `main.js`
with a fixed list of presses, on two fresh pages and after another round, and
compares the state after every tick. Two cases were found, both with the
keyboard only: until #322 the torch of Thạch Sùng Ơi kept its place between
rounds, and until #320 the key cursor of Hứng Mưa Dột kept its column.

The `pictures` job plays both for the first game of each part: today's round,
its link copied from the card, and the round of that link in English. It is red
when the link, the rows, the badge or what is stored is wrong, when the card
with five rows and both badges does not fit 360 by 640 or 844 by 390, when the
link does not stand in a field after the clipboard refused, or when the band on
`/choi/` changes its size with the name of a game.

## Amendment (2027-01-02): a card in the lobby

The lobby links to `/choi/`. One card, "Nhiều trò nhỏ" / "Small games", is the
first of the arcade games. It is the second entry of `page_card::CARDS`
(`src/page_card.rs`), beside the property board game's
([ADR 0015](0015-property-game-as-its-own-page.md)), and the lobby treats both
the same way. It opens the page in the hub's language (`?lang=`). Its picture,
the long rope of Quay Dây in the school yard, is drawn in code
([ADR 0003](0003-everything-drawn-in-code.md)), so the lobby downloads none of
the page's files. The card does not say how many games there are, and the lobby
still does not read `client/games.js`.

`noindex` stays on every page under `/choi/`.
