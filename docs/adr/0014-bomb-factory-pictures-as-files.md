# 0014. Bomb Factory's beach look: pictures as files, decoded by the page

- Status: Accepted; amended 2027-01-01 (a second folder of pictures, below)
- Date: 2026-12-24
- Source: the owner's choice of the beach look for Bomb Factory (item 69), after the code-drawn looks were rejected (#226 stays closed); the PR that brings it in

## Context

[ADR 0003](0003-everything-drawn-in-code.md) keeps every picture in code.
For Bomb Factory the owner rejected the code-drawn looks and approved a beach
look made of pictures: four sea animals for the seats, rocks, crates, a
barrel, a shell and a palm, a water balloon, its splash, three items and a
sand floor. Each is an original image made for this project with the open
model FLUX.1-schnell (Apache-2.0) on Cloudflare's Workers AI, from a prompt
that names no game or artist, then cut out of its background. The owner
allowed these as an exception to "only fonts and sounds are files".

A picture in the wasm would grow it by its bytes and, worse, by an image
decoder: macroquad's `load_texture` decodes with the `image` crate, tens of
kilobytes gzip against a budget kept to a few. The page's browser already
decodes WebP, PNG and JPEG.

## Decision

The pictures are files in `assets/images/bomb_factory/`, WebP sized for the
largest tile the game draws on a common laptop at a device-pixel ratio of 2
(1440 by 900 CSS pixels: about 94 CSS pixels a tile, so 192 pixels for a
seat's animal or a block and less for what is drawn smaller), next to the
`manifest.json` that records each source image's prompt and hash. The page
copies the folder next to itself (`web/index.html`).

The page's plugin `web/arcade_pics.js` fetches each picture, decodes it with
the browser's decoder and hands the wasm its pixels once; `src/pics.rs` turns
them into a texture; a picture over 1024 pixels on a side is refused on both
sides of that bridge. Loading starts at the game's first drawn frame (the
lobby's card) and never waits: until a picture has come, or if it fails, that
thing is drawn in code as before (`src/games/bomb_factory/beach.rs`, each
with its fallback). The blast's water is drawn in code.

## Consequences

- `scripts/guardrails.sh` allows still images (`.webp`, `.png`, `.jpg`,
  `.avif`) only directly in `assets/images/bomb_factory/`, next to its
  `manifest.json`; another game's folder fails; everything else is as in
  ADR 0003
  (`scripts/test-guardrails.sh` has the cases).
- The page loads the pictures after its first frame: about 97 KB for the
  fifteen of Bomb Factory, cached by the browser like the font.
- The wasm grows only by the code that draws them, not by a decoder. A
  browser without WebP (before Safari 14) gets the code-drawn look.
- A new picture needs its entry in the folder's manifest; another game would
  get its own folder and its own decision.

## Amendment (2027-01-01): a second folder, for covers

"Another game would get its own folder and its own decision" has happened
once more, for the home page of the small games and not for a game: the
covers in `pages/choi/covers/`, with a manifest of the same kind (which game,
which commit, how it was made, its sha256). They are screenshots of our own
games, not pictures made by a model. The decision is in
[ADR 0018](0018-small-games-in-one-package.md). `scripts/guardrails.sh` holds
both folders to their own rules; `checkPages` covers only
`pages/choi/covers/` and the link previews in `pages/choi/previews/`, since Bomb
Factory's pictures are outside `pages/`.
