# Neon Arcade

A six-game browser arcade with online Tiến lên, Poker and Lantern Quays.
The client is Rust compiled to WebAssembly and draws every pixel in code.
The server is a TypeScript Cloudflare Worker with one Durable Object per table. That
object runs the same Rust rules engine, compiled to wasm, so the server deals the cards
and checks every move. AI coding agents (Claude Code) write the code under the owner's
direction ([how](#how-the-code-is-written-and-reviewed)).

**Play it: <https://arcade.tropicalphim.com>** (desktop, phone or tablet; no install, no sign-up)

<img src="docs/images/lobby.png" alt="The lobby: a featured game with a live preview and a card for each other game" width="100%">

<img src="docs/images/tien-len-online.jpg" alt="An online Tiến lên table with classic cards, a bot and another player" width="49%"> <img src="docs/images/link-tiles.jpg" alt="Link Tiles: an 8x12 board of paired picture tiles" width="49%">

<sub>Screenshots come from the project's own browser check (headless Chromium, 1100x700).</sub>

## What it is

One page holds a lobby and six games. You switch between them without a page reload.

| Game | In one line |
| --- | --- |
| Hook Miner | Swing a hook, reel in ore, and reach the level's goal before time runs out. |
| Link Tiles | Clear an 8x12 board by pairing tiles that a path with at most two turns can join. |
| Star Flock | An auto-firing glider against a sweeping flock of 24 creatures. |
| Tiến lên | The Vietnamese shedding card game, against bots (easy, normal, hard) or online. |
| Poker | Texas Hold'em with practice chips, against bots or online. |
| [Lantern Quays](docs/lantern-quays.md) | Roll two dice, buy city lots, build hotels and collect rent. Play with 2–4 players on one device or in a private online room. |

- **Lantern Quays.** Select people and bots on one device, or invite friends by link
  or room code. Up to four players compete for the most wealth over 12 rounds.
  The first seat earns a local run score. Private rooms are practice.
- **Online card tables.** You can take a seat at a public table, or open a private
  room and share its link. The host picks the bots, their level, the practice amounts
  and, for Tiến lên, the house rules.
  The server deals the cards and checks every move.
- **Points and a weekly leaderboard.** Every finished run with a score above zero earns
  points, and the server records them. Coins are earned free and cannot be bought, sold or sent to another
  player ([why](docs/backend.md#coins-are-not-money)).
- **No image assets.** Every sprite, card and background is drawn with shape and text
  calls, and the sound is synthesised at start-up. The only asset files are two
  open-licence fonts. A guardrail in CI fails the build if an image file appears
  outside `docs/`.
- **English and Vietnamese,** with layouts for phone portrait, phone landscape, tablet
  and desktop, and keyboard, mouse and touch input.
- **Keyboard shortcuts:** in a game, Esc goes back to the lobby and P pauses (play
  again is on the pause sheet); in the lobby, 1-6 start a game; anywhere, M cycles the sound.

The arcade designs use familiar mechanics with original artwork, maps and themes.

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

Layers, allowed dependencies and known debts: [docs/architecture.md](docs/architecture.md);
decisions: [docs/adr/](docs/adr/README.md).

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
  ([abuse limits](docs/online-tables.md#abuse-limits),
  [what is and is not protected](docs/backend.md#what-is-and-is-not-protected)).
- **A browser harness with deterministic runs.** `tools/harness` drives the lobby and
  every game in headless Chromium at four main viewports, plus three landscape edge
  cases, with keyboard, mouse and touch. URL hooks (`?game=`, `?seed=`, `?step=`) make
  each run repeat exactly. The harness fails any tap target under 44 CSS px. It writes
  every screenshot, grouped by viewport, to one HTML report. An online pass runs the
  same checks against a local `wrangler dev` and sits two browser pages at one table.
- **Supply chain and secrets.** One step (`scripts/security.sh`) runs RustSec
  advisories through cargo-deny, `npm audit` on every lockfile, a lockfile check, an
  allow-list of script origins and gitleaks over the tree and history. The tools are
  pinned and checksum-verified. A failing check fails the build before deploy: for
  example, a RustSec advisory not reviewed in `deny.toml`, or a high or critical
  advisory in production npm dependencies ([docs/security.md](docs/security.md)).
- **CI/CD with a live check.** Jenkins runs the stages of `scripts/check.sh`, including
  a wasm size budget (the build fails above 420,000 bytes gzipped or 1,000,000 raw; the
  live wasm was 380,406 bytes gzipped and 935,260 raw on 2026-11-29). On `main` it deploys `dist/` to Cloudflare Pages, checks that
  both production URLs serve the exact wasm it just built, and reports the result to
  GitHub as a commit status.

## Quality

### Tests

Run on 2026-11-29: the Rust suite at commit [`f0bf5ac`](https://github.com/KaneNguyen03/retro-wasm-arcade/commit/f0bf5ac), the server suite at [`ca86e9a`](https://github.com/KaneNguyen03/retro-wasm-arcade/commit/ca86e9a) (`server/` has not changed since):

| Suite | Command | Result |
| --- | --- | --- |
| Rust workspace (game, `cards`, `core-wasm`) | `cargo test --workspace` | 261 passed, 0 failed (184 game, 72 `cards`, 5 `core-wasm`) |
| Server (Worker, Durable Objects, D1 in Miniflare) | `scripts/check.sh --only server` | 192 passed in 14 files, 0 failed |

`scripts/check.sh` runs the full gate: clippy, guardrails, the security step, both test
suites, the release build with its size budget, the browser check at every viewport
and the online check. Jenkins polls `main` every five minutes and runs the same steps on
each new commit (a step whose tool is missing on the build agent is skipped with a
message; [details](docs/build-and-deploy.md#cicd-with-jenkins)).
Every pull request runs the full `scripts/check.sh` on GitHub Actions, with no secrets and
no deploy ([details](docs/build-and-deploy.md#pull-request-check-on-github-actions)).

### How the code is written and reviewed

AI coding agents (Claude Code) write the code, the tests and the docs, this README
included. The owner sets the goals and priorities, plays the builds and gives feedback.
A coordinating agent, the owner's project bot, runs each change through these steps:

1. It dispatches the work to a coding agent, which works on a branch and runs
   `scripts/check.sh`, including the browser harness, until it passes.
2. A separate agent session, started only for the review, reviews the code of every
   pull request.
3. Any change to the server, accounts, points, coins or tables also gets an independent
   AI security review ([process](docs/security.md)). Critical and high findings block
   the merge.
4. GitHub Actions runs the full `scripts/check.sh` on the pull request, browser and
   online checks included. The coordinating agent merges only when the run for the pull
   request's current head commit passed, after looking at the screenshots in the harness
   report that run uploads. It merges to `main` itself, under the owner's standing process, without waiting for
   the owner.
5. The owner and a small group of friends play-test the live site and report bugs.

Review reports and their fixes are recorded in the pull requests' descriptions,
comments and commits, not always as GitHub reviews; for example
[#14](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/14),
[#17](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/17) and
[#20](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/20).

[AGENTS.md](AGENTS.md) and the skills in `.claude/skills/` hold the agents' working
rules and procedures (verify a change, fix a bug, add a game, security review).

## Run locally

You need Rust with the `wasm32-unknown-unknown` target,
[Trunk](https://trunkrs.dev) 0.21 or newer and Node.js 20 or newer: `cargo test`
runs the page's `flatten` in it, and `scripts/check.sh` (even `--quick`) needs it.

```sh
rustup target add wasm32-unknown-unknown
cargo install trunk --locked
trunk serve --open           # dev server; the wasm is always a release build
cargo test --workspace       # native tests, a few seconds once built
scripts/check.sh --quick --skip-missing  # the gate at desktop size; steps whose tools are missing show SKIPPED
```

The full gate also needs Chromium for the browser and online
checks (`(cd tools/harness && npm ci && npx playwright install chromium)`), clippy, and
cargo-deny and gitleaks (`scripts/install-security-tools.sh`); see
[docs/build-and-deploy.md](docs/build-and-deploy.md#check-everything).

`cargo` must come from rustup
([requirements](docs/build-and-deploy.md#requirements)). To run the server locally, see
[docs/backend.md](docs/backend.md#local-development-and-tests).
[docs/build-and-deploy.md](docs/build-and-deploy.md) covers the build pipeline,
deploying to Pages and the Jenkins setup.

## Docs

| Topic | Where |
| --- | --- |
| Architecture: layers, allowed dependencies, known debts | [docs/architecture.md](docs/architecture.md), decisions in [docs/adr/](docs/adr/README.md) |
| Build, deploy, Jenkins, repository layout | [docs/build-and-deploy.md](docs/build-and-deploy.md) |
| Arcade server: API, accounts, points, coins | [docs/backend.md](docs/backend.md) |
| Online tables: protocol, limits, deploy | [docs/online-tables.md](docs/online-tables.md) |
| Card rules, variants, bots | [docs/cards.md](docs/cards.md) |
| Security process and tooling | [docs/security.md](docs/security.md) |
| Adding a game | [docs/adding-a-game.md](docs/adding-a-game.md) |
| Art direction and drawing conventions | [docs/art-handoff.md](docs/art-handoff.md) |
| Asset rules (fonts, sounds) | [docs/assets.md](docs/assets.md) |
| Browser harness | [tools/harness/README.md](tools/harness/README.md) |

## Roadmap

- More card games on the shared rules crate `crates/cards`: Phỏm, Mậu binh, Xì dách
  and Solitaire ([plan](docs/cards.md)).
- A new lobby.

## Credits

- Font: [Be Vietnam Pro](https://github.com/bettergui/BeVietnamPro)
  SemiBold by the Be Vietnam Pro Project Authors, SIL Open Font License 1.1
  (`assets/fonts/OFL-BeVietnamPro.txt`), a Latin and Vietnamese subset
  (`docs/assets.md`).
- Sound and music: synthesised in `src/sound.rs`, made for this project.

## Licence

[MIT](LICENSE). The font in `assets/fonts/` keeps its own licence, the SIL Open Font License 1.1.
