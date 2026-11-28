#!/usr/bin/env bash
# Installs the tools of the security step (scripts/security.sh) for the
# current user, into ~/.local/bin: prebuilt release binaries at pinned
# versions, each checked against the SHA-256 written below before anything is
# unpacked. No sudo, no compile. Run it once per machine (or per Jenkins agent,
# as the account Jenkins runs as); it does nothing for a tool already at the
# pinned version.
#
#   scripts/install-security-tools.sh            install or update
#   scripts/install-security-tools.sh --print    show versions and paths only
#
# To move to a newer version: change the version and every checksum below in
# one commit, copied from the release's own checksum files
# (cargo-deny-<v>-<target>.tar.gz.sha256, gitleaks_<v>_checksums.txt).
#
# cargo-deny, not cargo-audit: both read the RustSec advisory database, but
# cargo-audit publishes no checksums for its binaries.
# npm audit comes with Node.js and needs no install.
set -euo pipefail

CARGO_DENY_VERSION=0.22.2
GITLEAKS_VERSION=8.30.1
BIN="${SECURITY_TOOLS_BIN:-$HOME/.local/bin}"

os="$(uname -s)"
arch="$(uname -m)"
case "$os/$arch" in
  Linux/x86_64)
    deny_target=x86_64-unknown-linux-musl
    deny_sha=9f831cfb5d03a5093c0810091a7bd3b5e4724a1288cbe5718d8ce8cef2590adf
    leaks_target=linux_x64
    leaks_sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
    ;;
  Linux/aarch64 | Linux/arm64)
    deny_target=aarch64-unknown-linux-musl
    deny_sha=e35a08517fd126a360361b316af76fbbbb55e608ce765010a9b5a537851b80fd
    leaks_target=linux_arm64
    leaks_sha=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080
    ;;
  Darwin/arm64)
    deny_target=aarch64-apple-darwin
    deny_sha=901e729e66a544985d85762b75d6e109e06a67372c8176a4faf7ef30ec2468cd
    leaks_target=darwin_arm64
    leaks_sha=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5
    ;;
  *)
    echo "No pinned binaries for $os/$arch. Install by hand:" >&2
    echo "  cargo install --locked cargo-deny@$CARGO_DENY_VERSION" >&2
    echo "  gitleaks $GITLEAKS_VERSION from https://github.com/gitleaks/gitleaks/releases" >&2
    exit 1
    ;;
esac

version_of() { "$1" --version 2>/dev/null | head -n1 || true; }

if [[ "${1:-}" == --print ]]; then
  echo "cargo-deny: $(version_of "$BIN/cargo-deny") ($BIN/cargo-deny; pinned $CARGO_DENY_VERSION)"
  echo "gitleaks:   $(version_of "$BIN/gitleaks") ($BIN/gitleaks; pinned $GITLEAKS_VERSION)"
  exit 0
fi

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# Downloads $1 to $2 and refuses it unless its SHA-256 is $3.
fetch() {
  curl -fsSL --retry 3 -o "$2" "$1"
  local got
  got="$(sha256 "$2")"
  if [[ "$got" != "$3" ]]; then
    echo "  x checksum mismatch for $1" >&2
    echo "    expected $3" >&2
    echo "    got      $got" >&2
    exit 1
  fi
}

mkdir -p "$BIN"
work="$(mktemp -d "${TMPDIR:-/tmp}/security-tools.XXXXXX")"
trap 'rm -rf "$work"' EXIT

if [[ "$(version_of "$BIN/cargo-deny")" == *" $CARGO_DENY_VERSION"* ]]; then
  echo "cargo-deny $CARGO_DENY_VERSION already in $BIN"
else
  name="cargo-deny-$CARGO_DENY_VERSION-$deny_target"
  fetch "https://github.com/EmbarkStudios/cargo-deny/releases/download/$CARGO_DENY_VERSION/$name.tar.gz" "$work/deny.tgz" "$deny_sha"
  mkdir "$work/deny"
  tar -xzf "$work/deny.tgz" -C "$work/deny"
  install -m 0755 "$work/deny/$name/cargo-deny" "$BIN/cargo-deny"
  echo "installed $(version_of "$BIN/cargo-deny") in $BIN (sha256 verified)"
fi

if [[ "$(version_of "$BIN/gitleaks")" == *"$GITLEAKS_VERSION"* ]]; then
  echo "gitleaks $GITLEAKS_VERSION already in $BIN"
else
  fetch "https://github.com/gitleaks/gitleaks/releases/download/v$GITLEAKS_VERSION/gitleaks_${GITLEAKS_VERSION}_$leaks_target.tar.gz" "$work/leaks.tgz" "$leaks_sha"
  mkdir "$work/leaks"
  tar -xzf "$work/leaks.tgz" -C "$work/leaks" gitleaks
  install -m 0755 "$work/leaks/gitleaks" "$BIN/gitleaks"
  echo "installed gitleaks $(version_of "$BIN/gitleaks") in $BIN (sha256 verified)"
fi

case ":$PATH:" in
  *":$BIN:"*) ;;
  *) echo "note: $BIN is not on PATH; scripts/security.sh also looks there" ;;
esac
