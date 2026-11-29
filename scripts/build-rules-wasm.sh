#!/usr/bin/env bash
# Builds the card rules (crates/cards, through crates/cards-wasm) to
# WebAssembly for the online tables' Durable Object: server/src/tables/cards.wasm
# (git-ignored; built again by scripts/check.sh, the browser check's online
# step and scripts/deploy-api.sh). See docs/online-tables.md.
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v brew >/dev/null 2>&1 && rustup_prefix="$(brew --prefix rustup 2>/dev/null)" \
  && [[ -d "$rustup_prefix/bin" ]]; then
  export PATH="$rustup_prefix/bin:$PATH"
fi
# The "rules" profile (root Cargo.toml): the card code at full speed.
cargo build --quiet -p cards-wasm --target wasm32-unknown-unknown --profile rules
out=server/src/tables/cards.wasm
cp target/wasm32-unknown-unknown/rules/cards_wasm.wasm "$out.tmp"
mv "$out.tmp" "$out"
echo "built $out ($(wc -c <"$out" | tr -d ' ') bytes)"
