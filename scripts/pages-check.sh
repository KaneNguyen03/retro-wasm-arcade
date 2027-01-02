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
    covers_budget=800000
    shared_budget=230000
    own_budget=40000
    built=()
    shared_gz=0
    if compgen -G 'pages/choi/client/games/*/' >/dev/null; then
      shared=(dist/choi/shared-*.js)
      [[ ${#shared[@]} -eq 1 && -s "${shared[0]}" ]] || { echo "  x dist/choi holds not exactly one shared-<hash>.js after the build: ${shared[*]}"; exit 1; }
      shared_gz="$(gzip -9 -c "${shared[0]}" | wc -c | tr -d ' ')"
      echo "shared file of the small games: ${shared[0]} $(wc -c <"${shared[0]}" | tr -d ' ') bytes raw, $shared_gz compressed (gzip -9), ceiling $shared_budget"
      [[ $shared_gz -le $shared_budget ]] || { echo "  x ${shared[0]} is $shared_gz bytes compressed, over the $shared_budget of the small games' shared file"; exit 1; }
    fi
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
      [[ "$page" == dist/choi/*/index.html ]] || continue
      [[ $gz -le $own_budget ]] || { echo "  x $page is $gz bytes compressed, over the $own_budget of a small game's own part"; exit 1; }
      [[ $((gz + shared_gz)) -le $PAGE_GZIP_BUDGET_BYTES ]] || { echo "  x $page and the shared file are $((gz + shared_gz)) bytes compressed together, over $PAGE_GZIP_BUDGET_BYTES"; exit 1; }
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
    if [[ -d pages/choi/previews ]]; then
      games=()
      for page in pages/choi/client/games/*/; do
        [[ -d "$page" ]] && games+=("$(basename "$page")")
      done
      node --input-type=module -e '
        import { pathToFileURL } from "node:url";
        const [lib, out, ...ids] = process.argv.slice(1);
        const { wrongLinks } = await import(pathToFileURL(lib));
        const wrong = wrongLinks(out, ids);
        for (const what of wrong) console.log(`  x ${out}/${what}`);
        if (wrong.length) process.exit(1);
        console.log(`link previews of the small games: ${ids.length + 1} pages with their tags and picture`);
      ' "$(cd "$(dirname "$0")/.." && pwd)/pages/choi/previews.mjs" dist/choi ${games[@]+"${games[@]}"}
    fi
    ;;
  *)
    echo "usage: scripts/pages-check.sh syntax|sizes (from the root of the tree; sizes reads PAGE_GZIP_BUDGET_BYTES)" >&2
    exit 2
    ;;
esac
