#!/usr/bin/env bash
# The automated half of the security layer; scripts/check.sh runs it as its
# `security` step and Jenkins runs that before Deploy. The other half is a
# review by a person or agent with .claude/skills/security-review.
#
#   scripts/security.sh                  every check below
#   scripts/security.sh --history        scan every commit of HEAD for secrets, not
#                                        only the branch's (also SECURITY_HISTORY=1;
#                                        Jenkins sets it); other branches are not read
#   scripts/security.sh --only <check>   one check: rust, npm, lockfiles, origins or secrets
#   SECURITY_BASE=<ref> scripts/security.sh
#                                        the branch point for the diff scan
#                                        (default origin/main, else main)
#
# Checks:
#   rust      every crate in Cargo.lock against the RustSec advisory database
#             (cargo deny check advisories; deny.toml has the reviewed
#             exceptions). Needs the network to fetch the database.
#   npm       every committed package-lock.json (tools/harness, server/, ...)
#             with npm audit --omit=dev: fails on a high or critical advisory
#             in what runs in production; dev-only advisories are listed.
#   lockfiles every package.json has its package-lock.json committed next to
#             it, Cargo.lock is committed, every npm lockfile is version 3
#             and names no package source but https://registry.npmjs.org/
#             (its "resolved" and "version" values), and no committed .npmrc
#             sets a registry.
#   origins   what web/ and pages/ hold loads scripts only from our own origin
#             (relative paths) and names no host outside the allow-list.
#   secrets   gitleaks (.gitleaks.toml) over the files git would commit, and
#             over the commits of this branch since SECURITY_BASE. With no
#             such commits (on main itself, as Jenkins builds it) or no base,
#             over every commit of HEAD instead, so a secret added and then
#             removed is still found. Never other branches. A branch's own
#             commits are scanned by its pull request's check when the PR
#             targets main; a branch with no such PR is scanned only once it
#             reaches main.
#             scripts/guardrails.sh (lint step) is the scan that needs no tool.
#
# A check whose tool is not installed (cargo-deny, gitleaks, npm) prints
# SKIPPED and why; install them with scripts/install-security-tools.sh.
# Exit status: 0 every check ran and passed, 1 a check failed, 77 none failed
# but at least one was skipped (scripts/check.sh reports that as FAIL, or as
# SKIP with --skip-missing). Never prints a secret: gitleaks runs --redact.
set -uo pipefail
cd "$(dirname "$0")/.."

HISTORY="${SECURITY_HISTORY:-0}"
CHECKS=(rust npm lockfiles origins secrets)
ONLY=""
while [[ $# -gt 0 ]]; do
  arg="$1"
  case "$arg" in
    --history) HISTORY=1 ;;
    --only)
      case "${2:-}" in rust | npm | lockfiles | origins | secrets) ONLY="$2" ;; *) echo "usage: scripts/security.sh [--history] [--only rust|npm|lockfiles|origins|secrets]" >&2; exit 2 ;; esac
      shift
      ;;
    -h | --help)
      sed -n '2,/^set -uo/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "usage: scripts/security.sh [--history] [--only rust|npm|lockfiles|origins|secrets]" >&2; exit 2 ;;
  esac
  shift
done

# Where scripts/install-security-tools.sh puts the tools, for shells and CI
# agents that do not have it on PATH.
export PATH="$PATH:${SECURITY_TOOLS_BIN:-$HOME/.local/bin}"

failed=0
skipped=0
ok() { printf '  ok   %s\n' "$*"; }
bad() { printf '  x    %s\n' "$*"; failed=1; }
skip() { printf '  SKIPPED %s\n' "$*"; skipped=1; }

