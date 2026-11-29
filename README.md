# Neon Arcade

A neon browser arcade with five original action games and online Tiến lên and Poker
tables. It is written in Rust, compiled to WebAssembly, and every pixel is drawn by code.

**Play it: <https://arcade.tropicalphim.com>** (desktop, phone or tablet; no install, no sign-up)

<img src="docs/images/lobby.jpg" alt="The lobby: a featured game with a live preview and a card per game" width="100%">

<img src="docs/images/tien-len-online.jpg" alt="An online Tiến lên table with a bot and another player" width="49%"> <img src="docs/images/tank-siege.jpg" alt="Tank Siege: a factory floor of crates, bulkheads and steam vents" width="49%">

<sub>Screenshots come from the project's own browser check (headless Chromium, 1100x700).</sub>

## What it is

One page holds a lobby and seven games. You switch between them without a page reload.

| Game | In one line |
| --- | --- |
| Hook Miner | Swing a hook, reel in ore, and reach the level's goal before time runs out. |
| Tank Siege | Defend a reactor core from waves of drones on a 13x13 factory floor. |
| Link Tiles | Clear an 8x12 board by pairing tiles that a path with at most two turns can join. |
| Star Flock | An auto-firing glider against a sweeping flock of 24 creatures. |
| Bomb Maze | Blast three wisps out of a 13x11 maze with timed charges. |
| Tiến lên | The Vietnamese shedding card game, against bots (easy, normal, hard) or online. |
| Poker | Texas Hold'em with practice chips, against bots or online. |

- **Online card tables.** You can take a seat at a public table, or open a private
  room and share its link. The host picks the bots, their level and the house rules.
  The server deals the cards and checks every move.
