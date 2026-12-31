# Neon Arcade

A free game hub that runs in the browser: eight games on one page and one on a page of
its own, two of them with online play. The hub is written in Rust and compiled to
WebAssembly.

**Play it: <https://arcade.tropicalphim.com>** (desktop, phone or tablet; no install, no sign-up)

<img src="docs/images/hook-miner.png" alt="Hook Miner: a hook swinging over ore and gems buried underground" width="49%"> <img src="docs/images/link-tiles.png" alt="Link Tiles: an 8x12 board of paired picture tiles, with one pair being joined" width="49%">
<img src="docs/images/tien-len-online.png" alt="An online Tiến lên room: your hand, another player and a bot" width="49%"> <img src="docs/images/poker.png" alt="Poker: a showdown against five bots" width="49%">

<sub>Hook Miner, Link Tiles, an online Tiến lên room and a Poker showdown. The screenshots come from the project's own browser check (headless Chromium, 1100x700); the online room ran against a local server.</sub>

## What you can play today

| Game | What it is | Online play |
| --- | --- | --- |
| Hook Miner | Swing a hook, reel in ore, and reach the level's goal before time runs out. | No |
| Link Tiles | Clear an 8x12 board by pairing tiles that a path with at most two turns can join. | No |
| Star Flock | An auto-firing glider against a sweeping flock of 24 creatures. | No |
| Tiến lên | The Vietnamese shedding card game, against bots (easy, normal, hard). | Public tables and private rooms |
| Poker | Texas Hold'em with practice chips, against bots. | Public tables and private rooms |
| Property board game (Cờ mua đất) | A dice and property board game in 3D for 2–4 seats (you against bots) on one device. Its lobby card opens a mode chooser, a page of its own (`pages/board/`), with two modes today, each a page of its own: Phố Nghề, a street of craftspeople, and Cờ Tỷ Phú: Đặc Nhiệm (a working title), the same street with special teams. | No |
| Bomb Factory | A beach arena game against one to three bots (easy, normal), each a sea animal with its own speed, balloon count and splash: drop water balloons, dodge their splashes and outlast the rest as the tide comes in ring by ring. | No |
| Xếp bài (Solitaire) | Klondike patience, draw one: every deal is one its hints can win; a hint costs 10 points of score, an undo 5. | No |
| Xì dách | The Vietnamese twenty-one against a dealer bot: ten hands with practice chips, xì bàng, xì dách and ngũ linh. | No |

- Lantern Quays, the earlier property game, is no longer on the lobby; a link to one of
  its open private rooms still works until it is removed.
- A finished run with a score above zero earns points for a weekly leaderboard, up to a
  daily cap; the server computes and records them.
- The arcade is in English and Vietnamese, and takes keyboard, mouse and touch.

## Build and run locally

