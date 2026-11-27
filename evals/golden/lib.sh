# Shared helpers for prepare.sh, grade.sh and verify.sh. Source, do not run.

GOLDEN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CASES_DIR="$GOLDEN_DIR/cases"
HIDDEN_NAME="golden_hidden_tests.rs"
# One build cache for every case, so macroquad is compiled once.
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-${TMPDIR:-/tmp}/retro-arcade-golden-target}"
# Seconds allowed for one `cargo test` run (the first run also builds macroquad).
GRADE_TIMEOUT="${GRADE_TIMEOUT:-600}"

die() { echo "error: $*" >&2; exit 2; }

case_dir() {
  [ -f "$CASES_DIR/$1/task.yaml" ] || die "unknown case '$1' (see $CASES_DIR)"
  echo "$CASES_DIR/$1"
}

# yaml_scalar <task.yaml> <key>: value of a `key: value` line at any depth.
yaml_scalar() {
  awk -v k="$2" '{ line=$0; sub(/^ +/, "", line)
    if (index(line, k ": ") == 1) { print substr(line, length(k) + 3); exit } }' "$1"
}

# yaml_list <task.yaml> <key>: items of a top-level block list, one per line.
yaml_list() {
  awk -v k="$2" '
    /^[^ #]/ { inside = ($0 == k ":") ; next }
    inside && /^  - / { print substr($0, 5) }' "$1"
}

# restore_visible <base_commit> <workdir>: puts the tests that ship with the
# repository back as they were at <base_commit>. In every source file that has
# a top-level `mod tests` at that commit, the work directory's `mod tests`
# (if any) is cut out and the original one is appended. Returns 1 with a
# reason on stderr when a file that carries tests is gone.
restore_visible() {
  local base="$1" work="$2" repo path orig
  repo="$(git -C "$GOLDEN_DIR" rev-parse --show-toplevel)" || return 1
  orig="$(mktemp "${TMPDIR:-/tmp}/golden-orig.XXXXXX")"
  while IFS= read -r path; do
    git -C "$repo" show "$base:$path" > "$orig" || { rm -f "$orig"; return 1; }
    grep -q '^mod tests {' "$orig" || continue
    if [ ! -f "$work/$path" ]; then
      echo "$path, which carries existing tests, is missing" >&2
      rm -f "$orig"
      return 1
    fi
    perl -0777 -e '
      my $block = qr/(?:^#\[cfg\(test\)\]\n)?^mod tests \{\n.*?^\}\n?/ms;
      open(my $o, "<", $ARGV[0]) or die; my $orig = <$o>; close $o;
      open(my $w, "<", $ARGV[1]) or die; my $work = <$w>; close $w;
      $orig =~ /($block)/ or die "no test module in the original\n";
      my $tests = $1;
      $work =~ s/$block//g;
      $work =~ s/\s+\z//;
      open($w, ">", $ARGV[1]) or die;
      print $w $work, "\n\n", $tests;
      close $w;
    ' "$orig" "$work/$path" || { rm -f "$orig"; return 1; }
  done < <(git -C "$repo" ls-tree -r --name-only "$base" -- src | grep '\.rs$')
  rm -f "$orig"
}

# install_hidden <case_dir> <workdir>: copies the hidden tests next to the
# source file they belong to and declares them as a test-only child module.
install_hidden() {
  local task="$1/task.yaml" work="$2" file attach
  file="$(yaml_scalar "$task" file)"
  attach="$(yaml_scalar "$task" attach_to)"
  [ -f "$work/$attach" ] || { echo "missing $attach in the work directory" >&2; return 1; }
  cp "$1/$file" "$(dirname "$work/$attach")/$HIDDEN_NAME"
  if ! grep -q "mod golden_hidden;" "$work/$attach"; then
    printf '\n#[cfg(test)]\n#[path = "%s"]\nmod golden_hidden;\n' "$HIDDEN_NAME" >> "$work/$attach"
  fi
}

# run_tests <workdir> <log>: runs the crate's tests, writing all output to
# <log>. Returns 124 on timeout. Test failures are read from the log.
run_tests() {
  local status=0
  # perl's alarm survives exec, so cargo is killed by SIGALRM at the limit.
  ( cd "$1" && exec perl -e 'alarm shift; exec @ARGV or die "exec: $!\n"' "$GRADE_TIMEOUT" \
      cargo test --locked --no-fail-fast -- --test-threads=4 ) > "$2" 2>&1 || status=$?
  [ "$status" -eq 142 ] && return 124
  return "$status"
}

# test_status <log> <test name>: prints ok, FAILED or missing.
test_status() {
  awk -v t="$2" '$1 == "test" && $2 == t && $3 == "..." { s = $4 }
    END { print (s == "" ? "missing" : s) }' "$1"
}

# count_status <log> <want> <names...>: how many of the names have status <want>.
count_status() {
  local log="$1" want="$2" n=0 t
  shift 2
  for t in "$@"; do
    [ "$(test_status "$log" "$t")" = "$want" ] && n=$((n + 1))
  done
  echo "$n"
}
