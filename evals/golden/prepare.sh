#!/usr/bin/env bash
# prepare.sh <case_id> <dest>
#
# Writes the tree an agent starts from into <dest>: the repository as it was
# at the case's base_commit with the case's bug applied. The result is a
# plain directory: no .git, no evals/, no bug.patch, no hidden tests.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

[ $# -eq 2 ] || die "usage: prepare.sh <case_id> <dest>"
case="$(case_dir "$1")" || exit 2
dest="$2"
if [ -e "$dest" ] && [ -n "$(ls -A "$dest" 2>/dev/null)" ]; then
  die "$dest exists and is not empty"
fi
mkdir -p "$dest"
dest="$(cd "$dest" && pwd)"

base="$(yaml_scalar "$case/task.yaml" base_commit)"
repo="$(git -C "$GOLDEN_DIR" rev-parse --show-toplevel)" || die "not inside a git repository"
git -C "$repo" cat-file -e "$base^{commit}" 2>/dev/null || die "commit $base is not in this repository"
git -C "$repo" archive "$base" | tar -x -C "$dest"
[ -f "$dest/Cargo.toml" ] || die "export of $base is empty"
[ ! -e "$dest/evals" ] || die "base commit unexpectedly contains evals/"
# Synthetic cases carry a bug.patch; a case made from a real fix has none.
if [ -f "$case/bug.patch" ]; then
  ( cd "$dest" && patch -p1 -s --no-backup-if-mismatch < "$case/bug.patch" ) || die "bug.patch did not apply"
fi
find "$dest" \( -name '*.orig' -o -name '*.rej' \) -delete

echo "prepared $1 in $dest"
echo "problem statement:"
awk '/^problem_statement: \|/ { on = 1; next } on && /^[^ ]/ { exit } on { sub(/^  /, ""); print }' "$case/task.yaml"
