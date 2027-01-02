# Architecture

How the code is split today, which way dependencies may point, where side
effects live, and the debts we know about. Updated on 2026-12-18. A pull request that moves a boundary updates, in the same PR:
this file, `tools/architecture/check.js`, the `path_instructions` in
`.coderabbit.yaml`, and an ADR in [adr/](adr/README.md) when it records a
decision.

`tools/architecture/check.js` enforces the rules marked **(checked)** below.
`scripts/check.sh` runs it, with its self-test (`tools/architecture/test.js`),
in the `lint` step, so it runs on every pull request (GitHub Actions) and
every Jenkins build.

## Layers

| Layer | Where | Language, runtime | What it is |
| --- | --- | --- | --- |
| Rules engine | `crates/cards` | Rust, `no_std` + `alloc`, depends on `rng` only | Cards, the seeded deck (the generator is `rng`'s, re-exported), the `Game` trait and `Settlement`, Tiến lên, Texas Hold'em, Solitaire (Klondike) and Xì dách rules, the bots. Pure: same seed and moves, same game. |
| Seeded generator | `crates/rng` | Rust, `no_std`, no dependencies | `Rng`, SplitMix64: the same seed gives the same numbers on every platform. The card rules and the arena both draw from it, so it lives in neither. |
| Arena simulation | `crates/arena` | Rust, `no_std` + `alloc`, depends on `rng` only | The Bomb Factory round as a simulation in whole numbers: the maps (`MAPS`, by number, the Assembly Hall first; each a table of characters, held fair by `tests/rules.rs`), movement with its corner assist, canisters, beams and chains, crates and pickups, knockouts, overtime, the shutdown that switches the floor off ring by ring, and the end, the events of each tick and a hash of the state; the danger forecast (when a beam will next cover each tile or a ring is about to go) and the computer players built on it (`bot`: Easy and Normal, a function of the state, the tick's number and two remembered values; no generator or clock of its own). Deterministic: the same map, inputs and number per tick give the same state on every machine ([ADR 0011](adr/0011-arena-lockstep-with-a-server-clock.md)). The client's Bomb Factory (`src/games/bomb_factory.rs`) steps it against bots, and online from the room's ticks (`bomb_factory/online.rs`; `lockstep.rs` holds a copy of the judge's decode from `crates/core/src/arena.rs`, held to the judge's logs by its tests); the server's wasm links it through `crates/core`, whose judge plays a round's log again. |
| Server wasm boundary | `crates/core-wasm` | Rust, `cdylib` for `wasm32-unknown-unknown` | A C-like interface over `cards`, `street` and `boards` (numbers in, JSON out through one buffer, tables addressed by handle), `proto`'s points rule and Vietnam day and week, and `arcade-core`'s judge, stake payouts (the payouts' numbers are written into one input area, `st_in_ptr`), a finished hand's weekly points (`tl_points`, from the rounds and chops it counts per table as moves are applied) and the judge of a bomb arena round and its points (`ar_judge` on a log that `judgeArena` in `server/src/core.ts`, the one writer, puts at `ar_in_ptr`; `ar_points`) and a round stepped a tick at a time by handle (`ar_new`, `ar_step`, `ar_state`, `ar_free`: the judge's own steps, `arcade_core::arena::Round`, wrapped as `ArenaRound` in `server/src/core.ts`), that the server loads. The arena's room loads the same module to step its round; the platform needs only `ar_points`. No rule of its own. |
| Shared constants | `crates/proto` | Rust, `no_std` + `alloc`, no dependencies | What the client, the server and the page must agree on, defined once: limits, lists, the letters the fonts draw, Poker move codes, room codes, the paths of the routes that carry their id in the body (`RUN_FINISH_PATH`, `TABLE_JOIN_PATH`, `TABLE_RESUME_PATH`), the close codes of a table's socket and its refusals (as the enums `CloseCode` and `Refusal`), every message a client sends to a table (`ClientMsg`) and the one writer that turns it into JSON (`ClientMsg::write_json`; the client writes every frame through it), the one reader of what the page hands over from a table (`Fields`: the JSON flattened into `key=value` lines by `web/arcade_net.js`), a table's `state` read from those lines (`TableView`, what every game says, then `TienLenView`, Tiến lên's part, or `PokerView` for Poker), the client's nickname rule (`clean_nickname`; the server and the page keep their own copies, see `docs/backend.md`), the ids of the games that earn points, the shortest run that scores (`MIN_RUN_SECONDS`, which `crates/core` and the client's finish both use), offline Tiến lên's place, round and chop points and room multipliers with the score they make (`tien_len_score`, which `crates/core` and the offline game use) and the most a win at the deal scores (`TIEN_LEN_QUICK_WIN_SCORE`, which `crates/core` uses), the points rule (`points_for`) and its daily cap (`DAILY_POINTS`) and the Vietnam day and week (`day_of`, `week_of`, `week_start`). The client uses the crate; the server and the page read files generated from it (see "Generated files"). |
| Server decisions | `crates/core` (package `arcade-core`: a crate named `core` would hide Rust's own) | Rust, `no_std` + `alloc`, depends on `proto` and `arena` only | What the server decides in Rust: each game's limits (`GAME_RULES`, in the order of `proto::GAME_IDS`, held to it by a test), the judge of a run's result (`judge`, its refusals the enum `Refused`), the coins each staked player gets back from a hand (`settle::payouts`: fixed arrays of 6, no allocator, the arithmetic of the TypeScript it replaced), the weekly points each seat of a finished online hand earns (`hand_points::tien_len`), and for the bomb arena online the judge that plays a round's log again with `crates/arena` to each seat's place (`arena::judge`, its refusals the enum `arena::Refused`; no bytes make it panic) and the points from those places (`hand_points::arena`). Only the server uses it, through `crates/core-wasm`. |
| Client | `src/` (crate `retro-wasm-arcade`) | Rust on macroquad 0.4, `wasm32-unknown-unknown` | The lobby and eight games in one binary (an unlisted game, `ArcadeGame::listed`, would be in the build but not the lobby: caro is one where the server has no rooms for two). The lobby also shows two cards that are no game of the binary: the page cards of the property board game and of the small games (`page_card.rs`). Details below. |
| Board game rules | `crates/street` | Rust, `no_std`, no dependencies | The rules and bots of the property board game (`src/rules.rs`: no clock, no randomness, the caller gives every roll), and one step of a game as a number with the check a host makes of it (`src/rules/steps.rs`, [ADR 0016](adr/0016-board-game-steps-and-chances.md)); craft charms and the duel as one step with both picks ([ADR 0017](adr/0017-board-game-charms-and-sealed-duel-picks.md)). The page and the server's wasm run the same crate. |
| Two-person board games' rules | `crates/boards` | Rust, `no_std` + `alloc`, no dependencies | The games two people play by turns, cờ caro first (`src/caro.rs`): a game (`Duel`) is a number for which game it is, the seat that began and its moves, one whole number each; whose turn it is, whether a move is open, and how the game ended. No clock, no randomness, no points ([ADR 0019](adr/0019-two-person-board-games.md)). The server's tables run it through `crates/core-wasm` (`du_*`, `server/src/tables/rules_duel.ts`); the client's caro (`src/games/caro.rs`) plays a table's moves again with it. |
| Board game page interface | `crates/street-page` | Rust, `cdylib` and `rlib`, depends only on `street` | The C-like interface the property-board pages load as wasm. A crate of its own, so that its exports never reach the server's module. |
| Pages | `pages/<name>/` (`pages/pho_nghe`, `pages/dac_nhiem`), `pages/board/`, `pages/choi/` and `pages/shared/` | JavaScript on three.js, bundled by esbuild | The lobby has one card for the property board game; it opens `pages/board/`, the mode chooser: plain JavaScript with no package, its list of modes in `client/modes.js` (one entry per game page folder, held to the folders by its test); its build (`build.mjs`, Node alone) writes the list into the page as links, so the modes open with no script, and its script adds the language and the pictures. Its own code reads no storage: its language is the `?lang=` the hub gives it. The hub's client it holds, asked only whether there are board rooms, reads none either until a room is asked for. A game that is a page of its own, built into `dist/<name>/` by `scripts/build-pages.sh`, the second build system beside Trunk's own ([ADR 0015](adr/0015-property-game-as-its-own-page.md)). `pages/shared/` holds the common board, rules wrapper, bots, rendering, audio, and page builder (`build.mjs`); it has no `package.json` or lockfile of its own, may not import from any game page, and may import only packages every game page declares. A game page shares nothing with the client at run time but the font, a `?lang=` in its address and the account on the device, and imports only its own files, `pages/shared/`, and the packages in its `package.json`. Its code calls no server: for rooms with friends the build puts the hub's own account and table client (`web/arcade_net.js`, `web/arcade_tables.js` and what they need) into the page's one `__NET__` script tag, and only `pages/shared/client/room.js` may talk to it (`checkPages` in `tools/architecture/check.js`). `pages/choi/` is the package of small games, served at `/choi/` ([ADR 0018](adr/0018-small-games-in-one-package.md)): one `package.json` for all of them, its own list `client/games.js` (a second list of games beside `games::all()`, read by nothing outside the package), one folder `client/games/<id>/` per game built into `dist/choi/<id>/`, one file `dist/choi/shared-<hash>.js` with what the games share, a home page and a `404.html` for `/choi/` only. Its rules are plain JavaScript in fixed ticks on whole numbers from a seed; it keeps best scores on the device and has no points, coins or accounts. It follows the same `checkPages` rules and may import from `pages/shared/` only the drawing kit: `client/kit.js`, `client/parts.js`, `client/quality.js` and `client/bake.js`. A page's `client/` imports no file of its page or of `pages/shared/` outside a `client/` folder, since server calls are looked for there. |
| JS plugins | `web/` | Plain JavaScript, no bundler | macroquad's loader (`gl.js`, vendored), the page (`index.html`) and one plugin per bridge: storage, audio, device, hooks (tests only), net (HTTPS), tables (WebSocket), pics (pictures fetched and decoded for the wasm); `arcade_sheet.js`, the page's dialogs, which the plugins call (no bridge; the browser's `alert`, `confirm` and `prompt` are refused by `scripts/guardrails.sh`); and `arcade_proto.js`, generated from `crates/proto`. |
| Site headers | `cloudflare/_headers` | Cloudflare Pages headers file | Security headers (`nosniff`, `Referrer-Policy`) and a year of caching for the small games' shared file; `scripts/deploy.sh` copies it into `dist/`. |
| Server | `server/src` | TypeScript, Cloudflare Worker, D1, Durable Objects | Accounts, Google sign-in, server-recorded points, the weekly board, coins (`coins/`) and the online tables (`tables/`). |
| Game services | `services/<game>` (`services/arena`) | TypeScript, a Cloudflare Worker of its own with one Durable Object class | A real-time game's rooms ([ADR 0013](adr/0013-game-hub-platform-and-game-services.md)): the bomb arena's `ArenaRoom` (seats by ticket, the clock, inputs, the cap, the log in memory, the round's own arena, its result) and its wire reader. No D1, secret, address, route, cron or vars; it reaches the platform only through its `PLATFORM` binding. Its config has a PoC twin (`[env.poc]`, `neon-arcade-arena-poc`) whose binding names the PoC platform and never production's; `scripts/deploy-arena.sh --poc` deploys it, and production's arena is deployed only at the switch-on. From `server/src` it imports only `core.ts` (`ArenaRound`, `ARENA_REPLAY_MOST`, and `guarded` for a test hook: the room steps the same rules wasm the platform loads) and `gen/proto.ts`; the architecture check holds those imports. **What keeps it from anything else is three things, in this order.** Its config gives it no binding but its own rooms and the platform: `server/test/wrangler-config.test.ts` pins its name, its entry, its one class, its migration and its one service binding, allows no other section, and fails on a line it cannot read; and its folder may hold nothing but `src` and `wrangler.toml`, since Wrangler would take a `wrangler.json` or `wrangler.jsonc` first. The architecture check refuses the common spellings of a way round: SQL by its shapes, `sql` and `prepare` as a name or a string, a `fetch` or a `WebSocket` of its own, the global object, `Function`, `navigator` and `EventSource`, an escape in a name, a looked-for name inside what reads as a regular expression, any `cloudflare:` module but `cloudflare:workers`, and the same calls out in the two server files it bundles. And every pull request that touches `services/` gets a security review. **The checks catch mistakes; they do not stop someone determined.** These still pass them: a socket taken through another name (`{ W: WebSocket }`); a database call that only the config makes impossible (`env.DB.exec(q)`); SQL outside the listed shapes, and SQL joined from pieces; a name built at run time, as in `(() => {}).constructor("return fetch")()`; a `fetch` that the check reads as part of a string, after a regular expression's `constructor`; and a deploy script that passes `--var`. **They also refuse some code that is fine,** so that nobody is surprised: the types `Map<string, WebSocket>` and `(task: Function)`, a README or a `tsconfig.json` in a service's folder, and `.wrangler/cache`. Write around those, or change the rule and its self-test in the same pull request. Built and tested by the server's suite, which runs it as a second Worker, bundled as `wrangler deploy --config wrangler.toml --dry-run` bundles it; not deployed. |
| Server data | `server/migrations` | SQL for D1, applied in order | The schema, including the coin `CHECK` constraints and triggers that `server/src/coins/coins.ts` relies on (balance never negative, the daily loss cap, a hand settled once). |
| Server tests | `server/test` | vitest in workerd (Miniflare), local D1 | May import anything in `server/src`. |
| Checks and tooling | `scripts/`, `tools/harness`, `tools/architecture`, `tools/templates`, `Jenkinsfile`, `.github/workflows` | Bash, Node, Groovy, GitHub Actions YAML | The one check command and its steps, the browser check (Playwright), this architecture check, the new-game templates, CI and deploy (Jenkins for `main`; the pull request check and the nightly fuzz on GitHub Actions, no secrets, no deploy). |
| Assets | `assets/fonts`, `assets/sounds`, `assets/i18n` | Font and sound files with their licences; the card screens' strings (JSON) | The only non-code files the game loads ([assets.md](assets.md)). |
| Evals | `evals/` | Bash, Python, patches | Golden bug cases for coding agents (`evals/golden`; each `bug.patch` puts a bug back on purpose) and A/B run results (`evals/runs`). Not shipped. |
| Agent procedures | `AGENTS.md`, `.claude/skills/`, `.coderabbit.yaml` | Markdown, YAML | The working rules, the skills (verify a change, fix a bug, add a game, security review) and the automated reviewer's settings. |

### Client modules (`src/`)

| Group | Modules | Role |
| --- | --- | --- |
| Hub | `main.rs` | Entry point, hub state machine (lobby, playing, paused, results), results card; the frame round the field by the game's `Chrome` (the arcade's calm frame and status panel, or a card table's one background and app bar); while the pause sheet is up, an online table (`ArcadeGame::live_while_paused`) is still updated, with no input; so is a game played on its side (`ArcadeGame::sideways`) under the turn card an upright phone gets in place of its field (`hud::phone` for the window and for `device::screen`, `hud::turn_card`). |
| Lobby | `lobby.rs`, `hud.rs`, `page_card.rs` | The cards that open a page of its own (`page_card.rs`: for each its name, line, address, place and code-drawn picture); lobby tabs and settings sheet; the in-game layout (HUD bar, side columns, or a small HUD over a field that fills a phone on its side; touch pad, status panel, and the camera that zooms the field in and follows a point there), the pause sheet (an arcade game's, or a card table's ⋯ sheet), and a card table's app bar and leave sheet, drawn with `kit.rs`. |
| Games | `games/mod.rs` (`ArcadeGame`, `all()`), `games/*.rs`, `games/tien_len/online.rs`, `games/contract.rs` (test contract every game meets) | One module per game. `all()` is the only list of the hub's games. |
| Card UI | `card_ui.rs`, `card_lobby.rs`, `table_ui.rs`, `table.rs`, `kit.rs`, `cards_art.rs`, `emoji.rs` | Card-table widgets both card games share (turn bar, seat marker, options and settlement sheets), the entry screens both card games share (the friends card, then Tiến lên's room cards or Poker's action rows; laid out in CSS px, from plain `RoomSpec` data), the online table frame, the felt (one cached mesh with its bumper and shadow) and a table's layout in the window (`table::layout`: app bar, felt, prompt, hand, actions, pile, seats), the calm controls the card rooms and the hub share (a button that fires on release and sinks while held, an icon button, a chip, a bottom sheet over a full-window scrim, a switch, a toast, a flat surface, a tag), cards and seat frames; the chat emoji drawn in code, one face style; suits from the card art. |
| Online | `online.rs`, `points.rs`, `tables.rs` | `Ledger` trait, `LocalLedger` and the server-backed `OnlineLedger`, the live board and account card; the online table client (`Conn`; a table's state read by `proto::TienLenView` or `proto::PokerView`). |
| Shared | `common.rs`, `art.rs`, `theme.rs`, `sound.rs`, `ui.rs`, `i18n.rs`, `device.rs`, `harness.rs`, `pics.rs` | Particles, high scores, text, banners, `rnd*`, storage; shape primitives; pictures from files, fetched and decoded by the page (`pics.rs`, Bomb Factory's only; ADR 0014); the card rooms' design tokens (colours, type sizes, motion times; constants only); synthesised sound; widgets, taps (fire on release), scrolling and the `ink` palette; every UI string in English and Vietnamese (the card screens' fetched from `assets/i18n` at start); device facts (language, insets, reduced motion, local clock); test hooks. |

What each group uses today (from the `crate::` paths in the code):

| From | Uses |
| --- | --- |
| Hub | Lobby, Games, Card UI (`kit` for the calm controls, `table_ui` for text widths), Online (`online`, `points`, `tables`), Shared |
| Lobby | Games, Card UI (`cards_art`, `kit`, `table` for the app bar's height), Online, Shared |
| Games | Shared, Card UI, `tables.rs`, `cards`; and, as a debt, Lobby (`tien_len`) |
| Card UI | Shared (`art`, `common`, `ui`, `i18n`, `post`, `harness`, `theme`), `cards` |
| Online | Shared, Games (`all()` for the board), `cards` (`tables.rs`); and, as a debt, Lobby (`online.rs`) |
| Shared | itself; and, as debts, Lobby (`common.rs`) and Card UI (`ui.rs`) |

Every group may use `proto`.

### Server modules (`server/src`)

| Module | Role |
| --- | --- |
| `index.ts` | The Worker's router: the origin and CORS, the body cap and the key, then each route handed to its domain's `api.ts`, except a few short handlers it keeps inline (the Google nonce, the coin summary, the daily claim with its rate limit); a table's socket passes through to its Durable Object untouched; the daily clean-up commits each owner's statements in one batch. Exports the `Env` type and the two Durable Object classes. |
| `auth/accounts.ts`, `auth/google.ts`, `auth/names.ts` (`auth/api.ts`) | Device keys and their revocation (`isRevoked`, which a table asks), who is linked to Google (`googleLinked`, which `open` asks: any other account is a guest), the account and its profile, recovery codes, the nickname and its filter, Google ID token checks, the Google link and sign-out. |
| `limits/rate.ts`, `limits/tables.ts`, `limits/rank.ts`, `limits/arena.ts`, `limits/quota.ts`, `limits/budgets.ts` (`limits/api.ts`) | The bomb arena's meter (`limits/arena.ts`: the statements that hold a round's most on the day's row and take it, requests and awake time, from each account's share and from the address key of each guest, `holdRound`, which `services/calls.ts` commits in `open`'s batch, and those that give back what a round did not use, or add what it used above its hold to the day's row, `giveBack`, which it commits in `result`'s second batch, after reading the hold's addresses, `heldAddresses`); the address rate limits (hourly counters in D1 behind a salted address hash, and reads per Worker instance); the tables' daily caps and budgets, the address key a table counts hands by, and the statements of their bill (`charge`, `tally`), a deal's reservation (`reserve`) and an online hand's rows (`tallyRows`), which a table and `bank()` commit in their own batches; the budget for fresh rank counts (`rankBudget`) and its statements on `table_writes` and `rate_limits`, which `board/leaderboard.ts` commits with its own `weekly` statements; the free plan's quota errors (`dailyLimitOf`, `quotaResetAt`; a leaf, like `tables/config.ts`); and the tables' limits and daily budgets (`TABLE_LIMITS`, `tableBudgets`, `dealRows` in `limits/budgets.ts`, a leaf). |
| `shared/config.ts`, `shared/crypto.ts`, `shared/http.ts`, `shared/time.ts` | `LIMITS` (every limit of the router in one place) and `HOUR_MS`; random ids and keys, recovery codes and SHA-256; `HttpError`, `json`, the free plan's daily limit as an answer (`dailyLimitReached`) and the address a request counts against (`clientIp`); the Vietnam day and week (see `runs/games.ts` below). |
| `board/leaderboard.ts` (`board/api.ts`) | The weekly board: its top rows and their cache, a player's rank under the rank budget (its admission and settlement batches, with the statements of `limits/rank.ts` in fixed places), the board's generation (`invalidate()` makes this isolate's cached top rows stale; other isolates keep theirs until they expire, `LIMITS.boardCacheMs`), and a run's credit to the week (`weeklyCredit`), which `finishRun` commits in its own batch. |
| `runs/runs.ts` (`runs/api.ts`) | The run ticket routes: a ticket, and a run's finish as one batch of nine statements (the ticket spent, its points and play coins under the daily caps, the best, `finishRun`'s one `UPDATE accounts SET`, coins' ledger row `playCredit` and board's `weeklyCredit`, in that order). |
| `runs/games.ts`, `shared/time.ts` | Per-game point formula and caps, Vietnam-clock days and weeks (and the UTC day of Cloudflare's free-plan limits). `runs/games.ts` computes `pointsFor` with `proto::points_for` and `judge` with `arcade_core::judge` in the server's wasm (through `core.ts`), turns the judge's code into the reason the client gets, and takes the bonuses from `gen/proto.ts`; the limits are `GAME_RULES` in `crates/core`. `shared/time.ts` computes `dayOf`, `weekOf` and `weekStart` with `proto::day_of`, `week_of` and `week_start` in the wasm, refusing a time or week no caller passes before the call, and keeps `utcDayOf`. |
| `gen/proto.ts` | Generated from `crates/proto` (see "Generated files"): the shared constants. Never edited by hand. |
| `wasm.d.ts` | The type of a `.wasm` import. |
| `tables/table.ts` | `CardTable` Durable Object: seats, bots, hand state, alarms, the hibernating WebSockets, `viewFor` (the only writer of what a client sees). Selects one of three games by `GameId`. |
| `tables/lobby.ts` | `TableLobby` Durable Object: quick join, which account sits where. |
| `core.ts` | The only loader of the server's wasm (`core.wasm`): `core()` makes the instance, `guarded` throws it away after a trap, `coreGeneration()` counts the restarts, `readOut` reads a JSON answer from its output buffer. |
| `tables/rules.ts` | `Hand` and `PokerHand` wrap the wasm exports, through `core.ts`. |
| `tables/rules_board.ts` | `BoardHand` wraps the property board game's exports (`bg_*`), through `core.ts`: the check of a step and of an index before they reach the wasm, a lost module, and the versions of the rules. Only `tables/table.ts` uses it. |
| `runs/points.ts` | Weekly points of online hands (behind `TABLE_POINTS`): banks a hand's credit in one D1 batch, a `hand_points` row per account (once only by its key) and the account and, through board's `weeklyHandCredit`, the week as a run, under the shared daily cap. Who earns and how much is `arcade_core::hand_points` in the wasm, through `Hand.points`. |
| `coins/coins.ts` | Coin ledger rules: the daily bonus and top-up, holds, settlement and refunds, each balance change with its ledger row in one batch. |
| `coins/api.ts` | What the rest of the server imports from coins: the router's coin routes and the clean-up's refunds, the tables' stakes. |
| `coins/escrow.ts`, `coins/settle.ts` | Stakes: eligibility, pair caps, holds and settlement through `coins/coins.ts` (behind `TABLE_STAKES`, off). The payout arithmetic is `arcade_core::settle::payouts` in the wasm; `settle.ts` turns accounts and caps into numbers for it, and back. |
| `tables/config.ts` | Rooms, seats, clocks, socket limits. Constants only. |
| `tables/routes.ts` (`tables/api.ts`) | The table routes: a seat at a public table, a private room opened, joined or resumed (the lobby's checks, then the table's admission and its one-use socket ticket), and a table's socket passed through to its Durable Object. |
| `services/calls.ts` (`services/api.ts`) | The platform's side of the game-service contract ([`docs/game-services.md`](game-services.md)): the games registered for a service (`SERVICES`), `open` (the door's checks, a read through `auth`'s `googleLinked` of which seats are guests, then one D1 batch: the meter's statements from `limits/arena.ts`, the round's row and the answer's reads), `seats` (passed to the one lobby object), `revoked` (a read through `auth`'s `isRevoked`) and `result` (the round's one outcome claimed on its row, then the points from its places by the game's registered rule, `runs/`' `arenaPoints`, banked by `bank()` in its one batch; then the hold's addresses read, and the give-back's statements from `limits/arena.ts` and the round marked settled, in a batch of their own). Reached through `services/entry.ts`; no deployment binds a game service yet. |
| `services/entry.ts` (`services/api.ts`) | `ArenaCalls`, the entrypoint a game service's binding names: a POST of `/open`, `/seats`, `/result` or `/revoked` and nothing else, the game its own constant, `open` and `result` on the platform's own clock. Exported by `index.ts`. |
| `services/rooms.ts` (`services/api.ts`) | The bomb arena's admit routes (`POST /v1/arena/rooms`, `/v1/arena/join`): the key, the address's hourly limits, a join's code, the day's count outside a round and its address's part (`limits/arena.ts`), the lobby's cap, then the room's `/admit`, its answer passed on only in its known words, and a guest's address record once the room took it. And its socket (`GET /v1/arena/rooms/<code>/socket`): shapes, the arena's presence, the hourly limit and the count, then `/socket` with the ticket alone, in a URL of its own. |
| `tables/deadline.ts` | `within` (an awaited call, or `TimedOut` after a time) and `timedDb` (a D1 handle whose every statement gives up in time): the table's I/O limit. |

### Server domains (`server/src`)

The platform Worker and its one D1 database, split into domain folders
([ADR 0010](adr/0010-modular-monolith-not-microservices.md)). It is the
only script with a D1 binding: a real-time game gets a Worker of its own,
with one Durable Object class and no D1, reached from the platform
([ADR 0013](adr/0013-game-hub-platform-and-game-services.md),
[the contract](game-services.md)). None exists yet; the platform's side
of the contract's `open`, `seats`, `revoked` and `result` does, in
`services/`, with nothing routed to it. The code
moved into them one pull request at a time (M2 `coins/`, M3 `auth/`, M4
`limits/`, M5 `board/`, M6 `runs/`, M7 the thin router and the table
budgets split by owner, M8 `time.ts` into `shared/` and `readOut` into
`core.ts`). Since M8 nothing is owed: `DEBT` and `LOOSE` in
`tools/architecture/check.js` are empty and stay so.

| Domain | Folder | Holds | Writes (D1) |
| --- | --- | --- | --- |
| shared | `shared/` | HTTP helpers (`shared/http.ts`), the router's limits (`shared/config.ts`), ids and hashes (`shared/crypto.ts`), Vietnam days and weeks (`shared/time.ts`); nothing else | nothing |
| limits | `limits/` | Quota errors (`limits/quota.ts`), address rate limits (`limits/rate.ts`), the tables' limits and budgets (`limits/budgets.ts`), daily caps and billing (`limits/tables.ts`) and the rank budget (`limits/rank.ts`): the one counter per UTC day. Account counters stay in their owner's rows, checked by their owner against `LIMITS`: runs an hour in `tickets`, nickname changes in `accounts`, and fresh rank counts in `weekly`, whose condition the board hands to `reserveRank` as SQL text, so the count is read in the reservation itself; per-account hands at tables are in `table_hands`, and each account's share of the day's awake time at metered tables is a `rate_limits` row, and so are its share of the bomb arena's requests and awake time (two counters on one row) and the share the guests at one address key hold together; the arena's held and counted requests and awake time are columns of the day's row, and each round's hold a row of `arena_holds`, with the address keys it charged; what the arena's sittings cost outside a round is one more `rate_limits` row, counted at each admit, beside the record of the address key a guest was admitted from, `arena_addresses` (`limits/arena.ts`) | `table_writes`, `table_holds`, `table_hands`, `arena_holds`, `arena_addresses`, `rate_limits`, `meta` |
| services | `services/` | The game-service contract's platform side: the registry, `open`, `seats`, `revoked`, and `result`, whose credit is `runs/`' `bank()` in its own batch (`services/calls.ts`); the door a game service's binding names, `ArenaCalls` (`services/entry.ts`); and the bomb arena's admit routes, which ask the lobby and the room only after the key, the address's limits and the day's count (`services/rooms.ts`) | `service_rounds` |
| auth | `auth/` | Device keys, recovery, nickname, Google link, sign-out, revocation (`auth/accounts.ts`, `auth/names.ts`, `auth/google.ts`) | `device_keys`; `accounts` (identity: `nickname`, `recovery_hash`, `google_sub`, `nick_day`, `nick_changes`, `created_at`) |
| board | `board/` | The weekly board, its caches and the rank-view budget (`board/leaderboard.ts`) | `weekly` |
| coins | `coins/` | Daily bonus, play coins' ledger row, holds, escrow, settlement, refunds (`coins/coins.ts`, `coins/escrow.ts`, `coins/settle.ts`) | the eight `coin_*` tables; `accounts` (`coins`, `coin_day`, `coin_day_loss`, `coin_day_play`) |
| runs | `runs/` | Tickets, judging a run, points and the daily cap, online hands' points (`runs/runs.ts`, `runs/games.ts`, `runs/points.ts`) | `tickets`, `bests`, `hand_points`; `accounts` (`total`, `runs`, `day`, `day_points`) |
| tables | `tables/` | The table routes and the `CardTable` and `TableLobby` Durable Objects | nothing in D1 (Durable Object storage only) |
| router | `index.ts` | Routes, and the daily clean-up's batch of its owners' statements | nothing |

`core.ts`, `gen/proto.ts` and `wasm.d.ts` belong to no domain; any module
may import them.

```mermaid
flowchart LR
  router["index.ts (router)"] --> tables & services & runs & board & coins & auth & limits
  tables --> runs & coins & auth & limits
  services --> runs & auth & limits
  runs --> board & coins & auth & limits
  board --> auth & limits
  coins --> auth & limits
  auth --> limits
```

Every domain may also use `shared`, which uses none. The rules **(checked)**:

- `DOMAINS`, the arrows above, has no cycle.
- Every file is in a domain folder, or is `index.ts`, `core.ts`,
  `gen/proto.ts` or `wasm.d.ts`; a new file anywhere else fails, in a new
  folder too.
- `shared/` holds only `config.ts`, `crypto.ts`, `http.ts` and `time.ts`
  (`SHARED` in the check): code with an owner goes in its domain.
- A file in a domain reaches another domain only through that domain's
  `api.ts`, and only along the arrows above (the router may use every
  domain). This counts `import type` too, and covers a folder's `index.ts`.
  `shared` is used directly. Files outside every domain folder may use no
  domain.
- No file but the router re-exports another domain's code (`export ...
  from`), so an `api.ts` cannot pass a domain on to users that may not use
  it. Importing and then exporting the same name is not seen; review holds
  that.
- Each D1 table has the domains that may write it (the last column above;
  `WRITERS` in the check). The check reads every string in `server/src`,
  template literals by their fixed text, in any case, SQL comments outside
  SQL literals counting as spaces. `INTO <table>` (SQLite has no
  `SELECT ... INTO`), `DELETE FROM <table>` and `UPDATE <table> SET` are
  writes. A write whose table it cannot read (made at run time, quoted,
  schema-qualified, aliased) fails, and so does a table no domain owns; so
  does a piece of a string that ends in `INSERT`, `REPLACE` or `DELETE`, or
  starts with `FROM <name>`, as SQL split across `+`, `${...}` or a `join`
  does. Any `UPDATE` that is not `UPDATE <table> SET` or an upsert's
  `DO UPDATE` fails, even in prose. Reads are free.
- As a backstop for the scanner, every quoted string of a file's raw text is
  read again, escapes decoded: an SQL write to a table, or a path to another
  domain's file, found there more often than in the strings and imports the
  scanner read fails, even in a comment.
- A domain that owns a table builds its statements and returns them; the
  caller commits them in its own batch, so a credit is never split across
  batches (ADR 0010; `server/test/credit-batches.test.ts` pins the SQL and
  order of a run's result and of a table's `bank()`).
- `DEBT` (breaches owed) and `LOOSE` (top-level files not yet in a
  folder) are empty since M8, and the check fails while either holds an
  entry: a breach is fixed, never listed.
- `EXCEPTIONS` names breaches kept for good. One: `finishRun`'s
  `UPDATE accounts SET`, owned by `runs`, writes the points and the play
  coins in one statement. The check fails unless that whole statement, its
  whitespace aside, is found exactly once in its file, `runs/runs.ts`.
- Outside `coins/`, no other statement writes a coin column of
  `accounts` (`coins`, `coin_day`, `coin_day_play`, `coin_day_loss`, any
  name that holds `coin`), and the check fails closed rather than parse SQL. A string
  that writes `accounts` (`INSERT`, `REPLACE` or `UPDATE`, with any
  comments, quotes or schema around the name; a template read whole, a
  `${NAME}` in it read as its value when `NAME` is a plain string constant
  the file declares once and uses nowhere else) fails if it names a coin
  column anywhere, even to read it or in an SQL comment, or uses
  `REPLACE INTO` or `OR REPLACE`. It also fails if it is not the whole
  argument of a `.prepare(...)` call, holds any other `${...}`, or is an
  `INSERT` without its column list right after the table name. A
  `prepare` other than D1's method fails too (by name, or as a string
  outside the pass-through wrapper `tables/deadline.ts`), as does a name
  spelled with an escape. As a backstop, a write to `accounts` anywhere in
  a file's text, comments included, that the check did not read in a
  string fails. The rule catches honest mistakes by agents and people, not
  deliberately obfuscated code, which is what review is for.

A new domain gets a folder whose `api.ts` is its only door, an entry in
`DOMAINS` with the domains it may use (no cycle), its D1 tables in
`WRITERS`, statements it returns for the caller's batch rather than batches
of its own when a credit spans domains, a row in each table above and in
the diagrams, and its invariants as a `path_instructions` entry in
`.coderabbit.yaml`, all in the pull request that adds it.

Not checked: which other columns of `accounts` a domain writes (review),
SQL rewritten at run time (`.replace` on a constant), triggers in
`server/migrations`, and reads of another domain's tables.

## Dependency diagram

Solid arrows point from the importer to what it imports. Dashed arrows are
runtime links (wasm imports, `extern "C"`, HTTP, WebSocket, Durable Object
fetches). Arrows labelled "debt" are listed under Known debts.

```mermaid
flowchart TD
  subgraph ws["Rust workspace"]
    cards["crates/cards<br/>no_std rules engine"]
    street["crates/street<br/>no_std board game rules"]
    streetpage["crates/street-page<br/>its page interface"]
    boards["crates/boards<br/>no_std two-person board games"]
    arena["crates/arena<br/>no_std arena simulation"]
    rng["crates/rng<br/>seeded generator"]
    cw["crates/core-wasm<br/>C-like wasm boundary"]
    acore["crates/core (arcade-core)<br/>server decisions"]
    proto["crates/proto<br/>shared constants"]
    subgraph client["src/ (retro-wasm-arcade)"]
      main["Hub: main.rs"]
      lobby["Lobby: lobby.rs, hud.rs"]
      games["Games: games/*"]
      cardui["Card UI: card_ui, card_lobby, table_ui,<br/>table, kit, cards_art"]
      online["Online: online.rs, points.rs"]
      tables["Online: tables.rs"]
      shared["Shared: common, art, theme, post, sound,<br/>ui, i18n, device, harness"]
    end
    mq["macroquad 0.4"]
  end

  main --> lobby & games & cardui & online & tables & shared
  lobby --> games & online & cardui & shared
  games --> cardui & tables & shared & cards & arena & boards
  cardui --> shared & cards
  online --> games & shared
  tables --> shared & cards
  cw --> cards & acore & proto & street & boards
  streetpage --> street
  cards --> rng
  arena --> rng
  acore --> proto & arena
  client --> mq & proto
  games -- "debt" --> lobby
  online -- "debt" --> lobby
  shared -- "debt" --> lobby
  shared -- "debt" --> cardui

  subgraph web["web/ plugins"]
    js["arcade_storage, audio, device,<br/>hooks, net, tables (+ gl.js)"]
  end
  shared -. "extern C" .-> js
  proto -. "generates arcade_proto.js" .-> js
  online -. "extern C" .-> js
  tables -. "extern C" .-> js

  subgraph server["server/src (Worker)"]
    index["index.ts router"]
    runs["runs/: runs, games, points<br/>(api.ts)"]
    auth["auth/: accounts, google, names<br/>(api.ts)"]
    lim["limits/: quota, rate,<br/>tables, rank, arena (api.ts)"]
    svc["services/: calls (api.ts)"]
    shr["shared/: config, crypto,<br/>http, time"]
    brd["board/: leaderboard (api.ts)"]
    troutes["tables/routes.ts<br/>(tables/api.ts)"]
    table["tables/table.ts<br/>CardTable DO"]
    tlobby["tables/lobby.ts<br/>TableLobby DO"]
    rules["tables/rules.ts"]
    core["core.ts<br/>the one wasm loader"]
    money["coins/: coins, escrow, settle<br/>(api.ts)"]
    config["tables/config.ts"]
    gen["gen/proto.ts<br/>generated"]
  end
  shr & rules & config --> gen
  proto -. "generates" .-> gen
  index --> runs & auth & lim & shr & brd & money & troutes & svc & gen
  svc --> runs & auth & lim & shr & gen
  svc -. "type Env" .-> index
  svc -. "fetch: report" .-> tlobby
  troutes --> table & tlobby & config & auth & lim & shr & gen
  runs --> auth & brd & money & lim & shr & gen
  auth --> lim & shr & gen
  brd --> auth & lim & shr & gen
  lim --> shr & gen
  table --> rules & money & config & shr & auth & lim & runs
  tlobby --> config
  money --> shr
  table -. "type Env" .-> index
  tlobby -. "type Env" .-> index
  troutes -. "fetch: admit, socket" .-> table
  troutes -. "fetch: check, assign" .-> tlobby
  table -. "fetch: report, check" .-> tlobby
  shr & rules & money & runs --> core
  core -. "loads core.wasm" .-> cw

  js -. "HTTPS" .-> index
  js -. "WebSocket" .-> table
  d1[("D1")]
  index --> d1
  auth --> d1
  lim --> d1
  brd --> d1
  runs --> d1
  svc --> d1
  money --> d1
  table --> d1
  mig["server/migrations"] -. "schema" .-> d1
```

## Allowed dependencies

Rust (from `cargo metadata --no-deps`, offline):

- `crates/cards` depends on `rng` only: no third-party crate and no other
  workspace crate, for any target and optional or not (dev-dependencies for
  tests are allowed). **(checked)**
- Its library root is `crates/cards/src/lib.rs`, whose first item (comments
  and strings aside) is `#![no_std]`, and it has no build script. In every
  `.rs` file under `crates/cards/src`, the only `extern` is `extern crate
  alloc` and an `extern crate std` alone under `#[cfg(test)]`, both in
  `lib.rs`: no `extern` block or ABI, also none made by a macro. There is no
  `include!` of any kind, no `#[link]` or `#![feature]` (also not behind
  `cfg_attr`), and every `#[path]` is a plain string to a file inside
  `crates/cards/src`. **(checked)**
- `crates/rng` has no dependencies at all, and `crates/rng/src` obeys every
  source rule of `crates/cards/src` above. It holds what `cards` and `arena`
  both need, so neither copies it and neither depends on the other.
  **(checked)**
- `crates/arena` depends on `rng` only, and `crates/arena/src` obeys every
  source rule of `crates/cards/src` above. **(checked)** The client depends
  on it (Bomb Factory, `src/games/bomb_factory.rs`), and so does
  `crates/core`, for the judge of an online round.
  Its own rules are clippy lints denied in its `lib.rs` (arithmetic
  that wraps or saturates, no index that can panic, no `unsafe`) and
  `crates/arena/tests/determinism.rs`, which reads its source: no float, no
  hash map, no clock, nothing as wide as a pointer but through `u8` or
  `u16`, no lint switched off (the `lint` and `test` steps). The same test
  reads `crates/rng`, which forbids `unsafe` too, and allows it only its
  float method, which the arena may not call, and one cast.
- `crates/street` has no dependencies at all, and `crates/street/src` obeys
  every source rule of `crates/cards/src` above. **(checked)** The caller
  supplies every roll. `crates/street-page` depends on `street` only.
  **(checked)**
- `crates/boards` has no dependencies at all (its tests draw from `rng`), and
  `crates/boards/src` obeys every source rule of `crates/cards/src` above.
  **(checked)**
- `crates/core-wasm` depends on `cards`, `proto`, `street`, `boards` and `arcade-core` only,
  so nothing the client needs (macroquad and its tree) reaches the server's
  wasm. **(checked)**
- `crates/core` (package `arcade-core`) depends on `proto` and `arena`
  only, and `crates/core/src` obeys every source rule of `crates/cards/src`
  above. **(checked)** It never depends on `cards` or `core-wasm`.
- `crates/proto` has no dependencies either (no third-party crate, no other
  workspace crate), and `crates/proto/src` obeys every source rule of
  `crates/cards/src` above: the library root, `#![no_std]` first, no build
  script, the same limits on `extern`, `include!`, `#[link]`, `#![feature]`
  and `#[path]`. **(checked)**
- The client may depend on `arena`, `boards`, `cards`, `proto` and third-party crates (today
  only macroquad); a new crate needs a reason in its PR. It never depends on
  `core-wasm` or `arcade-core`. **(checked)**
- A new workspace crate fails the check until it has a layer here and in
  `tools/architecture/check.js`; a layered crate that leaves the workspace
  fails too. **(checked)**
- Only `src/common.rs` and `src/main.rs` fetch files: `common.rs` holds
  `load_files`, the one caller of macroquad's loaders (`load_file`,
  `load_string`, `load_texture`, `load_image`, `load_ttf_font`,
  `load_sound`), and `main.rs` calls it, and nothing else that fetches, for
  the font and the card screens' strings. Anywhere else in `src/`, any use
  of those names fails (a call, a path, an import, a value), except as a
  struct field; comments and strings do not count
  ([ADR 0008](adr/0008-card-strings-fetched-as-json.md)). **(checked)**
- Inside the client: games use Shared, the Card UI and `tables.rs`, not each
  other and not the Lobby; Shared uses nothing above it. The code breaks
  this in the places listed under debts, so it is not checked yet.

TypeScript (`server/src`, every `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`,
`.cjs` and `.jsx` file):

- Imports stay inside `server/src`: nothing from `src/`, `web/`, `crates/` or
  `tools/`, whether by `import`, `export ... from`, `import()` or
  `require()`. An import whose source is not a plain string literal, a
  relative import that resolves to no file, and a symlink in `server/src`
  all fail the check. As a backstop that does not rely on the import scanner,
  any quoted string that starts with `./` or `../` and leaves `server/src`,
  or that holds a backslash escape, fails too, even in a comment. **(checked)**
- Non-relative imports: only `cloudflare:*` modules and packages in
  `server/package.json` `dependencies` (there are none today); a dependency
  that points at local code (`file:`, `link:`, a path) fails. **(checked)**
- The domain rules under "Server domains" above: imports between domains
  through `api.ts` along the graph (so no module outside `tables/` but the
  router reaches into it, and the router only through `tables/api.ts`),
  and each D1 table written only by its domains.
  **(checked)**
- Only types are imported from `index.ts` (`import type { Env }`), so the
  router and the Durable Objects have no runtime cycle. **(checked)**
- Only `core.ts` loads a `.wasm` module (with or without a query such as
  `?module`). **(checked)**
- Other modules import from `core.ts` only by name, and only `core`,
  `coreGeneration`, `guarded` and `readOut` (`CORE_NAMES` in the check), or anything
  with `import type`: no namespace, default, `export *`, `import()` or
  `require`. No other module mentions `useModule`, its test seam, even in a
  string (checked on the raw text), or names `core.ts` in a string the
  import scanner did not read as an import, so it stays with `server/test`.
  **(checked)**
- `gen/proto.ts`, `tables/config.ts`, `limits/quota.ts` and
  `limits/budgets.ts` are leaves: `gen/proto.ts` imports nothing, and the
  other three import nothing but
  `gen/proto.ts`, not even the platform. **(checked)** (`settle.ts`, then in `tables/`, was one until its
  arithmetic moved into `crates/core` in plan step 2.4; it now calls the
  wasm.)
- Game adapters do not reach each other, directly or through other modules.
  A game's files are those in `tables/` whose name starts with a game id from
  `GameId` in `tables/config.ts` in any path segment under `tables/`
  (`tables/poker.ts`, `tables/tienLenView.ts`, `tables/poker/…`,
  `tables/games/<id>/…`, `tables/adapters/<id>.ts`). A registry (a module
  outside every game that imports several games) is exempt as a waypoint,
  and only `tables/table.ts` and `index.ts` may import it. There are no adapter files
  yet (the games live in `table.ts`, `rules.ts`, `rules_board.ts` and `rules_duel.ts`, the
  framework an adapter may import); the rule guards the split listed under debts. If `GameId` stops being a union of string
  literals the check fails rather than skip the rule. **(checked)**

`web/`: plugins import only `./` and `../` paths inside `web/` (no absolute
paths, URLs or computed sources), quote no relative path that leaves `web/`,
and hold no symlinks **(checked)**; they
load scripts only from our own origin and name only allow-listed hosts
(`scripts/security.sh`, `origins` check).

## Generated files

`scripts/gen-proto.sh` (the example `generate` of `crates/proto`) writes
five committed files from the crate
([ADR 0007](adr/0007-rust-core-thin-typescript-shell.md)):

- `server/src/gen/proto.ts`: the constants;
- `web/arcade_proto.js`: the constants as `ARCADE_PROTO`, loaded by
  `web/index.html` before the plugins that read it;
- `server/test/fixtures/points.json`: `proto::points_for` at a grid of
  scores, with and without each bonus;
- `server/test/fixtures/time.json`: `proto::day_of`, `proto::week_of` and
  `proto::week_start` at a grid of times (around Vietnam midnights, spread
  over the years, and at the edges of their domain, |ms| < 2^43);
- `server/test/fixtures/arena-wire.json`: the bomb arena's messages as
  `proto::ArenaInput`, `proto::ArenaTick`, `proto::ArenaStart`,
  `proto::ArenaPick` and `proto::ArenaRoomMsg` write them, and what no
  writer writes. The arena's
  registered values (`ARENA_*`: the send window, a seat's cap, a round's
  most) go to `server/src/gen/proto.ts` only: the page does not read them.

`scripts/gen-proto.sh --check` writes nothing and fails when one of them
differs from what the crate generates; the `lint` step runs it. A shared
value is changed in `crates/proto`, then generated again, never in a
generated file and never by a second definition in `src/`, `server/src` or
`web/`. `server/src` modules that already exported such a value (`runs/games.ts`,
`shared/time.ts`, `tables/config.ts`, `tables/chat.ts`, `tables/rules.ts`) pass the
generated one on under the old name.

The wire goldens in `server/test/fixtures/wire/` are generated too, by
`scripts/wire-fixtures.sh` from the scenarios in `server/test/wire.test.ts`:
what a page and the server say to each other, kept so a change can prove the
wire stays the same. `scripts/wire-fixtures.sh --check` (the `server` step)
fails when the server no longer says what a golden holds. They are recorded,
never edited by hand ([backend.md](backend.md), "Wire fixtures").

## Side effects and I/O

- **Rules engine:** none. No clock, no I/O, no global state; randomness only
  from the seeded `Rng` (`crates/rng`).
- **Arena simulation:** none. No clock, no I/O, no global state and no
  generator kept between ticks: the random number of each tick is an input
  and seeds an `Rng` for that tick alone.
- **Client:** every browser call goes through an `extern "C"` block whose JS
  side is a plugin in `web/`, each guarded by a crate-version handshake:
  `common.rs` storage (`arcade_storage.js`), `sound.rs` (`arcade_audio.js`),
  `device.rs` (`arcade_device.js`), `online.rs` (`arcade_net.js`, HTTPS),
  `tables.rs` (`arcade_tables.js`, WebSocket), `harness.rs`
  (`arcade_hooks.js`, inert without a query string). Drawing and input go
  through macroquad.
- **Randomness:** `common::rnd*`, over macroquad's generator, seeded once in
  `main.rs` from `?seed=` or the clock. `src/games/tien_len.rs` draws its
  deal seed from the same generator directly (`macroquad::rand::rand`).
- **Wall clock:** `main.rs` (the seed), `device::local_now` (the ledger's
  days and weeks, and the lobby's featured game of the day and New tags)
  and `sound.rs` (the gap between effects). Game time comes from `dt`.
- **Server:** D1 from `index.ts` (the clean-up's batch, its statements built by their owners), from `auth/accounts.ts` (keys, accounts; and `isRevoked`, which a table calls with its own handle), from `limits/` (the rate counters and the address salts in `limits/rate.ts` and `limits/tables.ts`; the statements of a table's bill and deal and of an online hand's tally in `limits/tables.ts`, and of the rank budget in `limits/rank.ts`, which their callers commit in their own batches), from `runs/runs.ts` (a run's ticket and its finish), from `services/calls.ts` (`open`'s read through `auth` of which seats are guests, and its one batch: the arena meter's statements from `limits/arena.ts`, then its own round row; `result`'s three, and the read of the hold's addresses before the third: the claim of a round's outcome on its row, then the credit, which is `bank()`'s own batch, then `giveBack`'s statements with the round marked settled and the rows tallied; `revoked` only reads, and `seats` calls the lobby object), from `board/leaderboard.ts` (the board's own `weekly` writes for fresh rank counts, and the week's credit of a run and of an online hand, which `finishRun` and `bank()` commit), from `coins/coins.ts` and `coins/escrow.ts`
  (the handle is passed in by `index.ts`, or by `table.ts` through
  `coins/escrow.ts` for eligibility, pair caps, holds and settlement), from
  `tables/table.ts` (hand counters with `DB.batch`), and from
  `runs/points.ts` (the handle passed in by `table.ts`: a hand's weekly
  points banked on the account and the week, the same rows a run writes in
  `runs/runs.ts`; [ADR 0009](adr/0009-online-hands-earn-weekly-points.md)). The leaderboard route,
  a read for everyone else, writes for a signed-in view that needs a fresh
  rank count: the day's `table_writes` row (the rank budget's rows and its
  writes in the tables' D1 tally, within the board's share of it), the player's `weekly` row and a
  `rate_limits` counter (`docs/backend.md`, "The budget for fresh rank
  counts"). Durable Object storage
  in `table.ts` and `lobby.ts`; alarms in `table.ts`. Fetches: to Google in
  `auth/google.ts`; from `tables/routes.ts` to both Durable Objects; from a table to the
  lobby in `report()` and `lobbyAllows()`. `config.ts` is pure, and so is
  the stake arithmetic `settle.ts` calls in the wasm.
- **Tooling:** the network is used by `scripts/security.sh` (the advisory
  database, `npm audit`), `scripts/install-security-tools.sh`, the deploy
  scripts (`deploy.sh`, `deploy-api.sh`, `deploy-api-poc.sh`),
  `scripts/check-live.sh` and `scripts/wasm-opt.sh` (the Trunk `post_build`
  hook: Binaryen once per machine, pinned and checksum-verified). In
  `check.sh`, the `server`, `browser` and `online` steps run `npm ci` when
  their packages are missing or the lockfile moved, the `build` step
  downloads Binaryen on a cold cache, and cargo fetches crates on a cold
  cache; the checks
  themselves (the architecture check included) run offline, the browser
  check against local files and a local `wrangler dev`.

## Known debts

Not fixed here; each needs its own pull request. Behaviour bugs belong in
[GitHub issues](https://github.com/KaneNguyen03/retro-wasm-arcade/issues),
not in this list; a bug is mentioned below only where it shows a structural
debt.

Structure:

- **One Durable Object for three games.** `server/src/tables/table.ts` holds
  the table framework and Tiến lên, Poker and the board game, branching on
  `GameId`; `server/src/tables/rules.ts` and `rules_board.ts` wrap their wasm
  exports (loaded by
  `server/src/core.ts`). Splitting per
  game adapter is what the adapter rule above prepares for.
- **Values still kept equal by hand.** The Google client id is in
  `server/wrangler.toml` and `web/arcade_net.js` (a Rust test in
  `src/online.rs` compares them). `crates/core-wasm/src/poker.rs` decodes
  Poker moves with its own numbers (-1, -2, -3); the server's Poker tests
  send the generated codes through that wasm, so a difference fails them.
  `proto::POKER_MAX_CHIPS` repeats `cards::poker::MAX_STACK`;
  `proto::POKER_SEATS` repeats `SEATS.poker` in `server/src/tables/config.ts`
  (`crates/proto/tests/poker_view.rs` holds it to the goldens); and
  `proto::TIEN_LEN_SEATS` and `proto::TIEN_LEN_RULES` repeat
  `cards::tien_len::SEATS` and `Rules::default().bits()` (tests in
  `src/tables.rs` compare them). The server writes its refusals as string
  literals (`server/src/tables/table.ts`, `rules.ts`, `lobby.ts`,
  `index.ts`); `REFUSALS` in `server/src/runs/games.ts` repeats the codes of
  `arcade_core::Refused` (`server/test/leaves.test.ts` compares every
  reason with the TypeScript `judge` it replaced). `proto::Refusal` repeats every reason a table refuses a
  message with and the join errors the client tells apart; the join route's
  other errors are not in it yet, and a reason it does not know reaches the
  player as the generic error. `proto::ClientMsg` repeats the message kinds
  the server still reads by hand (`msg.t` in `server/src/tables/table.ts`)
  and `ping` and `leave`, which the page writes itself
  (`web/arcade_tables.js`).
- **Two readers of the page's lines.** `Reply` in `src/online.rs` reads
  the server's HTTP answers with its own `get` (a key's first value), not
  through `proto::Fields` (its last). The server's replies use no key with
  `.`, `=` or a line break, so no flattened key repeats and they read alike.
  It goes away in step 1.6b, when `Reply` reads through `proto::Fields`.
- **Client cycles.** `common.rs` ↔ `lobby.rs` (`common.rs` calls
  `lobby::reduced_motion()`); `online.rs` ↔ `lobby.rs` (`online.rs` calls
  `lobby::ranking_layout()`); `ui.rs` ↔ `cards_art.rs` (`ui.rs` calls
  `cards_art::suit_mark`, `cards_art.rs` reads `ui::ink`); and inside
  Shared, `common.rs` ↔ `sound.rs` and `common.rs` ↔ `art.rs` (`common.rs`
  calls `sound`; `sound` and `art` use `common`). Settings state and the palette belong in a module
  below both sides of each cycle (for example `suit_mark` or `ink` in
  `art.rs`).
- **Game reads lobby settings.** `src/games/tien_len.rs` and
  `src/games/tien_len/online.rs` call `crate::lobby::auto_finish_on()`.
- **Duplicated online-table plumbing.** `src/games/tien_len/online.rs` and
  the online half of `src/games/poker.rs` each handle connection status,
  reconnects, refusals and pending sends, and they already differ: Poker
  checks the connection status before sending a move, Tiến lên does not.
- **Randomness outside the shared helpers.** `src/games/tien_len.rs` calls
  `macroquad::rand::rand()` instead of `common::rnd*`.
- **Swallowed errors and ordering in the table.** `server/src/tables/table.ts`
  has empty `catch` blocks around socket `send()` and `close()`
  (`/* closed */`). Its commit path awaits the lobby `report()` before the
  broadcast, so a failing report loses that broadcast, and a bot or a
  replay that throws inside an alarm is not caught (fixes proposed in
  [#28](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/28)).
- **Large files.** `src/games/tien_len.rs`, `src/games/tien_len/online.rs`,
  `src/games/poker.rs`, `src/lobby.rs`, `crates/cards/src/tien_len.rs` and
  `server/src/tables/table.ts`.
- **Clippy allow-list.** Seven style lints are switched off in `Cargo.toml`
  for code written before the check; the note there asks to fix the code and
  delete the line.
- **Upstream patch.** macroquad is patched to a git revision for a font
  atlas bug (`Cargo.toml`, `[patch.crates-io]`); drop it once a release has
  the fix.

## Decisions

The decisions behind these layers are recorded in [adr/](adr/README.md).