- **Points and a weekly leaderboard.** Every finished run earns points, and the server
  records them. Coins are earned free and cannot be bought, sold or sent to another
  player ([why](docs/backend.md#coins-are-not-money)).
- **No image assets.** Every sprite, card and background is drawn with shape and text
  calls, and the sound is synthesised at start-up. The only asset files are two
  open-licence fonts. A guardrail in CI fails the build if an image file appears
  outside `docs/`.
- **English and Vietnamese,** with layouts for phone portrait, phone landscape, tablet
  and desktop, and keyboard, mouse and touch input.

The games are original designs in familiar arcade genres. None of them copies an
existing commercial game.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    client["Rust + macroquad client<br/>(wasm32, built with Trunk)<br/>lobby, 7 games, UI"]
    plugins["JS plugins<br/>storage, audio, net, WebSocket"]
    client <--> plugins
  end

  rules["crates/cards<br/>no_std rules engine<br/>Tiến lên, Poker, bots"]
  rules -- "linked into" --> client
  rules -- "cards-wasm" --> rwasm["cards.wasm"]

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
  table --> d1

  subgraph CI["Jenkins (separate machine)"]
    jobs["lint, security, tests,<br/>build, browser check"]
  end
  gh["GitHub"] -- "polls main" --> jobs
  jobs -- "deploy dist/,<br/>verify live wasm" --> pages
  jobs -- "commit status" --> gh
```

- **One rules engine, two runtimes.** The card rules live in `crates/cards`, a
  dependency-free `no_std` crate. The client links it directly for offline play.
  `crates/cards-wasm` compiles the same crate to a small C-like WebAssembly interface,
  and the Worker's `CardTable` Durable Object loads that module. The server has no
  TypeScript copy of any rule.
- **Server-authoritative tables.** Each table is a Durable Object that holds its seats,
  a secret seed and the moves so far. After an eviction it rebuilds the hand by
  replaying the moves from the seed. A single function, `viewFor`, writes everything a
  client sees, so no other hand, the seed or the deck order can reach a client.
- **Static front end.** The site has no server-side rendering: Pages serves `dist/`
  as it is. When no server is configured, the game keeps points on the device and the
  UI says so.

More detail: [docs/backend.md](docs/backend.md) covers the API, accounts, caps and the
data model. [docs/online-tables.md](docs/online-tables.md) covers the protocol, the
state machine and the free-plan budget. [docs/cards.md](docs/cards.md) covers the
rules crate and the bots.

## Tech stack

| Area | Tools |
| --- | --- |
| Client | Rust (2021 edition), [macroquad](https://macroquad.rs) 0.4, `wasm32-unknown-unknown`, [Trunk](https://trunkrs.dev), a few small JS plugins (no wasm-bindgen) |
| Rules | `crates/cards` (`no_std`, no dependencies), `crates/cards-wasm` for the server |
| Server | TypeScript on Cloudflare Workers, D1 (SQLite), Durable Objects with the WebSocket Hibernation API, optional Google sign-in |
| Hosting | Cloudflare Pages and Workers, on the free plan |
| Testing | `cargo test`, property tests against an independent oracle, vitest in Miniflare (`@cloudflare/vitest-plugin`), Playwright with headless Chromium |
| Security | cargo-deny (RustSec), `npm audit`, gitleaks, guardrail scripts |
| CI/CD | Jenkins (declarative `Jenkinsfile`), GitHub commit statuses |

## Engineering highlights

- **Shared rules, verified twice.** The bots and the move validator for Tiến lên and
  Poker run unchanged in the browser and on the server. A parity test replays 60 whole
  hands played natively through the server's wasm build and compares every verdict,
  every bot choice and every intermediate state. Property tests play 1,500 seeded hands
  and check every offered move against an independent oracle.
- **Anti-abuse on a free plan.** The server recomputes points and caps each game's
  score and score per second, so a forged run cannot pass those caps. Tables
  rate-limit joins, messages and wrong room codes. They cap hands per account, per
  address and overall. They write to storage only when state changes. A test measures
  storage writes per hand (59 for Tiến lên, 21 for six-seat Poker). With the global cap
  of 1,100 hands a day, the tables stay under the free plan's 100,000 daily writes.
  [Abuse limits](docs/online-tables.md#abuse-limits) and
  [what is and is not protected](docs/backend.md#what-is-and-is-not-protected) list the
  details.
- **A browser harness with deterministic runs.** `tools/harness` drives the lobby and
  every game in headless Chromium at four main viewports, plus three landscape edge
  cases, with keyboard, mouse and touch. URL hooks (`?game=`, `?seed=`, `?step=`) make
  each run repeat exactly. The harness fails any tap target under 44 CSS px. It writes
  every screenshot, grouped by viewport, to one HTML report. An online pass runs the
  same checks against a local `wrangler dev` and sits two browser pages at one table.
- **A wasm size budget.** The build fails if the game's wasm grows past 1,000,000
  bytes (`WASM_BUDGET_BYTES` in `scripts/check.sh`). The live wasm was 920,767 bytes
  on 2026-11-29.
- **Supply chain and secrets.** One step (`scripts/security.sh`) runs RustSec
  advisories through cargo-deny, `npm audit` on every lockfile, a lockfile check, an
  allow-list of script origins and gitleaks over the tree and history. The tools are
  pinned and checksum-verified. Any finding fails the build before deploy
  ([docs/security.md](docs/security.md)).
- **CI/CD with a live check.** Jenkins runs the same stages as `scripts/check.sh`. On
  `main` it deploys `dist/` to Cloudflare Pages, then checks that both production URLs
  serve the exact wasm it just built. It reports the result to GitHub as a commit
  status.

## Quality

### Tests

Counts from `origin/main` at `ca86e9a`, run on 2026-11-29:

| Suite | Command | Result |
| --- | --- | --- |
| Rust workspace (game, `cards`, `cards-wasm`) | `cargo test --workspace` | 241 passed, 0 failed (166 game, 70 `cards`, 5 `cards-wasm`) |
| Server (Worker, Durable Objects, D1 in Miniflare) | `cd server && npm test` | 192 passed in 14 files, 0 failed |

`scripts/check.sh` runs the full gate: clippy, guardrails, the security step, both test
suites, the release build with its size budget, the browser check at every viewport
and the online check. Jenkins runs the same steps as stages on every push.

### How the code is written and reviewed

AI coding agents (Claude Code) write the code, and the owner directs and reviews every
change. Each pull request goes through these steps before the owner merges it:

1. The agent works on a branch and runs `scripts/check.sh` until it passes. It then
   looks at the harness report for every screen it changed, at all four sizes.
2. A separate agent session does an independent code review.
3. Any change to the server, accounts, points, coins or CI also gets an independent
   security review ([process](docs/security.md)). Critical and high findings block
   the merge.
4. The owner play-tests the change before merging.

[AGENTS.md](AGENTS.md) and the skills in `.claude/skills/` hold the agents' working
rules and procedures (verify a change, fix a bug, add a game, security review).

## Run locally

You need Rust with the `wasm32-unknown-unknown` target and
[Trunk](https://trunkrs.dev) 0.21 or newer.

```sh
rustup target add wasm32-unknown-unknown
cargo install trunk --locked
trunk serve --open           # dev server; the wasm is always a release build
cargo test --workspace       # native tests, a few seconds once built
scripts/check.sh --quick     # the full gate, browser check at desktop size only
```

`cargo` must come from rustup, because Homebrew's `rust` has no wasm32 standard
library. To run the server locally, see
[docs/backend.md](docs/backend.md#local-development-and-tests).
[docs/build-and-deploy.md](docs/build-and-deploy.md) covers the build pipeline,
deploying to Pages and the Jenkins setup.

## Docs

| Topic | Where |
| --- | --- |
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

- More Vietnamese card games: Phỏm, Mậu binh, Xì dách; also Solitaire.
- A new lobby.

## Credits

- Font: [Oxanium](https://github.com/sevmeyer/oxanium) Bold by Severin Meyer,
  SIL Open Font License 1.1 (`assets/fonts/OFL.txt`).
- Font for Vietnamese and other text beyond ASCII:
  [Chakra Petch](https://github.com/m4rc1e/Chakra-Petch) Bold by Cadson
  Demak, SIL Open Font License 1.1 (`assets/fonts/OFL-ChakraPetch.txt`),
  from https://github.com/google/fonts/tree/main/ofl/chakrapetch.
- Sound and music: synthesised in `src/sound.rs`, made for this project.

## Licence

[MIT](LICENSE). The fonts in `assets/fonts/` keep their own SIL Open Font Licence.
