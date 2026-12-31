#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  files)
    find pages -name node_modules -prune -o -type f \( -name '*.js' -o -name '*.mjs' \) -print | LC_ALL=C sort
    ;;
  sizes)
    : "${PAGE_GZIP_BUDGET_BYTES:?}"
    built=()
    for page in pages/*/; do
      name="$(basename "$page")"
      [[ "$name" == shared ]] || built+=("dist/$name/index.html")
    done
    for page in pages/choi/client/games/*/; do
      [[ -d "$page" ]] && built+=("dist/choi/$(basename "$page")/index.html")
    done
    [[ -d pages/choi ]] && built+=(dist/choi/404.html)
    for page in ${built[@]+"${built[@]}"}; do
      [[ -s "$page" ]] || { echo "  x $page is missing or empty after the build (scripts/build-pages.sh)"; exit 1; }
      gz="$(gzip -9 -c "$page" | wc -c | tr -d ' ')"
      echo "page size: $page $(wc -c <"$page" | tr -d ' ') bytes raw, $gz compressed (gzip -9), ceiling $PAGE_GZIP_BUDGET_BYTES"
      [[ $gz -le $PAGE_GZIP_BUDGET_BYTES ]] || { echo "  x $page is over its ceiling (PAGE_GZIP_BUDGET_BYTES in scripts/check.sh)"; exit 1; }
    done
    ;;
  *)
    echo "usage: scripts/pages-check.sh files|sizes (from the root of the tree; sizes reads PAGE_GZIP_BUDGET_BYTES)" >&2
    exit 2
    ;;
esac
