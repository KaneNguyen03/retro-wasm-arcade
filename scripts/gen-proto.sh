#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v brew >/dev/null 2>&1 && rustup_prefix="$(brew --prefix rustup 2>/dev/null)" \
  && [[ -d "$rustup_prefix/bin" ]]; then
  export PATH="$rustup_prefix/bin:$PATH"
fi
cargo run --quiet -p proto --example generate -- "$@"
