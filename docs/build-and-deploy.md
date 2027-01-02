# Build, deploy and CI

How the arcade is built, tested, deployed to Cloudflare Pages and run by
Jenkins. The arcade server's own provisioning is in [backend.md](backend.md) and
[online-tables.md](online-tables.md).

## Requirements

- Rust with the `wasm32-unknown-unknown` target: `rustup target add wasm32-unknown-unknown`
- [Trunk](https://trunkrs.dev) 0.21 or newer: `brew install trunk` or `cargo install trunk --locked`
- Node.js 22.12 or newer, with npm: `trunk build` builds the pages in `pages/` with it (`scripts/build-pages.sh` runs `npm ci --ignore-scripts` and esbuild); `cargo test` runs the page's `flatten` (`web/arcade_net.js`) in it, and `scripts/check.sh` needs it (the server's pinned wrangler and miniflare need 22.12)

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

The site is written to `dist/`: `index.html`, `gl.js`, the `arcade_*.js`
plugins from `web/`, `retro-wasm-arcade.wasm` and `fonts/` (the font
and its licence, fetched at start). It is fully static.

## Tests

```sh
cargo test --workspace                 # the game, the cards crate, core-wasm
scripts/build-rules-wasm.sh && (cd server && npm ci && npm test)   # the rules wasm, then vitest in Miniflare
scripts/test-deploy.sh                 # deploy.sh against a fake wrangler
```

`scripts/test-deploy.sh` runs `scripts/deploy.sh` against a fake wrangler:
no network, nothing is deployed. `scripts/check.sh` and Jenkins run all of
these.

## Check everything

```sh
scripts/check.sh            # lint, security, Rust and server tests, release build, browser and online checks
scripts/check.sh --quick    # browser and online checks on the desktop size only
```

The browser check drives the menu and every game in headless Chromium at
four screen sizes with keyboard, mouse and touch, and writes every screenshot
to one page, `harness-out/index.html`. It needs Node.js 22.12 or newer and, once
per machine, `(cd tools/harness && npm ci && npx playwright install chromium)`.
See [tools/harness/README.md](../tools/harness/README.md), and
[adding-a-game.md](adding-a-game.md) for adding a game.

The `security` step (RustSec advisories, `npm audit`, lockfiles, script
origins, gitleaks) needs cargo-deny and gitleaks, installed once per machine
with `scripts/install-security-tools.sh` (pinned, checksum-verified binaries
in `~/.local/bin`). See [security.md](security.md).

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
3. `web/index.html` uses a `copy-file` link to put the `.wasm` into `dist/`,
   `<script data-trunk>` tags to put `web/gl.js` and the `web/arcade_*.js`
   plugins there under content-hashed names (`gl-<hex digits>.js`; the
   build step fails on one that is not), and a `copy-dir` link copies
   `assets/fonts/` to `dist/fonts/`.
4. A `post_build` hook runs `scripts/wasm-opt.sh`: Binaryen's `wasm-opt -Oz
   --low-memory-unused --converge` on the staged wasm (about 100 KB raw and
   15 KB gzip smaller; the two extra flags give about 3 KB of it, for about
   4 more seconds; Trunk's own `data-wasm-opt` is part of the Rust pipeline
   that is not used). `--low-memory-unused` goes only to the arcade's own
   wasm, and only while its lowest data segment starts at 1 KiB or above
   (`wasm-dis` reads it); `scripts/wasm-opt.sh <file.wasm>`, for a file
   given by hand, runs without it. The script
   downloads Binaryen at a pinned version once per machine into
   `~/.cache/neon-arcade` (`ARCADE_TOOLS_DIR`) and refuses it unless its
   SHA-256 matches the one written in the script. `target/` keeps cargo's
   unoptimised wasm; only `dist/` has the optimised one.

Consequences worth knowing:

- The wasm is always built with the release profile, also under `trunk serve`.
  A debug macroquad build is too slow for 60 FPS.
- `web/gl.js` is miniquad's loader, copied from the `miniquad` 0.4.11 crate
  (`js/gl.js`, MIT/Apache-2.0) with two changes: a `touchcancel` that cannot
  be cancelled is left alone, and a digit with Ctrl or Cmd held (the browser's
  zoom and tab keys) is not passed to the wasm
  (`tools/harness/lib/gl.test.js`). It must match the miniquad version in
  `Cargo.lock`; after upgrading macroquad copy it again and make both changes.
- `web/arcade_storage.js` is a miniquad plugin that gives the wasm two
  functions for integer values in localStorage. Native builds keep scores in
  memory only.
- `web/arcade_hooks.js` is a miniquad plugin for the browser check: it shows
  the running game's score and status as `window.arcade` and reads the
  `?game=`, `?seed=`, `?step=` and `?inset_t=`/`?inset_r=`/`?inset_b=`/`?inset_l=` URL parameters. Without a query string the
  game plays the same as without it.
- The page, the wasm and the other copied files are not content-hashed, so
  serve `dist/` with revalidation (the default on the hosts below) rather
  than long-lived immutable caching.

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
trunk build --release                 # first, in a shell without the token; on macOS put rustup's shims first ("Requirements")
export CLOUDFLARE_API_TOKEN=...       # API token with Account > Cloudflare Pages > Edit
export CLOUDFLARE_ACCOUNT_ID=...
scripts/deploy.sh --skip-build
unset CLOUDFLARE_API_TOKEN
```

