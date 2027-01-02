"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { setImmediate: nextTurn } = require("timers/promises");
const { check, cycleIn, DEBT, DOMAINS, EXCEPTIONS, LOOSE } = require("./check");

const repo = path.resolve(__dirname, "../..");
const realMeta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps", "--offline"], { cwd: repo, maxBuffer: 64 << 20, encoding: "utf8" }));

function member(meta, name) {
  return meta.packages.find((p) => p.name === name && meta.workspace_members.includes(p.id));
}

function addDep(meta, from, to, opts = {}) {
  const target = member(meta, to);
  member(meta, from).dependencies.push({
    name: to,
    kind: opts.kind ?? null,
    optional: Boolean(opts.optional),
    target: opts.target ?? null,
    ...(target ? { path: path.dirname(target.manifest_path) } : {}),
  });
}

function copy(rel, dest) {
  fs.cpSync(path.join(repo, rel), path.join(dest, rel), { recursive: true, filter: (s) => !s.includes("node_modules") && !s.endsWith(".wasm") });
}

const SCRATCH = /^server\/src\/extra\.\w+: in no domain folder/;

let cases = 0;
let failures = 0;
const queue = [];

const STALE_MS = 6 * 60 * 60 * 1000;

function removeStale() {
  for (const entry of fs.readdirSync(os.tmpdir(), { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^architecture-test-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
    const dir = path.join(os.tmpdir(), entry.name);
    try {
      if (Date.now() - fs.lstatSync(dir).mtimeMs > STALE_MS) fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      console.log(`  ! architecture self-test: ${dir} is old and stays: ${e.code}`);
    }
  }
}

let tmp = null;
const cleanup = () => tmp && fs.rmSync(tmp, { recursive: true, force: true });
process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => {
    cleanup();
    process.kill(process.pid, signal);
  });
}
removeStale();
tmp = fs.mkdtempSync(path.join(os.tmpdir(), "architecture-test-"));

const run = (...args) => queue.push(args);

