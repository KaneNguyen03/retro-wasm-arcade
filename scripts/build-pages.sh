#!/usr/bin/env bash
# npm ci runs without install scripts: esbuild's API finds its binary in the optional
# package for this platform, without its postinstall (https://esbuild.github.io/getting-started/#additional-npm-flags).
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-${TRUNK_STAGING_DIR:?}}"
page=pages/pho_nghe
[[ "$page/node_modules/.package-lock.json" -nt "$page/package-lock.json" ]] || npm ci --ignore-scripts --prefix "$page" --no-audit --no-fund
cargo build --locked --profile rules --target wasm32-unknown-unknown -p street
for theme in "$page"/client/themes/*/; do
  theme="$(basename "$theme")"
  node "$page/build.mjs" target/wasm32-unknown-unknown/rules/street.wasm "$theme" "$out/$theme"
done
