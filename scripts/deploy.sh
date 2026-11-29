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
# main, the production branch), WRANGLER (default "npx --yes wrangler@4.168.0").
set -euo pipefail

PROJECT="${CF_PAGES_PROJECT:-neon-arcade}"
BRANCH="${CF_PAGES_BRANCH:-main}"
# An exact version lets npx run from its cache without asking the registry.
read -r -a WRANGLER <<<"${WRANGLER:-npx --yes wrangler@4.168.0}"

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
  # A Homebrew rustup keeps its shims out of PATH; see docs/build-and-deploy.md "Requirements".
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

# Runs a wrangler command up to three times; npm and the Cloudflare API both
# time out now and then. Output goes to stdout and stderr as usual.
retry() {
  local attempt
  for attempt in 1 2 3; do
    "$@" && return 0
    [[ "$attempt" -lt 3 ]] && { echo "deploy.sh: attempt $attempt of 3 failed, retrying: $*" >&2; sleep "${RETRY_DELAY:-5}"; }
  done
  return 1
}

# `pages deploy` cannot create a project without a prompt, so create it here,
# but only when the list succeeded and lacks the name. A failed list says
# nothing about the project, so then go straight to the deploy.
if project_list="$(retry "${WRANGLER[@]}" pages project list)"; then
  if ! grep -Eq "(^|[^A-Za-z0-9-])${PROJECT}([^A-Za-z0-9-]|\$)" <<<"$project_list"; then
    # --force: wrangler 4.168 hands `pages project create` to Workers and
    # fails for a plain asset directory; its own error names --force as the
    # way to get a real Pages project.
    if ! create_out="$("${WRANGLER[@]}" pages project create "$PROJECT" --production-branch "$BRANCH" --force 2>&1)"; then
      echo "$create_out" >&2
      # Lost a race with another run, or the list was stale: fine either way.
      if ! grep -Eq "already exists|8000002" <<<"$create_out"; then
        echo "error: could not create the Pages project '$PROJECT'." >&2
        exit 1
      fi
    else
      echo "$create_out"
    fi
  fi
else
  echo "deploy.sh: could not list Pages projects; assuming '$PROJECT' exists and deploying." >&2
fi

if ! retry "${WRANGLER[@]}" pages deploy dist --project-name "$PROJECT" --branch "$BRANCH" --commit-dirty=true; then
  echo "error: deploy to the Pages project '$PROJECT' failed after 3 attempts; see wrangler's output above." >&2
  echo "If the project does not exist yet, create it once with:" >&2
  echo "  npx wrangler pages project create $PROJECT --production-branch $BRANCH --force" >&2
  exit 1
fi
