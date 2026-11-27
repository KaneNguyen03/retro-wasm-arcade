# Project notes

Background that is not obvious from the code: build quirks, the deploy path,
and what had and had not been verified when the first build was handed over
(2026-11-27). `AGENTS.md` is the entry point; `README.md` has the full build,
deploy and Jenkins instructions.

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
