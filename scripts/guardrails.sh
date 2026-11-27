#!/usr/bin/env bash
# Guardrails that scripts/check.sh enforces in its lint step. Also usable on
# its own, for example as a pre-commit hook.
#
#   1. Zero assets: no image, font or audio file anywhere outside docs/, and
#      no data: URI smuggling one into src/ or web/. The arcade is drawn in
#      code; pictures for the documentation live under docs/.
#   2. No secrets: no line that looks like a key, token or password.
#
# Scans every file git would commit: tracked files, plus new files that are
# not ignored. Prints file and line, never the matching text.
# A false positive is silenced by putting  guardrails:allow  on the line.
set -uo pipefail
cd "$(dirname "$0")/.."

bad=0
files="$(git ls-files -co --exclude-standard)"

# --- 1. Zero assets ---------------------------------------------------------
assets="$(grep -Ei '\.(png|jpe?g|gif|webp|bmp|ico|svg|avif|ttf|otf|woff2?|eot|mp3|ogg|oga|wav|flac|m4a|aac|opus|mp4|webm)$' <<<"$files" | grep -v '^docs/' || true)"
if [[ -n "$assets" ]]; then
  echo "  x asset files outside docs/ (zero-asset rule: draw it in code instead):"
  sed 's/^/      /' <<<"$assets"
  bad=1
fi
inline="$(grep -rnEI 'data:(image|audio|video|font)/|data:application/(x-)?font' src web 2>/dev/null | grep -v 'guardrails:allow' | cut -d: -f1,2 || true)"
if [[ -n "$inline" ]]; then
  echo "  x data: URIs that embed an asset in src/ or web/ (zero-asset rule):"
  sed 's/^/      /' <<<"$inline"
  bad=1
fi

# --- 2. Secrets -------------------------------------------------------------
# kind<TAB>extended regular expression, matched case-insensitively.
PATTERNS="$(cat <<'PATTERNS_END'
private key	-----BEGIN [A-Z ]*PRIVATE KEY-----
AWS access key	AKIA[0-9A-Z]{16}
GitHub token	(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})
Slack token	xox[baprs]-[A-Za-z0-9-]{10,}
API key	sk-[A-Za-z0-9_-]{24,}
key, token or password written into a file	(token|secret|passw(or)?d|api[_-]?key|account[_-]?id|credential|auth)[A-Za-z0-9_]*["']?[[:space:]]*[:=][[:space:]]*["']?[A-Za-z0-9+/_-]{24,}
PATTERNS_END
)"
# Lockfiles hold checksums, gl.js is vendored; neither is written here.
scanned="$(grep -Ev '^(Cargo\.lock|.*package-lock\.json|web/gl\.js)$' <<<"$files")"
while IFS=$'\t' read -r kind regex; do
  [[ -z "$kind" ]] && continue
  hits="$(while IFS= read -r file; do
    [[ -f "$file" ]] || continue
    grep -nEiI -e "$regex" "$file" 2>/dev/null | grep -v 'guardrails:allow' | cut -d: -f1 | sed "s|^|$file:|"
  done <<<"$scanned")"
  if [[ -n "$hits" ]]; then
    echo "  x looks like a $kind (secrets belong in environment variables or Jenkins credentials):"
    sed 's/^/      /' <<<"$hits"
    bad=1
  fi
done <<<"$PATTERNS"

[[ $bad -eq 0 ]] && echo "guardrails: no asset files, no secret-looking strings"
exit $bad
