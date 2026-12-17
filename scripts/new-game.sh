#!/usr/bin/env bash
# Scaffold a new game: a small playable placeholder that already passes
# scripts/check.sh, for you to turn into an original game.
#
#   scripts/new-game.sh <id> "<Title>"
#   scripts/new-game.sh ember_run "Ember Run"
#
# Creates src/games/<id>.rs and tools/harness/plays/<id>.js and registers the
# game in src/games/mod.rs. Read docs/adding-a-game.md before designing it.
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "usage: scripts/new-game.sh <id> \"<Title>\"" >&2
  exit 2
fi
id="$1"
title="$2"
if [[ ! "$id" =~ ^[a-z][a-z0-9]*(_[a-z0-9]+)*$ ]]; then
  echo "error: the id must be snake_case, for example ember_run" >&2
  exit 2
fi
if [[ ! "$title" =~ ^[A-Z0-9][A-Za-z0-9\ ]*$ ]]; then
  echo "error: the title must be letters, digits and spaces, starting with a capital or a digit, for example \"Ember Run\"" >&2
  exit 2
fi

cd "$(dirname "$0")/.."
game="src/games/$id.rs"
play="tools/harness/plays/$id.js"
mod="src/games/mod.rs"
if [[ -e "$game" || -e "$play" ]] || grep -q "^pub mod $id;" "$mod"; then
  echo "error: a game called $id already exists" >&2
  exit 1
fi

# ember_run -> EmberRun
type="$(awk -v id="$id" 'BEGIN {
  n = split(id, parts, "_")
  for (i = 1; i <= n; i++) out = out toupper(substr(parts[i], 1, 1)) substr(parts[i], 2)
  print out
}')"

fill() {
  sed -e "s/__ID__/$id/g" -e "s/__TYPE__/$type/g" -e "s/__TITLE__/$title/g" "$1"
}
fill tools/templates/game.rs.tmpl >"$game"
fill tools/templates/play.js.tmpl >"$play"

# Register: a `pub mod` line after the last one, and an entry at the end of
# the list in `all()`.
awk -v id="$id" -v type="$type" '
  { lines[NR] = $0 }
  /^pub mod [a-z0-9_]+;$/ { last_mod = NR }
  /^pub fn all\(\)/ { in_all = 1 }
  in_all && /^    \]$/ { list_end = NR; in_all = 0 }
  END {
    if (!last_mod || !list_end) exit 1
    for (i = 1; i <= NR; i++) {
      if (i == list_end) print "        Box::new(" id "::" type "::new()),"
      print lines[i]
      if (i == last_mod) print "pub mod " id ";"
    }
  }
' "$mod" >"$mod.new" || {
  rm -f "$mod.new" "$game" "$play"
  echo "error: could not find the module list or all() in $mod; nothing was changed" >&2
  exit 1
}
mv "$mod.new" "$mod"

cat <<DONE
Created $game
Created $play
Registered $id in $mod (last in the menu)

Next:
  1. Read docs/adding-a-game.md: the design must be original, with no asset files.
  2. Add $id to GAME_IDS in crates/proto/src/lib.rs, run scripts/gen-proto.sh,
     and give it limits in GAME_RULES in crates/core/src/lib.rs: the check
     fails until then.
  3. Give it one line for the hub's featured card: an S::Line... key in English
     and Vietnamese in src/i18n.rs, returned by i18n::game_line: the check
     fails until then.
  4. Replace the placeholder rules and art in $game, with tests for your rules.
  5. Teach the browser check to score in $play.
  6. Run scripts/check.sh and look at harness-out/index.html.
The lobby's number keys cover the first seven games (the keys array in
Lobby::frame, src/lobby.rs); a game past that is opened by click or tap.
Update the hint S::HintKeys in src/i18n.rs to the new count of games.
DONE