# --- rust ------------------------------------------------------------------
check_rust() {
  echo "rust: RustSec advisories"
  if ! cargo deny --version >/dev/null 2>&1; then
    skip "rust: cargo-deny is not installed (scripts/install-security-tools.sh)"
  else
    if out="$(cargo deny --log-level error check advisories 2>&1)"; then
      ok "rust: no unreviewed advisory for any crate in Cargo.lock ($(cargo deny --version))"
    else
      sed 's/^/       /' <<<"$out"
      bad "rust: cargo deny check advisories (an advisory above, or the database could not be fetched)"
    fi
  fi
}

# --- npm -------------------------------------------------------------------
check_npm() {
  echo "npm: audit of every committed package-lock.json"
  LOCKS=()
  while IFS= read -r -d '' f; do LOCKS+=("$f"); done < <(git ls-files -z -- '*package-lock.json' ':!:**/node_modules/**')
  if ! command -v npm >/dev/null 2>&1; then
    skip "npm: npm is not installed"
  elif [[ ${#LOCKS[@]} -eq 0 ]]; then
    ok "npm: no package-lock.json in the tree"
  else
    for lock in "${LOCKS[@]}"; do
      dir="$(dirname "$lock")"
      # Production dependencies: high and critical fail.
      if out="$(cd "$dir" && npm audit --omit=dev --audit-level=high 2>&1)"; then
        ok "npm: $dir: no high or critical advisory in production dependencies"
      else
        sed 's/^/       /' <<<"$out"
        bad "npm: $dir: npm audit --omit=dev found a high or critical advisory (or could not reach the registry)"
      fi
      # Dev dependencies (wrangler, vitest, Playwright) run on our machines and
      # in Jenkins with its credentials: report them, so a reviewer sees them.
      all="$(cd "$dir" && npm audit --audit-level=high 2>&1)" || {
        sed 's/^/       /' <<<"$all" | tail -n 15
        echo "       note: $dir: the advisories above are in dev dependencies only; not a failure, but say so in the PR"
      }
    done
  fi
}

# --- lockfiles -------------------------------------------------------------
check_lockfiles() {
  echo "lockfiles: committed next to every manifest"
  missing_locks=()
  while IFS= read -r -d '' manifest; do
    dir="$(dirname "$manifest")"
    git ls-files --error-unmatch -- "$dir/package-lock.json" >/dev/null 2>&1 || missing_locks+=("$dir/package-lock.json")
  done < <(git ls-files -z -- '*package.json' ':!:**/node_modules/**')
  git ls-files --error-unmatch -- Cargo.lock >/dev/null 2>&1 || missing_locks+=("Cargo.lock")
  if [[ ${#missing_locks[@]} -eq 0 ]]; then
    ok "lockfiles: Cargo.lock and every package-lock.json are committed"
  else
    for f in "${missing_locks[@]}"; do bad "lockfiles: $f is not committed (versions must be pinned)"; done
  fi
  elsewhere=0
  version3='"lockfileVersion":3'
  while IFS= read -r -d '' lock; do
    if [[ "$(grep -aoE '"lockfileVersion"([[:space:]]*:[[:space:]]*[^,}[:space:]]*)?' -- "$lock" | tr -d '[:space:]')" != "$version3" ]]; then
      bad "lockfiles: $lock: lockfileVersion is not 3"
      elsewhere=1
    fi
    while IFS= read -r hit; do
      bad "lockfiles: $lock:${hit%%:*}: a package that does not come from https://registry.npmjs.org/"
      elsewhere=1
    done < <(grep -anoE '"(resolved|version)"([[:space:]]*:[[:space:]]*("[^"]*"?)?)?|\\u[0-9a-fA-F]{4}' -- "$lock" | grep -avE '^[0-9]+:("resolved"[[:space:]]*:[[:space:]]*"https://registry\.npmjs\.org/[^"\\]*"|"version"[[:space:]]*:[[:space:]]*"[^":/\\]*")$')
  done < <(git ls-files -z -- '*package-lock.json' '*npm-shrinkwrap.json' ':!:**/node_modules/**')
  while IFS= read -r -d '' rc; do
    if grep -aqiE "registry[\"'[:space:]]*=" -- "$rc"; then
      bad "lockfiles: $rc sets a registry"
      elsewhere=1
    fi
  done < <(git ls-files -z -- '.npmrc' '*/.npmrc')
  [[ $elsewhere -eq 0 ]] && ok "lockfiles: every npm package comes from https://registry.npmjs.org/"
}

# --- origins ---------------------------------------------------------------
check_origins() {
  # Hosts code in web/ and pages/ may name, exactly: Google sign-in's script, our own
  # sites, and loopback for tests. No wildcard: anyone can open a
  # *.workers.dev or *.pages.dev site, so when the arcade's Worker gets its
  # address, that one host is added here, in a reviewed commit. Comment lines
  # (// or *) load nothing and are not checked. web/gl.js is vendored
  # (miniquad's loader) and names hosts only in comments. A package-lock.json
  # names the registry; the lockfiles check reads its package sources.
  echo "origins: scripts only from our origin"
  ALLOWED_HOSTS='^(accounts\.google\.com|arcade\.tropicalphim\.com|neon-arcade-f2w\.pages\.dev|neon-arcade-api\.nguyenxuankha5371\.workers\.dev|neon-arcade-api-poc\.nguyenxuankha5371\.workers\.dev|poc\.neon-arcade-f2w\.pages\.dev|localhost|127\.0\.0\.1)(:[0-9]+|:<port>)?$'
  origin_hits=0
  while IFS= read -r -d '' f; do
    [[ -f "$f" ]] || continue
    if [[ "$f" == *.html ]]; then
      while IFS= read -r line; do
        bad "origins: $f:${line%%:*}: a script or stylesheet from another origin (load it from our own, relative path)"
        origin_hits=1
      done < <(grep -nEi '<(script|link)[^>]+(src|href)[[:space:]]*=[[:space:]]*["'"'"']?(https?:)?//' -- "$f" | grep -v 'guardrails:allow')
    fi
    [[ "$f" == web/gl.js || "$f" == */package-lock.json ]] && continue
    # Whole lines first, so the guardrails:allow marker is seen; then each
    # URL on a line.
    while IFS= read -r hit; do
      lineno="${hit%%:*}"
      text="${hit#*:}"
      [[ "$text" =~ ^[[:space:]]*(//|\*|/\*) ]] && continue
      while IFS= read -r url; do
        host="${url#*://}"
        host="${host%%/*}"
        if ! [[ "$host" =~ $ALLOWED_HOSTS ]]; then
          bad "origins: $f:$lineno names $host, which is not in the allow-list in scripts/security.sh"
          origin_hits=1
        fi
      done < <(grep -oEi 'https?://[^"'"'"' )`]+' <<<"$text")
    done < <(grep -nEi 'https?://' -- "$f" | grep -v 'guardrails:allow')
  done < <(git ls-files -z -co --exclude-standard -- web pages)
  [[ $origin_hits -eq 0 ]] && ok "origins: web/ and pages/ load scripts from our origin and name only allowed hosts"
}

# --- secrets ---------------------------------------------------------------
check_secrets() {
  echo "secrets: gitleaks over the tree and this branch's commits"
  if ! command -v gitleaks >/dev/null 2>&1; then
    skip "secrets: gitleaks is not installed (scripts/install-security-tools.sh); scripts/guardrails.sh still ran in the lint step"
  else
    version="$(gitleaks version 2>/dev/null)"
    # The files git would commit (tracked and new, not ignored), copied to a
    # scratch folder so ignored files (node_modules, dist) are never read.
    # Gitleaks' built-in config skips every Cargo.lock and package-lock.json
    # by name (anywhere in the path), and ours cannot undo that, so lockfiles
    # are copied in as Cargo-lock.scanned and npm-lockfile.scanned: a token
    # in a resolved URL is a leak like any other.
    tree="$(mktemp -d "${TMPDIR:-/tmp}/security-tree.XXXXXX")"
    trap 'rm -rf "$tree"' EXIT
    while IFS= read -r -d '' f; do
      [[ -f "$f" ]] || continue
      mkdir -p "$tree/$(dirname "$f")"
      dest="$f"
      case "${f##*/}" in
        Cargo.lock) dest="${f%Cargo.lock}Cargo-lock.scanned" ;;
        package-lock.json) dest="${f%package-lock.json}npm-lockfile.scanned" ;;
      esac
      cp -p -- "$f" "$tree/$dest"
    done < <(git -c core.quotePath=false ls-files -z -co --exclude-standard)
    if out="$(cd "$tree" && gitleaks dir . --config "$OLDPWD/.gitleaks.toml" --redact --no-banner --no-color --exit-code 1 -v 2>&1)"; then
      ok "secrets: no secret in the files git would commit (gitleaks $version)"
    else
      grep -E '^(Finding|RuleID|File|Line|Fingerprint):' <<<"$out" | grep -v '^Finding' | sed 's/^/       /'
      bad "secrets: gitleaks found secret-looking text in the tree (above; values redacted)"
    fi

    if [[ $HISTORY -eq 1 ]]; then
      range="HEAD"
      what="every commit of HEAD"
    else
      base="${SECURITY_BASE:-}"
      if [[ -z "$base" ]]; then
        for ref in origin/main main; do
          git rev-parse -q --verify "$ref^{commit}" >/dev/null && { base="$ref"; break; }
        done
      fi
      range=""
      if [[ -n "$base" ]] && mb="$(git merge-base "$base" HEAD 2>/dev/null)"; then
        range="$mb..HEAD"
        what="the commits since $base ($(git rev-list --count "$range") of them)"
      fi
    fi
    if [[ $HISTORY -eq 0 ]] && { [[ -z "$range" ]] || [[ "$(git rev-list --count "$range")" -eq 0 ]]; }; then
      # On main itself (Jenkins) the branch has no commits of its own: a
      # secret added and removed earlier would never be scanned. Scan every
      # commit of HEAD, never without --log-opts: gitleaks then runs
      # `git log --all`, every other branch fetched as origin/* included
      # (https://github.com/gitleaks/gitleaks/blob/v8.30.1/sources/git.go#L92-L94).
      range="HEAD"
      what="every commit of HEAD (no branch commits to compare)"
    fi
    if out="$(gitleaks git . --config .gitleaks.toml --log-opts="$range" --redact --no-banner --no-color --exit-code 1 -v 2>&1)"; then
      ok "secrets: no secret in $what"
    else
      grep -E '^(RuleID|File|Line|Commit):' <<<"$out" | sed 's/^/       /'
      bad "secrets: gitleaks found secret-looking text in $what (above; values redacted). A secret that reached a commit must be rotated, not just deleted"
    fi
    # The same commits' changes to lockfiles, which `gitleaks git` skips by
    # name (above): fed as text, with no file name to skip.
    if out="$(git log -p --format='commit %H' "$range" -- ':(glob)**/Cargo.lock' ':(glob)**/package-lock.json' \
      | gitleaks stdin --config .gitleaks.toml --redact --no-banner --no-color --exit-code 1 -v 2>&1)"; then
      ok "secrets: no secret in the lockfile changes of $what"
    else
      grep -E '^(RuleID|Line):' <<<"$out" | sed 's/^/       /'
      bad "secrets: gitleaks found secret-looking text in a lockfile change in $what (above; values redacted; git log -p -- '*.lock' '*package-lock.json' shows where)"
    fi
  fi
}

for check in "${CHECKS[@]}"; do
  [[ -z "$ONLY" || "$ONLY" == "$check" ]] && "check_$check"
done

echo ""
if [[ $failed -ne 0 ]]; then
  echo "security: FAILED (see x above)"
  exit 1
elif [[ $skipped -ne 0 ]]; then
  echo "security: passed what ran; some checks SKIPPED because their tool is not installed"
  exit 77
fi
echo "security: every check passed"
