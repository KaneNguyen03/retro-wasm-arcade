# 0003. No image assets: everything drawn in code

- Status: Accepted; amended by [0014](0014-bomb-factory-pictures-as-files.md) (Bomb Factory's pictures, 2026-12-24) and by [0018](0018-small-games-in-one-package.md) (covers of the small games' home page, 2027-01-01)
- Date: 2026-11-27 (guardrail in `d2927df`)
- Source: AGENTS.md "The owner's rules", `docs/assets.md`, `scripts/guardrails.sh`; the size and copied-art reasoning in Context is inferred

## Context

The owner wants detailed, animated art with game feel, original rather than
borrowed, and a small download that a free static host serves quickly.
Image files would invite copied art and grow the build.

## Decision

Everything on screen is drawn with macroquad shape and text calls through
the primitives in `src/art.rs`; cards are drawn by `src/cards_art.rs` with
ranks as strokes. No image or video files anywhere outside `docs/`. Fonts and
sounds may be files only in `assets/fonts/` and `assets/sounds/`, under an
open licence with the licence file next to them; sound is preferably
synthesised in `src/sound.rs`.

## Consequences

- `scripts/guardrails.sh` (lint step) fails on image files, `data:` URIs in
  `src/` or `web/`, and `include_bytes!` outside the asset folders.
- Art costs code and review time; the wasm size budget in `scripts/check.sh`
  covers it.
- Images exist only under `docs/`: `docs/images/` for the README and
  `docs/screenshots/` for the docs.

## Amendment (2027-01-01): covers of the small games' home page

A second kind of picture file is allowed: the covers in `pages/choi/covers/`.
Each is a screenshot of one of our own games, so the games themselves are
still drawn in code and no picture comes from elsewhere. The limits and the
checks are in [ADR 0018](0018-small-games-in-one-package.md).
