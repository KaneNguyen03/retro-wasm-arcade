# Engineering overview

The longer account behind the [README](../README.md): what the arcade offers, what it
had to solve, how it is put together and how it is tested.

## What the arcade offers

One page holds a lobby and six games. You switch between them without a page reload.
The README's table lists the games.

- **Lantern Quays.** Two to four seats (people or bots) play on one device, or friends
  join a private room by link or room code, and compete for the most wealth over 12 rounds.
  The first seat earns a local run score. Private rooms are practice
  ([lantern-quays.md](lantern-quays.md)).
- **Online card tables.** You can take a seat at a public table, or open a private
  room and share its link. The host picks the bots, their level, the practice amounts
  and, for Tiến lên, the house rules.
  The server deals the cards and checks every move.
- **Points and a weekly leaderboard.** A finished run with a score above zero earns
  points for a weekly leaderboard, up to a daily cap; the server computes and records
  them. Coins are earned free and cannot be bought, sold or sent to another
  player ([why](backend.md#coins-are-not-money)).
- **No image assets.** Every sprite, card and background is drawn with shape and text
  calls, and the sound is synthesised at start-up. The only asset files are one
  open-licence font and two JSON files of card strings. A guardrail in CI fails the
  build if an image file appears outside `docs/`.
- **English and Vietnamese,** with layouts for phone portrait, phone landscape, tablet
  and desktop, and keyboard, mouse and touch input.
- **Keyboard shortcuts:** in a game, Esc goes back to the lobby and P pauses (play
  again is on the pause sheet); in the lobby, 1-6 start a game; anywhere, M cycles the sound.

The games are original designs that use familiar mechanics, with one exception: Lantern
Quays is being reworked after a review found its design too close to existing commercial
board games.

## The problem

- **Hidden information.** In an online card game the server has to own the deck, check
  every move and send each player only what that player may see.
- **One copy of the rules.** Offline play runs in the browser and online play runs on
  the server, but the card rules should exist only once, not as both a Rust copy and a
  TypeScript copy.
- **A free-plan budget.** Everything runs on Cloudflare's free plan, where Durable
  Objects get 100,000 rows written a day.
- **One UI everywhere.** A single canvas UI, with no image files, has to work from
  phone portrait to desktop.

The architecture and the engineering highlights below are the answers.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    client["Rust + macroquad client<br/>(wasm32, built with Trunk)<br/>lobby, 6 games, UI"]
    plugins["JS plugins<br/>storage, audio, net, WebSocket"]
    client <--> plugins
  end

  rules["crates/cards<br/>no_std rules engine<br/>Tiến lên, Poker, bots"]
  rules -- "linked into" --> client
  rules -- "core-wasm" --> rwasm["core.wasm"]
  market["crates/quays<br/>Lantern Quays rules"] --> client
  market -- "core-wasm" --> rwasm

  pages["Cloudflare Pages<br/>static site"]
  pages -- "index.html, wasm, JS" --> Browser

  subgraph Worker["Cloudflare Worker (TypeScript)"]
    api["HTTP API<br/>accounts, runs, points,<br/>leaderboard, coins"]
    table["CardTable Durable Object<br/>one per table, hibernating WebSockets"]
    lobby["TableLobby Durable Object<br/>quick join"]
    rwasm --> table
  end
  d1[("D1 (SQLite)<br/>accounts, points,<br/>coin ledger")]

  plugins -- "HTTPS" --> api
  plugins -- "WebSocket" --> table
  api --> d1
  api --> table
  api --> lobby
  table -- "seats" --> lobby
  table --> d1

  subgraph CI["Jenkins (self-hosted)"]
    jobs["lint, security, tests,<br/>build, browser and online checks"]
  end
  gh["GitHub"] -- "polls main" --> jobs
  jobs -- "deploy dist/,<br/>verify live wasm" --> pages
  jobs -- "commit status" --> gh
  jobs -. "deploy Worker + D1 migrations<br/>(opt-in)" .-> Worker
```

- **One rules engine, two runtimes.** The card rules live in `crates/cards` and the
  property rules in `crates/quays`. The client links these `no_std` crates for offline play.
  `crates/core-wasm` compiles the same crates to a small C-like WebAssembly interface,
  and the Worker's `CardTable` Durable Object loads that module. The server has no
  TypeScript copy of any rule.
- **Server-authoritative tables.** Each table is a Durable Object that holds its seats,
  a secret seed and the moves so far. After an eviction it rebuilds the hand by
  replaying the moves from the seed. A single function, `viewFor`, writes every state
  message, so a client sees another seat's cards only when the rules show them (the
  end of a Tiến lên hand, a contested Poker showdown), and never the seed or the deck
  order.
- **Static front end.** The site has no server-side rendering: Pages serves `dist/`
  as it is. When no server is configured, the game keeps points on the device and the
  UI says so.

Layers, allowed dependencies and known debts: [architecture.md](architecture.md);
decisions: [adr/](adr/README.md).

## Tech stack

| Area | Tools |
| --- | --- |
| Client | Rust (2021 edition), [macroquad](https://macroquad.rs) 0.4, `wasm32-unknown-unknown`, [Trunk](https://trunkrs.dev), a few small JS plugins (no wasm-bindgen) |
| Rules | `crates/cards` (`no_std`, no third-party dependencies; its seeded generator is `crates/rng`), `crates/core-wasm` for the server |
| Server | TypeScript on Cloudflare Workers, D1 (SQLite), Durable Objects with the WebSocket Hibernation API, optional Google sign-in |
| Hosting | Cloudflare Pages and Workers, on the free plan |
| Testing | `cargo test`, property tests against an independent oracle, vitest in Miniflare (`@cloudflare/vitest-plugin`), Playwright with headless Chromium |
| Security | cargo-deny (RustSec), `npm audit`, gitleaks, guardrail scripts |
| CI/CD | Jenkins (declarative `Jenkinsfile`), GitHub commit statuses; GitHub Actions for the pull request check (no secrets, no deploy) |

## Engineering highlights

- **Shared rules, verified twice.** Parity tests replay whole hands played natively
  (96 of Tiến lên, 80 of Poker) through the server's `core.wasm` and compare every
  verdict, every bot choice and the state after every move (for Poker, the seat view).
  Property tests play thousands of seeded Tiến lên hands (1,500 in the main test, 2,304
  across all 96 rule-option sets) and check every offered move against an independent
  oracle. The Poker hand ranker is checked over all 2,598,960 five-card hands against
  the known category counts.
- **Anti-abuse on a free plan.** The server recomputes points and caps each game's
  score and score per second, so a forged run cannot pass those caps. Tables
  rate-limit joins, messages and wrong room codes, and cap hands per account and per
  address, and overall. The overall caps count every storage write the tables make and every
  D1 row of their deals and bills per UTC day, Cloudflare's day. They stop deals at 80,000 of
  the free plan's 100,000 Durable Object writes (each hand in play holds its writes), end
  hands in play at 90,000, and stop deals at 25,000 of D1's 100,000 rows
  ([abuse limits](online-tables.md#abuse-limits),
  [what is and is not protected](backend.md#what-is-and-is-not-protected)).
- **A browser harness with deterministic runs.** `tools/harness` drives the lobby and
  every game in headless Chromium at four main viewports, plus three landscape edge
  cases, with keyboard, mouse and touch. URL hooks (`?game=`, `?seed=`, `?step=`) make
  each run repeat exactly. The harness fails any tap target under 44 CSS px. It writes
  every screenshot, grouped by viewport, to one HTML report. An online pass runs the
  same checks against a local `wrangler dev` and sits two browser pages at one table
  ([tools/harness/README.md](../tools/harness/README.md)).
- **Supply chain and secrets.** One step (`scripts/security.sh`) runs RustSec
  advisories through cargo-deny, `npm audit` on every lockfile, a lockfile check, an
  allow-list of script origins and gitleaks over the tree and history. The tools are
  pinned and checksum-verified. A failing check fails the build before deploy: for
  example, a RustSec advisory not reviewed in `deny.toml`, or a high or critical
  advisory in production npm dependencies ([security.md](security.md)).
- **CI/CD with a live check.** Jenkins runs the stages of `scripts/check.sh`, including
  a wasm size budget (the build fails above 520,000 bytes gzipped or 1,200,000 raw, a
  temporary ceiling until the client is split into one bundle per game family; the
  pull request check's build of 2026-12-18 was 418,075 bytes gzipped and 909,180 raw). On `main` it deploys `dist/` to Cloudflare Pages, checks that
  both production URLs serve the exact wasm it just built, and reports the result to
  GitHub as a commit status.

## Tests

There are two suites: the Rust workspace (`cargo test --workspace`) and the server
(Worker, Durable Objects and D1 in Miniflare; `scripts/check.sh --only server`). Their
current counts are in the log of the latest
[PR check](https://github.com/KaneNguyen03/retro-wasm-arcade/actions/workflows/check.yml)
run.

`scripts/check.sh` runs the full gate: clippy, guardrails, the security step, both test
suites, the release build with its size budget, the browser check at every viewport
and the online check. Jenkins polls `main` every five minutes and runs the same steps on
each new commit (a step whose tool is missing on the build agent is skipped with a
message; [details](build-and-deploy.md#cicd-with-jenkins)).
Every pull request runs the full `scripts/check.sh` on GitHub Actions, with no secrets and
no deploy ([details](build-and-deploy.md#pull-request-check-on-github-actions)).
How a change is written, reviewed and merged is in the README,
["How the code is written and reviewed"](../README.md#how-the-code-is-written-and-reviewed).

## Roadmap

- More card games on the shared rules crate `crates/cards`: Phỏm, Mậu binh and Xì dách
  ([plan](cards.md)); Solitaire's rules and a client played by tapping or dragging are in, unlisted.
- A new lobby.
- Bomb Factory, an arena game: its simulation and bots are in `crates/arena`
  ([ADR 0011](adr/0011-arena-lockstep-with-a-server-clock.md)), and its client is in the
  build, playable against one to three robots by keys or touch, unlisted
  (`src/games/bomb_factory.rs`); it is not in the lobby yet.
