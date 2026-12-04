#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  cat >&2 <<'EOF'
usage: scripts/wire-fixtures.sh [--check]
  (no option)  record the wire goldens again: server/test/wire.test.ts into
               server/test/fixtures/wire/ (review the diff before committing)
  --check      compare them with what the server says now, find goldens no
               scenario wrote, and scan them for secrets, ids and real hosts
See docs/backend.md, "Wire fixtures".
EOF
  exit 2
}

dir=server/test/fixtures/wire
case "${1:-}" in
  "")
    rm -f "$dir"/*.jsonl
    (cd server && WIRE=record npx vitest run test/wire.test.ts)
    ;;
  --check)
    seen="$(mktemp)"
    trap 'rm -f "$seen"' EXIT
    (cd server && WIRE= WIRE_SEEN="$seen" npx vitest run test/wire.test.ts)
    ;;
  *) usage ;;
esac

node --input-type=module - "$dir" "${seen:-}" <<'EOF'
import fs from "node:fs";
import path from "node:path";
import { wireProblems } from "./server/test/wire-fixtures.mjs";
const [dir, seenFile] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
const seen = seenFile ? new Set(fs.readFileSync(seenFile, "utf8").split("\n").filter(Boolean)) : null;
let bad = 0;
for (const f of files) {
  if (seen && !seen.has(f)) {
    console.error(`wire: ${dir}/${f}: no scenario wrote it; record again with scripts/wire-fixtures.sh`);
    bad = 1;
  }
  for (const p of wireProblems(fs.readFileSync(path.join(dir, f), "utf8"))) {
    console.error(`wire: ${dir}/${f} holds ${p}`);
    bad = 1;
  }
}
const bytes = files.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
console.log(`wire: ${files.length} goldens, ${bytes} bytes${bad ? "" : ", all current and clean"}`);
process.exit(bad);
EOF
