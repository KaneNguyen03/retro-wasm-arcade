"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { check } = require("./check");

const repo = path.resolve(__dirname, "../..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "architecture-test-"));
const realMeta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1"], { cwd: repo, maxBuffer: 64 << 20, encoding: "utf8" }));

function member(meta, name) {
  return meta.packages.find((p) => p.name === name && meta.workspace_members.includes(p.id));
}

function addDep(meta, from, to, opts = {}) {
  const p = member(meta, from);
  const target = meta.packages.find((q) => q.name === to);
  p.dependencies.push({ name: to, kind: opts.kind ?? null, ...(target && meta.workspace_members.includes(target.id) ? { path: path.dirname(target.manifest_path) } : {}) });
  const node = meta.resolve.nodes.find((n) => n.id === p.id);
  node.deps.push({ name: to.replace(/-/g, "_"), pkg: target ? target.id : `registry+fake#${to}@1.0.0`, dep_kinds: [{ kind: opts.kind ?? null, target: null }] });
}

function copy(rel, dest) {
  fs.cpSync(path.join(repo, rel), path.join(dest, rel), { recursive: true, filter: (s) => !s.includes("node_modules") && !s.endsWith(".wasm") });
}

let cases = 0;
let failures = 0;

function run(want, what, mutate) {
  cases += 1;
  const root = path.join(tmp, `case${cases}`);
  for (const rel of ["server/src", "server/package.json", "web", "crates/cards/src/lib.rs"]) copy(rel, root);
  const meta = structuredClone(realMeta);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const edit = (rel, fn) => fs.writeFileSync(path.join(root, rel), fn(fs.readFileSync(path.join(root, rel), "utf8")));
  mutate({ meta, write, edit });
  const errors = check({ root, metadata: meta });
  const got = errors.length ? "fail" : "pass";
  if (got !== want) {
    failures += 1;
    console.log(`  x architecture self-test: ${what}: expected ${want}, got ${got}`);
    for (const e of errors) console.log(`      | ${e}`);
  }
}

run("pass", "the tree as it is", () => {});
run("fail", "cards gains a third-party crate", ({ meta }) => addDep(meta, "cards", "getrandom"));
run("fail", "cards depends on a workspace crate", ({ meta }) => addDep(meta, "cards", "cards-wasm"));
run("pass", "cards gains a dev-dependency", ({ meta }) => addDep(meta, "cards", "proptest", { kind: "dev" }));
run("fail", "cards-wasm depends on the client crate", ({ meta }) => addDep(meta, "cards-wasm", "retro-wasm-arcade"));
run("fail", "cards-wasm pulls macroquad", ({ meta }) => addDep(meta, "cards-wasm", "macroquad"));
run("fail", "the client depends on cards-wasm", ({ meta }) => addDep(meta, "retro-wasm-arcade", "cards-wasm"));
run("fail", "a new workspace crate without a layer", ({ meta }) => {
  const p = structuredClone(member(meta, "cards"));
  p.name = "extra";
  p.id = p.id.replace("cards#", "extra#");
  meta.packages.push(p);
  meta.workspace_members.push(p.id);
  meta.resolve.nodes.push({ id: p.id, deps: [], dependencies: [], features: [] });
});
run("fail", "cards loses #![no_std]", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", "")));
run("fail", "cards links std outside tests", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", "extern crate std;")));
run("fail", "the server imports the client", ({ write }) => write("server/src/extra.ts", 'import { x } from "../../src/main";\n'));
run("fail", "the server imports a web plugin", ({ write }) => write("server/src/tables/extra.ts", 'export * from "../../../web/arcade_net.js";\n'));
run("fail", "a bare package not in server/package.json", ({ write }) => write("server/src/extra.ts", 'import _ from "lodash";\n'));
run("pass", "a cloudflare: module", ({ write }) => write("server/src/extra.ts", 'import { DurableObject } from "cloudflare:workers";\n'));
run("fail", "one game adapter imports another", ({ write }) => {
  write("server/src/tables/tien_len.ts", 'import { CONFIG } from "./config";\nexport const A = CONFIG;\n');
  write("server/src/tables/poker.ts", 'import {\n  A,\n} from "./tien_len";\nexport const B = A;\n');
});
run("fail", "adapters in tables/games/ import each other", ({ write }) => {
  write("server/src/tables/games/poker/view.ts", 'import { A } from "../tien_len/view";\n');
  write("server/src/tables/games/tien_len/view.ts", "export const A = 1;\n");
});
run("pass", "a game adapter imports the framework", ({ write }) => write("server/src/tables/poker.ts", 'import { SEATS } from "./config";\nimport type { Env } from "../index";\n'));
run("fail", "a top-level module reaches into tables/", ({ edit }) => edit("server/src/games.ts", (t) => 'import { SEATS } from "./tables/config";\n' + t));
run("fail", "tables/ imports a value from index.ts", ({ edit }) => edit("server/src/tables/lobby.ts", (t) => t.replace('import type { Env } from "../index";', 'import { Env } from "../index";')));
run("fail", "a second module loads the rules wasm", ({ edit }) => edit("server/src/tables/escrow.ts", (t) => 'import w from "./cards.wasm";\n' + t));
run("fail", "a leaf module imports", ({ edit }) => edit("server/src/tables/settle.ts", (t) => 'import { SEATS } from "./config";\n' + t));
run("fail", "a dynamic import from outside server/src", ({ write }) => write("server/src/extra.ts", 'export const m = () => import("../../tools/harness/check.js");\n'));
run("fail", "a web plugin imports from outside web/", ({ write }) => write("web/extra.js", 'import { x } from "../server/src/index";\n'));

fs.rmSync(tmp, { recursive: true, force: true });
if (failures) {
  console.log(`architecture self-test: ${failures} of ${cases} cases wrong`);
  process.exit(1);
}
console.log(`architecture self-test: ${cases} cases ok`);
