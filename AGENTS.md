# Neon Arcade: notes for agents

The entry point for an agent working in this repo. It is kept short on purpose: procedures live in the skills, detail in the docs. Add to those, not to this file.

## What this is
- A Rust workspace (2021 edition, `macroquad` 0.4) compiled to `wasm32-unknown-unknown`: a lobby plus seven games in a single binary, switched without a page reload. The card rules live in their own crate, `crates/cards` (no macroquad, `no_std`), so a server can run them too.
- Games: Hook Miner, Tank Siege, Link Tiles, Star Flock, Bomb Maze, Tiến lên, Poker (`src/games/*.rs`, trait `ArcadeGame` and the game list `all()` in `src/games/mod.rs`, hub state machine, pause sheet and results card in `src/main.rs`, the in-game layout (HUD bar or side columns, touch pad, status panel) in `src/hud.rs`, the lobby (Games, Ranking, Shop, Profile, settings sheet) in `src/lobby.rs`, its widgets, taps and scrolling in `src/ui.rs`, every UI string in English and Vietnamese in `src/i18n.rs`, points behind the `Ledger` trait in `src/points.rs` (the server-backed `OnlineLedger`, the live board and the account card in `src/online.rs`, talking through `web/arcade_net.js`), shared UI/particles/high scores/text in `src/common.rs`, shape primitives in `src/art.rs`, playing cards and card tables (classic and neon) in `src/cards_art.rs`, the glow post-processing pass in `src/post.rs`, synthesised sound in `src/sound.rs`).
- Live at https://arcade.tropicalphim.com and https://neon-arcade-f2w.pages.dev (Cloudflare Pages project `neon-arcade`, free plan, Direct Upload).
- GitHub: `KaneNguyen03/retro-wasm-arcade` (public), default branch `main`.
- The arcade server in `server/` (TypeScript, a Cloudflare Worker with D1, its own `package.json`): guest accounts, Google sign-in (optional), server-recorded points, the weekly board. Deployed by the owner (`docs/backend.md`). With no server set in `web/arcade_net.js` the arcade keeps points on the device as before.

