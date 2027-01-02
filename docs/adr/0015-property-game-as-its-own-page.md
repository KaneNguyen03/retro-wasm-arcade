# 0015. The property game is a page of its own

- Status: Accepted
- Date: 2026-12-30
- Source: the pull request that adds `pages/pho_nghe/`

## Context

A 3D property board game, Phố Nghề, is offered for the hub. It is written in
JavaScript on three.js, and its rules are a Rust crate grown from
`crates/quays`. This repository draws everything with macroquad
([0003](0003-everything-drawn-in-code.md), amended by
[0014](0014-bomb-factory-pictures-as-files.md) for one game) and allows no
bare imports in `web/`.

The options were to port it to macroquad (a second, large version of its art),
to host it elsewhere and link to it, or to build it as a second page of this
site. The owner accepted three.js and a build with Node on 2026-12-30, on the
condition that the repository's checks cover `pages/`.

## Decision

It is a page in `pages/pho_nghe/`, built into `dist/pho_nghe/` by
`scripts/build-pages.sh`, a Trunk `post_build` hook, so every build and deploy
takes it along. esbuild bundles the script with three.js, cargo compiles
`crates/street` (the rules, a workspace member) to wasm, and both are written
into one `index.html`.

**It ships no picture.** The people, their portraits and the pictures on the
chance cards are drawn when they are needed, from the same code as the figures
on the board (`client/figure.js`, `client/tokens.js`, `client/photo.js`), so
the page needs no exception to 0003.

The setting is this project's own: eight crafts of a Vietnamese craft street
(bakers, gardeners, kite makers, potters, boat builders, lantern makers,
carpenters, musicians), each with three villagers.

The lobby shows a card for the page where Lantern Quays was
(`src/page_card.rs`). The card is drawn in code, so a visitor to the lobby
downloads none of the page's files. Lantern Quays stays in `games::all()`
until a pull request of its own removes it: no new room of it can be opened
from the lobby, and a link to an existing room still opens.

The page plays on one device against bots. It sends nothing to the arcade
server, records no score, points or coins, and keeps its settings in
localStorage under `retro-wasm-arcade:pho_nghe.`.

One WebGL context is alive at a time: the start screen's, then the board's.
The dice are drawn with canvas 2D. `client/quality.js` watches the time
between frames, first on the start screen and then in play, and steps down on
a slow device: fewer pixels and a smaller shadow map, then no shadows. The
step is remembered. The next start opens one step higher, so that a device
that was slow once can recover, but without antialiasing if the device was
slow before or its screen has two pixels or more to a CSS pixel. Antialiasing
is not switched during a game, because that needs a new WebGL context and
stops the game for seconds.

On an upright screen the whole board stays in view while the pieces move, and
the camera comes close only for a contest or a building. The space below the
board names the square the moving piece is on (or a tapped one) and shows
the last moves, or it holds the open card or the contest.

When the browser takes the WebGL context away, the page says so and offers to
draw the board again, beside the link to the lobby. That button, or the
browser giving the context back, builds a new board from the state of the
rules, and the turn goes on from there.

## Consequences

- `trunk build` needs Node and npm, and the site gains two npm packages,
  `three` and `esbuild`, pinned by the page's `package-lock.json` and
  installed without install scripts.
- The checks cover `pages/`: syntax and the page's own tests, clippy (through
  the workspace), `checkPages` in `tools/architecture/check.js` (a page
  imports only its own files and its listed packages, calls no server itself (since 2027-01-01 rooms with friends go through the
  hub's client, which only `pages/shared/client/room.js` may use), and its
  HTML holds only the script tags the build fills in, and no event handler
  attribute, `javascript:` address, embedded page, `base` or `http-equiv`),
  the dialog, `data:` and origin guardrails, a size ceiling
  (`PAGE_GZIP_BUDGET_BYTES`, about 9% above the 302,262 bytes the check
  measured when the page was merged, then 345,000 on 2027-01-01 for the rooms
  with friends, which add about 20,000 to each page; raise it on purpose, in a
  commit of its own), and in the browser check the touch targets, the
  number of WebGL contexts, a lost context and the frame times.
- The browser check watches bots play for a few seconds; it does not finish a
  game on the page.
- The lobby offers no board game with online rooms for now, and keeps no best
  score for this one.
- Revisit when Lantern Quays is removed, or when online rooms are added.
- Since then Lantern Quays was removed. The card is no longer drawn in a
  listed game's place: the lobby gives it a place of its own among the
  arcade games (`place` in `page_card::CARDS`).

## Amendment (2026-12-31)

Code shared by property-board pages (the rules wrapper, bots, turn order,
board engine, 3D helpers, effects, dice, audio, quality watcher, page boot
loop, and esbuild helper) lives in `pages/shared/`, with the page template, the street scenery (`client/town/`), the
board texts and the seat-colour picker. Game pages import it
directly and supply their own theme (`maps`, `worlds`, `specialVi`, `props`,
`build`, `model`, `names`, `text`, `saved`, `defaultPerson`); the page template
is the shared one. `pages/shared/` has no `package.json` of its own, may
not import from a game page, and may use only packages declared by every game
page. `pages/dac_nhiem/` is the second such page: its own figures, names and
lead, the rest shared. `scripts/build-pages.sh` compiles `crates/street-page` (over `crates/street`) once and builds each
game page folder beside `pages/shared/`.

Since 31 December 2026 the lobby has one card for the property board game
(since 2 January 2027 a second page card opens the small games,
[ADR 0018](0018-small-games-in-one-package.md)). It opens `pages/board/`, a chooser of about 3 KB compressed with no package of its
own, that lists the game pages as modes (`client/modes.js`) and links to them.
Each mode stays a page of its own, with its own address and storage prefix, so
no saved game moves and every page stays under its size ceiling. A new set is
one folder beside `pages/shared/` and one entry in that list. One page that
loads the chosen set was not built: it would hold every set's figures in one
file (an estimate of 315,000 of the 330,000 bytes with two sets, which leaves
no room for a third) or need a second way to load code.

A board page has one more file, `perf.js` (`pages/shared/client/perf.js`, about
1 KB compressed): a panel for developers that measures frames on a real phone.
The page loads it only when its address has `?perf=1`; it sends and keeps
nothing, and its words are English only.

`pages/shared/` is the property board's code, with one part other pages may
use: its drawing kit (`client/kit.js`, the parts built on it in
`client/parts.js`, the mesh merger `client/bake.js`, and the quality watcher
`client/quality.js`, which takes the slow-frame limit from its caller: 40 ms
for the board pages; a caller may also ask it to undo steps down that did not
make frames shorter, which the board pages do not). The small games in `pages/choi/`
([ADR 0018](0018-small-games-in-one-package.md)) may import these four; they declare
the same packages, so the rule that `pages/shared/` uses only packages every
page declares still holds. The board, the rules wrapper and the bots stay the
property board's: `checkPages` refuses any other import from `pages/choi/`.
