#!/usr/bin/env bash
# Guardrails that scripts/check.sh enforces in its lint step. Also usable on
# its own, for example as a pre-commit hook.
#
#   1. Assets: images are drawn in code, so no image or video file anywhere
#      outside docs/, but for the pictures the owner allowed Bomb Factory
#      (docs/adr/0014): still images directly in assets/images/bomb_factory/,
#      next to the manifest.json that records how each was made. Fonts and
#      sounds are allowed in one place only,
#      assets/fonts/ and assets/sounds/, and only next to a licence file
#      (LICENSE*, OFL*, COPYING* or CC0*) in the same folder. The card
#      screens' strings, fetched at start, are the only other files in
#      assets/: JSON in assets/i18n/. No data: URI may smuggle an asset into
#      src/, web/ or pages/.
#      Rust may embed files (include_bytes!, include_str!) only from those
#      two folders, by a plain string literal.
#   2. No secrets: no line that looks like a key, token or password, and no
#      file that holds secrets by convention (.env, .dev.vars, a private key
#      or keystore). scripts/security.sh adds gitleaks when it is installed.
#   3. Development-only variables: no Wrangler config (server/wrangler.*,
#      services/*/wrangler.*), no deploy script (scripts/deploy*.sh) and no Jenkinsfile names
#      a variable meant for `wrangler dev` and the tests only (ALLOW_LOCALHOST,
#      RANK_BUDGET_TEST, BOARD_WRITES_MOST, and the arena room's TEST_HOOKS and TICK_MS), so no
#      deploy can turn one on.
#   4. No browser dialogs: nothing in web/ or pages/ but the vendored loader (gl.js)
#      calls alert, confirm or prompt, bare or on window, or asks before
#      leaving (beforeunload); the hub asks through its own sheet
#      (web/arcade_sheet.js), a page through its own buttons.
#   5. No installed packages: no path with a node_modules folder in it, which
#      the other checks do not look into.
#
# Scans every file git would commit: tracked files, plus new files that are
# not ignored. Paths are read NUL-separated and unquoted, so names with
# non-ASCII characters or newlines are checked like any other (git's default
# output quotes them, which hid "src/sprite-\303\251.png" from the pattern).
# Prints file and line, never the matching text.
# A false positive is silenced by putting  guardrails:allow  on the line.
# scripts/test-guardrails.sh tests this script; check.sh runs both.
set -uo pipefail
cd "$(dirname "$0")/.."

bad=0
FILES=()
while IFS= read -r -d '' file; do
  FILES+=("$file")
done < <(git -c core.quotePath=false ls-files -z -co --exclude-standard)

# Prints a path on one line, with a newline in it shown as \n.
show() {
  local p="${1//$'\n'/\\n}"
  printf '      %s\n' "$p"
}

