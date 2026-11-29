# retro-wasm-arcade

Five original neon mini-games and the card game Tiến lên behind one lobby, written in Rust with
[macroquad](https://macroquad.rs) 0.4 and compiled to WebAssembly. Everything
is drawn with shape and text calls: there are no image files. Every sound is
synthesised in code at start-up; the one asset file is the display font
(see [Credits](#credits)).

| Game | Goal | Keyboard / mouse | Touch |
| --- | --- | --- | --- |
| Hook Miner | Grab ore with a swinging hook. A level lasts 45 s, or until the ore is gone; you move on if your score has reached the goal by then, and a load already on the hook at time-up still counts. Heavy loads reel in slowly. | Space or click | Tap |
| Tank Siege | Defend the reactor core from waves of four drones on a 13x13 factory floor of cargo containers (breakable), bulkheads (solid) and steam vents (cover). | WASD / arrows, Space | D-pad, FIRE |
| Link Tiles | Clear an 8x12 board by pairing tiles, sixteen different creatures and objects, that a path with at most two turns can join. | Click | Tap |
| Star Flock | Auto-firing glider against a sweeping flock of 24 creatures; power cells widen the shot to three beams. | A/D or arrows | Drag |
| Bomb Maze | Blast all three wisps in a 13x11 maze. Charges fuse for 2.5 s and reach two tiles. | WASD / arrows, Space | D-pad, BOMB |
| Poker | Texas Hold'em practice and online rooms: two private cards, five shared cards, practice chips only. | Click or tap actions |
| Tiến lên (TIEN LEN) | The Vietnamese shedding card game against three bots (easy, normal, hard): beat the play on the table or pass, be first out of cards. Practice for fun, nothing is wagered. Rules and variants in [docs/cards.md](docs/cards.md). | Click cards, PLAY / PASS / HINT; arrows, Up picks, Space plays, Down passes | Tap cards, PLAY / PASS / HINT |

The lobby has four sections: **Games** (a featured game with a live
preview, then a card per game with its best score and a NEW tag until it is
played), **Ranking** and **Shop** (previews of the weekly leaderboard and the
item shop; neither has a backend yet), and **Profile** (nickname, badge,
points, best score per game). Phones held upright get a bottom tab bar,
wider screens a side rail. The gear opens settings: sound effects, music,
glow, reduced motion and language (English or Vietnamese, from the
browser's language until chosen).

Finishing a run earns points (`src/points.rs`), shown in the top bar, on
the results card and on the profile. For now they are kept in this browser
only, can be lost or edited, and the interface says so; a server will hold
them once accounts exist.

In a game: `Esc` or the back arrow returns to the lobby, `R` or the restart
arrow restarts, `P` or the pause button opens the pause sheet (resume,
lobby, sound, music), and `1`-`5` start a game from the lobby. `M` cycles
sound (music and effects, effects only, off) and `G` turns the glow off and
on, everywhere. Sound starts after the first click, tap or key, as browsers
require. Best scores, points, the nickname and the settings are kept in
the browser's localStorage.

The glow is a bloom pass over the whole frame (bright pass, quarter-size
blur, additive composite and a vignette). It switches itself off for the
session on a device that cannot hold 40 frames a second with it.

![Lobby](docs/screenshots/menu.png)

<img src="docs/screenshots/phone-portrait-menu.png" alt="Lobby on a phone" width="195"> <img src="docs/screenshots/phone-portrait-settings-vi.png" alt="Settings in Vietnamese on a phone" width="195"> <img src="docs/screenshots/phone-portrait-results.png" alt="Results card on a phone" width="195">

## Requirements

- Rust with the `wasm32-unknown-unknown` target: `rustup target add wasm32-unknown-unknown`
- [Trunk](https://trunkrs.dev) 0.21 or newer: `brew install trunk` or `cargo install trunk --locked`

`cargo` must be the rustup-managed one, because a Homebrew `rust` install has
no wasm32 standard library. If `which cargo` prints `/opt/homebrew/bin/cargo`,
put rustup's shims first:

```sh
export PATH="$(brew --prefix rustup)/bin:$PATH"
```

## Run locally

```sh
trunk serve --open
```

## Production build

```sh
trunk build --release
```

The site is written to `dist/`: `index.html`, `gl.js`, `arcade_storage.js`,
`arcade_hooks.js`, `arcade_audio.js`, `retro-wasm-arcade.wasm` and
`fonts/` (the two fonts with their licences, fetched at start). It is fully
static.

## Tests

```sh
cargo test
```

The tests run natively and cover the link-tiles path rule (straight, one turn,
two turns, three turns rejected, outer ring, blocked), the rules of the
other four games, the menu grid at every window shape and the timing of the
game-over panel.

```sh
scripts/test-deploy.sh
```

runs `scripts/deploy.sh` against a fake wrangler: no network, nothing is
deployed. `scripts/check.sh` and Jenkins run both.

## Check everything

```sh
scripts/check.sh            # lint, cargo test, release build, browser check
scripts/check.sh --quick    # browser check on the desktop size only
```

The browser check drives the menu and every game in headless Chromium at
four screen sizes with keyboard, mouse and touch, and writes every screenshot
to one page, `harness-out/index.html`. It needs Node.js 20 or newer and, once
per machine, `(cd tools/harness && npm ci && npx playwright install chromium)`.
See [tools/harness/README.md](tools/harness/README.md), and
[docs/adding-a-game.md](docs/adding-a-game.md) for adding a game.

The `security` step (RustSec advisories, `npm audit`, lockfiles, script
origins, gitleaks) needs cargo-deny and gitleaks, installed once per machine
with `scripts/install-security-tools.sh` (pinned, checksum-verified binaries
in `~/.local/bin`). See [docs/security.md](docs/security.md).

## How the build works

macroquad does not use wasm-bindgen. Its wasm module imports its functions
from a small JavaScript loader (`gl.js`), while Trunk's built-in Rust pipeline
always runs wasm-bindgen and has no switch to skip it. So Trunk is used as the
dev server and bundler, and cargo does the compiling:

1. `Trunk.toml` has a `pre_build` hook that runs
   `cargo build --release --target wasm32-unknown-unknown`.
2. The page source is `web/index.html`, not a root `index.html`. Trunk adds
   its Rust pipeline whenever a `Cargo.toml` sits next to the page, so the
   page lives one directory down. Trunk prints `no rust project found` on
   every build; that is expected.
3. `web/index.html` uses `copy-file` links to put the `.wasm`, `web/gl.js`,
   `web/arcade_storage.js` and `web/arcade_hooks.js` into `dist/`.

Consequences worth knowing:

- The wasm is always built with the release profile, also under `trunk serve`.
  A debug macroquad build is too slow for 60 FPS.
- `web/gl.js` is miniquad's loader, copied unchanged from the `miniquad`
  0.4.11 crate (`js/gl.js`, MIT/Apache-2.0). It must match the miniquad
  version in `Cargo.lock`; copy it again after upgrading macroquad.
- `web/arcade_storage.js` is a miniquad plugin that gives the wasm two
  functions for integer values in localStorage. Native builds keep scores in
  memory only.
- `web/arcade_hooks.js` is a miniquad plugin for the browser check: it shows
  the running game's score and status as `window.arcade` and reads the
  `?game=`, `?seed=` and `?step=` URL parameters. Without a query string the
  game plays the same as without it.
- Copied files are not content-hashed, so serve `dist/` with revalidation
  (the default on the hosts below) rather than long-lived immutable caching.

## Deploy

`dist/` is a static site and every URL in it is relative, so it works from a
domain root or from a sub-path. The build machine needs rustup with the
wasm32 target and Trunk.

### Deploy to Cloudflare Pages

The live site is the Pages project `neon-arcade`:
<https://neon-arcade-f2w.pages.dev/> and, on the owner's domain,
<https://arcade.tropicalphim.com/>. It is published by Direct Upload from a
local build, so no Git remote is involved.

One command builds and deploys to production:

```sh
scripts/deploy.sh
```

It needs Node.js (for `npx wrangler`) and Cloudflare access, either of:

```sh
npx wrangler login                    # once, opens a browser
```

```sh
export CLOUDFLARE_API_TOKEN=...       # API token with Account > Cloudflare Pages > Edit
export CLOUDFLARE_ACCOUNT_ID=...
```

`CLOUDFLARE_API_KEY` is accepted as another name for the token. The script
runs these steps, which also work by hand:

```sh
trunk build --release
cp cloudflare/_headers dist/_headers
npx wrangler pages project create neon-arcade --production-branch main --force   # first deploy only
npx wrangler pages deploy dist --project-name neon-arcade --branch main
```

`--force` on `project create` makes wrangler 4.168 or newer create a real
Pages project instead of handing the request to Workers. `--branch main` is
the production branch; any other value, set with `CF_PAGES_BRANCH`, gives a
preview at `https://<branch>.neon-arcade-f2w.pages.dev`. `CF_PAGES_PROJECT`
deploys to a different project, and `--skip-build` uploads the existing
`dist/`.

`cloudflare/_headers` adds `X-Content-Type-Options` and `Referrer-Policy`. It
sets no `Cache-Control`: the file names are not content-hashed, and Pages'
default (`max-age=0, must-revalidate` with ETags) keeps the page and the wasm
in step after a deploy.

The custom domain is a Pages custom domain on the project plus one proxied
DNS record in the `tropicalphim.com` zone, `arcade CNAME
neon-arcade-f2w.pages.dev`. Both were created once and need nothing on later
deploys.

Everything here is on the Cloudflare Free plan: static requests and bandwidth
are unlimited, a site may hold 20,000 files of at most 25 MiB each (this one
has 6 files, 0.8 MB), and Direct Upload does not use the 500 builds per month
that Git-connected projects get. The site has no Pages Functions, so the
Workers request quota does not apply.

### CI/CD with Jenkins

The `Jenkinsfile` checks the toolchain, then runs the steps of
`scripts/check.sh` as stages (lint, `cargo test` and the deploy scripts'
tests, the arcade server's tests, `trunk build --release`, browser check,
online check), and on `main` only calls `scripts/deploy.sh --skip-build`,
the same deploy path as above, followed by
`scripts/check-live.sh --match-dist`: both production URLs must serve the
wasm that was just built, as `application/wasm`. A last stage, `Deploy API`,
deploys the arcade server (`scripts/deploy-api.sh`); it is skipped unless
the job's environment has `DEPLOY_API=true`, which the owner sets after
provisioning the server (`docs/backend.md`).

The pipeline reports each build to GitHub as a commit status on the commit
it built, context `jenkins/retro-wasm-arcade`: `pending` when the build
starts, then `success`, `failure` (failed or unstable) or `error` (aborted,
timed out), with the stage it stopped in. So a red build shows on the commit
and GitHub's "CI failed" event fires. The status has no link, as Jenkins
listens on localhost only. A status that cannot be posted (no network, a
token GitHub refuses) prints one `WARNING: GitHub commit status NOT posted`
line with the HTTP code and never fails the build: look for it in the log of
the first run. Two outcomes post nothing: a build that fails before or in
the checkout has no commit to report on, and a build killed with Jenkins
itself leaves `pending` on the commit.

The lint and browser stages skip with a message, and the build carries on,
when the agent lacks clippy or Chromium. To switch them on, run once as the
account Jenkins runs as: `rustup component add clippy` and, in a checkout,
`(cd tools/harness && npm ci && npx playwright install chromium)`. The
browser stage archives its report (`harness-out/index.html`) with the build.
The `Security` stage likewise skips its cargo-deny and gitleaks checks until
`scripts/install-security-tools.sh` has run once as that account; `npm audit`
and the other checks run regardless, and any finding fails the build before
Deploy.

Credentials (Manage Jenkins > Credentials), the first two of kind "Secret
text", the third "Username with password":

| ID | Value |
| --- | --- |
| `cloudflare-api-token` | API token with Account > Cloudflare Pages > Edit |
| `cloudflare-account-id` | The Cloudflare account ID |
| `github-kanenguyen03` | GitHub user name and, as the password, a token that may write commit statuses on this repository (classic: `repo:status` or `repo`; fine-grained: Commit statuses, read and write). Used for the commit status only |

Plugins: Pipeline (`workflow-aggregator`, which includes Declarative
Pipeline), Git, Credentials and Credentials Binding. Add Multibranch Pipeline
(`workflow-multibranch`) for a multibranch job.

Job: New Item > Pipeline, Definition "Pipeline script from SCM", SCM Git, the
repository URL, branch `*/main`, Script Path `Jenkinsfile`. A Multibranch
Pipeline job pointed at the same repository also works; it builds and tests
every branch and deploys only `main`.

The pipeline polls the repository every five minutes (`pollSCM` in the
`Jenkinsfile`), so Jenkins needs no inbound webhook and can listen on
localhost only. The trigger registers when the job has run once.

The agent that runs the job needs:

- a POSIX shell, `bash` and `git`
- rustup with the stable toolchain and `rustup target add wasm32-unknown-unknown`,
  with `cargo` in `PATH` (the pipeline adds `$HOME/.cargo/bin` and
  `$HOME/.local/bin` of the account Jenkins runs as)
- Trunk 0.21 or newer in `PATH`
- Node.js 20 or newer with `npx`
- a C compiler (`cc`), which `cargo test` needs to link the native tests
- `curl`, for the check of the live site after a deploy and the commit status
- outbound HTTPS to crates.io, registry.npmjs.org, api.cloudflare.com and
  api.github.com

### Vercel

Vercel's build image has no Rust toolchain, so install it in the build step.

- Framework preset: Other
- Build command:
  `curl https://sh.rustup.rs -sSf | sh -s -- -y --target wasm32-unknown-unknown && . "$HOME/.cargo/env" && cargo install trunk --locked && trunk build --release`
- Output directory: `dist`

Building locally and running `vercel deploy --prebuilt` or `vercel dist` avoids
compiling Trunk on every deploy.

### Netlify

Netlify's image includes rustup. Add a `netlify.toml`:

```toml
[build]
  command = "rustup target add wasm32-unknown-unknown && cargo install trunk --locked && trunk build --release"
  publish = "dist"
```

### GitHub Pages

A project site is served from `https://<user>.github.io/<repo>/`, so build
with that base path:

```sh
trunk build --release --public-url /<repo>/
```

Then publish `dist/` (for example with `actions/upload-pages-artifact` and
`actions/deploy-pages`, or by pushing `dist/` to a `gh-pages` branch). A user
site or a custom domain is served from `/` and needs no `--public-url`. Add an
empty `dist/.nojekyll` file if you publish from a branch.

## Layout

```
Cargo.toml
Trunk.toml
Jenkinsfile              CI: lint, test, server tests, build, browser and online checks, deploy main, verify live, deploy the server (off until enabled)
scripts/check.sh         the one check: lint, tests, server tests, build, browser and online checks
scripts/deploy-api.sh    deploy the arcade server (D1 migrations, then the Worker)
scripts/test-deploy-api.sh  tests deploy-api.sh against a fake wrangler
scripts/check-live.sh    is the deployed site serving the wasm?
scripts/new-game.sh      scaffold a new game
scripts/deploy.sh        build and deploy to Cloudflare Pages
scripts/test-deploy.sh   tests deploy.sh against a fake wrangler
scripts/guardrails.sh    asset rule and secret scan (lint step)
scripts/test-guardrails.sh  tests guardrails.sh on throwaway repos
scripts/security.sh      RustSec, npm audit, lockfiles, script origins, gitleaks (security step)
scripts/test-security.sh tests security.sh with planted secrets and vulnerable packages
scripts/install-security-tools.sh  cargo-deny and gitleaks, pinned and checksum-verified
cloudflare/_headers      response headers for Cloudflare Pages
web/index.html           page: full-viewport canvas, no scroll or zoom
web/gl.js                miniquad loader
web/arcade_storage.js    localStorage plugin
web/arcade_hooks.js      test hooks: window.arcade, ?game= ?seed= ?step= ?glow=
web/arcade_audio.js      Web Audio plugin: plays the synthesised clips, unlocks on the first gesture
web/arcade_device.js     browser language, reduced motion, safe-area insets, nickname prompt
web/arcade_net.js        the arcade server through fetch: API_BASE and GOOGLE_CLIENT_ID (both empty: no requests), the account and its key
src/main.rs              hub: screens, transitions, compact HUD, pause sheet, results card, touch pad
src/lobby.rs             lobby: top bar, tabs or rail, Games, Ranking, Shop, Profile, settings sheet
src/ui.rs                hub view in CSS px, taps with pressed states, scrolling, widgets, icons
src/i18n.rs              every UI string in English and Vietnamese, one table
src/points.rs            points: the Ledger interface and the local (this-device) ledger
src/online.rs            the server-backed ledger (local fallback), the live weekly board, the account card
src/device.rs            Rust side of web/arcade_device.js
src/art.rs               shape primitives (fans, rings, rounded rects, gradients) and Frame
src/common.rs            palette, view, clip, text and fonts (with the Vietnamese fallback), Fx, HighScore
src/post.rs              glow: bloom and vignette post-processing, auto-off when slow
src/sound.rs             sound effects and music loop, synthesised at start-up
assets/fonts/            the display font, the Vietnamese fallback and their licences (the only asset files; docs/assets.md)
src/harness.rs           Rust side of the test hooks
src/games/mod.rs         trait ArcadeGame and all(), the one list of games
src/games/contract.rs    tests every game in all() must pass
src/games/*.rs           hook_miner, tank_siege, link_tiles, star_flock, bomb_maze
tools/harness/           browser check and online check (Node + Playwright), see its README
server/                  the arcade server: Cloudflare Worker + D1, TypeScript, vitest; docs/backend.md
tools/templates/         what scripts/new-game.sh copies
docs/adding-a-game.md    how to add a game
docs/assets.md           which asset files are allowed (fonts, sounds) and where
```

## Credits

- Font: [Oxanium](https://github.com/sevmeyer/oxanium) Bold by Severin Meyer,
  SIL Open Font License 1.1 (`assets/fonts/OFL.txt`).
- Font for Vietnamese and other text beyond ASCII:
  [Chakra Petch](https://github.com/m4rc1e/Chakra-Petch) Bold by Cadson
  Demak, SIL Open Font License 1.1 (`assets/fonts/OFL-ChakraPetch.txt`),
  from https://github.com/google/fonts/tree/main/ofl/chakrapetch.
- Sound and music: synthesised in `src/sound.rs`, made for this project.
