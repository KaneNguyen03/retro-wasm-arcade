# Architecture

How the code is split today, which way dependencies may point, where side
effects live, and the debts we know about. It describes the code on `main` as
of 2026-11-30 (`c6b5657`); a pull request that moves a boundary updates this
file and, for a decision, adds an ADR in [adr/](adr/).

`tools/architecture/check.js` enforces the rules marked **(checked)** below.
`scripts/check.sh` runs it, with its self-test (`tools/architecture/test.js`),
in the `lint` step, so Jenkins runs it on every build.

## Layers

| Layer | Where | Language, runtime | What it is |
| --- | --- | --- | --- |
| Rules engine | `crates/cards` | Rust, `no_std` + `alloc`, no dependencies | Cards, the seeded deck and RNG, the `Game` trait and `Settlement`, Tiến lên and Texas Hold'em rules, the bots. Pure: same seed and moves, same game. |
| Rules wasm boundary | `crates/cards-wasm` | Rust, `cdylib` for `wasm32-unknown-unknown` | A C-like interface over `cards` (numbers in, JSON out through one buffer, tables addressed by handle) that the server loads. No rule of its own. |
| Client | `src/` (crate `retro-wasm-arcade`) | Rust on macroquad 0.4, `wasm32-unknown-unknown` | The lobby and seven games in one binary. Details below. |
| JS plugins | `web/` | Plain JavaScript, no bundler | macroquad's loader (`gl.js`, vendored) and one plugin per bridge: storage, audio, device, hooks (tests only), net (HTTPS), tables (WebSocket). |
| Server | `server/src` | TypeScript, Cloudflare Worker, D1, Durable Objects | Accounts, Google sign-in, server-recorded points, the weekly board, coins (`index.ts` and its modules) and the online card tables (`tables/`). |
| Server tests | `server/test` | vitest in workerd (Miniflare), local D1 | May import anything in `server/src`. |
| Checks and tooling | `scripts/`, `tools/harness`, `tools/architecture`, `Jenkinsfile` | Bash, Node, Groovy | The one check command and its steps, the browser check (Playwright), this architecture check, CI and deploy. |

### Client modules (`src/`)

| Group | Modules | Role |
| --- | --- | --- |
| Hub | `main.rs` | Entry point, hub state machine (lobby, playing, paused, results), pause sheet, results card. |
| Lobby and UI | `lobby.rs`, `ui.rs`, `hud.rs`, `i18n.rs` | Lobby tabs and settings sheet; widgets, taps (fire on release), scrolling in CSS pixels; the in-game layout; every UI string in English and Vietnamese. |
| Games | `games/mod.rs` (`ArcadeGame`, `all()`), `games/*.rs`, `games/tien_len/online.rs`, `games/contract.rs` (test contract every game meets) | One module per game. `all()` is the only list of games. |
| Card UI | `card_ui.rs`, `table_ui.rs`, `cards_art.rs` | Card-table widgets both card games share (turn bar, seat marker, options and settlement sheets), the online table frame, cards and felt drawing. |
| Online | `online.rs`, `points.rs`, `tables.rs` | `Ledger` trait, `LocalLedger` and the server-backed `OnlineLedger`, the live board and account card; the online table client (`Conn`, `TableView`, the JSON reader). |
| Shared | `common.rs`, `art.rs`, `post.rs`, `sound.rs`, `device.rs`, `harness.rs` | Particles, high scores, text, banners, `rnd*`, storage; shape primitives; the glow pass; synthesised sound; device facts (language, insets, reduced motion); test hooks. |

### Server modules (`server/src`)

| Module | Role |
| --- | --- |
| `index.ts` | The Worker's router: every HTTP route, CORS, auth, rate counters, daily caps; hands `/v1/tables/*` to the Durable Objects. Exports the `Env` type and the two Durable Object classes. |
| `coins.ts`, `games.ts`, `crypto.ts`, `google.ts`, `names.ts`, `time.ts` | Coin ledger rules, per-game point formula and caps (kept equal to Rust `points_for` by a Rust test), key hashing, Google ID token checks, nickname filter, Vietnam-clock days and weeks. |
| `tables/table.ts` | `CardTable` Durable Object: seats, bots, hand state, alarms, the hibernating WebSockets, `viewFor` (the only writer of what a client sees). Both games, branched on `GameId`. |
| `tables/lobby.ts` | `TableLobby` Durable Object: quick join, which account sits where. |
| `tables/rules.ts` | The only loader of `cards.wasm`; `Hand` and `PokerHand` wrap the wasm exports. |
| `tables/escrow.ts`, `tables/settle.ts` | Stakes held and paid through `coins.ts` (behind `TABLE_STAKES`, off); integer payout arithmetic. |
| `tables/config.ts` | Rooms, seats, clocks, socket and table limits, write budgets. Constants only. |

