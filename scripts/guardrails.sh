#!/usr/bin/env bash
# Guardrails that scripts/check.sh enforces in its lint step. Also usable on
# its own, for example as a pre-commit hook.
#
#   1. Assets: images are drawn in code, so no image or video file anywhere
#      outside docs/. Fonts and sounds are allowed in one place only,
#      assets/fonts/ and assets/sounds/, and only next to a licence file
#      (LICENSE*, OFL*, COPYING* or CC0*) in the same folder. No data: URI
#      may smuggle an asset into src/ or web/.
#   2. No secrets: no line that looks like a key, token or password.
#
# Scans every file git would commit: tracked files, plus new files that are
# not ignored. Prints file and line, never the matching text.
# A false positive is silenced by putting  guardrails:allow  on the line.
set -uo pipefail
cd "$(dirname "$0")/.."

bad=0
files="$(git ls-files -co --exclude-standard)"

# --- 1. Assets -------------------------------------------------------------
IMAGE_EXT='png|jpe?g|gif|webp|bmp|ico|svg|avif|mp4|webm|mov'
FONT_EXT='ttf|otf|woff2?|eot'
SOUND_EXT='mp3|ogg|oga|wav|flac|m4a|aac|opus'
images="$(grep -Ei "\.($IMAGE_EXT)\$" <<<"$files" | grep -v '^docs/' || true)"
if [[ -n "$images" ]]; then
  echo "  x image or video files outside docs/ (draw it in code instead):"
  sed 's/^/      /' <<<"$images"
  bad=1
fi
# Fonts only in assets/fonts/, sounds only in assets/sounds/.
misplaced="$( (grep -Ei "\.($FONT_EXT)\$" <<<"$files" | grep -v '^assets/fonts/[^/]*$'; grep -Ei "\.($SOUND_EXT)\$" <<<"$files" | grep -v '^assets/sounds/[^/]*$') || true)"
if [[ -n "$misplaced" ]]; then
  echo "  x font or sound files outside assets/fonts/ or assets/sounds/ (see docs/assets.md):"
  sed 's/^/      /' <<<"$misplaced"
  bad=1
fi
# Anything else in assets/ is a licence or a note, never another kind of file.
for dir in assets/fonts assets/sounds; do
  in_dir="$(grep "^$dir/" <<<"$files" || true)"
  [[ -z "$in_dir" ]] && continue
  if ! grep -Eqi "^$dir/(LICEN[CS]E|OFL|COPYING|CC0)[^/]*$" <<<"$in_dir"; then
    echo "  x $dir/ has no licence file (LICENSE, OFL, COPYING or CC0, next to the files it covers)"
    bad=1
  fi
  other="$(grep -Eiv "\.($FONT_EXT|$SOUND_EXT)\$" <<<"$in_dir" | grep -Eiv "^$dir/(LICEN[CS]E|OFL|COPYING|CC0|README)[^/]*$" || true)"
  if [[ -n "$other" ]]; then
    echo "  x files in $dir/ that are neither assets of that kind nor a licence or README:"
    sed 's/^/      /' <<<"$other"
    bad=1
  fi
done
stray="$(grep '^assets/' <<<"$files" | grep -Ev '^assets/(fonts|sounds)/[^/]+$' || true)"
if [[ -n "$stray" ]]; then
  echo "  x files in assets/ outside assets/fonts/ and assets/sounds/:"
  sed 's/^/      /' <<<"$stray"
  bad=1
fi
inline="$(grep -rnEI 'data:(image|audio|video|font)/|data:application/(x-)?font' src web 2>/dev/null | grep -v 'guardrails:allow' | cut -d: -f1,2 || true)"
if [[ -n "$inline" ]]; then
  echo "  x data: URIs that embed an asset in src/ or web/ (put fonts and sounds in assets/ with a licence):"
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

[[ $bad -eq 0 ]] && echo "guardrails: no images, fonts and sounds only in assets/ with a licence, no secret-looking strings"
exit $bad