You need Rust from rustup with the `wasm32-unknown-unknown` target,
[Trunk](https://trunkrs.dev) 0.21 or newer and Node.js 22.12 or newer
([requirements](docs/build-and-deploy.md#requirements)).

```sh
rustup target add wasm32-unknown-unknown
cargo install trunk --locked
trunk serve --open                        # the arcade on a local dev server
cargo test --workspace                    # native tests
scripts/check.sh --quick --skip-missing   # the gate at desktop size; a step whose tool is missing shows SKIPPED
scripts/check.sh                          # the full gate, as CI runs it
```

The full gate also needs clippy (`rustup component add clippy`), Chromium for the browser
checks and two security tools
([how to install them](docs/build-and-deploy.md#check-everything)).

The server runs locally too, with no Cloudflare account:

```sh
scripts/build-rules-wasm.sh    # the rules crates as wasm, for the server's tables
cd server
npm ci
npx wrangler d1 migrations apply DB --local
npx wrangler dev --local --ip 127.0.0.1 --var ALLOW_LOCALHOST:true    # http://127.0.0.1:8787
```

Then add `?api=http://127.0.0.1:8787` to the local page's address, or `?api=none` to play
with no server ([details](docs/backend.md#local-development-and-tests)).

## The tech

- **Client:** Rust (2021 edition) and [macroquad](https://macroquad.rs) 0.4, compiled
  to WebAssembly and built with Trunk. Every picture on screen is drawn in code (text
  uses a font file), and the sound is synthesised. The 3D property game is a page in
  three.js (`pages/`), built into the same `dist/`; its pictures are drawn in code too.
- **Shared rules crates:** the card rules (`crates/cards`) and the Lantern Quays rules
  (`crates/quays`) are Rust crates that run in the browser for offline play and, compiled
  to wasm, on the server for online play. The server has no second copy of a rule.
- **Server:** a TypeScript Cloudflare Worker with D1 for accounts and points, and one
  Durable Object per online table.
- **Hosting:** Cloudflare Pages for the static site. Site and server run on
  Cloudflare's free plan.
- **Server-checked scores:** the server recomputes points and caps each game's score and
  score per second. At an online table it deals the cards and checks every move.
- **CI:** GitHub Actions runs the full `scripts/check.sh` on every pull request: lint,
  a security step, the Rust and server tests, the release build with a wasm size budget,
  and a browser check in headless Chromium at four screen sizes. Jenkins builds and
  tests `main` and deploys the site; the server is deployed separately.

## How the code is written and reviewed

AI coding agents (Claude Code) write the code, the tests and the docs, this README
included. The owner sets the goals and priorities, plays the builds and gives feedback.
A coordinating agent, the owner's project bot, runs each change through the steps below.
They are the rule for every pull request the coordinating agent merges:

1. A coding agent does the work on a branch and opens a pull request.
2. A separate agent session, started only for the review, reviews the pull request's
   code.
3. Any change to the server, accounts, points, coins or tables also gets an independent
   AI security review ([process](docs/security.md)). Critical and high findings block
   the merge.
4. GitHub Actions runs the full `scripts/check.sh` on the pull request. The coordinating
   agent merges only when the run for the pull request's current head commit passed,
   after looking at the screenshots that run uploads. It merges to `main` itself, under
   the owner's standing approval, without waiting for the owner.
5. The owner and a small group of friends play-test the live site and report bugs.

One game, Lantern Quays, came from a collaborator's pull request
([#175](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/175)) that was merged
before review. It was reviewed after the merge and is being reworked. Since then every
pull request is reviewed before the coordinating agent merges it.

Review reports and their fixes are recorded in the pull requests' descriptions,
comments and commits, not always as GitHub reviews; for example
[#14](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/14),
[#17](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/17) and
[#20](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/20).
[AGENTS.md](AGENTS.md) and the skills in `.claude/skills/` hold the agents' working rules.

## Docs

The depth is in [docs/](docs/): start with the [engineering overview](docs/overview.md)
(the problem, the architecture diagram, how it is tested). Then
[architecture](docs/architecture.md) and [decisions](docs/adr/README.md),
[build and deploy](docs/build-and-deploy.md), [the server](docs/backend.md),
[online tables](docs/online-tables.md), [game services](docs/game-services.md)
(a real-time game's own Worker; not built yet), [card rules and bots](docs/cards.md),
[security](docs/security.md), [adding a game](docs/adding-a-game.md),
[art](docs/art-handoff.md), [assets](docs/assets.md) and the
[browser harness](tools/harness/README.md).

## Credits

- Font: [Be Vietnam Pro](https://github.com/bettergui/BeVietnamPro)
  SemiBold by the Be Vietnam Pro Project Authors, SIL Open Font License 1.1
  (`assets/fonts/OFL-BeVietnamPro.txt`), a Latin and Vietnamese subset
  (`docs/assets.md`).
- Sound and music: synthesised in `src/sound.rs`, made for this project.
- Bomb Factory's pictures (`assets/images/bomb_factory/`): made for this
  project with the open model FLUX.1-schnell (Apache-2.0) on Cloudflare's
  Workers AI; prompts and hashes in the folder's `manifest.json`
  (`docs/assets.md`).

- [three.js](https://github.com/mrdoob/three.js) 0.188.0, MIT, used by Phố Nghề; the
  build puts its licence text at `pho_nghe/licences.txt`.
- Phố Nghề (`pages/pho_nghe/`, `crates/street/`): by minh.sys (bnhminh1010), written
  with an AI assistant (Claude), under this repository's licence. Its rules grew from
  this repository's `crates/quays`.
- Cờ Tỷ Phú: Đặc Nhiệm, a working title (`pages/dac_nhiem/`): the same board, rules
  and bots with its own figures, made for this project by minh.sys (bnhminh1010) with
  AI assistants (Claude), under this repository's licence. It uses three.js 0.188.0;
  the build puts its licence text at `dac_nhiem/licences.txt`.

## Licence

[Apache License 2.0](LICENSE), with the copyright line in [NOTICE](NOTICE). Versions published before
the change of licence (the commit that replaced the MIT text in `LICENSE` with the Apache License 2.0)
were released under the MIT licence and stay available under it; versions from that commit on are
under Apache-2.0. The font in `assets/fonts/` keeps its own licence, the SIL Open Font License 1.1,
and three.js its MIT licence.
