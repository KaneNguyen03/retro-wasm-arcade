# Project notes

Background that is not obvious from the code: build quirks, the deploy path,
and what had and had not been verified when the art pass was merged
(2026-11-27). For what `scripts/check.sh` verifies now, see
`tools/harness/README.md`. `AGENTS.md` is the entry point; `docs/build-and-deploy.md` has the full build,
deploy and Jenkins instructions.

## Build facts that cost time to find
- Trunk always runs wasm-bindgen on a Rust project, and macroquad does not use wasm-bindgen. So the page source is `web/index.html` (not a root `index.html`), and `Trunk.toml` compiles the crate with a cargo `pre_build` hook and copies the wasm. `trunk serve --open` and `trunk build --release` still work. `WARN no rust project found` on every build is expected.
- The wasm is always built in release profile, also under `trunk serve`.
- JS loader: miniquad's own `gl.js`, vendored in `web/`. macroquad's `mq_js_bundle.js` throws a strict-mode error.
- High scores use localStorage through a small miniquad plugin, `web/arcade_storage.js`; no extra crate.
- Sound does not use macroquad's `audio` feature (it stays off in `Cargo.toml`): `src/sound.rs` synthesises the clips and `web/arcade_audio.js`, another miniquad plugin, plays them with Web Audio. This keeps quad-snd out of the wasm and lets the page unlock audio inside the first user gesture, which browsers require.
- The release profile uses `opt-level = "s"` (Cargo.toml): 707,574 bytes against 888,844 at `opt-level = 3`, measured 2026-11-27 on the lobby UI branch, with the same browser results (50 of 50) and frame times within the run-to-run noise of the software renderer, and the scripted players reaching the same endings in similar frame counts. Not measured on a real GPU.
- The font is a file: `web/index.html` copies `assets/fonts/` (with the licence) to `dist/fonts/`, and `common::load_files` fetches it, with the card strings, before the first frame (a failed fetch leaves macroquad's built-in font). Until 2026-11-29 the fonts were `include_bytes!`'d; as files the wasm is 46 KB smaller and the browser caches them apart from the code.
- The size budget (`scripts/check.sh`) is on the gzip -9 size, close to what Pages sends: `WASM_GZIP_BUDGET_BYTES` 520,000, with a raw ceiling `WASM_BUDGET_BYTES` of 1,200,000. The owner raised both on 2026-12-18 as a temporary bridge, so that Bomb Factory and the next card game can ship: the wasm was 418,075 compressed and 909,180 raw that day, 99.5% of the 420,000 it replaced (set in #18, where the fonts left the wasm: 345,050 compressed and 847,529 raw after that; the raw ceiling it replaced, 1,000,000, came in #17, at 918,163 raw). When the client is split into bundles, one ceiling per game bundle replaces the bridge.
- Since 2026-11-30 `dist/` gets `wasm-opt -Oz` (`scripts/wasm-opt.sh`, a Trunk `post_build` hook): 991,122 raw and 403,223 gzip before, 865,216 and 381,804 after, together with five sorts the client no longer links (Poker hand ranking, the side-pot caps, the Tiến lên suit order, the Poker hole cards, the Link Tiles fallback). The sizes in `target/` are cargo's, before wasm-opt.
- On macOS with Homebrew, Homebrew's `cargo` has no wasm32 std library, so rustup's shims must come first: `export PATH="$(brew --prefix rustup)/bin:$PATH"`. On a normal rustup install (for example Linux) this is not needed; just `rustup target add wasm32-unknown-unknown` and install trunk.
- macroquad 0.4.16 quirks worked around in the code: `Camera2D::from_display_rect` draws upside down (the camera is built by hand), and growing the font atlas mid-frame deletes the texture (glyph sizes are rasterised at frame start, see `prepare_fonts`).
- Trunk leaves an empty `dist/.trunk-lock` that gets published as a 0-byte file; harmless.

## Deploy
- `scripts/deploy.sh` is the single deploy path (builds, then `wrangler pages deploy dist --project-name neon-arcade --branch main`). It needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the environment; it also accepts the token under the name `CLOUDFLARE_API_KEY`. Export it only for `deploy.sh --skip-build`, after a build without it (`docs/build-and-deploy.md`). The token is account-scoped, so `wrangler whoami` may fail even though deploys work.
- Secrets live only in environment variables or Jenkins credentials (`cloudflare-api-token`, `cloudflare-account-id`). Never write them into the repo, logs or reports.
- The custom domain is one proxied CNAME, `arcade` -> `neon-arcade-f2w.pages.dev`.

## Verified, and not (art pass)
Last full check 2026-11-27 on branch `Kanenguyen03/arcade-build`, headless Chromium with SwiftShader on an aarch64 Linux server, wasm built from the PR head:
- 45 unit tests pass (`cargo test`), including the Link Tiles path rule, Tank Siege lives on two hits in one frame, the Hook Miner load at time-up, the menu grid at every window shape (no overlap, one column on phones, two on an upright tablet) and the end panel ignoring input for 0.3 s after it drops in. `scripts/test-deploy.sh` checks `deploy.sh` against a fake wrangler (a failed project list is not read as a missing project); Jenkins runs both.
- Desktop 1280x720, keyboard and mouse: menu and all five games render and play, scoring, pause and resume, game over in four games, Space held through a game end does not skip the panel, PLAY AGAIN and MENU, best scores survive a reload, console free of errors and warnings (no plugin name/version warnings from `arcade_storage.js`).
- Wins reached in the browser by scripted players: Link Tiles (reads tiles from pixels, two-turn beam seen) and Bomb Maze (a bot that simulates the Rust rules to plan, cleared the maze in 52 s of game time on a fixed seed). Both win panels captured.
- Emulated touch (CDP touch events) at phone portrait 390x844, phone landscape 844x390 and tablet portrait 768x1024, DPR 2: tap, d-pad plus FIRE held together, drag, BOMB button, panel buttons. Menu screenshots at ten window shapes, DPR 1 to 3.
- The browser scripts are not in the repo (the dev harness is meant to replace them). They step frames with a fake clock and `requestAnimationFrame`, because SwiftShader draws only a few frames a second and the hub clamps `dt` to 1/30 s; anything timed in wall-clock seconds sees slow motion.
- Not verified: frame rate on a real GPU or phone (the art author measured 60 fps on an Apple M4; software GL is too slow to say anything), real phones, iOS Safari, any browser but Chromium, real multi-touch hardware.

## Verified, and not (lobby UI)
Full `scripts/check.sh` on 2026-11-27, branch `KaneNguyen03/arcade-new-ui`, headless Chromium with SwiftShader: lint, 75 unit tests, build (wasm 875,495 bytes of the 900,000 budget; 786,299 before), browser 48 of 48 screens. The browser check now covers the lobby scrolled end to end at four sizes, Ranking, Shop, Profile with a Vietnamese nickname typed into the prompt, the settings sheet (every switch stored), the lobby and profile in Vietnamese after a reload, a 44 px minimum on every button, the pause sheet, and the results card with points banked, PLAY AGAIN on touch and LOBBY on the desktop.
Not verified: real phones and tablets, iOS Safari (the nickname `prompt`, safe-area insets on a real notch, audio), any browser but Chromium, a real GPU, how scrolling and the fling feel under a finger, reduced motion as seen by a person (only its stored setting is checked), and the sound.

## In progress (check git log and branches before assuming)
- Jenkins (self-hosted, localhost only, polling GitHub every 5 minutes); merges to `main` wait until it runs green.
- No human has looked at the new art and tuned it yet.

## macroquad patch (2026-11-28)

`Cargo.toml` has `[patch.crates-io]` pointing macroquad at upstream commit
8d602d3 (still version 0.4.16, same pinned miniquad 0.4.11, so `web/gl.js`
is unchanged). It fixes the font atlas row check (issue #1054): a glyph one
pixel short of a row's end doubled the atlas, and the repacking could do it
again in the same frame, up to 16384 px ("texImage2D: width or height out of
range" in the browser check). The build fetches that commit from GitHub;
remove the patch once a crates.io release includes the fix.
