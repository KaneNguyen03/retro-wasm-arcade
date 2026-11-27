# Neon Arcade: notes for agents

Handoff notes written 2026-11-27 by the agent that coordinated the first build. README.md has the full build, deploy and Jenkins instructions; this file is the context that is not obvious from the code.

## What this is
- One Rust crate (2021 edition, `macroquad` 0.4) compiled to `wasm32-unknown-unknown`: a menu plus five mini-games in a single binary, switched without a page reload.
- Games: Hook Miner, Tank Siege, Link Tiles, Star Flock, Bomb Maze (`src/games/*.rs`, trait `ArcadeGame` in `src/games/mod.rs`, hub state machine in `src/main.rs`, shared UI/particles/high scores in `src/common.rs`).
- Zero assets by design: everything is drawn with macroquad shape and text calls. No image, font or audio files. Everything must stay free of paid services.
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
- Verified in headless Chromium: menu, all five games taking keyboard, mouse and emulated touch input, scoring, game over, return to menu, best scores surviving a reload, both live URLs serving the wasm as `application/wasm`. 39 unit tests pass (`cargo test`), including the Link Tiles path rule (at most two turns, outer ring allowed).
- Not verified: 60 FPS on a real GPU (45 frames/s measured under software rendering), real phones and iOS Safari, the win screens of Bomb Maze and Link Tiles in a browser (unit-tested only).

## In progress when this was written (check git log and branches before assuming)
- Art upgrade on branch `Kanenguyen03/arcade-build` (local to the owner's Mac until merged): redrawn characters, animation, screen shake, per-game backgrounds, animated menu previews.
- Jenkins was being installed on the owner's Mac (localhost only, polling GitHub every 5 minutes). The `Jenkinsfile` on `main` had passed a syntax check but not a real run.
- No independent code review has been done yet.