## Dependency diagram

Arrows point from the importer to what it imports. Dashed arrows are runtime
links (wasm imports, HTTP, WebSocket), not compile-time imports.

```mermaid
flowchart TD
  subgraph Rust workspace
    cards["crates/cards<br/>no_std rules engine"]
    cw["crates/cards-wasm<br/>C-like wasm boundary"]
    subgraph client["src/ (retro-wasm-arcade)"]
      main["main.rs hub"]
      lobby["lobby.rs, ui.rs, hud.rs"]
      games["games/*"]
      cardui["card_ui, table_ui, cards_art"]
      online["online.rs, points.rs"]
      tables["tables.rs"]
      shared["common, art, post, sound,<br/>i18n, device, harness"]
    end
    mq["macroquad 0.4"]
  end

  main --> lobby & games & online & shared
  lobby --> games & online & cardui & shared
  games --> cardui & tables & shared
  cardui --> shared
  online --> shared
  tables --> shared
  client --> mq
  games --> cards
  cardui --> cards
  tables --> cards
  cw --> cards

  subgraph web["web/ plugins"]
    js["arcade_storage, audio, device,<br/>hooks, net, tables (+ gl.js)"]
  end
  shared -. "extern C" .-> js
  online -. "extern C" .-> js
  tables -. "extern C" .-> js

  subgraph server["server/src (Worker)"]
    index["index.ts router"]
    mods["coins, games, crypto,<br/>google, names, time"]
    table["tables/table.ts<br/>CardTable DO"]
    tlobby["tables/lobby.ts<br/>TableLobby DO"]
    rules["tables/rules.ts"]
    money["tables/escrow.ts, settle.ts"]
    config["tables/config.ts"]
  end
  index --> mods & table & tlobby & config
  table --> rules & money & config & mods
  tlobby --> config
  money --> mods & config
  table -. "type Env" .-> index
  tlobby -. "type Env" .-> index
  rules -. "loads cards.wasm" .-> cw

  js -. "HTTPS" .-> index
  js -. "WebSocket" .-> table
  index --> d1[("D1")]
  table --> d1
```

## Allowed dependencies

Rust (from `cargo metadata`):

- `crates/cards` has no dependencies: no third-party crate and no other
  workspace crate (dev-dependencies for tests are allowed). **(checked)**
- `crates/cards/src/lib.rs` keeps `#![no_std]`, and `extern crate std` appears
  only under `#[cfg(test)]`. **(checked)**
- `crates/cards-wasm` depends on `cards` only, and nothing the client alone
  needs (macroquad and its tree) reaches the rules wasm, directly or
  transitively. **(checked)**
- The client may depend on `cards` and third-party crates; it never depends on
  `cards-wasm`. **(checked)**
- A new workspace crate fails the check until it has a layer here and in
  `tools/architecture/check.js`. **(checked)**
- Inside the client: games use the shared modules and the card UI; they do
  not use each other (one known exception below). Every game reaches the
  browser only through the bridge modules. Not checked yet: the client has
  cycles today (see debts), so a module-level rule would fail on `main`.

TypeScript (`server/src`):

- Imports stay inside `server/src`: nothing from `src/`, `web/`, `crates/` or
  `tools/`. **(checked)**
- Non-relative imports: only `cloudflare:*` modules and packages in
  `server/package.json` `dependencies` (there are none today). **(checked)**
- Only `index.ts` reaches into `tables/` from the top-level modules. **(checked)**
- `tables/` imports only types from `index.ts` (`import type { Env }`), so the
  router and the Durable Objects have no runtime cycle. **(checked)**
- Only `tables/rules.ts` loads a `.wasm` module. **(checked)**
- `tables/config.ts` and `tables/settle.ts` are leaves: they import nothing
  from the server. **(checked)**
- Game adapters do not import each other: a file in `tables/` named after a
  game id from `GameId` in `tables/config.ts` (`tien_len*`, `poker*`), or
  under `tables/games/<id>/`, may not import another game's files. There are
  no such files yet (both games live in `table.ts` and `rules.ts`); the rule
  guards the split listed under debts. **(checked)**

`web/`: plugins stand alone and import nothing outside `web/` **(checked)**;
they load scripts only from our own origin and name only allow-listed hosts
(`scripts/security.sh`, `origins` check).

## Side effects and I/O

- **Rules engine:** none. No clock, no I/O, no global state; randomness only
  from the seeded `Rng` (`crates/cards/src/rng.rs`).
