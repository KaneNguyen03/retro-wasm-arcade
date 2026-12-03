#!/usr/bin/env bash
# Writes the files generated from crates/proto: server/src/gen/proto.ts,
# web/arcade_proto.js and server/test/fixtures/points.json.
#   scripts/gen-proto.sh          write them (then commit them)
#   scripts/gen-proto.sh --check  write nothing; exit 1 when one is out of date
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v brew >/dev/null 2>&1 && rustup_prefix="$(brew --prefix rustup 2>/dev/null)" \
  && [[ -d "$rustup_prefix/bin" ]]; then
  export PATH="$rustup_prefix/bin:$PATH"
fi
cargo run --quiet -p proto --example generate -- "$@"
