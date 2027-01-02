# Assets: what may be a file, and where

The arcade is drawn in code. Since 2026-11-27 the owner allows two kinds of
asset file, and only these (plus the card screens' strings, which are our
own text, not art):

| Kind | Folder | Licence | Now |
| --- | --- | --- | --- |
| Fonts (`.ttf`, `.otf`, `.woff`, `.woff2`) | `assets/fonts/` | Self-made, or an open licence that allows redistribution (SIL OFL 1.1 for fonts). The licence text sits in the same folder as `OFL*`, `LICENSE*` or `COPYING*`. | `BeVietnamPro-SemiBold.ttf`, SIL OFL 1.1, `assets/fonts/OFL-BeVietnamPro.txt` |
| Sounds (`.wav`, `.ogg`, `.mp3`, ...) | `assets/sounds/` | Self-made, or CC0 (or another licence that allows redistribution), with its text in the folder as `CC0*` or `LICENSE*`. | none: every sound is synthesised in `src/sound.rs` |
| Strings (`.json`) | `assets/i18n/` | Ours, under the repository's licence. | `cards.en.json`, `cards.vi.json`: the card screens' strings, fetched at start with the font (`src/i18n.rs`) |
| Pictures (`.webp`) | `assets/images/bomb_factory/`, next to its `manifest.json` | Made for this project with the open model FLUX.1-schnell (Apache-2.0) on Cloudflare's Workers AI, from prompts that name no game or artist; the manifest holds each source image's prompt and hash. Allowed by the owner for Bomb Factory only ([ADR 0014](adr/0014-bomb-factory-pictures-as-files.md)). | Bomb Factory's beach look, below |

A game that is a page of its own (`pages/`, [ADR 0015](adr/0015-property-game-as-its-own-page.md)) has no
picture files either: Phố Nghề draws its portraits and card pictures when it runs. The two exceptions are in the
package of the small games ([ADR 0018](adr/0018-small-games-in-one-package.md)), both made by the checks and named
with their sha256 in their folder's `manifest.json`:

- `pages/choi/covers/`: the covers of the home page, 480 px WebP screenshots of our own games, at most 40,000 bytes.
- `pages/choi/previews/`: what a chat app shows for a link, JPEG, 1200 by 630, at most 120,000 bytes, composed from
  those covers.

Everything else stays code: no other images, no video, no sprites, no icons, no
`data:` URIs in `src/`, `web/` or `pages/`. Pictures for the documentation live under
`docs/` only.

Bomb Factory's pictures are the manifest's source images, scaled in
Chromium's canvas to the size on the long side below and saved as WebP at
the quality given (0.80 to 0.92), each listed with its hash under `shipped` in the manifest; the game draws each over its code-drawn
fallback (`src/games/bomb_factory/beach.rs`):

| File | From (manifest) | Long side | Drawn as |
| --- | --- | --- | --- |
| `pet-crab.webp`, `pet-whale.webp`, `pet-turtle.webp`, `pet-duck.webp` | `pet-crab-1.png`, `pet-whale-2.png`, `pet-turtle-1.png`, `pet-duck-2.png` | 192 | seats 0 to 3 (red, blue, green, yellow), on the field and as avatars |
| `block-rock.webp` | `block-rock-1.png` | 192 | the block that never breaks |
| `block-crate.webp`, `block-barrel.webp`, `block-shell.webp`, `block-palm.webp` | `block-crate-2.png`, `block-barrel-2.png`, `block-shell-2.png`, `block-palm-2.png` | 192 | a breakable crate, one of the four by the tile's place |
| `bomb-balloon.webp` | `bomb-balloon-1.png` | 152 | a planted canister |
| `splash.webp` | `splash-burst-2.png` | 240 | the middle of a blast |
| `item-extra.webp`, `item-range.webp`, `item-speed.webp` | `item-extra-1.png`, `item-range-2.png`, `item-speed-2.png` (the variants with no text) | 136 | the three pickups |
| `tile-sand.webp` | `tile-sand-2.jpg` | 512 | the floor, stretched once over the field |

