#!/usr/bin/env bash
# npm ci runs without install scripts: esbuild's API finds its binary in the optional
# package for this platform, without its postinstall (https://esbuild.github.io/getting-started/#additional-npm-flags).
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-${TRUNK_STAGING_DIR:?}}"
cargo build --locked --profile rules --target wasm32-unknown-unknown -p street
for page in pages/*/; do
  name="$(basename "$page")"
  [[ "$name" == shared ]] && continue
  [[ -f "$page/build.mjs" ]] || continue
  [[ "$page/node_modules/.package-lock.json" -nt "$page/package-lock.json" ]] || npm ci --ignore-scripts --prefix "$page" --no-audit --no-fund
  wasm=target/wasm32-unknown-unknown/rules/street.wasm
  if [[ -f "$page/rules/Cargo.toml" ]]; then
    cargo build --locked --release --target wasm32-unknown-unknown --manifest-path "$page/rules/Cargo.toml" --target-dir target/pages
    wasm=target/pages/wasm32-unknown-unknown/release/quays_play.wasm
  fi
  node "$page/build.mjs" "$wasm" "$out/$name"
done
