#!/usr/bin/env bash
# Shrinks the arcade's wasm with Binaryen's wasm-opt -Oz. Trunk runs it as a
# post_build hook (Trunk.toml) on the copy in its staging directory, so
# target/ keeps cargo's own output and dist/ gets the optimised one.
# Trunk's own wasm-opt step (data-wasm-opt) belongs to its Rust pipeline,
# which this project does not use (see Trunk.toml).
#
#   scripts/wasm-opt.sh                 the wasm in $TRUNK_STAGING_DIR
#   scripts/wasm-opt.sh <file.wasm>     that file, in place (without --low-memory-unused)
#
# wasm-opt comes from Binaryen's prebuilt release at a pinned version, checked
# against the SHA-256 below before it is unpacked, and kept in
# $ARCADE_TOOLS_DIR (default ~/.cache/neon-arcade) with the checksum it was
# verified against; a cache with another checksum is fetched again. No sudo,
# no compile; one download per machine. To move to a newer version: change the version and
# every checksum in one commit, copied from the release's .sha256 files
# (https://github.com/WebAssembly/binaryen/releases).
set -euo pipefail

BINARYEN_VERSION=123
TOOLS="${ARCADE_TOOLS_DIR:-$HOME/.cache/neon-arcade}"
HOME_DIR="$TOOLS/binaryen-version_$BINARYEN_VERSION"
WASM_OPT="$HOME_DIR/bin/wasm-opt"

file="${1:-${TRUNK_STAGING_DIR:-}/retro-wasm-arcade.wasm}"
[[ -f "$file" ]] || { echo "wasm-opt.sh: no wasm at $file" >&2; exit 1; }

os="$(uname -s)"
arch="$(uname -m)"
case "$os/$arch" in
  Linux/x86_64) target=x86_64-linux; sha=e959f2170af4c20c552e9de3a0253704d6a9d2766e8fdb88e4d6ac4bae9388fe ;;
  Linux/aarch64 | Linux/arm64) target=aarch64-linux; sha=4b6bd61ba6cd3b18c993b4657d93426c782f9b91b74be0d38018cd8be1319376 ;;
  Darwin/arm64) target=arm64-macos; sha=74428be348c1a09863e7b642a1fa948cabf8ec9561052233d8288e941951725b ;;
  Darwin/x86_64) target=x86_64-macos; sha=cc18b14d2b673d9c66bf54f31ff2b0ceb23ba5132455b893965ae2792f9e00dd ;;
  *)
    echo "wasm-opt.sh: no pinned Binaryen for $os/$arch; unpack Binaryen version_$BINARYEN_VERSION into $HOME_DIR by hand" >&2
    exit 1
    ;;
esac

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

if [[ "$(cat "$HOME_DIR/.sha256" 2>/dev/null || true)" != "$sha" || ! -x "$WASM_OPT" ]]; then
  mkdir -p "$TOOLS"
  work="$(mktemp -d "$TOOLS/.binaryen.XXXXXX")"
  trap 'rm -rf "$work"' EXIT
  url="https://github.com/WebAssembly/binaryen/releases/download/version_$BINARYEN_VERSION/binaryen-version_$BINARYEN_VERSION-$target.tar.gz"
  echo "wasm-opt.sh: fetching Binaryen version_$BINARYEN_VERSION ($target)"
  curl -fsSL --retry 3 -o "$work/b.tgz" "$url"
  got="$(sha256 "$work/b.tgz")"
  if [[ "$got" != "$sha" ]]; then
    echo "wasm-opt.sh: checksum mismatch for $url" >&2
    echo "  expected $sha" >&2
    echo "  got      $got" >&2
    exit 1
  fi
  tar -xzf "$work/b.tgz" -C "$work"
  printf '%s\n' "$sha" >"$work/binaryen-version_$BINARYEN_VERSION/.sha256"
  rm -rf "$HOME_DIR.old"
  if [[ -e "$HOME_DIR" ]]; then mv "$HOME_DIR" "$HOME_DIR.old"; fi
  mv "$work/binaryen-version_$BINARYEN_VERSION" "$HOME_DIR"
  rm -rf "$HOME_DIR.old"
fi

# The features are rustc's defaults for wasm32-unknown-unknown
# (https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html);
# the stripped wasm has no target_features section for wasm-opt to read them from.
# --low-memory-unused assumes nothing lives in the first 1 KiB
# (https://github.com/WebAssembly/binaryen/blob/version_123/src/passes/OptimizeAddedConstants.cpp).
# Only the arcade's own wasm gets it: rust-lld puts the 1 MiB stack below
# the data, so only a stack that has already overflowed reaches that range,
# and the data is checked to start above it. A file given by hand goes
# without.
low=
if [[ $# -eq 0 ]]; then
  lowest="$("$HOME_DIR/bin/wasm-dis" "$file" | awk 'match($0, /^ \(data [^(]*\(i32\.const [0-9]+/) { v = substr($0, RSTART, RLENGTH); sub(/.*const /, "", v); if (m == "" || v + 0 < m) m = v + 0 } END { print m }')"
  if [[ -n "$lowest" && "$lowest" -ge 1024 ]]; then
    low=--low-memory-unused
  else
    echo "wasm-opt.sh: lowest data segment at ${lowest:-none}, not above the first 1 KiB: no --low-memory-unused"
  fi
fi
before="$(wc -c <"$file" | tr -d ' ')"
"$WASM_OPT" -Oz ${low:+"$low"} --converge \
  --enable-bulk-memory --enable-multivalue --enable-mutable-globals \
  --enable-nontrapping-float-to-int --enable-reference-types --enable-sign-ext \
  "$file" -o "$file.opt"
mv "$file.opt" "$file"
echo "wasm-opt.sh: $before -> $(wc -c <"$file" | tr -d ' ') bytes"
