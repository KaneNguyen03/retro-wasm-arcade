# Neon Arcade: notes for agents

Handoff notes written 2026-11-27 by the agent that coordinated the first build. README.md has the full build, deploy and Jenkins instructions; this file is the context that is not obvious from the code.

## What this is
- One Rust crate (2021 edition, `macroquad` 0.4) compiled to `wasm32-unknown-unknown`: a menu plus five mini-games in a single binary, switched without a page reload.
- Games: Hook Miner, Tank Siege, Link Tiles, Star Flock, Bomb Maze (`src/games/*.rs`, trait `ArcadeGame` in `src/games/mod.rs`, hub state machine in `src/main.rs`, shared UI/particles/high scores in `src/common.rs`).
- Zero assets by design: everything is drawn with macroquad shape and text calls. No image, font or audio files. Everything must stay free of paid services.
- Art: `src/art.rs` holds the shape primitives every sprite is built from (fans, rings, rounded rects, gradients, glows) and `Frame`, the sprite transform (`Frame::new/facing/stretched`, `sub` for child parts). They write stack arrays straight into macroquad's batch, so drawing allocates nothing. Each game has its own palette constants, an `Fx` (particles, pop-ups, shake, flash) and a pure `preview()` drawn live on its menu card. Conventions (never `draw_circle`/`draw_poly`, outline-then-fill, `art::hash` for fixed scenery, timing values, `label(format_args!..)` for per-frame text) are in `docs/art-handoff.md`; keep them.
- Live at https://arcade.tropicalphim.com and https://neon-arcade-f2w.pages.dev (Cloudflare Pages project `neon-arcade`, free plan, Direct Upload).
- GitHub: `KaneNguyen03/retro-wasm-arcade` (private), default branch `main`.

## Owner's decisions so far
- The owner writes in Vietnamese or English; answer in the language they used.
- The games are original games in familiar arcade genres. They must not copy the names, characters, art, levels or look of existing commercial games. The owner asked for closer look-alikes and that was declined; keep designs original.
- Hosting: Cloudflare Pages free plan, on the subdomain `arcade.tropicalphim.com`. The apex `tropicalphim.com` serves a different live site and must not be touched.
- CI/CD goal: Jenkins builds, tests and deploys on pushes to `main`. GitHub pushes use the personal account KaneNguyen03.
- Art direction: more detailed, animated, code-drawn art with more game feel. No sprite files.

## Build facts that cost time to find
- Trunk always runs wasm-bindgen on a Rust project, and macroquad does not use wasm-bindgen. So the page source is `web/index.html` (not a root `index.html`), and `Trunk.toml` compiles the crate with a cargo `pre_build` hook and copies the wasm. `trunk serve --open` and `trunk build --release` still work. `WARN no rust project found` on every build is expected.
- The wasm is always built in release profile, also under `trunk serve`.
- JS loader: miniquad's own `gl.js`, vendored in `web/`. macroquad's `mq_js_bundle.js` throws a strict-mode error.
- High scores use localStorage through a small miniquad plugin, `web/arcade_storage.js`; no extra crate.
- On the owner's Mac, Homebrew's `cargo` has no wasm32 std library, so rustup's shims must come first: `export PATH="$(brew --prefix rustup)/bin:$PATH"`. On a normal rustup install (for example Linux) this is not needed; just `rustup target add wasm32-unknown-unknown` and install trunk.
- macroquad 0.4.16 quirks worked around in the code: `Camera2D::from_display_rect` draws upside down (the camera is built by hand), and growing the font atlas mid-frame deletes the texture (glyph sizes are rasterised at frame start, see `prepare_fonts`).
- Trunk leaves an empty `dist/.trunk-lock` that gets published as a 0-byte file; harmless.

## Deploy
- `scripts/deploy.sh` is the single deploy path (builds, then `wrangler pages deploy dist --project-name neon-arcade --branch main`). It needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the environment; it also accepts the token under the name `CLOUDFLARE_API_KEY`. The token is account-scoped, so `wrangler whoami` may fail even though deploys work.
- Secrets live only in environment variables or Jenkins credentials (`cloudflare-api-token`, `cloudflare-account-id`). Never write them into the repo, logs or reports.
- The custom domain is one proxied CNAME, `arcade` -> `neon-arcade-f2w.pages.dev`.

## Verified, and not
Last full check 2026-11-27 on branch `Kanenguyen03/arcade-build`, headless Chromium with SwiftShader on an aarch64 Linux server, wasm built from the PR head:
- 45 unit tests pass (`cargo test`), including the Link Tiles path rule, Tank Siege lives on two hits in one frame, the Hook Miner load at time-up, the menu grid at every window shape (no overlap, one column on phones, two on an upright tablet) and the end panel ignoring input for 0.3 s after it drops in. `scripts/test-deploy.sh` checks `deploy.sh` against a fake wrangler (a failed project list is not read as a missing project); Jenkins runs both.
- Desktop 1280x720, keyboard and mouse: menu and all five games render and play, scoring, pause and resume, game over in four games, Space held through a game end does not skip the panel, PLAY AGAIN and MENU, best scores survive a reload, console free of errors and warnings (no plugin name/version warnings from `arcade_storage.js`).
- Wins reached in the browser by scripted players: Link Tiles (reads tiles from pixels, two-turn beam seen) and Bomb Maze (a bot that simulates the Rust rules to plan, cleared the maze in 52 s of game time on a fixed seed). Both win panels captured.
- Emulated touch (CDP touch events) at phone portrait 390x844, phone landscape 844x390 and tablet portrait 768x1024, DPR 2: tap, d-pad plus FIRE held together, drag, BOMB button, panel buttons. Menu screenshots at ten window shapes, DPR 1 to 3.
- The browser scripts are not in the repo (the dev harness is meant to replace them). They step frames with a fake clock and `requestAnimationFrame`, because SwiftShader draws only a few frames a second and the hub clamps `dt` to 1/30 s; anything timed in wall-clock seconds sees slow motion.
- Not verified: frame rate on a real GPU or phone (the art author measured 60 fps on an Apple M4; software GL is too slow to say anything), real phones, iOS Safari, any browser but Chromium, real multi-touch hardware.

## In progress (check git log and branches before assuming)
- Jenkins on the owner's Mac (localhost, polling GitHub every 5 minutes); merges to `main` wait until it runs green.
- A dev harness (`scripts/check.sh`, `tools/harness/`) is being built on branch `KaneNguyen03/arcade-dev-harness`.
- No human has looked at the new art and tuned it yet.
