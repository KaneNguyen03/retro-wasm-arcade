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
Both run the normaliser's and the scan's own tests first
(server/test/wire-fixtures.self-test.mjs).
See docs/backend.md, "Wire fixtures".
EOF
  exit 2
}

case "${1:-}" in
  "") mode=record ;;
  --check) mode= ;;
  *) usage ;;
esac
[[ -x server/node_modules/.bin/vitest ]] || { echo "wire-fixtures.sh: the server's packages are missing; run: npm ci --prefix server" >&2; exit 1; }

node --test --test-reporter=dot server/test/wire-fixtures.self-test.mjs
dir=server/test/fixtures/wire
seen="$(mktemp)"
trap 'rm -f "$seen"' EXIT
(cd server && WIRE="$mode" WIRE_SEEN="$seen" ./node_modules/.bin/vitest run test/wire.test.ts)

node --input-type=module - "$dir" "$seen" "$mode" <<'EOF'
import fs from "node:fs";
import path from "node:path";
import { wireProblems } from "./server/test/wire-fixtures.mjs";
const [dir, seenFile, mode] = process.argv.slice(2);
const seen = new Set(fs.readFileSync(seenFile, "utf8").split("\n").filter(Boolean));
let bad = 0;
for (const f of fs.readdirSync(dir).filter((f) => !f.endsWith(".jsonl"))) {
  console.error(`wire: ${dir}/${f}: not a golden (goldens are .jsonl); remove it`);
  bad = 1;
}
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort()) {
  if (seen.has(f)) continue;
  if (mode === "record") {
    fs.unlinkSync(path.join(dir, f));
    console.log(`wire: removed ${dir}/${f}: no scenario wrote it`);
  } else {
    console.error(`wire: ${dir}/${f}: no scenario wrote it; record again with scripts/wire-fixtures.sh`);
    bad = 1;
  }
}
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
for (const f of files) {
  for (const p of wireProblems(fs.readFileSync(path.join(dir, f), "utf8"))) {
    console.error(`wire: ${dir}/${f} holds ${p}`);
    bad = 1;
  }
}
const bytes = files.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
console.log(`wire: ${files.length} goldens, ${bytes} bytes${bad ? "" : ", all current and clean"}`);
process.exit(bad);
EOF