- **Client:** every browser call goes through an `extern "C"` block whose JS
  side is a plugin in `web/`, each guarded by a crate-version handshake:
  `common.rs` storage (`arcade_storage.js`), `sound.rs` (`arcade_audio.js`),
  `device.rs` (`arcade_device.js`), `online.rs` (`arcade_net.js`, HTTPS),
  `tables.rs` (`arcade_tables.js`, WebSocket), `harness.rs`
  (`arcade_hooks.js`, inert without a query string). Drawing and input go
  through macroquad. Randomness comes from `common::rnd*`, seeded in
  `main.rs` from `?seed=` or the clock; time comes from `dt`.
- **Server:** D1 from `index.ts`, `coins.ts` (through the router's handle) and
  `tables/table.ts` (`DB.batch`); Durable Object storage and alarms in
  `table.ts` and `lobby.ts`; outbound fetch to Google in `google.ts` and from
  a table to the lobby (`report()` in `table.ts`). `config.ts` and
  `settle.ts` are pure.
- **Tooling:** network only in the security step (`scripts/security.sh`) and
  the deploy scripts; the browser check runs against local files and a local
  `wrangler dev`.

## Known debts

Not fixed here; each needs its own pull request. Bug ids are from the test
catalogue of 2026-11-30 (the Tiến lên, Poker and online-tables cases).

Structure:

- **One Durable Object for two games.** `server/src/tables/table.ts` (1,772
  lines) holds the table framework and both games, branching on `GameId`;
  `server/src/tables/rules.ts` wraps both games' wasm exports. Splitting per
  game adapter is what the adapter rule above prepares for.
- **Client cycles.** `common.rs` calls `lobby::reduced_motion()` while
  `lobby.rs` uses `common`; `online.rs` calls `lobby::ranking_layout()` while
  `lobby.rs` uses `online`. Settings state belongs in a module below both.
- **Game reads lobby settings.** `src/games/tien_len.rs` and
  `src/games/tien_len/online.rs` call `crate::lobby::auto_finish_on()`.
- **Cross-game import.** `src/games/poker.rs` uses
  `super::tien_len::error_text` for connection errors; it belongs in
  `tables.rs` or `table_ui.rs`.
- **Duplicated online-table plumbing.** `src/games/tien_len/online.rs` (2,317
  lines) and the online half of `src/games/poker.rs` (2,383 lines) each
  handle connection status, reconnects, refusals and pending sends. Poker
  checks the connection status before sending a move, Tiến lên does not
  (B-TF-11).
- **Clock read outside `dt`.** `src/lobby.rs` reads
  `miniquad::date::now()` for the featured game of the day.
- **Swallowed errors.** `server/src/tables/table.ts` has empty `catch` blocks
  around socket sends (`/* closed */`); the commit path awaits `report()`
  before `broadcast()`, so a failing lobby report loses the broadcast
  (B-SV-11), and a throwing bot or a replay refusal is not caught and wedges
  the table (B-SV-14).
- **Large files.** `src/games/tien_len.rs` (2,624 lines), `src/lobby.rs`
  (1,534), `crates/cards/src/tien_len.rs` (1,729).
- **Clippy allow-list.** Seven style lints are switched off in `Cargo.toml`
  for code written before the check; the comment there asks to fix the code
  and delete the line.
- **Upstream patch.** macroquad is patched to a git revision for a font
  atlas bug (`Cargo.toml`, `[patch.crates-io]`); drop it once a release has
  the fix.

Open bugs worth knowing when working near these boundaries:

- Rules engine: `crates/cards/src/bot.rs` Hard and Normal bots strand
  themselves on a lone 2 under "no finish on 2s" (B-TL-1, B-TL-2);
  `crates/cards/src/card.rs` `Card::parse` panics on non-ASCII input
  (B-TL-3); `crates/cards/src/poker.rs` splits odd chips per contribution
  layer (B-PK-1).
- Server: the daily hand caps also refuse `/resume` (`server/src/index.ts`,
  B-SV-6); the lobby forgets a table after 30 minutes with the same players
  (`tables/lobby.ts`, B-SV-8); `since` not reset when a lone private room
  becomes dealable (`tables/table.ts`, B-SV-1); a leaving loser's cards
  vanish on the results (`tables/table.ts` and
  `src/games/tien_len/online.rs`, B-TF-4).
- Docs out of step with code: `docs/online-tables.md` on refusals (D-1),
  `docs/cards.md` on the outright-win amount (D-2), the `Hand.auto()` comment
  in `server/src/tables/rules.ts` (D-3).

## Decisions

The decisions behind these layers are recorded in [adr/](adr/README.md).
