# 0015. The property game is a page of its own, with its pictures as files

- Status: Proposed
- Date: 2026-12-29
- Source: the pull request that adds `pages/thien_nien_ky_41/`

## Context

A 3D version of the property board game is offered to take Lantern Quays'
place in the lobby. It is written in JavaScript on three.js, has 83 WebP
pictures, and its rules are a Rust crate grown from `crates/quays`. This
repository draws everything with macroquad
([0003](0003-everything-drawn-in-code.md), amended by
[0014](0014-bomb-factory-pictures-as-files.md) for one game), allows no bare
imports in `web/`, and allows no image file outside `docs/` and Bomb
Factory's folder.

The options were to port it to macroquad (a second, large version of its
art), to host it elsewhere and link to it, or to build it as a second page of
this site.

## Decision

It is a page in `pages/thien_nien_ky_41/`, built into
`dist/thien_nien_ky_41/` by `scripts/build-pages.sh`, a Trunk `post_build`
hook, so every build and deploy takes it along. esbuild bundles the script
with three.js, cargo compiles the rules crate (a workspace of its own) to
wasm, and both are written into one `index.html`. The pictures are files in
`assets/images/thien_nien_ky_41/` next to their `manifest.json`;
`scripts/guardrails.sh` allows still images directly in that folder and
loosens nothing else.

The lobby shows a card for the page where Lantern Quays was
(`src/page_card.rs`). The card is drawn in code, so a visitor to the lobby
downloads none of the page's files. Lantern Quays stays in `games::all()`: a
room link and a saved run still open it.

The page plays on one device against bots. It sends nothing to the arcade
server, records no score, points or coins, and keeps its settings in
localStorage under `retro-wasm-arcade:thien_nien_ky_41.`.

## Consequences

- `trunk build` now needs Node and npm, and the site gains two npm packages,
  `three` and `esbuild`, pinned by the page's `package-lock.json`.
- The browser check opens the page from its card and looks at its start
  screen only; it does not play a game on it.
- The lobby no longer offers a board game with online rooms, and keeps no
  best score for the game that took the place.
- The copied rules and figure files are kept byte for byte, but for one
  function's name and one comment in `client/crew.js`, so they do not follow
  this repository's comment rule, and the rules crate is not clean under the
  newest clippy (`double_ended_iterator_last`).
- The setting and the figures take after an existing commercial tabletop
  franchise, which the "Original games" rule in `AGENTS.md` rules out.
  Accepting this record means the repository's owner accepting that too; the
  pull request names the franchise.
- Revisit if Lantern Quays is removed, or if online rooms or recorded points
  are wanted for the page.
