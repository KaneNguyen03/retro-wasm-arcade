#!/usr/bin/env bash
# prepare.sh [--arm A|B] <case_id> <dest>
#
# Writes the tree an agent starts from into <dest>: the repository at the
# case's base_commit with the case's bug applied. A plain directory: no .git,
# no evals/, no bug.patch, no hidden tests.
#   --arm B (default)  the whole tree, harness included
#   --arm A            the same without the harness: AGENTS.md, .claude/,
#                      docs/ and scripts/check.sh
# Prints the problem statement. Keep <dest> out of /tmp: the server's tests do
# not run from there on this machine (see lib.sh).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

arm=B
if [ "${1:-}" = --arm ]; then
  arm="${2:-}"
  shift 2
fi
[ $# -eq 2 ] && { [ "$arm" = A ] || [ "$arm" = B ]; } || die "usage: prepare.sh [--arm A|B] <case_id> <dest>"
case="$(case_dir "$1")" || exit 2
dest="$2"
if [ -e "$dest" ] && [ -n "$(ls -A "$dest" 2>/dev/null)" ]; then
  die "$dest exists and is not empty"
fi
mkdir -p "$dest"
dest="$(cd "$dest" && pwd)"
write_tree "$case" "$dest" "$arm" || die "could not write the starting tree"

echo "prepared $1 (arm $arm) in $dest"
echo "problem statement:"
statement "$case"
