# Assets: what may be a file, and where

The arcade is drawn in code. Since 2026-11-27 the owner allows two kinds of
asset file, and only these:

| Kind | Folder | Licence | Now |
| --- | --- | --- | --- |
| Fonts (`.ttf`, `.otf`, `.woff`, `.woff2`) | `assets/fonts/` | Self-made, or an open licence that allows redistribution (SIL OFL 1.1 for fonts). The licence text sits in the same folder as `OFL*`, `LICENSE*` or `COPYING*`. | `Oxanium-Bold.ttf`, SIL OFL 1.1, `assets/fonts/OFL.txt` |
| Sounds (`.wav`, `.ogg`, `.mp3`, ...) | `assets/sounds/` | Self-made, or CC0 (or another licence that allows redistribution), with its text in the folder as `CC0*` or `LICENSE*`. | none: every sound is synthesised in `src/sound.rs` |

Everything else stays code: no images, no video, no sprites, no icons, no
`data:` URIs in `src/` or `web/`. Pictures for the documentation live under
`docs/` only.

`scripts/guardrails.sh` (the lint step of `scripts/check.sh`) enforces this:
it fails on an image or video file outside `docs/`, a font or sound outside
its folder, a folder without a licence file, any other kind of file in those
folders, anything else under `assets/`, and an `include_bytes!` or
`include_str!` in Rust that is not a plain path into `assets/fonts/` or
`assets/sounds/`. It reads file names NUL-separated and unquoted, so a name
with non-ASCII characters or a newline is checked like any other.
`scripts/test-guardrails.sh` runs it against throwaway repositories with
such names (the lint step runs both); add a case there when you change a
rule.

## Adding one

1. Prefer code. Sounds in particular: add a case to `effect()` in
   `src/sound.rs` (oscillators, pitch slides, noise, envelopes) before you
   reach for a file. Use a CC0 file only where synthesis sounds poor.
2. Put the file in its folder, the licence text next to it, and a line in
   the README's "Credits" section: name, author, licence, source URL.
3. Fonts and sounds are built into the wasm with `include_bytes!`, so they
   cost download size: mind `WASM_BUDGET_BYTES` in `scripts/check.sh` and
   strip what is not used (one weight of a font, short mono clips).

## The font

Oxanium Bold by Severin Meyer, from https://github.com/sevmeyer/oxanium
(SIL Open Font License 1.1). Chosen over Orbitron, Audiowide and others
because it reads as arcade signage and stays narrow: the hub's layouts were
made for macroquad's built-in font, and `common::TEXT_SCALE` (0.86) brings
Oxanium's widths close to that, so menu cards and the HUD needed no new
layout. Only printable ASCII is rasterised (`prepare_fonts`); titles and
labels stay ASCII.