With a token, build first and export it only for `deploy.sh --skip-build`: the
build runs code from npm and crates.io (esbuild, build scripts), and that code
can read every variable of its shell. Jenkins works the same way: its Deploy
stage gets the token and builds nothing. `trunk build` by hand needs rustup's
`cargo` first in `PATH`, which `scripts/deploy.sh` sets up itself when it
builds.

`deploy.sh --skip-build` still runs code from npm with the token: `npx`
fetches wrangler, at the exact version named in the script, if it is not in
its cache.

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

`cloudflare/_headers` adds `X-Content-Type-Options` and `Referrer-Policy`, and
one `Cache-Control`: `/choi/shared-<hash>.js`, the file the small games share
(three.js, their shell, the shape kit), may be kept for a year and is
`immutable`, because a new content gets a new name. A page from before a deploy
that asks for an old name may still get the old file for up to a week, because
Pages keeps old files in each data centre. Only when it is gone does the page
get the 404 page, which Pages sends with `no-store`, and then it shows its own
panel with "Tải lại"
([ADR 0018](adr/0018-small-games-in-one-package.md)). Every other file has no
`Cache-Control` rule: Pages' default (`max-age=0, must-revalidate` with
ETags) keeps the page and the wasm in step after a deploy. The custom domain's
zone raises that to its Browser Cache TTL, 4 hours, on the file types it
caches (`.js`, `.webp`, `.ttf`; not `.wasm`, `.json` or the page), and a
lower `max-age` in a header cannot undo it. So the scripts have
content-hashed names: a new page always names new ones. A picture changed
under the same name can show its old look for those 4 hours; the wasm reads
each picture's size when it loads, so nothing breaks. Rename a picture whose
new look must show at once. One gap is left: a phone that asks for a new
script name in the seconds before Pages serves the new deploy where it is
gets the page itself (Pages answers a missing path with `index.html`), keeps
it under that name for the same 4 hours, and fails to load until then. A
top-level `404.html` would answer such a path with an error instead, but also
every other unknown path, so there is none. Pages looks for the closest
`404.html` up the tree
(https://developers.cloudflare.com/pages/configuration/serving-pages/), so the
one the small games have, `dist/choi/404.html`, answers unknown paths under
`/choi/` only; its links are absolute paths because it is served at any depth.
Do not add a top-level one. Tested on a Pages preview on 2027-01-01: unknown
paths under `/choi/` at any depth answered 404 with this page and
`Cache-Control: no-store`; `/khong-co`, `/choix` and `/board/none` still
answered 200 with the lobby page; `/choi` redirected to `/choi/`. `/choi/`
expects the site at the root of its host, because its font and its 404 links
are absolute.

The custom domain is a Pages custom domain on the project plus one proxied
DNS record in the `tropicalphim.com` zone, `arcade CNAME
neon-arcade-f2w.pages.dev`. Both were created once and need nothing on later
deploys.

Everything here is on the Cloudflare Free plan: static requests and bandwidth
are unlimited, a site may hold 20,000 files of at most 25 MiB each (this one
has a dozen or so files and a wasm under the budget in `scripts/check.sh`),
and Direct Upload does not use the 500 builds per month that Git-connected
projects get. The site has no Pages Functions, so the
Workers request quota does not apply.

### Pull request check on GitHub Actions

`.github/workflows/check.yml` runs two jobs, and a pull request needs both
green, every part of `pictures` included. `pictures` builds only the small games (no Rust) and runs
`tools/harness/small-games.js`: it opens every game of
`pages/choi/client/games.js` in headless Chromium, takes the pictures its
file in `tools/harness/small/` asks for (artifacts `small-games-pictures-1`
to `-8`, kept 7 days), and fails on a page or console error, a lost picture, a page
that scrolls, a game that does not start at the first tap or a frame in which
nothing was drawn. It also plays each game: a scripted run to the results
card, pause, the best score and the sound switch, and for the first game of
each part today's round and the challenge link of its card; the last part also checks
that a second game does not download the shared file again and that a page
without it shows its panel
([ADR 0018](adr/0018-small-games-in-one-package.md) lists every reason it fails). It runs as eight parts side by side, `pictures
(1)` to `pictures (8)`, each with a limit of 25 minutes: `--part 2/8` plays
the games of that part only, dealt out by their place in `games.js`
(`tools/harness/lib/parts.js`), and the last part also checks the home page
and makes the link previews of the committed covers (`committed/previews/` in
its artifact). A game's part makes its cover and its link preview (`covers/`, `previews/`).
Without `--part` the script plays everything. `check` runs the full `scripts/check.sh` (lint,
security, test, server, build, browser, online; no step skipped). Both run on every
pull request to `main`: when it is opened, reopened, marked ready for review
and on each push to it. It can also be started by hand on any branch
(Actions > PR check > Run workflow, or `gh workflow run check.yml --ref
<branch>`). A newer push to the same pull request cancels the run still going.
It checks GitHub's merge of the pull request into `main` as `main` was at
that push. It is a check only: it uses no secrets, its token may only read
the repository, it runs for `pull_request` (never `pull_request_target`),
and it never deploys, publishes, comments or pushes. Code in a pull request,
a fork's included, can read the public repository and the caches of `main`,
and write only its run's artifact and its own pull request's caches.
Jenkins stays the build and the only deploy of `main`.

The runner is a fresh GitHub-hosted Ubuntu 24.04 (x86-64). The workflow
installs, before the check:

| Tool | Version | Where the version comes from |
| --- | --- | --- |
| Rust, clippy, `wasm32-unknown-unknown` | stable | rustup, as on Jenkins; the repository pins no toolchain |
| Node.js | 26.13.1 | `NODE_VERSION` in the workflow; the projects need 20 or newer |
| Trunk | 0.22.2 | `TRUNK_VERSION` and its SHA-256 in the workflow, from the release's `.sha256` file |
| cargo-deny, gitleaks | 0.22.2, 8.30.1 | `scripts/install-security-tools.sh` (checksum-verified) |
| Playwright and its Chromium | 1.65.1 | `tools/harness/package-lock.json`, then `npx playwright install --with-deps chromium` |
| Binaryen | version_123 | `scripts/wasm-opt.sh` fetches it during the build |

Actions are pinned to a commit with the version in a comment; to move one,
change the commit and the comment together. The cargo registry and `target/`
are cached by the hash of `Cargo.lock` and the Rust version, and npm's
download cache by the two `package-lock.json` files; `npm ci` and cargo still
run every time, so a cache only saves downloads and compiling. A pull
request's cache is its own; a run started by hand on `main` writes a cache
every pull request can start from.

The run's result shows on the pull request (check `PR check / check`).
Only a run for the pull request's current head commit, started by
`pull_request`, says anything about it: one for an earlier push, or one
started by hand, does not. A pull request is ready to merge only when that
run passed; a failed run uploads its screenshots too. The report,
`harness-out/` (the contact sheets with every screenshot, the online report
in `online/`, `results.json`), is uploaded as the artifact `harness-out` of
that same run, kept 7 days, whether the check passed or failed. It exists
only once the browser or online step has run: a run that stopped before
(during setup, or with a failed build) has no artifact, and its log says why.

```sh
head=$(gh pr view <number> --json headRefOid -q .headRefOid)
gh run list --workflow check.yml --event pull_request --commit "$head"   # the run for that commit
gh run download <run-id> -n harness-out -D harness-out                   # its report
gh run view <run-id> --log-failed                                        # the failing step's log
```

The report is written by the pull request's own code. For a pull request
from someone outside the project, look at the PNG files and
`results.json` rather than opening `index.html` in a browser with scripts on.

### Nightly fuzz on GitHub Actions

`.github/workflows/fuzz-nightly.yml` runs the bot squad (`docs/fuzz.md`,
"The nightly run"): the Rust fuzz and the server fuzz with many more hands
and a new seed each night. It runs every night on `main`, or by hand from
`main` (Actions > Nightly fuzz > Run workflow, or `gh workflow run
fuzz-nightly.yml`), with the seed and sizes as inputs.

- Triggers: `schedule` and `workflow_dispatch` only.
- Permissions: `contents: read`; no secrets; the checkout keeps no
  credentials.
- It stops after 50 minutes, and each fuzz step has its own limit inside
  that.
- On a failure or a cancelled run it uploads the artifact
  `fuzz-failures` (14 days).
- It never deploys, publishes, comments or pushes.
- It shares the PR check's pinned actions and Node version. It keeps a
  cargo cache of its own (`fuzz-cargo-*`), and `actions/setup-node` saves
  its npm download cache under `main`.
- Check it with `gh run list -w fuzz-nightly.yml`: GitHub emails a failed
  night only to whoever last changed its cron line.
- About 15 minutes a night, free on a public repository.

### CI/CD with Jenkins

The `Jenkinsfile` checks the toolchain, then runs the steps of
`scripts/check.sh` as stages (lint, security, `cargo test` and the deploy scripts'
tests, the arcade server's tests, `trunk build --release`, browser check,
online check), and on `main` only calls `scripts/deploy.sh --skip-build`,
the same deploy path as above, followed by
`scripts/check-live.sh --match-dist`: both production URLs must serve the
wasm and the scripts that were just built, the wasm as `application/wasm`,
and no browser may keep the page, the wasm or a script whose name is not
content-hashed (`Cache-Control` `max-age` above 0). A last stage, `Deploy API`,
deploys the arcade server (`scripts/deploy-api.sh`); it is skipped unless
the job's environment has `DEPLOY_API=true`, which the owner sets after
provisioning the server (`docs/backend.md`). The database id is not in the
repository: the stage reads it from the credential `d1-database-id`.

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
Deploy. Its secret scan reads the whole history of the commit it builds
(`SECURITY_HISTORY=1`), not the other branches Jenkins fetches as `origin/*`.

Credentials (Manage Jenkins > Credentials), the first two of kind "Secret
text", the third "Username with password":

| ID | Value |
| --- | --- |
| `cloudflare-api-token` | API token with Account > Cloudflare Pages > Edit |
| `cloudflare-account-id` | The Cloudflare account ID |
| `d1-database-id` | Secret text: the production D1 database's id. Only the `Deploy API` stage reads it, as `D1_DATABASE_ID`; needed only with `DEPLOY_API=true` (`docs/backend.md`, "Provisioning and deploy") |
| `github-kanenguyen03` | GitHub user name and, as the password, a token that may write commit statuses on this repository (classic: `repo:status` or `repo`; fine-grained: Commit statuses, read and write). Used for the commit status only |

The `Deploy API` stage binds `d1-database-id` in its steps
(`withCredentials`), not in its `environment` block, so a job with
`DEPLOY_API` off needs no such credential.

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
- Node.js 22.12 or newer with `npx`
- a C compiler (`cc`), which `cargo test` needs to link the native tests
- `curl`, for the check of the live site after a deploy, the commit status
  and the one-time Binaryen download of `scripts/wasm-opt.sh`
- outbound HTTPS to crates.io, registry.npmjs.org, api.cloudflare.com,
  api.github.com, github.com and release-assets.githubusercontent.com (the
  Binaryen release, once per agent)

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
Jenkinsfile              CI: lint, security, test, server tests, build, browser and online checks, deploy main, verify live, deploy the server (off until enabled)
.github/workflows/check.yml  the pull request check: scripts/check.sh on GitHub Actions, no secrets, no deploy
tools/harness/small-games.js  pictures of every small game in headless Chromium; the pull request check's second job, in eight parts, artifacts small-games-pictures-1 to -8
.github/workflows/fuzz-nightly.yml  the nightly fuzz (docs/fuzz.md): read-only, no secrets, no deploy
scripts/check.sh         the one check: lint, security, tests, server tests, build, browser and online checks
scripts/deploy-api.sh    deploy the arcade server (D1 migrations, then the Worker); needs D1_DATABASE_ID
scripts/deploy-api-poc.sh  deploy the online tables' PoC server (--env poc; docs/online-tables.md); needs D1_DATABASE_ID_POC
scripts/deploy-api-d1.sh   sourced by both: checks the database id and writes the config wrangler gets (docs/backend.md)
scripts/build-rules-wasm.sh  build the card rules to server/src/core.wasm for the online tables
scripts/test-deploy-api.sh  tests deploy-api.sh and deploy-api-poc.sh against a fake wrangler
scripts/deploy-arena.sh  deploy the bomb arena's game service, its PoC twin only (--poc; docs/online-tables.md, "The PoC environment")
scripts/test-deploy-arena.sh  tests deploy-arena.sh against a fake wrangler and rules build
scripts/build-pages.sh   builds the games that are pages of their own (pages/) into dist/; a Trunk post_build hook
scripts/pages-check.sh   syntax-checks the pages' scripts at any depth (syntax) and holds every built page to its size ceiling (sizes); check.sh calls it
scripts/test-pages-check.sh  tests pages-check.sh on throwaway trees
scripts/check-live.sh    is the deployed site serving the wasm, and can no browser keep stale scripts?
scripts/test-check-live.sh  tests check-live.sh's header and page reading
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
web/arcade_hooks.js      test hooks: window.arcade, ?game= ?seed= ?step= ?inset_*=
web/arcade_audio.js      Web Audio plugin: plays the synthesised clips, unlocks on the first gesture
web/arcade_sheet.js      the page's dialogs (ask, confirm, notice, copy) in place of the browser's alert, confirm and prompt
web/arcade_device.js     browser language (and <html lang>), reduced motion, safe-area insets, nickname sheet, the loading error
web/arcade_net.js        the arcade server through fetch: API_BASE (the server; empty means points stay on the device) and GOOGLE_CLIENT_ID, the account and its key
src/main.rs              hub: screens, transitions, compact HUD, pause sheet, results card, touch pad
src/hud.rs               in-game screen layout: HUD, touch pad, field and status panel
src/lobby.rs             lobby: top bar, tabs or rail, Games, Ranking, Profile, settings sheet
src/ui.rs                hub view in CSS px, taps with pressed states, scrolling, widgets, icons
src/i18n.rs              every UI string in English and Vietnamese: the compiled table, and the card screens' strings fetched from i18n/
src/points.rs            points: the Ledger interface and the local (this-device) ledger
src/online.rs            the server-backed ledger (local fallback), the live weekly board, the account card
src/device.rs            Rust side of web/arcade_device.js
src/art.rs               shape primitives (fans, rings, rounded rects, gradients) and Frame
src/common.rs            palette, view, clip, text and the font, Fx, HighScore
src/sound.rs             sound effects and music loop, synthesised at start-up
assets/fonts/            the font (Be Vietnam Pro SemiBold, a subset) and its licence (docs/assets.md)
assets/i18n/             the card screens' strings, cards.en.json and cards.vi.json (docs/adr/0008)
pages/board/             the property board game's mode chooser: lists the game pages below (client/modes.js)
pages/pho_nghe/          the property game in 3D, Phố Nghề: a page in three.js (docs/adr/0015)
pages/dac_nhiem/         the same game with special-team figures
pages/shared/            board, rules wrapper, bots, scenery and page template of both
pages/choi/              the small games at /choi/: one package, its list in client/games.js (docs/adr/0018)
crates/street/           its rules and bots, for the page and the server
crates/street-page/      their interface for the pages, built to wasm
crates/boards/           the rules of the two-person board games, cờ caro first (docs/adr/0019)
src/page_card.rs         the lobby's cards for what is a page of its own: the board game, the small games
src/harness.rs           Rust side of the test hooks
src/games/mod.rs         trait ArcadeGame and all(), the one list of the hub's games
src/games/contract.rs    tests every game in all() must pass
src/games/*.rs           hook_miner, link_tiles, star_flock, tien_len, poker,
                         bomb_factory, solitaire, xi_dach
src/tables.rs            the online tables' client (lobby, waiting room, table views)
src/card_ui.rs           card-table widgets both card games share
web/arcade_tables.js     WebSocket plugin for the online tables
crates/cards/            card rules (Tiến lên, Poker, bots), no_std, no macroquad; docs/cards.md
crates/core-wasm/       the same rules as a small wasm interface for the server's tables
crates/core/             the server's decisions (each game's limits, the judge of a run), in that wasm
tools/harness/           browser check and online check (Node + Playwright), see its README
server/                  the arcade server: Cloudflare Worker + D1, TypeScript, vitest; docs/backend.md
tools/templates/         what scripts/new-game.sh copies
tools/architecture/      the architecture check (lint step) and its self-test; docs/architecture.md
.coderabbit.yaml         CodeRabbit review settings (advisory, not a required check)
docs/architecture.md     layers, allowed dependencies, side effects, known debts
docs/adr/                architecture decision records
docs/adding-a-game.md    how to add a game
docs/assets.md           which asset files are allowed (fonts, sounds) and where
```