`scripts/guardrails.sh` (the lint step of `scripts/check.sh`) enforces this:
it fails on an image or video file outside `docs/` and Bomb Factory's pictures (a still image directly in `assets/images/bomb_factory/`, next to its `manifest.json`; another game's folder fails), a font or sound outside
its folder, a folder without a licence file, any other kind of file in those
folders, anything else under `assets/` but JSON in `assets/i18n/`, and an `include_bytes!` or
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
   `assets/fonts/` to `fonts/`; `common::load_files` fetches them). Sounds,
   if any, would be built into the wasm with `include_bytes!` and count
   against `WASM_GZIP_BUDGET_BYTES` in `scripts/check.sh`. Either way they
   cost download size: strip what is not used (one weight of a font, short
   mono clips).

## The font

Be Vietnam Pro SemiBold (600) by the Be Vietnam Pro Project Authors, SIL
Open Font License 1.1 (`assets/fonts/OFL-BeVietnamPro.txt`, the upstream
`OFL.txt` verbatim). It is the one face for all text: the hub, the card
rooms and the arcade games. It is smooth and draws every Vietnamese letter
with its marks as designed.

- Source: https://github.com/bettergui/BeVietnamPro (v1.002), commit
  `804e62d81abbbcdcce5686069c69b41b8c245192`, file
  `fonts/ttf/BeVietnamPro-SemiBold.ttf`, sha256
  `bd8e27eb02720b9d91e59e4f10a90878643219f25ce6a8d9a4f06a8a88d3bb71`.
- Subset with fontTools 4.69.1 (`pyftsubset`, in a throwaway virtual
  environment), Latin-1 and Vietnamese only, 42,552 bytes (sha256
  `1b4517c7a1d7dee37820f0ca0ba198d19d27d8972e3293712f54f65c30bca612`):
  `pyftsubset BeVietnamPro-SemiBold.ttf --unicodes=U+0020-007E,U+00A0-00FF,U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+1EA0-1EF9,U+2013,U+2014,U+2022,U+2026,U+2212 --layout-features=kern,liga --no-hinting --name-IDs=0,1,2,3,4,5,6,13,14 --output-file=assets/fonts/BeVietnamPro-SemiBold.ttf`.
  `--no-hinting` drops the TrueType hinting (77,512 bytes with it):
  macroquad does not use it, and the HTML overlays, the only other reader,
  are drawn on high-DPI phones where it adds nothing. `kern` and `liga`
  stay for the overlays.
- The OFL allows modified versions; the font declares no Reserved Font
  Name (and its `fsType` is 0), so the subset keeps its name.

`common::load_files` fetches the file for the canvas; the page's HTML
overlays (the page's sheets, the chat box, the sign-in sheet) use the same file
through an `@font-face` in `web/index.html`, never a font CDN. When the
fetch fails, the canvas keeps macroquad's built-in font and the overlays the
system font.

`common::TEXT_SCALE` (1.02) makes "Bỏ lượt" at `theme::ty::BODY` (16) 58 dp
wide, the card-room design's measure; a test reads the font file to check
it. `prepare_fonts` rasterises printable ASCII and the letters beyond it
that UI strings use (`common::preload_letters`) at every glyph size, for
at most 2 device pixels per CSS pixel (a sharper screen scales the 2x
glyphs up), so that the one atlas texture stays within 4096 px: a test packs
every letter of `EXTRA_CHARS` at the eight type tokens of `theme::ty`, at
2x and 3.5x, as macroquad does. UI strings may only use printable ASCII and
`common::EXTRA_CHARS` (the Latin-1 and Vietnamese letters and the marks
`· • … – × ½ ¾ — −`), which a test in `src/i18n.rs` checks, and nicknames
are filtered to the letters. A character outside that set would be
rasterised mid-frame and hit the atlas bug described in
`docs/project-notes.md`; add it to `EXTRA_CHARS` (and to the subset)
instead. Free text (table chat, `src/chat.rs`) is filtered to the same set
by the server and again by the page; its letters are rasterised lazily and
only at the glyph sizes they are drawn at (`EXTRA_AT`).
