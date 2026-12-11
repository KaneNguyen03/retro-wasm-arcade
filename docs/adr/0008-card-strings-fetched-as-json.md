# 0008. The card screens' strings are fetched as JSON

- Status: Accepted
- Date: 2026-12-10
- Source: the Bàn Êm design spec (sections 7.2 and 9, risk 16), PR #120

## Context

The card rooms (Tiến lên, Poker, their entry screens, the table bar and
sheets, chat, stickers, the card settings) have about 240 strings in two
languages. The Bàn Êm redesign rewrites them Vietnamese first, and they will
keep changing. Compiled into the wasm, their text counts against the size
budget (`scripts/check.sh`) that the rest of the redesign also needs. The
font was already fetched at start rather than built in.

## Decision

The card screens' text lives in `assets/i18n/cards.en.json` and
`cards.vi.json`. `web/index.html` copies them next to the page.
`common::load_files` fetches them together with the font, before the first
frame, and `i18n::set_cards` reads them. Each
file is one flat object, `"Key": "text"` per line in key order, with no
escape but `\n`, which starts a shorter form of a label (`kit::label`).

The keys stay compiled `S` variants (the `@cards` list in `src/i18n.rs`),
so `tr(S::TlPass)` reads the same as for compiled strings. The hub's and the
arcade games' strings stay compiled.

A file that cannot be read, that is cut before its closing brace, or that
lacks a key (for example a page served in its place) counts as failed. The fetch is retried once. Then the page
shows its loading error with a Try again button, whose text is compiled
(`S::LoadFailed`, `S::LoadRetry`). A failed font still falls back to
macroquad's built-in face. Only `src/common.rs` (`load_files`) calls
macroquad's loaders that fetch a file (`load_file`, `load_string`,
`load_texture`, `load_image`, `load_ttf_font`, `load_sound`), and only
`src/main.rs` calls `load_files`.

## Consequences

- **Size.** The text leaves the wasm (about 2 KB raw net of the key names
  and the loader). The page fetches about 6.5 KB gzip more at start.
- **Tests.** A native test holds both files to the keys: present, in order,
  in the canonical format, drawable by the font, and with as many `{}` in
  each language.
- **Checks.** The guardrail allows JSON in `assets/i18n/` and nothing else
  new. `tools/architecture/check.js` fails a call to, a path to or an import
  of `load_files` or one of those loaders anywhere else in `src/`
  (`main.rs`: anything but `load_files`), outside comments and strings. The browser check asserts both files load before the first frame,
  and drives the retry and the error box.
- **Costs.** A card string is edited in two JSON files and its key added to
  `@cards`. Tests and tooling read the files rather than the Rust source.
- **Revisit if** the strings grow large enough to fetch only the current
  language, or if a third language arrives.
