#!/usr/bin/env bash
set -euo pipefail

scripts() { find pages -name node_modules -prune -o -type f \( -name '*.js' -o -name '*.mjs' \) "$@"; }

case "${1:-}" in
  syntax)
    [[ -n "$(scripts -print -quit)" ]] || { echo "  x no page script under pages/ to check"; exit 1; }
    scripts -print0 | xargs -0 -n 1 node --check
    ;;
  sizes)
    : "${PAGE_GZIP_BUDGET_BYTES:?}"
    home_budget=15000
    covers_budget=240000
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
      [[ "$page" != dist/choi/index.html || $gz -le $home_budget ]] || { echo "  x $page is $gz bytes compressed without its covers, over the $home_budget of the small games' home page"; exit 1; }
    done
    if [[ -d pages/choi/covers ]]; then
      covers=0
      for cover in pages/choi/covers/*.webp; do
        [[ -f "$cover" ]] || continue
        [[ -s "dist/choi/covers/$(basename "$cover")" ]] || { echo "  x dist/choi/covers/$(basename "$cover") is missing after the build"; exit 1; }
        covers=$((covers + $(wc -c <"$cover")))
      done
      echo "covers of the small games: $covers bytes, ceiling $covers_budget"
      [[ $covers -le $covers_budget ]] || { echo "  x the covers in pages/choi/covers are $covers bytes together, over $covers_budget"; exit 1; }
    fi
    ;;
  *)
    echo "usage: scripts/pages-check.sh syntax|sizes (from the root of the tree; sizes reads PAGE_GZIP_BUDGET_BYTES)" >&2
    exit 2
    ;;
esac