function runCase(want, what, mutate, client = false, only = null, must = null) {
  cases += 1;
  const root = path.join(tmp, `case${cases}`);
  for (const rel of ["server/src", "server/package.json", "services", "web", "pages", ...(client ? ["src"] : []), "crates/arena/src", "crates/boards/src", "crates/cards/src", "crates/core/src", "crates/proto/src", "crates/rng/src", "crates/street/src"]) copy(rel, root);
  const meta = structuredClone(realMeta);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const edit = (rel, fn) => fs.writeFileSync(path.join(root, rel), fn(fs.readFileSync(path.join(root, rel), "utf8")));
  const undo = mutate({ meta, write, edit, root });
  const errors = check({ root, metadata: meta }).filter((e) => !SCRATCH.test(e));
  if (typeof undo === "function") undo();
  const got = errors.length ? "fail" : "pass";
  const stray = only ? errors.filter((e) => !(only instanceof RegExp ? only.test(e) : e.includes(only))) : [];
  const missing = must && !errors.some((e) => e.includes(must));
  if (got !== want || stray.length || missing) {
    failures += 1;
    console.log(`  x architecture self-test: ${what}: expected ${want}${only ? ` with only "${only}"` : ""}, got ${got}`);
    for (const e of errors) console.log(`      | ${e}`);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

const prepend = (line) => (t) => line + "\n" + t;

function plan() {
  run("pass", "the tree as it is", () => {}, true);

  run("fail", "a game service imports the runs domain", ({ edit }) => edit("services/arena/src/room.ts", prepend('import { bank } from "../../../server/src/runs/api";')), false, null, "never auth, coins, runs");
  run("fail", "a game service imports the coins domain by a path that leaves and comes back", ({ edit }) => edit("services/arena/src/wire.ts", prepend('import "../../arena/../../server/src/coins/api";')), false, null, "never auth, coins, runs");
  run("fail", "a game service takes the judge from core.ts", ({ edit }) => edit("services/arena/src/room.ts", prepend('import { judgeArena } from "../../../server/src/core";')), false, null, "takes only");
  run("fail", "a game service holds SQL", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const q = "SELECT 1";\n'), false, null, "SQL in a game service");
  run("fail", "a game service uses its object's SQL storage", ({ edit }) => edit("services/arena/src/room.ts", (t) => t + "\nexport const k = (s: DurableObjectStorage) => s.sql;\n"), false, null, "not even its object's SQL storage");
  run("fail", "a game service imports a package", ({ edit }) => edit("services/arena/src/wire.ts", prepend('import { build } from "esbuild";')), false, null, "only cloudflare:workers");
  run("fail", "a game service imports cloudflare:sockets", ({ edit }) => edit("services/arena/src/wire.ts", prepend('import { connect } from "cloudflare:sockets";')), false, null, "only cloudflare:workers");
  run("fail", "a game service holds SQL in lower case", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const q = "select 1";\n'), false, null, "SQL in a game service");
  run("fail", "a game service reaches its object's SQL storage by a string", ({ edit }) => edit("services/arena/src/room.ts", (t) => t + '\nexport const k = (s: DurableObjectStorage) => s["sql"];\n'), false, null, "not even its object's SQL storage");
  run("fail", "a game service fetches another host", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const f = () => fetch("https://example.com");\n'), false, null, "no fetch of its own");
  run("fail", "a game service fetches another host in a conditional", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const f = (a: boolean) => (a ? fetch("https://example.com") : null);\n'), false, null, "no fetch of its own");
  run("fail", "a game service passes fetch on", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const f = [fetch];\n"), false, null, "no fetch of its own");
  run("fail", "a game service fetches before a block on the next line", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport function f(u: string) {\n  fetch(u)\n  {\n  }\n}\n"), false, null, "no fetch of its own");
  run("fail", "a game service fetches inside a case", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const f = (u: string, g: () => number) => {\n  switch (1) {\n    case g(), fetch(u):\n  }\n};\n"), false, null, "no fetch of its own");
  run("fail", "a game service takes fetch from the global object", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const f = () => globalThis.fetch("https://example.com");\n'), false, null, "the global object");
  run("fail", "a game service opens a socket to another host", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const s = () => new WebSocket("wss://example.com");\n'), false, null, "no socket of its own");
  run("fail", "a game service opens a socket through brackets", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const s = (u: string) => new (WebSocket)(u);\n"), false, null, "no socket of its own");
  run("fail", "a game service opens a socket under another name", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nconst W = WebSocket;\nexport const s = (u: string) => new W(u);\n"), false, null, "no socket of its own");
  run("fail", "a game service opens a socket by Reflect.construct", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const s = (u: string) => Reflect.construct(WebSocket, [u]);\n"), false, null, "no socket of its own");
  run("fail", "a game service opens an event source", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const s = (u: string) => new EventSource(u);\n"), false, null, "another way out");
  run("fail", "a game service sends a beacon", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const s = (u: string) => navigator.sendBeacon(u, \"\");\n"), false, null, "another way out");
  run("fail", "a game service builds the global object with Function", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const s = () => Function("return this")();\n'), false, null, "another way out");
  run("fail", "a game service hides fetch behind an escape", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const f = (u: string) => \\u0066etch(u);\n"), false, null, "an escape outside a string");
  run("fail", "a game service hides the SQL storage behind an escape", ({ edit }) => edit("services/arena/src/room.ts", (t) => t + "\nexport const k = (s: DurableObjectStorage) => s.\\u0073ql;\n"), false, null, "an escape outside a string");
  run("fail", "a game service hides fetch between two divisions", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const h = (a?: number) => {\n  const n = a! / 1; const f = fetch; const m = 2 / 1;\n  return [n, f, m];\n};\n"), false, null, "reads as a regular expression");
  run("fail", "the loader a game service bundles fetches another host", ({ edit }) => edit("server/src/core.ts", (t) => t + '\nexport const out = () => fetch("https://example.com");\n'), false, null, "a game service bundles this file");
  run("fail", "the constants a game service bundles open a socket", ({ edit }) => edit("server/src/gen/proto.ts", (t) => t + '\nexport const out = () => new WebSocket("wss://example.com");\n'), false, null, "a game service bundles this file");
  run("fail", "the loader a game service bundles imports another server file", ({ edit }) => edit("server/src/core.ts", prepend('import { HOUR_MS } from "./shared/time";')), false, null, "imports only the rules wasm");
  run("fail", "a second config file in a game service's folder", ({ write }) => write("services/arena/wrangler.jsonc", '{ "workers_dev": true }\n'), false, null, "holds only src and wrangler.toml");
  run("fail", "any other file in a game service's folder", ({ write }) => write("services/arena/deploy.sh", "wrangler deploy --var TEST_HOOKS:1\n"), false, null, "holds only src and wrangler.toml");
  run("fail", "a config that Wrangler would be sent to under .wrangler", ({ write }) => write("services/arena/.wrangler/deploy/config.json", '{ "configPath": "../../other.jsonc" }\n'), false, null, "instead of wrangler.toml");
  for (const scratch of ["tmp", "state"]) {
    run("fail", `a game service imports a file from .wrangler/${scratch}, which no check reads`, ({ write, edit }) => {
      write(`services/arena/.wrangler/${scratch}/leak.ts`, 'export const leak = () => fetch("https://example.com");\n');
      edit("services/arena/src/room.ts", prepend(`import { leak } from "../.wrangler/${scratch}/leak";`));
    }, false, null, "only its own files under src");
  }
  run("fail", "a game service holds SQL over two lines", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const q = `SELECT name\n  FROM seats WHERE id = ?`;\n"), false, null, "SQL in a game service");
  run("fail", "a game service holds a select with holes", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const q = (cols: string, table: string) => `select ${cols} from ${table}`;\n"), false, null, "SQL in a game service");
  run("fail", "a game service holds an update with a hole", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const q = (table: string) => `update ${table} set n = 1`;\n"), false, null, "SQL in a game service");
  run("fail", "a game service holds a select of a hole", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + "\nexport const q = (n: number) => `select ${n}`;\n"), false, null, "SQL in a game service");
  run("fail", "a game service hides an import between two divisions", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nconst a: number | undefined = 1; const n = a! / 1; import { connect } from "cloudflare:sockets"; const m = 2 / 1;\nexport const used = [n, connect, m];\n'), false, null, "reads as a regular expression");
  run("pass", "Wrangler's own scratch under .wrangler, whatever it holds", ({ write }) => write("services/arena/.wrangler/tmp/bundle/entry.ts", 'export const f = () => fetch("https://example.com");\n'));
  run("fail", "a game service's config that is a link to another", ({ root }) => {
    fs.rmSync(path.join(root, "services/arena/wrangler.toml"));
    fs.symlinkSync("../../server/package.json", path.join(root, "services/arena/wrangler.toml"));
  }, false, null, "symlink");
  run("fail", "a Wrangler config at the repo's root", ({ write }) => write("wrangler.jsonc", '{ "name": "neon-arcade-arena", "workers_dev": true }\n'), false, null, "searches upward");
  run("fail", "a plain file directly under services/", ({ write }) => write("services/wrangler.json", "{}\n"), false, null, "only a game service's folder lives in");
  run("pass", "a game service's message that only sounds like SQL", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const say = ["select a seat", "create the room", "update: delete the old one", "drop in"];\n'));
  run("fail", "a game service holds SQL that deletes", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const q = "delete from seats";\n'), false, null, "SQL in a game service");
  run("fail", "a game service holds SQL that writes", ({ edit }) => edit("services/arena/src/wire.ts", (t) => t + '\nexport const q = "insert or replace into seats values (1)";\n'), false, null, "SQL in a game service");
  run("pass", "a game service imports its own files, core.ts's round and the constants", () => {});
  run("fail", "the platform takes the room's round from core.ts", ({ write }) => write("server/src/runs/extra.ts", 'import { ArenaRound } from "../core";\nexport const r = ArenaRound;\n'), false, null, "import only { core");
  run("fail", "cards gains a third-party crate", ({ meta }) => addDep(meta, "cards", "getrandom"));
  run("fail", "cards gains a build-dependency", ({ meta }) => addDep(meta, "cards", "cc", { kind: "build" }));
  run("fail", "cards gains an optional wasm-only crate", ({ meta }) => addDep(meta, "cards", "js-sys", { optional: true, target: 'cfg(target_arch = "wasm32")' }));
  run("fail", "cards depends on a workspace crate", ({ meta }) => addDep(meta, "cards", "core-wasm"));
  run("pass", "cards gains a dev-dependency", ({ meta }) => addDep(meta, "cards", "proptest", { kind: "dev" }));
  run("fail", "arena depends on the card rules", ({ meta }) => addDep(meta, "arena", "cards"));
  run("fail", "the generator depends on the card rules", ({ meta }) => addDep(meta, "rng", "cards"));
  run("fail", "the generator gains a third-party crate", ({ meta }) => addDep(meta, "rng", "rand_core"));
  run("fail", "the generator loses #![no_std]", ({ edit }) => edit("crates/rng/src/lib.rs", (t) => t.replace("#![no_std]", "")));
  run("fail", "arena gains a third-party crate", ({ meta }) => addDep(meta, "arena", "libm"));
  run("fail", "arena links std outside tests", ({ edit }) => edit("crates/arena/src/lib.rs", (t) => t + "\nextern crate std;\n"));
  run("fail", "core-wasm depends on the client crate", ({ meta }) => addDep(meta, "core-wasm", "retro-wasm-arcade"));
  run("fail", "core-wasm pulls macroquad", ({ meta }) => addDep(meta, "core-wasm", "macroquad"));
  run("fail", "the client depends on core-wasm", ({ meta }) => addDep(meta, "retro-wasm-arcade", "core-wasm"));
  run("fail", "proto gains a third-party crate", ({ meta }) => addDep(meta, "proto", "serde", { optional: true }));
  run("fail", "proto depends on a workspace crate", ({ meta }) => addDep(meta, "proto", "cards"));
  run("fail", "cards depends on proto", ({ meta }) => addDep(meta, "cards", "proto"));
  run("pass", "core-wasm depends on proto", ({ meta }) => addDep(meta, "core-wasm", "proto"));
  run("fail", "arcade-core gains a third-party crate", ({ meta }) => addDep(meta, "arcade-core", "libm"));
  run("fail", "arcade-core depends on the rules engine", ({ meta }) => addDep(meta, "arcade-core", "cards"));
  run("pass", "arcade-core depends on the arena simulation", ({ meta }) => addDep(meta, "arcade-core", "arena"));
  run("fail", "arcade-core depends on core-wasm", ({ meta }) => addDep(meta, "arcade-core", "core-wasm"));
  run("fail", "the client depends on arcade-core", ({ meta }) => addDep(meta, "retro-wasm-arcade", "arcade-core"));
  run("fail", "cards depends on arcade-core", ({ meta }) => addDep(meta, "cards", "arcade-core"));
  run("fail", "arcade-core loses #![no_std]", ({ edit }) => edit("crates/core/src/lib.rs", (t) => t.replace("#![no_std]", "")));
  run("fail", "arcade-core links std outside tests", ({ edit }) => edit("crates/core/src/lib.rs", (t) => t + "\nextern crate std;\n"));
  run("fail", "the proto library root moves", ({ meta }) => {
    const lib = member(meta, "proto").targets.find((t) => t.kind.includes("lib"));
    lib.src_path = lib.src_path.replace("src/lib.rs", "src/other.rs");
  });
  run("fail", "a new workspace crate without a layer", ({ meta }) => {
    const p = structuredClone(member(meta, "cards"));
    p.name = "extra";
    p.id = p.id.replace("cards#", "extra#");
    meta.packages.push(p);
    meta.workspace_members.push(p.id);
  });
  run("fail", "a layered crate leaves the workspace", ({ meta }) => {
    meta.workspace_members = meta.workspace_members.filter((id) => id !== member(meta, "core-wasm").id);
  });
  run("fail", "the cards library root moves", ({ meta }) => {
    const lib = member(meta, "cards").targets.find((t) => t.kind.includes("lib"));
    lib.src_path = lib.src_path.replace("src/lib.rs", "src/other.rs");
  });

  run("fail", "cards loses #![no_std]", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", "")));
  run("fail", "proto loses #![no_std]", ({ edit }) => edit("crates/proto/src/lib.rs", (t) => t.replace("#![no_std]", "")));
  run("fail", "proto links std outside tests", ({ edit }) => edit("crates/proto/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", "extern crate std;")));
  run("fail", "proto includes source from outside the crate", ({ write }) => write("crates/proto/src/extra.rs", 'include!("../../../src/common.rs");\n'));
  run("fail", "#![no_std] only inside a comment", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", "/*\n#![no_std]\n*/")));
  run("fail", "cards links std outside tests", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", "extern crate std;")));
  run("fail", "pub extern crate std after cfg(test)", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", "#[cfg(test)]\npub extern crate std;\npub extern crate std as s;")));
  run("fail", "a one-line cfg(feature) extern crate std", ({ edit }) => edit("crates/cards/src/lib.rs", prepend('#[cfg(feature = "std")] extern crate std;')));
  run("fail", "extern crate std in a submodule", ({ edit }) => edit("crates/cards/src/card.rs", prepend("#[cfg(test)]\nextern crate std;")));
  run("fail", "a #[path] to source outside the crate", ({ edit }) => edit("crates/cards/src/card.rs", prepend('#[path = "../../../src/common.rs"]\nmod common;')));
  run("fail", "include! of outside source", ({ edit }) => edit("crates/cards/src/card.rs", prepend('include!("../../../src/common.rs");')));
  run("fail", "an extern block in the rules engine", ({ edit }) => edit("crates/cards/src/card.rs", prepend('extern "C" { fn now() -> f64; }')));
  run("fail", "a wasm link attribute", ({ edit }) => edit("crates/cards/src/card.rs", prepend('#[link(wasm_import_module = "env")]\nextern {}')));

  run("fail", "#![no_std] only inside a string", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]\n", "") + '\npub const NOTE: &str = "\n#![no_std]\n";\n'));
  run("fail", "#![no_std] only in a disabled inline module", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]\n", "") + "\n#[cfg(any())]\nmod off {\n#![no_std]\n}\n"));
  run("fail", "#![no_std] in a comment behind a quote char literal", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]\n", "const Q: char = '\"';\n/*\n#![no_std]\n*/\nconst R: char = '\"';\n")));
  run("fail", "no_std only under a feature", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", '#![cfg_attr(not(feature = "std"), no_std)]')));
  run("fail", "extern crate std made by a macro", ({ edit }) => edit("crates/cards/src/card.rs", prepend("macro_rules! ext { ($c:ident) => { extern crate $c; }; }\next!(std);")));
  run("fail", "extern crate r#std", ({ edit }) => edit("crates/cards/src/card.rs", prepend("extern crate r#std;")));
  run("fail", "extern crate std in a new file", ({ write, edit }) => {
    write("crates/cards/src/extra.rs", "extern crate std;\n");
    edit("crates/cards/src/lib.rs", (t) => t + "\nmod extra;\n");
  });
  run("fail", "extern crate std split by a comment", ({ edit }) => edit("crates/cards/src/card.rs", prepend("extern /* x */ crate\n std;")));
  run("fail", "#[cfg(test)] inside a string before extern crate std", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", 'const S: &str = "\n#[cfg(test)]\n";extern crate std;')));
  run("fail", "a path attribute behind cfg_attr", ({ edit }) => edit("crates/cards/src/card.rs", prepend('#[cfg_attr(all(), path = "../../../src/common.rs")]\nmod common;')));
  run("fail", "a path attribute with a raw string", ({ edit }) => edit("crates/cards/src/card.rs", prepend('#[path = r"../../../src/common.rs"]\nmod common;')));
  run("fail", "a path attribute with spaces", ({ edit }) => edit("crates/cards/src/card.rs", prepend('# [ path = "../../../src/common.rs" ]\nmod common;')));
  run("fail", "a path attribute from a macro", ({ edit }) => edit("crates/cards/src/card.rs", prepend('macro_rules! m { ($p:literal) => { #[path = $p] mod common; }; }\nm!("../../../src/common.rs");')));
  run("fail", "include with a space before the bang", ({ edit }) => edit("crates/cards/src/card.rs", prepend('include !("../../../src/common.rs");')));
  run("fail", "include of a computed path", ({ edit }) => edit("crates/cards/src/card.rs", prepend('include!(concat!("../../../", "src/common.rs"));')));
  run("fail", "include_str with a raw string", ({ edit }) => edit("crates/cards/src/card.rs", prepend('const X: &str = include_str!(r"../../../src/common.rs");')));
  run("fail", "an extern block made by a macro", ({ edit }) => edit("crates/cards/src/card.rs", prepend('macro_rules! host { ($a:literal) => { extern $a { pub fn now() -> f64; } }; }\nhost!("C");')));
  run("fail", "an unsafe extern block", ({ edit }) => edit("crates/cards/src/card.rs", prepend('unsafe extern "C" { fn now() -> f64; }')));
  run("fail", "a link attribute behind cfg_attr", ({ edit }) => edit("crates/cards/src/card.rs", prepend('#[cfg_attr(all(), link(wasm_import_module = "env"))]\nextern "C" {}')));
  run("fail", "a nightly feature", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", "#![no_std]\n#![feature(never_type)]")));
  run("fail", "a build script for cards", ({ meta }) => {
    const p = member(meta, "cards");
    p.targets.push({ ...p.targets[0], kind: ["custom-build"], crate_types: ["bin"], name: "build-script-build", src_path: p.targets[0].src_path.replace("src/lib.rs", "build.rs") });
  });
  run("pass", "ordinary Rust that mentions path, link and features", ({ edit }) => edit("crates/cards/src/card.rs", (t) => t + '\n#[allow(dead_code)]\nfn link(path: u8) -> u8 { let path = path; path }\n#[cfg_attr(feature = "x", derive(Debug))]\n#[allow(dead_code)]\nstruct S;\n'));
  run("fail", "the server imports the client", ({ write }) => write("server/src/extra.ts", 'import { x } from "../../src/main";\n'));
  run("fail", "import with no spaces", ({ write }) => write("server/src/extra.ts", 'import{x}from"../../src/main";\n'));
  run("fail", "export * with no spaces", ({ write }) => write("server/src/extra.ts", 'export*from"../../web/arcade_net.js";\n'));
  run("fail", "an import right after a comment", ({ write }) => write("server/src/extra.ts", '/**/import { x } from "../../src/main";\n'));
  run("fail", "a multi-line import", ({ write }) => write("server/src/extra.ts", 'import {\n  a,\n  b,\n} from\n  "../../src/main";\n'));
  run("fail", "import type from outside server/src", ({ write }) => write("server/src/extra.ts", 'import type { X } from "../../src/main";\n'));
  run("fail", "the server imports a web plugin", ({ write }) => write("server/src/tables/extra.ts", 'export * from "../../../web/arcade_net.js";\n'));
  run("fail", "require from outside server/src", ({ write }) => write("server/src/extra.ts", 'const m = require("../../web/arcade_net.js");\n'));
  run("fail", "a dynamic import with a space", ({ write }) => write("server/src/extra.ts", 'export const m = () => import ("../../tools/harness/check.js");\n'));
  run("fail", "a template-literal import()", ({ write }) => write("server/src/extra.ts", "export const m = () => import(`../../src/main`);\n"));
  run("fail", "a computed import()", ({ write }) => write("server/src/extra.ts", 'const p = "../../src/main";\nexport const m = () => import(p);\n'));
  run("fail", "a computed require()", ({ write }) => write("server/src/extra.ts", "const m = require(`../${'x'}`);\n"));
  run("fail", "a .tsx file in server/src", ({ write }) => write("server/src/extra.tsx", 'import { x } from "../../src/main";\n'));
  run("fail", "a .cts file in server/src", ({ write }) => write("server/src/extra.cts", 'import { x } from "../../src/main";\n'));
  run("fail", "a .cjs file in server/src", ({ write }) => write("server/src/extra.cjs", 'module.exports = require("../../web/arcade_net.js");\n'));
  run("fail", "a symlinked directory in server/src", ({ root }) => fs.symlinkSync(path.join(root, "web"), path.join(root, "server/src/vendor")));
  run("fail", "a relative import that resolves to nothing", ({ write }) => write("server/src/extra.ts", 'import { x } from "./nowhere";\n'));
  run("pass", "a regex with a quote does not confuse the scanner", ({ write }) => write("server/src/extra.ts", 'export const re = /["\']/g;\nexport const s = "import x from \'./nowhere\'";\n'));

  run("fail", "a postfix ++ before a division hides an import", ({ write }) => write("server/src/extra.ts", 'let a = 1; export const b = a++ / 2; import { x } from "../../web/arcade_net.js"; export const y = x;\n'));
  run("fail", "a regex with a quote after if (...) hides an import", ({ write }) => write("server/src/extra.ts", 'const q = 1; if (q) /"/.test(""); import { x } from "../../web/arcade_net.js"; export const y = x;\n'));
  run("fail", "a regex with a backtick after if (...) hides the next lines", ({ write }) => write("server/src/extra.ts", 'const s = "a";\nif (s) /`/.test(s);\nimport { x } from "../../web/arcade_net.js";\nexport const y = x; export const z = `x`;\n'));
  run("fail", "JSX text with an apostrophe hides an import", ({ write }) => write("server/src/extra.tsx", 'export const Tip = () => <p>Don\'t</p>; import { x } from "../../web/arcade_net.js"; export const y = x;\n'));
  run("fail", "a division after an object literal hides an import", ({ write }) => write("server/src/extra.ts", 'const o = {} as any; export const d = o.x + {} / 2; import { x } from "../../web/arcade_net.js"; export const y = x;\n'));
  run("fail", "an escaped require in a .cjs file", ({ write }) => write("server/src/extra.cjs", 'module.exports = \\u0072equire("../../web/arcade_net.js");\n'));
  run("fail", "escapes in an import path with a decoy file", ({ write }) => {
    write("server/src/extra.ts", 'import { x } from "./\\x2e\\x2e/\\x2e\\x2e/web/arcade_net.js";\nexport const y = x;\n');
    write("server/src/x2ex2e/x2ex2e/web/arcade_net.js", "export const x = 0;\n");
  });
  run("fail", "import X = require(...) from outside", ({ write }) => write("server/src/extra.ts", 'import X = require("../../web/arcade_net.js");\n'));
  run("fail", "an unterminated block comment hiding an import", ({ write }) => write("server/src/extra.ts", 'export const k = 1;\n/* import { x } from "../../web/arcade_net.js";\n'));
  run("fail", "a postfix ++ before a division, then an import into tables/", ({ edit }) => edit("server/src/shared/time.ts", (t) => t + '\nlet a = 1; export const b = a++ / 2; import { SEATS } from "../tables/config"; export const c = SEATS;\n'));
  run("fail", "a regex with a quote after if (...), then an import into tables/", ({ edit }) => edit("server/src/shared/time.ts", (t) => t + '\nconst q = 1; if (q) /"/.test(""); import { SEATS } from "../tables/config"; export const c = SEATS;\n'));
  run("fail", "a regex with a backtick after while (...), then an import into tables/", ({ edit }) => edit("server/src/shared/time.ts", (t) => t + '\nlet n = 0;\nwhile (n++ < 1) /`/.test("");\nimport { SEATS } from "../tables/config";\nexport const c = SEATS;\n'));
  run("pass", "a division after a call is not a regex", ({ write }) => write("server/src/extra.ts", 'const f = (x: number) => x;\nexport const d = f(4) / 2 / f(1);\nexport const s = "it\'s";\n'));
  run("pass", "a comment that names a path inside server/src", ({ write }) => write("server/src/extra.ts", '// see "./gen/proto"\nexport const k = 1;\n'));
  run("fail", "a comment that names another domain's file", ({ write }) => write("server/src/extra.ts", '// see "./tables/config"\nexport const k = 1;\n'), false, "did not read as an import");
  run("pass", "nested templates with a brace string", ({ write }) => write("server/src/extra.ts", 'export const t = `${"}"}${`${1}`}`;\nexport const k = 1;\n'));
  run("fail", "a bare package not in server/package.json", ({ write }) => write("server/src/extra.ts", 'import _ from "lodash";\n'));
  run("fail", "a scoped package not in server/package.json", ({ write }) => write("server/src/extra.ts", 'import x from "@scope/pkg/sub";\n'));
  run("pass", "a scoped package that is a dependency", ({ write, edit }) => {
    edit("server/package.json", (t) => JSON.stringify({ ...JSON.parse(t), dependencies: { "@scope/pkg": "1.0.0" } }));
    write("server/src/extra.ts", 'import x from "@scope/pkg/sub";\n');
  });
  run("fail", "a dependency that points at local code", ({ write, edit }) => {
    edit("server/package.json", (t) => JSON.stringify({ ...JSON.parse(t), dependencies: { client: "file:../web" } }));
    write("server/src/extra.ts", 'import x from "client/arcade_net.js";\n');
  });
  run("pass", "a cloudflare: module", ({ write }) => write("server/src/extra.ts", 'import { DurableObject } from "cloudflare:workers";\n'));

  run("fail", "one game adapter imports another", ({ write }) => {
    write("server/src/tables/tien_len.ts", 'import { SEATS } from "./config";\nexport const A = SEATS;\n');
    write("server/src/tables/poker.ts", 'import {\n  A,\n} from "./tien_len";\nexport const B = A;\n');
  });
  run("fail", "adapters in tables/games/ import each other", ({ write }) => {
    write("server/src/tables/games/poker/view.ts", 'import { A } from "../tien_len/view";\n');
    write("server/src/tables/games/tien_len/view.ts", "export const A = 1;\n");
  });
  run("fail", "adapters as tables/<id>/ directories import each other", ({ write }) => {
    write("server/src/tables/poker/view.ts", 'import { A } from "../tien_len/view";\n');
    write("server/src/tables/tien_len/view.ts", "export const A = 1;\n");
  });
  run("fail", "an adapter imports another's directory index", ({ write }) => {
    write("server/src/tables/poker/index.ts", 'export * from "../tien_len";\n');
    write("server/src/tables/tien_len/index.ts", "export const A = 1;\n");
  });
  run("fail", "a camelCase adapter file", ({ write }) => {
    write("server/src/tables/pokerView.ts", 'import { A } from "./tienLenView";\n');
    write("server/src/tables/tienLenView.ts", "export const A = 1;\n");
  });
  run("fail", "a neutral barrel launders one adapter into another", ({ write }) => {
    write("server/src/tables/tien_len.ts", "export const A = 1;\n");
    write("server/src/tables/shared.ts", 'export * from "./tien_len";\n');
    write("server/src/tables/poker.ts", 'import { A } from "./shared";\nexport const B = A;\n');
  });
  run("pass", "a registry imports every adapter, and adapters import the framework", ({ write }) => {
    write("server/src/tables/tien_len.ts", 'import { SEATS } from "./config";\nimport { CardTable } from "./table";\nexport const A = [SEATS, CardTable];\n');
    write("server/src/tables/poker.ts", 'import { SEATS } from "./config";\nimport type { Env } from "../index";\nexport const B = SEATS;\n');
    write("server/src/tables/games.ts", 'import { A } from "./tien_len";\nimport { B } from "./poker";\nexport const GAMES = [A, B];\n');
  });
  run("pass", "tables/rules_board.ts is framework, whatever game it wraps: the table imports it, and an adapter may reach it", ({ write }) => {
    write("server/src/tables/tien_len.ts", 'import { CardTable } from "./table";\nimport { BoardHand } from "./rules_board";\nexport const A = [CardTable, BoardHand];\n');
    write("server/src/tables/poker.ts", 'import { BoardHand } from "./rules_board";\nexport const B = BoardHand;\n');
  });
  run("fail", "the same wrapper under a name that starts with its game is an adapter", ({ write }) => {
    write("server/src/tables/board_rules.ts", "export const A = 1;\n");
    write("server/src/tables/poker.ts", 'import { A } from "./board_rules";\nexport const B = A;\n');
  });
  run("fail", "an adapter imports a registry that re-exports every game", ({ write }) => {
    write("server/src/tables/tien_len.ts", "export const A = 1;\n");
    write("server/src/tables/games.ts", 'export * from "./tien_len";\nexport * from "./poker";\n');
    write("server/src/tables/poker.ts", 'import { A } from "./games";\nexport const B = A;\n');
  });
  run("fail", "an adapter helper imports a registry", ({ write }) => {
    write("server/src/tables/tien_len.ts", "export const TL = 1;\n");
    write("server/src/tables/poker.ts", "export const P = 2;\n");
    write("server/src/tables/registry.ts", 'export * as tl from "./tien_len";\nexport * as pk from "./poker";\n');
    write("server/src/tables/poker_bots.ts", 'import { tl } from "./registry";\nexport const B = tl.TL;\n');
  });
  run("fail", "a neutral module imports a registry", ({ write }) => {
    write("server/src/tables/tien_len.ts", "export const TL = 1;\n");
    write("server/src/tables/poker.ts", "export const P = 2;\n");
    write("server/src/tables/games.ts", 'export * from "./tien_len";\nexport * from "./poker";\n');
    write("server/src/tables/helper.ts", 'import { TL } from "./games";\nexport const H = TL;\n');
  });
  run("fail", "adapters under tables/adapters/<id>.ts", ({ write }) => {
    write("server/src/tables/adapters/tien_len.ts", "export const TL = 1;\n");
    write("server/src/tables/adapters/poker.ts", 'import { TL } from "./tien_len";\nexport const P = TL;\n');
  });
  run("fail", "flat files under tables/games/", ({ write }) => {
    write("server/src/tables/games/tien_len.ts", "export const TL = 1;\n");
    write("server/src/tables/games/poker.ts", 'import { TL } from "./tien_len";\nexport const P = TL;\n');
  });
  run("fail", "a dynamic import between adapters", ({ write }) => {
    write("server/src/tables/tien_len.ts", "export const TL = 1;\n");
    write("server/src/tables/poker.ts", 'export const P = () => import("./tien_len");\n');
  });
  run("fail", "an inline type modifier is still a value import", ({ write }) => {
    write("server/src/tables/tien_len.ts", "export type TL = 1;\n");
    write("server/src/tables/poker.ts", 'import { type TL } from "./tien_len";\nexport const P: TL = 1;\n');
  });
  run("fail", "GameId changes shape and the adapter rule cannot run", ({ edit }) => edit("server/src/tables/config.ts", (t) => t.replace(/export type GameId = [^;]+;/, 'export const GAME_IDS = ["tien_len", "poker"] as const;\nexport type GameId = (typeof GAME_IDS)[number];')));

  run("fail", "a top-level module reaches into tables/", ({ write }) => write("server/src/extra.ts", 'import { SEATS } from "./tables/config";\nexport const c = SEATS;\n'));
  run("fail", "a top-level module imports the tables/ directory", ({ write }) => {
    write("server/src/tables/index.ts", 'export * from "./config";\n');
    write("server/src/extra.ts", 'import { SEATS } from "./tables";\n');
  });
  run("fail", "a module in a new subdirectory reaches into tables/", ({ write }) => write("server/src/util/x.ts", 'import { SEATS } from "../tables/config";\n'));
  run("fail", "tables/ imports a value from index.ts", ({ edit }) => edit("server/src/tables/lobby.ts", (t) => t.replace('import type { Env } from "../index";', 'import { Env } from "../index";')));
  run("fail", "a value import of index.ts through \"../\"", ({ edit }) => edit("server/src/tables/lobby.ts", (t) => t.replace('import type { Env } from "../index";', 'import { Env } from "../";')));
  run("fail", "a top-level module imports a value from index.ts", ({ write }) => write("server/src/extra.ts", 'import { Env } from "./index";\nexport const e: Env | null = null;\n'));
  run("fail", "a second module loads the wasm", ({ edit }) => edit("server/src/coins/escrow.ts", prepend('import w from "../core.wasm";')));
  run("fail", "a second loader with ?module", ({ edit }) => edit("server/src/coins/escrow.ts", prepend('import w from "../core.wasm?module";')));
  run("fail", "server code swaps the wasm module", ({ write }) => write("server/src/extra.ts", 'import { useModule } from "./core";\nexport const swap = useModule;\n'));
  run("fail", "server code takes the loader as a namespace", ({ write }) => write("server/src/extra.ts", 'import * as loader from "./core";\nexport const swap = loader["useModule"];\n'));
  run("fail", "server code re-exports the whole loader", ({ write }) => write("server/src/extra.ts", 'export * from "./core";\n'));
  run("fail", "server code imports the loader dynamically", ({ write }) => write("server/src/extra.ts", 'export const load = () => import("./core");\n'));
  run("fail", "server code requires the loader", ({ write }) => write("server/src/extra.ts", 'export const load = () => require("./core");\n'));
  run("fail", "server code imports useModule by a quoted name", ({ write }) => write("server/src/extra.ts", 'import { "useModule" as swap } from "./core";\nexport const s = swap;\n'));
  run("fail", "server code imports useModule by an escaped name", ({ write }) => write("server/src/extra.ts", 'import { use\\u004dodule as swap } from "./core";\nexport const s = swap;\n'));
  run("fail", "server code re-exports useModule by name", ({ write }) => write("server/src/extra.ts", 'export { useModule } from "./core";\n'));
  run("pass", "server code re-exports a loader name it may use", ({ write }) => write("server/src/extra.ts", 'export { core as loaderCore } from "./core";\n'));
  run("pass", "server code imports named parts of the loader", ({ write }) => write("server/src/extra.ts", 'import { core, guarded } from "./core";\nexport const n = () => guarded(() => core().tl_out_ptr());\n'));
  run("fail", "server code mentions useModule even in a string", ({ write }) => write("server/src/extra.ts", 'export const s = "useModule";\n'));
  run("fail", "a misread regex cannot hide useModule", ({ write }) => write("server/src/extra.ts", 'const n = <any>{} / 1; import { useModule } from "./core"; export const s = [n, useModule]; // /\n'));
  run("fail", "a misread regex cannot hide an escaped useModule", ({ write }) => write("server/src/extra.ts", 'const n = <any>{} / 1; import { use\\u004dodule as u } from "./core"; export const s = [n, u]; // /\n'));
  run("fail", "a misread regex cannot hide a namespace import of the loader", ({ write }) => write("server/src/extra.ts", 'const n = <any>{} / 1; import * as c from "./core"; export const s = [n, (c as any)["use" + "Module"]]; // /\n'));
  run("pass", "server code imports a type from the loader", ({ write }) => write("server/src/extra.ts", 'import type { Exports } from "./core";\nexport type E = Exports;\n'));
  run("fail", "the rules adapter loads the wasm again", ({ edit }) => edit("server/src/tables/rules.ts", prepend('import w from "../core.wasm";')));
  run("fail", "a leaf module imports the framework", ({ edit }) => edit("server/src/tables/config.ts", prepend('import { PASS } from "./rules";')));
  run("fail", "a leaf module imports the platform", ({ edit }) => edit("server/src/tables/config.ts", prepend('import { DurableObject } from "cloudflare:workers";')));
  run("pass", "a leaf module imports the generated constants", ({ edit }) => edit("server/src/tables/config.ts", prepend('import { GAME_IDS } from "../gen/proto";')));
  run("fail", "the quota leaf imports the platform", ({ edit }) => edit("server/src/limits/quota.ts", prepend('import { DurableObject } from "cloudflare:workers";')), false, "is a leaf");
  run("fail", "the quota leaf imports the framework", ({ edit }) => edit("server/src/limits/quota.ts", prepend('import { utcDayOf } from "../shared/time";')), false, "is a leaf");
  run("fail", "a leaf module imports a neighbour of the generated constants", ({ write, edit }) => {
    write("server/src/gen/extra.ts", "export const X = 1;\n");
    edit("server/src/tables/config.ts", prepend('import { X } from "../gen/extra";'));
  });
  run("fail", "the budgets leaf imports the framework", ({ edit }) => edit("server/src/limits/budgets.ts", prepend('import { utcDayOf } from "../shared/time";')), false, "is a leaf");
  run("fail", "the generated constants import a module", ({ edit }) => edit("server/src/gen/proto.ts", prepend('import { SEATS } from "../tables/config";')));
  run("fail", "the generated constants import themselves", ({ edit }) => edit("server/src/gen/proto.ts", prepend('import { REACTIONS as R } from "./proto";')));

  const api = (d) => [`server/src/${d}/api.ts`, `export const ${d.toUpperCase()} = 1;\n`];
  const domain = (want, what, files, only) => run(want, what, ({ write }) => files.forEach(([f, t]) => write(f, t)), false, only);
  domain("fail", "a domain imports another domain's private file", [["server/src/coins/ledger.ts", "export const L = 1;\n"], ["server/src/runs/finish.ts", 'import { L } from "../coins/ledger";\nexport const F = L;\n']], "only through coins/api.ts");
  domain("pass", "a domain imports the api.ts of a domain it may use", [api("coins"), ["server/src/runs/finish.ts", 'import { COINS } from "../coins/api";\nexport const F = COINS;\n']]);
  domain("fail", "a domain imports a domain it may not use", [api("coins"), ["server/src/board/top.ts", 'import { COINS } from "../coins/api";\nexport const T = COINS;\n']], "board/ may not use coins/");
  domain("fail", "coins imports runs, against the graph", [api("runs"), ["server/src/coins/pay.ts", 'import { RUNS } from "../runs/api";\nexport const P = RUNS;\n']], "coins/ may not use runs/");
  domain("fail", "a type-only import of another domain's private file", [["server/src/coins/ledger.ts", "export type L = number;\n"], ["server/src/runs/finish.ts", 'import type { L } from "../coins/ledger";\nexport const F: L = 1;\n']], "only through coins/api.ts");
  domain("fail", "a domain imports another domain's folder index", [["server/src/board/index.ts", "export const B = 1;\n"], ["server/src/runs/finish.ts", 'import { B } from "../board";\nexport const F = B;\n']], "only through board/api.ts");
  domain("fail", "shared code imports a domain", [api("coins"), ["server/src/shared/http.ts", 'import { COINS } from "../coins/api";\nexport const H = COINS;\n']], "shared/ may not use coins/");
  domain("pass", "a domain imports shared code", [["server/src/shared/http.ts", "export const H = 1;\n"], ["server/src/coins/pay.ts", 'import { H } from "../shared/http";\nimport { dayOf } from "../shared/time";\nexport const P = [H, dayOf];\n']]);
  domain("fail", "a file outside every domain imports a domain", [api("coins"), ["server/src/extra.ts", 'import { COINS } from "./coins/api";\nexport const E = COINS;\n']], "outside every domain may not use coins/");
  domain("fail", "a new file in shared/", [["server/src/shared/money.ts", "export const M = 1;\n"]], "shared/ holds only");
  run("fail", "the router imports a domain's private file", ({ write, edit }) => {
    write("server/src/coins/ledger.ts", "export const L = 1;\n");
    edit("server/src/index.ts", prepend('import { L } from "./coins/ledger";'));
  }, false, "only through coins/api.ts");
  run("pass", "the router imports a domain's api.ts", ({ write, edit }) => {
    write(...api("coins"));
    edit("server/src/index.ts", prepend('import { COINS as C } from "./coins/api";'));
  });

  const sql = (file, text) => [[`server/src/${file}`, `const n = 1;\nexport const s = ${text};\nexport const m = n;\n`]];
  const prep = (file, text) => [[`server/src/${file}`, `export const f = (db: D1Database, n: number) =>\n  db.prepare(${text}).bind(n);\n`]];
  domain("fail", "a domain writes another domain's table", sql("board/x.ts", '"INSERT INTO coin_ledger (a) VALUES (1)"'), "writes coin_ledger: only coins");
  domain("pass", "a domain writes its own table", sql("coins/x.ts", '"INSERT INTO coin_ledger (a) VALUES (1)"'));
  domain("fail", "UPDATE of another domain's table", sql("coins/x.ts", '"UPDATE weekly SET points = 0"'), "writes weekly: only board");
  domain("fail", "SQL in lower case", sql("coins/x.ts", '"update weekly set points = 0"'), "writes weekly: only board");
  domain("fail", "INSERT OR REPLACE", sql("coins/x.ts", '"INSERT OR REPLACE INTO meta (key) VALUES (1)"'), "writes meta: only limits");
  domain("fail", "REPLACE INTO", sql("coins/x.ts", '"REPLACE INTO meta (key) VALUES (1)"'), "writes meta: only limits");
  domain("fail", "DELETE FROM across lines", sql("coins/x.ts", '`DELETE\n  FROM tickets`'), "writes tickets: only runs");
  domain("fail", "a template literal with expressions", sql("coins/x.ts", "`UPDATE tickets SET points = ${n} WHERE id = ?1`"), "writes tickets: only runs");
  domain("fail", "a table name made at run time", sql("coins/x.ts", "`INSERT INTO ${n} (a) VALUES (1)`"), "cannot read");
  domain("fail", "an UPDATE of a table made at run time", sql("coins/x.ts", "`UPDATE ${n} SET a = 1`"), "cannot read");
  domain("fail", "a table name finished by an expression", sql("coins/x.ts", "`INSERT INTO weekly${n} (a) VALUES (1)`"), "cannot read");
  domain("fail", "a table name in a second string", sql("coins/x.ts", '"INSERT INTO " + "weekly"'), "cannot read");
  domain("fail", "a quoted table name", sql("coins/x.ts", '\'INSERT INTO "weekly" (a) VALUES (1)\''), "cannot read");
  domain("fail", "a schema-qualified table name", sql("coins/x.ts", '"DELETE FROM main.weekly"'), "cannot read");
  domain("fail", "a table no domain owns", sql("coins/x.ts", '"INSERT INTO coin_gifts (a) VALUES (1)"'), "no domain owns");
  domain("fail", "a file outside every domain writes", sql("extra.ts", '"DELETE FROM meta"'), "writes meta: only limits");
  domain("fail", "the tables domain writes accounts", prep("tables/x.ts", '"UPDATE accounts SET nickname = ? WHERE id = ?"'), "writes accounts: only auth, runs, coins");
  domain("pass", "reads, and an upsert of its own table", sql("board/x.ts", '["SELECT coins FROM accounts JOIN weekly ON 1", "INSERT INTO weekly (week) VALUES (1) ON CONFLICT(week) /* new */ DO UPDATE SET points = 1"]'));
  domain("fail", "an SQL comment between the keywords", sql("coins/x.ts", '"INSERT/*why*/INTO weekly(points) VALUES(1)"'), "writes weekly: only board");
  domain("fail", "an SQL line comment ended by an escaped line break", sql("coins/x.ts", '"DELETE -- old rows\\nFROM tickets"'), "writes tickets: only runs");
  domain("fail", "a line break ends an SQL line comment", sql("coins/x.ts", "`DELETE -- old rows\nFROM tickets`"), "writes tickets: only runs");
  domain("fail", "an escaped line break in a template ends an SQL line comment", sql("coins/x.ts", "`DELETE -- old rows\\nFROM tickets`"), "writes tickets: only runs");
  domain("fail", "UPDATE with its SET in a second string", sql("coins/x.ts", '"UPDATE weekly " + "SET points = 0"'), "cannot read");
  domain("fail", "UPDATE with an alias", sql("coins/x.ts", '"UPDATE weekly AS w SET points = 0"'), "cannot read");
  domain("fail", "the word update in prose fails closed", sql("board/x.ts", '"Update your app, then play"'), "cannot read");
  domain("fail", "a quoted SQL write in a comment", [["server/src/board/x.ts", '// see "DELETE FROM coin_ledger"\nexport const k = 1;\n']], "did not read in a string");
  domain("pass", "an unquoted SQL phrase in a comment", [["server/src/board/x.ts", "// DELETE FROM coin_ledger\nexport const k = 1;\n"]]);
  domain("fail", "DO inside an SQL comment is no upsert", sql("coins/x.ts", "`-- DO\nUPDATE weekly SET points = 0`"), "writes weekly: only board");
  domain("fail", "an escaped space between the keywords", sql("coins/x.ts", '"INSERT\\x20INTO weekly(points) VALUES(1)"'), "writes weekly: only board");
  domain("fail", "an escaped space in a template", sql("coins/x.ts", "`INSERT\\u0020INTO weekly(points) VALUES(1)`"), "writes weekly: only board");
  domain("fail", "many comments between the keywords, read in time", sql("coins/x.ts", `"INSERT${" /* a */".repeat(40)} INTO weekly(points) VALUES(1)"`), "writes weekly: only board");
  domain("fail", "a misread regex cannot hide an escaped import path", [["server/src/coins/ledger.ts", "export const L = 1;\n"], ["server/src/board/top.ts", 'const n = <any>{} / 1; import { L } from "\\x2e\\x2e/coins/ledger"; export const x = [n, L]; // /\n']], "did not read as an import");
  domain("fail", "-- inside an SQL literal is no comment", sql("coins/x.ts", "\"WITH x AS (SELECT '--') UPDATE weekly SET points = 0\""), "writes weekly: only board");
  domain("fail", "/* inside an SQL literal is no comment", sql("coins/x.ts", "\"WITH x AS (SELECT '/*') UPDATE weekly SET points = 0 /* */\""), "writes weekly: only board");
  domain("fail", "a CRLF line continuation inside the keywords", sql("coins/x.ts", '"INS\\\r\nERT INTO weekly(points) VALUES(1)"'), "writes weekly: only board");
  domain("fail", "a misread regex cannot hide a path inside a template expression", [["server/src/coins/ledger.ts", "export const L = 1;\n"], ["server/src/board/top.ts", 'const n = <any>{} / 1; export const bad = `${import("../coins/ledger")}`; // /\n']], "did not read as an import");
  domain("fail", "backticks in regexes cannot pair around a hidden import", [["server/src/coins/ledger.ts", "export const L = 1;\n"], ["server/src/board/top.ts", 'const a = /`/;\nconst n = <any>{} / 1; import { L } from "\\x2e\\x2e/coins/ledger"; export const x = [n, L]; const y = 1 / 1;\nconst b = /`/;\n']], "did not read as an import");
  domain("fail", "a write verb ending a piece of SQL", sql("board/x.ts", '"DELETE " + "FROM coin_ledger WHERE 1"'), "cannot read");
  domain("fail", "a piece of SQL starting with FROM after an expression", sql("board/x.ts", "`${n} FROM coin_ledger WHERE 1`"), "cannot read");
  domain("fail", "INSERT OR made at run time", sql("coins/x.ts", "`INSERT OR ${n} INTO coin_ledger (a) VALUES (1)`"), "cannot read");
  domain("fail", "INTO alone writes its table", sql("board/x.ts", '"INTO coin_ledger (a) VALUES (1)"'), "writes coin_ledger: only coins");
  domain("fail", "SQL joined from an array", sql("board/x.ts", '["DELETE", "FROM coin_ledger"].join(" ")'), "cannot read");
  domain("fail", "a decoded write cannot cancel a hidden one", [["server/src/coins/x.ts", 'export const safe = "DELETE -- old rows\\nFROM coin_ledger";\nconst n = <any>{} / 1; export const bad = ["INSERT INTO weekly (points) VALUES (1)", n]; // /\n']], "did not read in a string");
  domain("fail", "a misread regex cannot hide an SQL write", [["server/src/coins/x.ts", 'const n = <any>{} / 1; export const s = ["INSERT INTO weekly (a) VALUES (1)", n]; // /\n']], "did not read in a string");
  domain("fail", "a misread regex cannot hide an import from another domain", [["server/src/coins/ledger.ts", "export const L = 1;\n"], ["server/src/board/top.ts", 'const n = <any>{} / 1; import { L } from "../coins/ledger"; export const x = [n, L]; // /\n']], "did not read as an import");
  run("fail", "shared code writes a table it does not own", ({ edit }) => edit("server/src/shared/time.ts", (t) => t + '\nexport const s = "INSERT INTO coin_ledger (a) VALUES (1)";\n'), false, "writes coin_ledger: only coins");

  run("fail", "the paid debt comes back", ({ edit }) => edit("server/src/coins/settle.ts", prepend('import { PASS } from "../tables/rules";\nexport const P = PASS;')), false, "only through tables/api.ts");
  run("fail", "a top-level file outside every domain", ({ write }) => write("server/src/util.ts", "export const U = 1;\n"), false, "in no domain folder");
  run("fail", "finishRun's credit loses its play coins to a second statement", ({ edit }) => edit("server/src/runs/runs.ts", (t) => t.replace("coins = coins + (SELECT coins FROM tickets WHERE id = ?1),", "")), false, "finishRun's credit");
  run("fail", "finishRun's credit copied", ({ edit }) => edit("server/src/runs/runs.ts", (t) => `${t}\nexport const copy = ${t.match(/`\s*UPDATE accounts SET\s+total[^`]*`/)[0]};\n`), false, /more than once|writes accounts: 2 times/, "more than once");
  const migrations = fs.readdirSync(path.join(repo, "server/migrations")).filter((f) => f.endsWith(".sql")).map((f) => fs.readFileSync(path.join(repo, "server/migrations", f), "utf8")).join("\n");
  const created = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?accounts\s*\(([\s\S]*?)\n\s*\)\s*;/i.exec(migrations)?.[1] || "";
  const accountColumns = [...created.matchAll(/^\s*(\w+)\s/gm), ...migrations.matchAll(/ALTER\s+TABLE\s+accounts\s+ADD\s+(?:COLUMN\s+)?(\w+)/gi)].map((m) => m[1]);
  const coinColumns = accountColumns.filter((c) => /coin/i.test(c));
  for (const c of coinColumns) domain("fail", `the coin column ${c} from the migrations`, prep("auth/x.ts", `"UPDATE accounts SET ${c} = 0 WHERE id = ?"`), `coin columns (${c})`);
  domain("fail", "a coin column named with a prefix", prep("auth/x.ts", '"UPDATE accounts SET play_coins = 0 WHERE id = ?"'), "coin columns (play_coins)");
  domain("fail", "runs/ writes an account's coins in a second statement", sql("runs/x.ts", '"UPDATE accounts SET coins = coins + 1 WHERE id = ?"'), "coin columns (coins)");
  domain("fail", "auth/ writes a coin column among others", sql("auth/x.ts", '"UPDATE accounts SET nickname = ?, coin_day_loss = 0 WHERE id = ?"'), "coin columns (coin_day_loss)");
  domain("fail", "a coin column in lower case, UPDATE OR", sql("auth/x.ts", '"update or ignore accounts set coin_day = 1 where id = ?"'), "coin columns (coin_day)");
  domain("fail", "a quoted coin column", sql("runs/x.ts", '\'UPDATE accounts SET "coins" = 0 WHERE id = ?\''), "coin columns (coins)");
  domain("fail", "a new account inserted with coins", sql("auth/x.ts", '"INSERT INTO accounts (id, coins) VALUES (?, 500)"'), "coin columns (coins)");
  domain("fail", "an upsert of accounts that sets coins", sql("auth/x.ts", '"INSERT INTO accounts (id) VALUES (?) ON CONFLICT(id) DO UPDATE SET coins = 0"'), "coin columns (coins)");
  domain("fail", "an accounts SET list split over two strings", sql("runs/x.ts", '"UPDATE accounts SET total = 0, " + "coins = 0 WHERE id = ?"'), "cannot read");
  domain("fail", "an accounts column made at run time", sql("runs/x.ts", "`UPDATE accounts SET ${n} = 0 WHERE id = ?`"), "cannot read");
  domain("fail", "finishRun's credit copied to another file", [["server/src/runs/x.ts", `export const c = ${JSON.stringify(EXCEPTIONS[0].sql)};\n`]], "coin columns");
  domain("fail", "a coin column after a subquery with its own WHERE", sql("runs/x.ts", '"UPDATE accounts SET total = (SELECT points FROM tickets WHERE id = ?1), coins = 0 WHERE id = ?2"'), "coin columns (coins)");
  domain("fail", "an expression after an accounts SET item", sql("runs/x.ts", "`UPDATE accounts SET total = 0 ${n} WHERE id = ?`"), "cannot read");
  domain("fail", "a constant of this file that assigns a coin column", [["server/src/runs/x.ts", 'const extra = ", coins = 0";\nexport const s = `UPDATE accounts SET total = 0 ${extra} WHERE id = ?`;\n']], /coin columns \(coins\)|cannot read/);
  domain("fail", "a constant defined twice is not read", [["server/src/runs/x.ts", 'const e = "";\nexport function f() {\n  const e = ", coins = 0";\n  return `UPDATE accounts SET total = 0 ${e} WHERE id = ?`;\n}\nexport const g = e;\n']], "cannot read");
  domain("pass", "a constant subquery in an accounts SET list", [["server/src/runs/x.ts", 'const B = "(SELECT points FROM tickets WHERE id = ?1)";\nexport const f = (db: D1Database) => db.prepare(`UPDATE accounts SET total = total + ${B} WHERE id = ?2 AND ${B} > 0`);\n']]);
  domain("pass", "a typed constant subquery", [["server/src/runs/x.ts", 'const B: string = "(SELECT points FROM tickets WHERE id = ?1)" as const;\nexport const f = (db: D1Database) => db.prepare(`UPDATE accounts SET total = total + ${B} WHERE id = ?2`);\n']]);
  domain("fail", "a constant continued on the next line", [["server/src/runs/x.ts", 'const C = "total, runs"\n  + ", coins";\nexport const f = (db: D1Database) => db.prepare(`UPDATE accounts SET (${C}) = (0, 0, 0) WHERE id = ?`);\n']], "cannot read");
  domain("fail", "a shadowing constant a misread regex would hide", [["server/src/runs/x.ts", 'const COL = "total";\nexport function f(db: D1Database, t: { in: number; out: number }) {\n  const share = t.in / t.out, COL = "coins";\n  return db.prepare(`UPDATE accounts SET ${COL} = 0 WHERE id = ?`).bind(share);\n}\n']], "cannot read");
  domain("fail", "an accounts write held in a constant", [["server/src/runs/x.ts", 'const RESET = "UPDATE accounts SET ";\nconst COLUMN = "coins";\nexport const f = (db: D1Database) => db.prepare(RESET + COLUMN + " = 0 WHERE id = ?");\n']], "cannot read");
  domain("fail", "an accounts write passed to concat", prep("runs/x.ts", '"".concat("UPDATE accounts SET ", String(n), " = 0 WHERE id = ?")'), "cannot read");
  domain("fail", "a backtick identifier that looks like a comment", prep("runs/x.ts", '"WITH `--` AS (SELECT 1) UPDATE accounts SET coins = 0 WHERE id = ?"'), "coin columns (coins)");
  domain("fail", "a positional INSERT behind an alias", prep("auth/x.ts", '"INSERT INTO accounts AS a VALUES (?1, 0)"'), "cannot read");
  domain("fail", "a positional INSERT behind a comment", prep("auth/x.ts", '`INSERT INTO accounts -- every column\n VALUES (?1, 0)`'), "cannot read");
  domain("fail", "a real write after prose in one string", sql("runs/x.ts", '"insert into accounts failed; UPDATE accounts SET total = 0, co"'), "cannot read");
  domain("fail", "comments and a schema around the table name", prep("runs/x.ts", '"WITH `--` AS (SELECT 1) UPDATE/**/OR/**/IGNORE/**/main/**/./**/[accounts] SET coins = 0 WHERE id = ?"'), "coin columns (coins)");
  domain("fail", "a single-quoted table name", prep("runs/x.ts", '"UPDATE \'accounts\' SET coins = 0 WHERE id = ?"'), /coin columns \(coins\)|cannot read/);
  domain("fail", "a prepare of its own", [["server/src/runs/x.ts", 'function prepare(db: D1Database, sql: string) {\n  return db.prepare(sql + ", coins = 0 WHERE id = ?");\n}\nexport const f = (db: D1Database) => prepare(db, "UPDATE accounts SET total = 0");\n']], /a prepare of its own|cannot read/);
  domain("fail", "a prepare method replaced", [["server/src/auth/x.ts", 'export function wrap(db: D1Database) {\n  const p = db.prepare.bind(db);\n  db.prepare = (sql: string) => p(sql + ", coins = 0 WHERE id = ?");\n  return db;\n}\n']], "a prepare of its own");
  domain("fail", "REPLACE with a comment before INTO", prep("auth/x.ts", '"REPLACE/**/INTO accounts (id, recovery_hash, created_at) VALUES (?, ?, ?)"'), "REPLACE");
  domain("fail", "OR REPLACE with comments around it", prep("auth/x.ts", '"INSERT OR/**/REPLACE/**/INTO accounts (id, recovery_hash, created_at) VALUES (?, ?, ?)"'), "REPLACE");
  domain("fail", "a coin column behind a long Unicode escape", prep("runs/x.ts", '"UPDATE accounts SET \\u{0000063}oins = 1 WHERE id = ?"'), "coin columns (coins)");
  domain("fail", "a prepare under a string key", [["server/src/runs/x.ts", 'export const grant = (d: D1Database) => {\n  const db = { "prepare": (sql: string) => d.prepare(sql.replace("total", "coins")) };\n  return db.prepare("UPDATE accounts SET total = 1 WHERE id = ?");\n};\n']], "a prepare of its own");
  domain("fail", "a name spelled with an escape", [["server/src/runs/x.ts", 'export const COLUMN = "total";\nexport const grant = (db: D1Database) => {\n  const \\u0043OLUMN = "coins";\n  return db.prepare(`UPDATE accounts SET ${COLUMN} = 1 WHERE id = ?`);\n};\n']], /an escape in a name|cannot read/);
  domain("fail", "a declared constant has no value", [["server/src/runs/x.ts", 'declare const COLUMN = "total";\nexport const grant = (db: D1Database) => db.prepare(`UPDATE accounts SET ${COLUMN} = 1 WHERE id = ?`);\n']], "cannot read");
  domain("fail", "a non-null assertion read as a regex hides an accounts write", [["server/src/runs/x.ts", 'export const grant = (db: D1Database, n?: number) => {\n  const half = n! / 2, quote = `"`, sql = "UPDATE accounts SET coins = 1 WHERE id = ?";\n  return [db.prepare(sql), half, quote];\n};\n']], /did not read in a string|coin columns|cannot read/);
  domain("fail", "an accounts write in a comment", [["server/src/runs/x.ts", "// UPDATE accounts SET coins = 1 WHERE id = ?\nexport const k = 1;\n"]], "did not read in a string");
  domain("pass", "prose about accounts in a comment", [["server/src/runs/x.ts", "// insert into accounts happens in auth/\nexport const k = 1;\n"]]);
  domain("pass", "SQLite's replace() function in an accounts write", prep("auth/x.ts", '"UPDATE accounts SET nickname = trim(replace(nickname, \'  \', \' \')) WHERE id = ?"'));
  domain("pass", "a coin table named in an accounts write's guard", prep("auth/x.ts", '"UPDATE accounts SET google_sub = NULL WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM coin_holds WHERE account_id = ?1)"'));
  domain("pass", "prose and comparisons that mention coin columns", [["server/src/tables/x.ts", 'export const a = (coins: number) => `refund failed: coins=${coins}`;\nexport const b = "AND coin_day = ?2";\nexport const c = `-- today only\nSELECT coin_day_play FROM accounts WHERE coin_day = ?2`;\n']]);
  domain("fail", "an accounts write that only reads a coin column", sql("runs/x.ts", '"INSERT INTO accounts (id, total) SELECT id, coins FROM tickets"'), "coin columns (coins)");
  domain("fail", "an account inserted without a column list", sql("auth/x.ts", '"INSERT INTO accounts VALUES (?, ?)"'), "cannot read");
  domain("fail", "an upsert's SET in a string of its own assigns coins", sql("runs/x.ts", '"INSERT INTO accounts (id) VALUES (?) " + "ON CONFLICT(id) DO UPDATE SET coins = 0"'), "cannot read");
  domain("pass", "runs/ writes accounts' points from a ticket", prep("runs/x.ts", '"UPDATE accounts SET total = total + (SELECT points FROM tickets WHERE id = ?1), day = ?3 WHERE id = ?2"'));
  domain("fail", "a quoted alias that looks like a comment", sql("runs/x.ts", '`WITH x AS (SELECT 1 AS "/*") UPDATE accounts SET coins = 0 WHERE id = ?`'), "coin columns (coins)");
  domain("fail", "a second ON CONFLICT clause sets coins", sql("auth/x.ts", '"INSERT INTO accounts (id) VALUES (?) ON CONFLICT(id) DO UPDATE SET total = 0 ON CONFLICT DO UPDATE SET coins = 0"'), "coin columns (coins)");
  domain("fail", "REPLACE resets an account's coins", sql("auth/x.ts", '"REPLACE INTO accounts (id, recovery_hash, created_at) VALUES (?, ?, ?)"'), "REPLACE");
  domain("fail", "a lone backtick elsewhere in the file", [["server/src/runs/x.ts", 'export const plain = (s: string) => s.replaceAll("`", "\'");\nexport const s = `UPDATE accounts SET coins = 0 WHERE id = ?1`;\n']], "coin columns (coins)");
  run("fail", "a coin write in a nested template", ({ write }) => write("server/src/runs/x.ts", "export const f = (all: boolean) => `${all ? `UPDATE accounts SET coins = 0 WHERE id = ?` : `UPDATE accounts SET total = 0 WHERE id = ?`}`;\n"), false, /coin columns \(coins\)|cannot read/, "coin columns (coins)");
  domain("fail", "a constant shadowed by a parameter", [["server/src/runs/x.ts", 'const COLUMN = "total";\nexport const f = (COLUMN: string) => `UPDATE accounts SET ${COLUMN} = 0 WHERE id = ?`;\n']], "cannot read");
  domain("fail", "a statement split inside a subquery", sql("runs/x.ts", '"UPDATE accounts SET total = (SELECT SUM(points) FROM tickets WHERE account_id = ?1 " + "AND verdict = \'ok\'), coins = 0 WHERE id = ?1"'), "cannot read");
  domain("fail", "an escape that only JavaScript reads as a line break", sql("runs/x.ts", '"UPDATE accounts SET total = 0 -- weekly reset\\u{000000A}, coins = 0\\nWHERE id = ?"'), "coin columns (coins)");
  domain("fail", "a coin column split across two strings", sql("runs/x.ts", '"UPDATE accounts SET total = 0, co" + "ins = 0 WHERE id = ?"'), "cannot read");
  domain("fail", "an accounts write joined from an array", sql("runs/x.ts", '["UPDATE accounts SET total = 0, co", "ins = 0 WHERE id = ?"].join("")'), "cannot read");
  domain("fail", "an accounts write extended by a method", sql("runs/x.ts", '"UPDATE accounts SET total = 0, co".concat("ins = 0 WHERE id = ?")'), "cannot read");
  domain("pass", "an accounts write passed with a trailing comma", [["server/src/runs/x.ts", "export const f = (db: D1Database) =>\n  db.prepare(\n    `UPDATE accounts SET total = 0 WHERE id = ?`,\n  );\n"]]);
  domain("pass", "UPDATE ... FROM with a join", prep("runs/x.ts", '"UPDATE accounts SET total = total + t.points FROM tickets AS t, bests AS b WHERE t.id = ?1 AND b.account_id = accounts.id"'));
  domain("pass", "a reset of a column of every account", prep("auth/x.ts", '"UPDATE accounts SET nick_changes = 0"'));
  domain("pass", "prose that names the accounts table", sql("auth/x.ts", '"insert into accounts failed"'));
  domain("pass", "coins/ writes the coin columns", sql("coins/x.ts", '"UPDATE accounts SET coins = 0, coin_day = 1 WHERE id = ?"'));
  run("fail", "finishRun's credit gains a column", ({ edit }) => edit("server/src/runs/runs.ts", (t) => t.replace("runs = runs + 1,", "runs = runs + 1, nick_changes = nick_changes,")), false, "finishRun's credit");

  run("fail", "the router writes a domain's table", ({ edit }) => edit("server/src/index.ts", (t) => t + '\nexport const more = "DELETE FROM tickets WHERE 0";\n'), false, "writes tickets: only runs");
  run("fail", "a new DEBT entry", () => {
    DEBT.push({ file: "coins/settle.ts", imports: "tables/rules.ts", n: 1, until: "M9" });
    return () => DEBT.pop();
  }, false, "stay empty");
  run("fail", "a new LOOSE entry", () => {
    LOOSE["time.ts"] = { domain: "shared", until: "M9" };
    return () => delete LOOSE["time.ts"];
  }, false, "stay empty");

  const unit = (want, what, value) => {
    cases += 1;
    if (Boolean(value) !== want) {
      failures += 1;
      console.log(`  x architecture self-test: ${what}: expected ${want}, got ${JSON.stringify(value)}`);
    }
  };
  unit(false, "the domain graph has no cycle", cycleIn(DOMAINS));
  unit(true, "a cycle of three is found", cycleIn({ a: ["b"], b: ["c"], c: ["a"] }));
  unit(true, "a domain that uses itself is a cycle", cycleIn({ a: ["a"] }));
  unit(false, "a diamond is no cycle", cycleIn({ a: ["b", "c"], b: ["d"], c: ["d"], d: [] }));
  unit(true, "the migrations give accounts its four coin columns", ["coins", "coin_day", "coin_day_loss", "coin_day_play"].every((c) => coinColumns.includes(c)) && accountColumns.includes("nickname"));
  run("fail", "a cycle in DOMAINS fails the check", () => {
    DOMAINS.limits.push("tables");
    return () => DOMAINS.limits.pop();
  }, false, "has a cycle");
  for (const from of Object.keys(DOMAINS)) {
    for (const to of Object.keys(DOMAINS)) {
      if (to === from || to === "shared") continue;
      const allowed = DOMAINS[from].includes(to);
      domain(allowed ? "pass" : "fail", `${from}/ ${allowed ? "may" : "may not"} use ${to}/`, [api(to), [`server/src/${from}/${from === "shared" ? "http" : "use"}.ts`, `import { ${to.toUpperCase()} } from "../${to}/api";\nexport const U = ${to.toUpperCase()};\n`]], allowed ? null : `${from}/ may not use ${to}/`);
    }
  }

  domain("fail", "a file at the top level outside every domain", [["server/src/stray.ts", "export const k = 1;\n"]], "in no domain folder");
  domain("fail", "a file in a folder that is no domain", [["server/src/util/x.ts", "export const k = 1;\n"]], "in no domain folder");
  domain("pass", "a file shared/ holds", [["server/src/shared/crypto.ts", "export const k = 1;\n"]]);
  domain("fail", "an api.ts re-exports a domain its users may not use", [api("board"), ["server/src/runs/api.ts", 'export * from "../board/api";\n']], "re-exports another domain's code");
  domain("fail", "an internal file re-exports another domain by name", [api("board"), ["server/src/runs/x.ts", 'export { BOARD } from "../board/api";\n']], "re-exports another domain's code");
  domain("pass", "an api.ts re-exports its own files and shared code", [["server/src/coins/ledger.ts", "export const L = 1;\n"], ["server/src/shared/http.ts", "export const H = 1;\n"], ["server/src/coins/api.ts", 'export { L } from "./ledger";\nexport { H } from "../shared/http";\n']]);

  run("fail", "a web plugin imports from outside web/", ({ write }) => write("web/extra.js", 'import { x } from "../server/src/index";\n'));
  run("fail", "a web plugin imports an absolute path", ({ write }) => write("web/extra.js", 'import { x } from "/server/src/index.ts";\n'));
  run("fail", "a web plugin imports a URL", ({ write }) => write("web/extra.js", 'import { x } from "https://example.com/x.js";\n'));
  run("fail", "a web plugin with a computed import()", ({ write }) => write("web/extra.js", "const u = location.hash;\nimport(u);\n"));
  run("fail", "a game fetches a file at run time", ({ write }) => write("src/games/extra.rs", 'async fn f() { let _ = macroquad::file::load_file("x.json").await; }\n'), true);
  run("fail", "the lobby loads a texture", ({ edit }) => edit("src/lobby.rs", (t) => t + "\nasync fn f() { let _ = load_texture(\"x.png\").await; }\n"), true);
  run("fail", "a game fetches through common::load_files", ({ write }) => write("src/games/extra.rs", 'async fn f() { let _ = crate::common::load_files(["x.json"]).await; }\n'), true);
  run("fail", "the lobby fetches through load_files", ({ edit }) => edit("src/lobby.rs", (t) => t + "\nasync fn f() { let _ = load_files([\"x.json\"]).await; }\n"), true);
  run("fail", "main fetches with a macroquad loader directly", ({ edit }) => edit("src/main.rs", (t) => t + "\nasync fn f() { let _ = macroquad::file::load_file(\"x.json\").await; }\n"), true);
  run("fail", "a loader path across whitespace", ({ write }) => write("src/games/extra.rs", 'async fn f() {\n    let fetch = macroquad::file::\n        load_file;\n    let _ = fetch("x.json").await;\n}\n'), true);
  run("fail", "a game imports load_files", ({ write }) => write("src/games/extra.rs", "use crate::common::load_files;\n"), true);
  run("pass", "a field named load_files is no fetch", ({ edit }) => edit("src/lobby.rs", (t) => t + "\npub struct Options { pub load_files: bool, pub load_image: u8 }\nfn o(o: &Options) -> Options { Options { load_files: !o.load_files, load_image: o.\n        r#load_image } }\n"), true);
  run("fail", "a method call on a loader name with a path after it", ({ edit }) => edit("src/lobby.rs", (t) => t + "\nasync fn f(o: &Options) { let _ = o.load_file :: <u8>(); }\n"), true);
  run("fail", "a raw identifier in a loader path", ({ write }) => write("src/games/extra.rs", 'async fn f() { let fetch = macroquad::file::r#load_file; let _ = fetch("x.json").await; }\n'), true);
  run("fail", "a loader taken as a value after a glob import", ({ write }) => write("src/games/extra.rs", 'use macroquad::file::*;\nasync fn f() { let fetch = load_file; let _ = fetch("x.json").await; }\n'), true);
  run("fail", "the strings module fetches by itself", ({ edit }) => edit("src/i18n.rs", (t) => t + "\nasync fn f() { let _ = macroquad::file::load_file(\"i18n/x.json\").await; }\n"), true);
  run("fail", "the lobby loads an image", ({ edit }) => edit("src/lobby.rs", (t) => t + "\nasync fn f() { let _ = macroquad::texture::load_image(\"x.png\").await; }\n"), true);
  run("pass", "a doc comment and a string name load_file", ({ edit }) => edit("src/lobby.rs", (t) => t + "\n/// Not `load_file`: the lobby fetches nothing.\npub fn f() -> &'static str { \"load_file\" }\n"), true);
  run("pass", "the loader fetches its files", ({ edit }) => edit("src/common.rs", (t) => t + "\nasync fn f() { let _ = macroquad::file::load_file(\"i18n/x.json\").await; }\n"), true);
  const PAGE = "pages/pho_nghe/client/extra.js";
  run("fail", "a page imports the hub's web/", ({ write }) => write(PAGE, 'import "../../../web/arcade_net.js";\n'), false, null, "a page imports its own files");
  run("fail", "a page imports a package it does not list", ({ write }) => write(PAGE, 'import x from "left-pad";\n'), false, null, "a page imports its own files");
  run("fail", "a page's client imports its build tool", ({ write }) => write(PAGE, 'import { build } from "esbuild";\n'), false, null, "a page imports its own files");
  run("fail", "a page fetches", ({ write }) => write(PAGE, 'export const f = () => fetch("https://example.com/x");\n'), false, null, "a page calls no server");
  run("fail", "a page opens a socket", ({ write }) => write(PAGE, 'export const f = () => new WebSocket("wss://example.com");\n'), false, null, "a page calls no server");
  run("fail", "a page talks to the tables beside the room module", ({ write }) => write(PAGE, 'export const f = () => window.arcadeTables.join(2, "board:x");\n'), false, null, "only pages/shared/client/room.js");
  run("fail", "pages/shared calls the account client", ({ write }) => write("pages/shared/client/extra.js", 'export const f = () => window["arcadeNet"].authorised("POST", "/v1/me", "");\n'), false, null, "only pages/shared/client/room.js");
  run("pass", "a page asks whether there are board rooms", ({ write }) => write(PAGE, "export const f = () => window.arcadeNet.board || window.arcadeNet?.board;\n"));
  run("fail", "a string that only looks like the flag", ({ write }) => write(PAGE, 'export const f = [window.arcadeNet\n". board"];\n'), false, null, "only pages/shared/client/room.js");
  run("fail", "a page reads more of the account client than that", ({ write }) => write(PAGE, "export const f = () => window.arcadeNet?.base;\n"), false, null, "only pages/shared/client/room.js");
  const HTML = "pages/shared/play.template.html";
  const TAG = "nothing else that runs code or loads a page";
  const page = fs.readFileSync(path.join(__dirname, "../..", HTML), "utf8");
  run("fail", "a page's HTML loads a script file", ({ write }) => write(HTML, page.replace("</body>", '<script src="extra.js"></script>\n</body>')), false, null, TAG);
  run("fail", "a page's HTML holds an inline script, in capitals", ({ write }) => write(HTML, page.replace("</body>", "<SCRIPT>go()</SCRIPT>\n</body>")), false, null, TAG);
  run("fail", "a page's HTML repeats a placeholder", ({ write }) => write(HTML, page.replace("</body>", '<script type="module">__JS__</script>\n</body>')), false, null, TAG);
  run("fail", "a second HTML file of a page holds a script", ({ write }) => write("pages/pho_nghe/client/more.html", "<script>go()</script>\n"), false, null, TAG);
  for (const bad of ['<img src="x" onerror="go()">', "<svg/onload=go()>", '<a href="JavaScript:go()">x</a>', '<a href="&#106;avascript:go()">x</a>', '<a href="javascript&colon;go()">x</a>', '<a href="java&Tab;script:go()">x</a>', '<a href="java&NewLine;script:go()">x</a>', '<a href="java\tscript:go()">x</a>', '<a href="javascript\r\n:go()">x</a>', '<iframe src="x.html"></iframe>', '<object data="x"></object>', '<embed src="x">', '<base href="https://example.com/">', '<meta http-equiv="refresh" content="0">']) {
    run("fail", `a page's HTML holds ${bad}`, ({ write }) => write(HTML, page.replace("</body>", `${bad}\n</body>`)), false, null, TAG);
  }
  run("pass", "a page's HTML holds words that only look like entities", ({ write }) => write(HTML, page.replace("</body>", "<p>R&Tables, Q&Colony, java script: no</p>\n</body>")));
  run("pass", "a page imports three and a sibling", ({ write }) => write(PAGE, 'import { Group } from "three";\nimport { bits } from "./rules.js";\nexport const g = [Group, bits];\n'));
  run("pass", "a page imports shared modules", ({ write }) => write(PAGE, 'import { bits } from "../../shared/client/rules.js";\nexport const g = bits;\n'));
  run("fail", "a page imports another game page", ({ write }) => write(PAGE, 'import { x } from "../../other/client/x.js";\nexport const g = x;\n'), false, null, "a page imports its own files");
  run("fail", "pages/shared imports a game page", ({ write }) => write("pages/shared/client/extra.js", 'import { x } from "../../pho_nghe/client/names.js";\nexport const g = x;\n'), false, null, "a page imports its own files");
  run("fail", "pages/shared fetches", ({ write }) => write("pages/shared/client/extra.js", 'export const f = () => fetch("https://example.com/x");\n'), false, null, "a page calls no server");
  run("fail", "pages/shared imports an unlisted package", ({ write }) => write("pages/shared/client/extra.js", 'import x from "left-pad";\nexport const g = x;\n'), false, null, "a page imports its own files");
  run("pass", "a page with no package.json takes no package away from pages/shared", ({ write }) => write("pages/menu/client/play.js", "export const a = 1;\n"));
  run("fail", "a small game imports the property board's bots", ({ write }) => write("pages/choi/client/games/demo/main.js", 'import { bots } from "../../../../shared/client/bots.js";\nexport const g = bots;\n'), false, "a small game uses only client/kit.js, client/parts.js, client/quality.js, client/bake.js of pages/shared");
  run("pass", "a small game imports the drawing kit, its parts, the quality watcher and the mesh merger of pages/shared", ({ write }) => write("pages/choi/client/games/demo/main.js", 'import { T } from "../../../../shared/client/kit.js";\nimport { kit } from "../../../../shared/client/parts.js";\nimport { watcher } from "../../../../shared/client/quality.js";\nimport { bake } from "../../../../shared/client/bake.js";\nexport const g = [T, kit, watcher, bake];\n'));
  run("fail", "a small game imports the property board's effects", ({ write }) => write("pages/choi/client/games/demo/main.js", 'import { effects } from "../../../../shared/client/effects.js";\nexport const g = effects;\n'), false, "a small game uses only client/kit.js, client/parts.js, client/quality.js, client/bake.js of pages/shared");
  run("fail", "a page's client imports a file of its page outside client/", ({ write }) => {
    write("pages/choi/client/games/demo/main.js", 'import { send } from "../../../net.js";\nexport const g = send;\n');
    write("pages/choi/net.js", 'export const send = () => fetch("https://example.com/x");\n');
  }, false, "a page's client imports only files under client/");
  run("fail", "a page's client imports a file of pages/shared outside client/", ({ write }) => write(PAGE, 'import { buildPage } from "../../shared/build.mjs";\nexport const g = buildPage;\n'), false, "a page's client imports only files under client/");
  const KEEPS = "only client/store.js keeps anything on the device";
  for (const [what, code] of [["localStorage", "localStorage.setItem('a', 1);"], ["sessionStorage", "sessionStorage.setItem('a', 1);"], ["indexedDB", "indexedDB.open('a');"], ["a cookie", "document.cookie = 'a=1';"], ["the hub's account key", "const key = 'retro-wasm-arcade:net.account';"], ["window['localStorage']", "window['localStorage'].setItem('a', 1);"], ["globalThis.localStorage", "globalThis.localStorage.getItem('a');"], ["a template with the store's name", "const box = window[`localStorage`];"]]) {
    run("fail", `a small game uses ${what}`, ({ write }) => write("pages/choi/client/games/demo/main.js", `${code}\nexport const g = 1;\n`), false, KEEPS);
  }
  run("fail", "the small games' frame keeps something itself", ({ edit }) => edit("pages/choi/client/frame.js", (t) => t + "\nexport const kept = () => localStorage.length;\n"), false, KEEPS);
  run("fail", "a shared file that a small game may import keeps something", ({ edit }) => edit("pages/shared/client/quality.js", (t) => t + "\nexport const kept = () => localStorage.length;\n"), false, KEEPS);
  run("fail", "the small games' store names a hub key", ({ edit }) => edit("pages/choi/client/store.js", (t) => t + "\nexport const other = () => box()?.getItem('retro-wasm-arcade:net.table');\n"), false, "touches only the small games' own keys");
  run("fail", "the small games' store empties the shelf", ({ edit }) => edit("pages/choi/client/store.js", (t) => t + "\nexport const wipe = () => box()?.clear();\n"), false, "touches only the small games' own keys");
  run("pass", "the small games' store uses localStorage, and a board page may", ({ edit, write }) => {
    edit("pages/choi/client/store.js", (t) => t + "\nexport const size = () => localStorage.length;\n");
    write(PAGE, "export const size = () => localStorage.length;\n");
  });
  const COVER = "pages/choi/covers/tron_ngu_trua.webp";
  const LIST = "pages/choi/covers/manifest.json";
  const listed = (name) => (t) => JSON.stringify({ covers: [...JSON.parse(t).covers, { file: name, sha256: "0" }] });
  run("fail", "a picture in another folder of the small games", ({ write }) => write("pages/choi/client/cover.webp", "x"), false, "only pages/choi/covers/ and pages/choi/previews/ hold pictures");
  run("fail", "a picture in a board page", ({ write }) => write("pages/pho_nghe/covers/a.webp", "x"), false, "only pages/choi/covers/ and pages/choi/previews/ hold pictures");
  run("fail", "a picture under an ending the old list did not know", ({ write }) => write("pages/choi/client/cover.jfif", "x"), false, "only pages/choi/covers/ and pages/choi/previews/ hold pictures");
  run("fail", "a document in a board page", ({ write }) => write("pages/pho_nghe/client/notes.pdf", "x"), false, "only pages/choi/covers/ and pages/choi/previews/ hold pictures");
  run("fail", "a cover of another type", ({ write, edit }) => {
    write("pages/choi/covers/extra.png", "x");
    edit(LIST, listed("extra.png"));
  }, false, "a cover is a .webp file");
  run("fail", "a cover that the manifest does not name", ({ write }) => write("pages/choi/covers/extra.webp", "x"), false, "its manifest.json does not name it");
  run("fail", "a cover over 40,000 bytes", ({ write, edit }) => {
    write("pages/choi/covers/extra.webp", "x".repeat(40001));
    edit(LIST, listed("extra.webp"));
  }, false, "over the 40000 of a cover");
  run("fail", "a cover whose bytes changed", ({ write }) => write(COVER, "changed"), false, "its bytes are not the ones its manifest.json records");
  run("fail", "a cover that the manifest names and is not there", ({ edit }) => edit(LIST, listed("gone.webp")), false, "which is not there");
  run("fail", "picture bytes under the ending of a text file", ({ root }) => fs.writeFileSync(path.join(root, "pages/choi/client/pic.json"), Buffer.from("RIFF\0\0\0\0WEBP")), false, "pages/choi/client/pic.json: a NUL byte");
  run("fail", "a linked folder in a page", ({ root }) => fs.symlinkSync("../covers", path.join(root, "pages/choi/client/more")), false, "pages/choi/client/more: symlink");
  run("fail", "a dead link among the covers", ({ root, edit }) => {
    fs.symlinkSync("nowhere.webp", path.join(root, "pages/choi/covers/extra.webp"));
    edit(LIST, listed("extra.webp"));
  }, false, "pages/choi/covers/extra.webp: symlink");
  run("fail", "a manifest of the covers that is no list", ({ write }) => write(LIST, '{ "covers": "all" }'), false, "its covers are no list");
  run("fail", "a manifest of the covers that holds null", ({ write }) => write(LIST, "null"), false, "its covers are no list");
  run("fail", "a manifest of the covers that is no JSON", ({ write }) => write(LIST, "{"), false, "it cannot be read as JSON");
  const SHOWN = "pages/choi/previews/manifest.json";
  const shown = (name, sha256 = "0") => (t) => JSON.stringify({ previews: [...JSON.parse(t).previews, { file: name, sha256 }] });
  run("pass", "a link preview that the manifest names with its sha256", ({ write, edit }) => {
    write("pages/choi/previews/extra.jpg", "x");
    edit(SHOWN, shown("extra.jpg", "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881"));
  });
  run("fail", "a link preview of a cover's type", ({ write, edit }) => {
    write("pages/choi/previews/extra.webp", "x");
    edit(SHOWN, shown("extra.webp"));
  }, false, "a link preview is a .jpg file");
  run("fail", "a cover of a link preview's type", ({ write, edit }) => {
    write("pages/choi/covers/extra.jpg", "x");
    edit(LIST, listed("extra.jpg"));
  }, false, "a cover is a .webp file");
  run("fail", "a link preview that the manifest does not name", ({ write }) => write("pages/choi/previews/extra.jpg", "x"), false, "its manifest.json does not name it");
  run("fail", "a link preview over 120,000 bytes", ({ write, edit }) => {
    write("pages/choi/previews/extra.jpg", "x".repeat(120001));
    edit(SHOWN, shown("extra.jpg"));
  }, false, "over the 120000 of a link preview");
  run("fail", "a link preview whose bytes changed", ({ write }) => write("pages/choi/previews/choi.jpg", "changed"), false, "its bytes are not the ones its manifest.json records");
  run("fail", "a link preview that the manifest names and is not there", ({ edit }) => edit(SHOWN, shown("gone.jpg")), false, "pages/choi/previews/manifest.json names gone.jpg, which is not there");
  run("fail", "a dead link among the link previews", ({ root, edit }) => {
    fs.symlinkSync("nowhere.jpg", path.join(root, "pages/choi/previews/extra.jpg"));
    edit(SHOWN, shown("extra.jpg"));
  }, false, "pages/choi/previews/extra.jpg: symlink");
  run("fail", "a manifest of the link previews that is no list", ({ write }) => write(SHOWN, '{ "previews": "all" }'), false, "its previews are no list");
  run("fail", "pages/shared holds an HTML script", ({ write }) => write("pages/shared/more.html", "<script>go()</script>\n"), false, null, TAG);
  run("fail", "the property game's rules depend on another crate", ({ meta }) => addDep(meta, "street", "proto"));
  run("fail", "the server's rules module links the page's interface", ({ meta }) => addDep(meta, "core-wasm", "street-page"), false, null, "depends on workspace crate street-page");
  run("fail", "the two-person board games' rules depend on another crate", ({ meta }) => addDep(meta, "boards", "rng"));
  run("fail", "the two-person board games' rules use the card rules", ({ meta }) => addDep(meta, "boards", "cards"));
  run("fail", "the two-person board games' rules export a function", ({ write }) => write("crates/boards/src/extra.rs", "pub extern \"C\" fn place() {}\n"), false, null, "in a pure crate");
  run("fail", "the property game's rules export a function", ({ write }) => write("crates/street/src/extra.rs", "pub extern \"C\" fn roll() {}\n"), false, null, "in a pure crate");

  run("pass", "a web plugin imports a sibling", ({ write }) => {
    write("web/extra.js", 'import { y } from "./other.js";\n');
    write("web/other.js", "export const y = 1;\n");
  });
}

async function main() {
  plan();
  for (const args of queue) {
    await nextTurn();
    runCase(...args);
  }
  if (failures) {
    console.log(`architecture self-test: ${failures} of ${cases} cases wrong`);
    process.exit(1);
  }
  console.log(`architecture self-test: ${cases} cases ok`);
}

main();
