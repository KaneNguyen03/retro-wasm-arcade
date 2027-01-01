# 0018. Small games live in one package at `/choi/`

- Status: Accepted; amended 2027-01-01 (the home page and its covers, below) and 2027-01-01 (one shared file, below)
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
round runs, no panel is up, it is not on a button. A game that gives `move`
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
the site is not promoted for now. `dist/choi/404.html` answers unknown paths
under `/choi/` only, because Cloudflare Pages serves the closest `404.html` up
the tree; there is no top-level one, so the lobby keeps its behaviour
(`docs/build-and-deploy.md`).

## Consequences

- A new small game adds: its folder `client/games/<id>/`, its entry at the top
  of `games.js`, its rules test `test/<id>.rules.test.js` (which also compares
  its words in both languages through `test/words.js`; a test fails when the
  call is missing), its file `tools/harness/small/<id>.js` and its cover with
  the entry in `covers/manifest.json`. Nothing else needs an edit: no new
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
  games. Its five parts share the games out by their place in `games.js`; a part
  without a game passes and says so. It also plays: one seeded run by a scripted player through real presses
  up to the results card, a pause by the button, by a hidden tab and by a lost
  focus, a best score that is stored, shown after a reload and not stored for
  a run opened with `seed`, and a sound switch that is remembered. It is red
  as well when the press on "go on" moves the player, when a held Space closes
  the results card, when the pause button does not open before the first press
  or under the card, when the card with a new best does not fit 844 by 390,
  when the hub's account key changes or the game keeps a key that is not its
  own, and when the hold does not end at the gate.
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
every cover loads, nothing scrolls sideways, every link inside `/choi/`
answers, the first tile opens its game and its way back returns. The hub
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
stops when the two names differ: a game that needs something more from a
package gets it through a file in `client/`. The name changes with an edit to
the shell, the kit, three.js or esbuild, or when a game is the first to use a
common file; the games of today use them all.

Measured with gzip -9 on seven games: plain code splitting gave three shared
files, because a helper that only some games use gets a file of its own, and
none at all with one game. One shared entry gives one file, 0.8 KB larger than
the largest of those three, and 1.7 KB more with every export kept. Three.js is whole in it either way, because the
shape kit hands it on as a namespace. A first game is 220,941 bytes in two
files where it was 216,056 in one; seven games are 282,585 bytes where they
were 1,494,072.

- The first picture needs two round trips one after the other: the page, then
  the shared file, which the page names first thing in its body
  (`modulepreload`).
- `cloudflare/_headers` lets a browser keep the shared file for a year
  (`immutable`). Nothing else under `/choi/` has a hash in its name, and no
  other file of the site gets such a header.
- When the shared file does not load, the page shows one line, "Tải lại" and
  the way back, in its language. `client/guard.js` does it, inline in every
  game's page and without an import at run time: when the page has loaded and
  the shell has made no canvas, the game did not start. On a network that
  neither answers nor fails the same panel comes after 15 seconds, and goes
  away when the game starts after all.
- `/choi/` and its 404 page do not use the shared file.
- Limits, compressed (`scripts/pages-check.sh`): the shared file 230,000 bytes,
  a game's own part 40,000, both together `PAGE_GZIP_BUDGET_BYTES`.
- The `pictures` job serves the site with the rules of `cloudflare/_headers`
  (`tools/harness/lib/headers.js`) and fails when the second game asks the
  server for the shared file again, or when, with that file blocked, the panel
  does not appear or its button does not load the game.
- A change to the shell or the kit gives the file a new name, and every player
  downloads it once more.
