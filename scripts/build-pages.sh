#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-${TRUNK_STAGING_DIR:?}}"
page=pages/thien_nien_ky_41
[[ "$page/node_modules/.package-lock.json" -nt "$page/package-lock.json" ]] || npm ci --prefix "$page" --no-audit --no-fund
cargo build --release --target wasm32-unknown-unknown --manifest-path "$page/rules/Cargo.toml" --target-dir target/pages
node "$page/build.mjs" target/pages/wasm32-unknown-unknown/release/quays_play.wasm "$out/thien_nien_ky_41"