# Prints a heading, then the paths given.
report() {
  local heading="$1"
  shift
  [[ $# -eq 0 ]] && return
  echo "  x $heading"
  local p
  for p in "$@"; do show "$p"; done
  bad=1
}

# "a/b/../c" -> "a/c", without touching the disk (macOS has no realpath -m).
normalise() {
  local IFS=/ part out=()
  for part in $1; do
    case "$part" in
      "" | .) ;;
      ..) [[ ${#out[@]} -gt 0 ]] && unset 'out[${#out[@]}-1]' || out+=("..") ;;
      *) out+=("$part") ;;
    esac
  done
  echo "${out[*]}"
}

# --- 1. Assets -------------------------------------------------------------
IMAGE_EXT='png|jpe?g|gif|webp|bmp|ico|svg|avif|mp4|webm|mov'
PICTURE_EXT='webp|png|jpe?g|avif'
FONT_EXT='ttf|otf|woff2?|eot'
SOUND_EXT='mp3|ogg|oga|wav|flac|m4a|aac|opus'
LICENCE='(LICEN[CS]E|OFL|COPYING|CC0)[^/]*'
# Whether "$1" matches the extended regex "$2", ignoring case. Folder
# names are compared with case: Assets/Fonts/ is not assets/fonts/. (Not
# ${var,,}: macOS ships bash 3.2.)
imatch() {
  shopt -s nocasematch
  [[ "$1" =~ $2 ]]
  local status=$?
  shopt -u nocasematch
  return $status
}
# An asset folder's own file: directly inside it, not in a subfolder.
in_folder() { [[ "$1" == "$2"/* && "${1#"$2"/}" != */* ]]; }

PICTURES=assets/images/bomb_factory
has_manifest=0
for f in "${FILES[@]}"; do
  [[ "$f" == "$PICTURES/manifest.json" ]] && has_manifest=1
done
in_pictures() { [[ $has_manifest -eq 1 ]] && in_folder "$1" "$PICTURES"; }
COVERS=pages/choi/covers
COVER_BYTES=40000
PREVIEWS=pages/choi/previews
PREVIEW_BYTES=120000
is_listed() {
  local named="^[a-z0-9_]+\\.$3\$"
  [[ ! -L "$1" && "${1##*/}" =~ $named ]] && in_folder "$1" "$2" && [[ -f "$2/manifest.json" ]] \
    && grep -qF "\"file\": \"${1##*/}\"" "$2/manifest.json" && [[ $(wc -c <"$1") -le $4 ]]
}
is_cover() { is_listed "$1" "$COVERS" webp "$COVER_BYTES"; }
is_preview() { is_listed "$1" "$PREVIEWS" jpg "$PREVIEW_BYTES"; }

images=() misplaced=() stray=() other=()
licensed_fonts=0 licensed_sounds=0 has_fonts=0 has_sounds=0
for f in "${FILES[@]}"; do
  if imatch "$f" "\.($IMAGE_EXT)$" && [[ "$f" != docs/* ]] && ! { in_pictures "$f" && imatch "$f" "\.($PICTURE_EXT)$"; } && ! is_cover "$f" && ! is_preview "$f"; then
    images+=("$f")
  fi
  if imatch "$f" "\.($FONT_EXT)$" && ! in_folder "$f" assets/fonts; then
    misplaced+=("$f")
  fi
  if imatch "$f" "\.($SOUND_EXT)$" && ! in_folder "$f" assets/sounds; then
    misplaced+=("$f")
  fi
  if [[ "$f" == assets/* ]]; then
    if in_folder "$f" assets/fonts; then
      has_fonts=1
      imatch "${f#assets/fonts/}" "^$LICENCE$" && licensed_fonts=1
    elif in_folder "$f" assets/sounds; then
      has_sounds=1
      imatch "${f#assets/sounds/}" "^$LICENCE$" && licensed_sounds=1
    elif in_folder "$f" assets/i18n && [[ "$f" == *.json ]]; then
      continue
    elif in_pictures "$f" && { imatch "$f" "\.($PICTURE_EXT)$" || [[ "${f##*/}" == manifest.json ]]; }; then
      continue
    else
      stray+=("$f")
      continue
    fi
    name="${f##*/}"
    if ! imatch "$name" "\.($FONT_EXT|$SOUND_EXT)$" && ! imatch "$name" "^($LICENCE|README[^/]*)$"; then
      other+=("$f")
    fi
  fi
done
report "image or video files outside docs/ and the pictures' folders (draw it in code instead; docs/adr/0014; a cover of the small games is a .webp of at most $COVER_BYTES bytes in $COVERS that its manifest.json names, a link preview a .jpg of at most $PREVIEW_BYTES bytes in $PREVIEWS that its manifest.json names, docs/adr/0018):" ${images[@]+"${images[@]}"}
report "font or sound files outside assets/fonts/ or assets/sounds/ (see docs/assets.md):" ${misplaced[@]+"${misplaced[@]}"}
report "files in assets/ outside assets/fonts/, assets/sounds/, assets/i18n/*.json and the pictures' folders:" ${stray[@]+"${stray[@]}"}
report "files in assets/fonts/ or assets/sounds/ that are neither fonts, sounds, a licence nor a README:" ${other[@]+"${other[@]}"}
if [[ $has_fonts -eq 1 && $licensed_fonts -eq 0 ]]; then
  echo "  x assets/fonts/ has no licence file (LICENSE, OFL, COPYING or CC0, next to the files it covers)"
  bad=1
fi
if [[ $has_sounds -eq 1 && $licensed_sounds -eq 0 ]]; then
  echo "  x assets/sounds/ has no licence file (LICENSE, OFL, COPYING or CC0, next to the files it covers)"
  bad=1
fi

# data: URIs smuggling an asset into src/, web/ or pages/.
inline=()
for f in "${FILES[@]}"; do
  [[ ("$f" == src/* || "$f" == web/* || "$f" == pages/*) && -f "$f" ]] || continue
  while IFS= read -r line; do
    inline+=("$f:$line")
  done < <(grep -nEI 'data:(image|audio|video|font)/|data:application/(x-)?font' -- "$f" 2>/dev/null | grep -v 'guardrails:allow' | cut -d: -f1)
done
report "data: URIs that embed an asset in src/, web/ or pages/ (put fonts and sounds in assets/ with a licence):" ${inline[@]+"${inline[@]}"}

# include_bytes!/include_str! in Rust: a plain literal into an asset folder.
embeds=()
for f in "${FILES[@]}"; do
  [[ "$f" == *.rs && -f "$f" ]] || continue
  while IFS= read -r hit; do
    lineno="${hit%%:*}"
    text="${hit#*:}"
    target=""
    if [[ "$text" =~ include_(bytes|str)![[:space:]]*\([[:space:]]*\"([^\"]+)\"[[:space:]]*\) ]]; then
      dir="${f%/*}"
      [[ "$dir" == "$f" ]] && dir="."
      target="$(normalise "$dir/${BASH_REMATCH[2]}")"
    fi
    if ! in_folder "$target" assets/fonts && ! in_folder "$target" assets/sounds; then
      embeds+=("$f:$lineno${target:+ -> $target}")
    fi
  done < <(grep -nE 'include_(bytes|str)!' -- "$f" 2>/dev/null | grep -v 'guardrails:allow')
done
report "include_bytes!/include_str! of something other than a plain path into assets/fonts/ or assets/sounds/:" ${embeds[@]+"${embeds[@]}"}

# --- 2. Secrets -------------------------------------------------------------
# kind<TAB>extended regular expression, matched case-insensitively.
PATTERNS="$(cat <<'PATTERNS_END'
private key	-----BEGIN [A-Z ]*PRIVATE KEY-----
AWS access key	AKIA[0-9A-Z]{16}
GitHub token	(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})
Slack token	xox[baprs]-[A-Za-z0-9-]{10,}
API key	sk-[A-Za-z0-9_-]{24,}
Google API key	AIza[0-9A-Za-z_-]{35}
Google OAuth client secret	GOCSPX-[A-Za-z0-9_-]{20,}
Stripe key	[rs]k_(live|test)_[A-Za-z0-9]{20,}
npm token	npm_[A-Za-z0-9]{36}
JSON Web Token	eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}
private JSON Web Key	"(d|p|q|dp|dq|qi)"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_-]{40,}"
URL with a password in it	[a-z][a-z0-9+.-]*://[^/[:space:]:@"']+:[^/[:space:]@"']{6,}@
arcade device key	nak_[A-Za-z0-9_-]{43}
key, token or password written into a file	(token|secret|passw(or)?d|api[_-]?key|account[_-]?id|credential|auth)[A-Za-z0-9_]*["']?[[:space:]]*[:=][[:space:]]*["']?[A-Za-z0-9+/_-]{24,}
PATTERNS_END
)"
# Files that hold secrets by convention: Wrangler's .dev.vars (local Worker
# secrets), .env files, private keys and keystores. An example file
# (.env.example, .dev.vars.example) with no values is fine.
secret_files=()
for f in "${FILES[@]}"; do
  name="${f##*/}"
  imatch "$name" '\.(example|sample|template)$' && continue
  if imatch "$name" '^(\.env(\..*)?|\.dev\.vars(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|p12|pfx|jks|keystore))$'; then
    secret_files+=("$f")
  fi
done
report "files that hold secrets by convention (keep them out of git; secrets go in environment variables or Jenkins credentials):" ${secret_files[@]+"${secret_files[@]}"}

# Every file, lockfiles and vendored code included: a token can hide in a
# lockfile's resolved URL.
scanned=()
for f in "${FILES[@]}"; do
  [[ -f "$f" ]] && scanned+=("$f")
done
while IFS=$'\t' read -r kind regex; do
  [[ -z "$kind" ]] && continue
  hits=()
  for f in ${scanned[@]+"${scanned[@]}"}; do
    while IFS= read -r line; do
      hits+=("$f:$line")
    done < <(grep -nEiI -e "$regex" -- "$f" 2>/dev/null | grep -v 'guardrails:allow' | cut -d: -f1)
  done
  report "looks like a $kind (secrets belong in environment variables or Jenkins credentials):" ${hits[@]+"${hits[@]}"}
done <<<"$PATTERNS"

DEV_ONLY='(^|[^A-Za-z0-9_])(ALLOW_LOCALHOST|RANK_BUDGET_TEST|BOARD_WRITES_MOST|TEST_HOOKS|TICK_MS)([^A-Za-z0-9_]|$)'
dev=()
for f in "${FILES[@]}"; do
  [[ -f "$f" ]] || continue
  [[ "$f" =~ ^(server|services/[^/]+)/wrangler\.(toml|json|jsonc)$ || "$f" =~ ^scripts/deploy[^/]*\.sh$ || "$f" == Jenkinsfile ]] || continue
  while IFS= read -r line; do
    dev+=("$f:$line")
  done < <(grep -nEI -e "$DEV_ONLY" -- "$f" 2>/dev/null | grep -v 'guardrails:allow' | cut -d: -f1)
done
report "development-only variables in a deploy config or script (they belong to wrangler dev and the tests only):" ${dev[@]+"${dev[@]}"}

# --- 4. Browser dialogs -------------------------------------------------------
dialogs=()
for f in "${FILES[@]}"; do
  [[ ("$f" == web/* || "$f" == pages/*) && "$f" != web/gl.js && -f "$f" ]] || continue
  while IFS= read -r line; do
    dialogs+=("$f:$line")
  done < <(grep -nEI '(^|[^A-Za-z0-9_$.]|window\.)(alert|confirm|prompt)[[:space:]]*\(|beforeunload' -- "$f" 2>/dev/null | grep -v 'guardrails:allow' | cut -d: -f1)
done
report "the browser's alert, confirm, prompt or beforeunload in web/ or pages/ (use window.arcadeSheet, web/arcade_sheet.js, or the page's own buttons):" ${dialogs[@]+"${dialogs[@]}"}

# --- 5. Installed packages ----------------------------------------------------
packages=()
for f in "${FILES[@]}"; do
  [[ "/$f/" == */node_modules/* ]] && packages+=("$f")
done
report "files under a node_modules folder (npm ci installs them; never commit them):" ${packages[@]+"${packages[@]}"}

[[ $bad -eq 0 ]] && echo "guardrails: no images but Bomb Factory's pictures next to their manifest, fonts and sounds only in assets/ with a licence, no secret-looking strings, no development-only variables in a deploy, no browser dialogs in web/ or pages/, no node_modules"
exit $bad