## The owner's rules
- The owner writes in Vietnamese or English; answer in the language they used.
- **Original games.** Familiar arcade genres, but never the name, characters, art, levels or look of an existing commercial game, renamed or not. The owner asked for closer look-alikes and that was declined; keep designs original.
- **No images; fonts and sounds only in `assets/`.** Everything you see is drawn with macroquad shape and text calls: no image or video files. Font files are allowed in `assets/fonts/` and sound files in `assets/sounds/`, only if self-made or under an open licence that allows redistribution (SIL OFL for fonts, CC0 for sounds), with the licence file next to them and a credit in the README. Prefer sounds synthesised in `src/sound.rs` to files. `docs/assets.md` has the rule; the guardrail enforces it. Art direction: detailed, animated, code-drawn art with game feel.
- **Free services only.** Hosting is Cloudflare Pages free plan on the subdomain `arcade.tropicalphim.com`. Do not touch the apex domain or other records in the zone.
- **Secrets** live only in environment variables or Jenkins credentials (`cloudflare-api-token`, `cloudflare-account-id`, `github-kanenguyen03`). Never write them into the repo, logs or reports.
- Jenkins builds, tests and deploys pushes to `main`, so work on a branch and open a pull request; do not deploy by hand and do not merge to `main` unasked (the coordinating agent merges under the owner's standing approval; see README, "How the code is written and reviewed"). Jenkins reports each build as a GitHub commit status (`jenkins/retro-wasm-arcade`) on the commit it built: look there for the result of a merge. GitHub pushes use the personal account KaneNguyen03.
- **Security review.** Every PR touching `server/`, accounts, points, coins or wagers (or their client side, dependencies or CI) needs an independent security review with the skill `security-review`, in addition to the code review. Critical and high findings block the merge (`docs/security.md`).

## How to work here
- **One command: `scripts/check.sh`.** Lint and guardrails (clippy, syntax, no images and fonts/sounds only in `assets/` with a licence, no secret-looking strings), the security step (RustSec, `npm audit`, lockfiles, script origins, gitleaks; `docs/security.md`), `cargo test`, the server's tests (`server`: vitest in Miniflare, skipped without Node), `trunk build --release` with a wasm size budget, then the browser check: menu and every game in headless Chromium at desktop, phone portrait, phone landscape and tablet portrait, with keyboard, mouse and touch, and the online check (`online`: the same against a local `wrangler dev`, plus two pages at one online Tiến lên table; report in `harness-out/online/`). `--quick` keeps the browser step to the desktop size. On a 2-core machine a full run takes 15 to 30 minutes, depending on load, and peaks at about 2 GiB of memory (almost all of it the software-rendered browser step); `--quick` takes 4 to 8; `cargo test` alone takes seconds.
- **Done means** `scripts/check.sh` exits 0 on your commit **and** you have looked at the screens you touched in the report, at all four sizes. Then say what was not checked (real phones, iOS Safari and its audio, a real GPU, how the sound actually sounds).
- **The report** is `harness-out/index.html` (git-ignored): every screenshot and every check on one page. `harness-out/results.json` has the same data.

| Task | Follow |
| --- | --- |
| Prove a change works | skill `verify-change` (`.claude/skills/verify-change/SKILL.md`) |
| Fix a bug | skill `fix-a-bug`: failing unit test first, then the fix |
| Review a PR for security (server, accounts, points, coins) | skill `security-review` (`.claude/skills/security-review/SKILL.md`); process and the `security` step in `docs/security.md` |
| Add or rework a game | skill `add-a-game`, then `docs/adding-a-game.md` |
| Understand or extend the browser check | `tools/harness/README.md` |
| Lobby, navigation, strings, points, settings | `docs/art-handoff.md` ("Lobby UI") |
| Drawing conventions (`src/art.rs` primitives, `Frame`, never `draw_circle`/`draw_poly`), glow, font, sound, state of the art pass | `docs/art-handoff.md` |
| Fonts and sounds as files: where, which licences | `docs/assets.md` |
| Card games: the `cards` crate, the `Game` trait, settlement in stake units, every Tiến lên rule variant, the bots | `docs/cards.md` |
| Build quirks, deploy, what was verified at handoff | `docs/project-notes.md` |
| The arcade server: API, accounts, caps, board, provisioning, the card-game plan | `docs/backend.md` |
| Online Tiến lên and Poker tables: protocol, state machine, coins and chip dumping, free-plan limits, PoC and deploy steps | `docs/online-tables.md` |
| Build, deploy and Jenkins setup | `docs/build-and-deploy.md` |

Things that trip agents up:
- `games::all()` in `src/games/mod.rs` is the only list of games. The lobby, `src/games/contract.rs` and the browser check all read it.
- Every UI string goes in the table in `src/i18n.rs` (English and Vietnamese), including everything a game draws (status, banners, popups, the pad button, the end reason); only game titles stay English. A test rejects characters the fonts cannot draw. Headlines over play go through `common::banner`; text sizes come from `ui::size` (12 px floor, 13 for anything a player reads). Text that is not plain ASCII is drawn in the Chakra Petch fallback (Oxanium has no Vietnamese).
- Hub units are CSS pixels (`ui::view`), so a button is at least `ui::MIN_TARGET` (44) across; the browser check fails any smaller target. Buttons fire on release (`ui::Taps`), and the lobby only reports targets wholly in view: scroll with `d.reveal(name)` in harness scripts.
- Browser Back is caught while a run or the settings sheet is up (`device::guard_back`, `web/arcade_device.js`): it pauses, then leaves for the lobby. The `back` record of the browser check drives it with `page.goBack()`.
- Points go through `OnlineLedger` (`src/online.rs`): the server's numbers when it answers, the device's (`LocalLedger`) otherwise. The UI must say which wherever it shows points (`Ledger::is_local`: "on this device" or "online"). The `Ledger` trait is asynchronous in shape (submit, then poll; balances are `Option`).
- The server trusts nothing from the page: it recomputes points (`server/src/games.ts`, kept equal to `points_for` by a Rust test) and caps each game's score and score per second. A new game needs its limits there, or its runs are refused (a Rust test fails first). Never use Cloudflare credentials or deploy the server: the owner does (`docs/backend.md`).
- Coins (`server/src/coins.ts`) are not money and not points: only earned free, never sold, bought or moved between players, wagered only at server-run tables. Read "Coins are not money" in `docs/backend.md` before touching them; never add a route that sends, sells or cashes out coins.
- Text drawn in pieces (letter by letter) goes through `common::in_face_of`, or Vietnamese words mix two fonts.
- Cards and card tables are drawn only by `src/cards_art.rs` (`face`, `back`, `flip`, `table`, seat frames): classic white cards by default, neon as an option, felt colour and the 4-colour deck in Settings (`cards.*` in localStorage; `?cards=1`, `?felt=1`, `?four=1` in test runs). Ranks are strokes, not font glyphs. The player's hand order in Tiến lên is client-side only.
- Poker is Texas Hold'em in `crates/cards/src/poker.rs`; its tables use the same `CardTable` Durable Object and practice chips only.
- Online tables (`server/src/tables/`, `src/tables.rs`, `src/games/tien_len/online.rs`, `web/arcade_tables.js`): the server runs the rules from `crates/cards` compiled to wasm through `crates/cards-wasm` (`scripts/build-rules-wasm.sh`; never a TypeScript copy). After a rules change run `cargo run -p cards-wasm --example parity` (a test fails until you do). Only `viewFor` in `server/src/tables/table.ts` writes what a client sees: never another hand, the seed or the deck. Coins at tables stay behind `TABLE_STAKES` (off). Public tables fill empty seats with bots at the deal; a private room deals exactly its host's setup (`{"t":"seat"}`, host-only, capped per hand; Tiến lên then for 2 to 4 via `Table::deal_seated`; `docs/online-tables.md`, "Host bot controls").
- Tiến lên rule options (về 3 bích, cóng, thối hàng, cấm về bằng heo, đồng màu, the payout) are `Rules` fields with a wire form `Rules::bits`; a new option needs the crate, `RULES` in `server/src/tables/rules.ts`, the rules sheet in `src/games/tien_len/online.rs` and `docs/cards.md` ("Host rule options"). Card-table widgets both games share (turn bar, seat marker, options sheet, settlement sheet) are in `src/card_ui.rs`: add to it rather than drawing them again per game.
- Card rules change in `crates/cards`, never in `src/games/tien_len.rs`; its property tests (`crates/cards/tests/properties.rs`) check every offered move against an independent oracle. Offline card play is practice: no coins, no wagers, no casino look; online stakes are whole units in `Game::settlement`.
- Tests build `Enemy`, `Bullet`, `Bomb`, `Monster` and `Item` by name: do not rename things or add fields to those structs.
- `cargo fmt` is not enforced and the tree is not rustfmt-clean; do not reformat files you are not changing.
- Take randomness from `common::rnd*` and time from `dt`, so test runs repeat. Test hooks (`window.arcade`, `?game=`, `?seed=`, `?step=`) are in `src/harness.rs` and `web/arcade_hooks.js`; without a query string they change nothing.
- On macOS with Homebrew, rustup's shims must come first in `PATH`; the scripts do this themselves (see `docs/project-notes.md`).
