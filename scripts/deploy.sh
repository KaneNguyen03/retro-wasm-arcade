#!/usr/bin/env bash
# Build the arcade and publish dist/ to Cloudflare Pages (Direct Upload).
# Used by people at a terminal and by the Jenkinsfile.
#
#   scripts/deploy.sh               build, then deploy
#   scripts/deploy.sh --skip-build  deploy the dist/ that is already there
#
# Auth, first match wins:
#   CLOUDFLARE_API_TOKEN (+ CLOUDFLARE_ACCOUNT_ID)   API token, for CI
#   CLOUDFLARE_API_KEY   (+ CLOUDFLARE_ACCOUNT_ID)   same token under the other name
#   a previous `npx wrangler login`                  browser sign-in
#
# Optional: CF_PAGES_PROJECT (default neon-arcade), CF_PAGES_BRANCH (default
# main, the production branch), WRANGLER (default "npx --yes wrangler@4").
set -euo pipefail

PROJECT="${CF_PAGES_PROJECT:-neon-arcade}"
BRANCH="${CF_PAGES_BRANCH:-main}"
read -r -a WRANGLER <<<"${WRANGLER:-npx --yes wrangler@4}"

SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    *) echo "usage: scripts/deploy.sh [--skip-build]" >&2; exit 2 ;;
  esac
done

cd "$(dirname "$0")/.."

# wrangler treats CLOUDFLARE_API_KEY as a legacy global key that needs an
# email. Without an email it can only be an API token, so pass it on as one.
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" && -n "${CLOUDFLARE_API_KEY:-}" && -z "${CLOUDFLARE_EMAIL:-}" ]]; then
  export CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_KEY"
  unset CLOUDFLARE_API_KEY
fi

if [[ -n "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  if [[ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
    echo "error: CLOUDFLARE_ACCOUNT_ID must be set together with the API token." >&2
    exit 1
  fi
elif "${WRANGLER[@]}" whoami 2>&1 | grep -q "not authenticated"; then
  # `wrangler whoami` exits 0 when signed out, so match its message.
  echo "error: not signed in to Cloudflare." >&2
  echo "Run 'npx wrangler login' once, or set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID." >&2
  exit 1
fi

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  # A Homebrew rustup keeps its shims out of PATH; see README "Requirements".
  if command -v brew >/dev/null 2>&1 && rustup_prefix="$(brew --prefix rustup 2>/dev/null)" \
    && [[ -d "$rustup_prefix/bin" ]]; then
    export PATH="$rustup_prefix/bin:$PATH"
  fi
  trunk build --release
fi

if [[ ! -f dist/index.html ]]; then
  echo "error: dist/index.html is missing; run without --skip-build." >&2
  exit 1
fi
cp cloudflare/_headers dist/_headers

# `pages deploy` cannot create a project without a prompt, so create it here.
# --force: wrangler 4.168 hands `pages project create` to Workers and fails
# for a plain asset directory; its own error names --force as the way to get
# a real Pages project.
if ! "${WRANGLER[@]}" pages project list | grep -Eq "(^|[^A-Za-z0-9-])${PROJECT}([^A-Za-z0-9-]|\$)"; then
  "${WRANGLER[@]}" pages project create "$PROJECT" --production-branch "$BRANCH" --force
fi

"${WRANGLER[@]}" pages deploy dist --project-name "$PROJECT" --branch "$BRANCH" --commit-dirty=true
