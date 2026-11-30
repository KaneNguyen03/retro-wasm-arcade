# Assets: what may be a file, and where

The arcade is drawn in code. Since 2026-11-27 the owner allows two kinds of
asset file, and only these:

| Kind | Folder | Licence | Now |
| --- | --- | --- | --- |
| Fonts (`.ttf`, `.otf`, `.woff`, `.woff2`) | `assets/fonts/` | Self-made, or an open licence that allows redistribution (SIL OFL 1.1 for fonts). The licence text sits in the same folder as `OFL*`, `LICENSE*` or `COPYING*`. | `Oxanium-Bold.ttf`, SIL OFL 1.1, `assets/fonts/OFL.txt`; `ChakraPetch-Bold.ttf`, SIL OFL 1.1, `assets/fonts/OFL-ChakraPetch.txt` |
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
3. Fonts are served as files next to the page (`web/index.html` copies
   `assets/fonts/` to `fonts/`; `common::load_font` fetches them). Sounds,
   if any, would be built into the wasm with `include_bytes!` and count
   against `WASM_GZIP_BUDGET_BYTES` in `scripts/check.sh`. Either way they
   cost download size: strip what is not used (one weight of a font, short
   mono clips).

## The font

Oxanium Bold by Severin Meyer, from https://github.com/sevmeyer/oxanium
(SIL Open Font License 1.1). Chosen over Orbitron, Audiowide and others
because it reads as arcade signage and stays narrow: the hub's layouts were
made for macroquad's built-in font, and `common::TEXT_SCALE` (0.86) brings
Oxanium's widths close to that, so menu cards and the HUD needed no new
layout. Only printable ASCII is rasterised from it (`prepare_fonts`).

## The Vietnamese fallback

Oxanium has no glyphs for most Vietnamese letters: of the 134 accented
letters it lacks 98 (ĩ ũ ơ ư and the whole ạ to ỹ range). Any string that is
not plain ASCII is therefore drawn in Chakra Petch Bold (Cadson Demak, SIL
OFL 1.1, from Google Fonts, cut to Latin and Vietnamese, 18 KB; full Vietnamese coverage, a squared
techno face close to Oxanium). `common::face` picks the font per string;
`prepare_fonts` rasterises printable ASCII plus `common::EXTRA_CHARS` (the
Vietnamese letters and a few marks) for it. UI strings may only use those
characters, which a test in `src/i18n.rs` checks, and nicknames are
filtered to them. A character outside that set would be rasterised mid-frame
and hit the atlas bug described in `docs/project-notes.md`; add it to
`EXTRA_CHARS` instead. Free text (table chat, `src/chat.rs`) is filtered to
the same set by the server and again by the page; its letters are
rasterised lazily and only at the glyph sizes they are drawn at
(`EXTRA_AT`), while the UI strings' letters are ready at every size. The file is a subset of the upstream font (Latin and Vietnamese
only, no hinting or layout tables; the original has Thai too and is 78 KB),
made with fontTools `pyftsubset`:
`--unicodes=U+0020-007E,U+00A0-00FF,U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+1EA0-1EF9,U+2013,U+2022,U+2026 --layout-features= --no-hinting --desubroutinize --name-IDs=* --name-languages=* --notdef-outline`.
The OFL allows modified versions; Chakra Petch declares no Reserved Font
Name, so the subset keeps its name.
