"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { check } = require("./check");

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

let cases = 0;
let failures = 0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "architecture-test-"));

function run(want, what, mutate) {
  cases += 1;
  const root = path.join(tmp, `case${cases}`);
  for (const rel of ["server/src", "server/package.json", "web", "crates/cards/src"]) copy(rel, root);
  const meta = structuredClone(realMeta);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const edit = (rel, fn) => fs.writeFileSync(path.join(root, rel), fn(fs.readFileSync(path.join(root, rel), "utf8")));
  mutate({ meta, write, edit, root });
  const errors = check({ root, metadata: meta });
  const got = errors.length ? "fail" : "pass";
  if (got !== want) {
    failures += 1;
    console.log(`  x architecture self-test: ${what}: expected ${want}, got ${got}`);
    for (const e of errors) console.log(`      | ${e}`);
  }
}

const prepend = (line) => (t) => line + "\n" + t;

try {
  run("pass", "the tree as it is", () => {});

  run("fail", "cards gains a third-party crate", ({ meta }) => addDep(meta, "cards", "getrandom"));
  run("fail", "cards gains a build-dependency", ({ meta }) => addDep(meta, "cards", "cc", { kind: "build" }));
  run("fail", "cards gains an optional wasm-only crate", ({ meta }) => addDep(meta, "cards", "js-sys", { optional: true, target: 'cfg(target_arch = "wasm32")' }));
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
  });
  run("fail", "a layered crate leaves the workspace", ({ meta }) => {
    meta.workspace_members = meta.workspace_members.filter((id) => id !== member(meta, "cards-wasm").id);
  });
  run("fail", "the cards library root moves", ({ meta }) => {
    const lib = member(meta, "cards").targets.find((t) => t.kind.includes("lib"));
    lib.src_path = lib.src_path.replace("src/lib.rs", "src/other.rs");
  });

  run("fail", "cards loses #![no_std]", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", "")));
  run("fail", "#![no_std] only inside a comment", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", "/*\n#![no_std]\n*/")));
  run("fail", "cards links std outside tests", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", "extern crate std;")));
  run("fail", "pub extern crate std after cfg(test)", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", "#[cfg(test)]\npub extern crate std;\npub extern crate std as s;")));
  run("fail", "a one-line cfg(feature) extern crate std", ({ edit }) => edit("crates/cards/src/lib.rs", prepend('#[cfg(feature = "std")] extern crate std;')));
  run("fail", "extern crate std in a submodule", ({ edit }) => edit("crates/cards/src/rng.rs", prepend("#[cfg(test)]\nextern crate std;")));
  run("fail", "a #[path] to source outside the crate", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('#[path = "../../../src/common.rs"]\nmod common;')));
  run("fail", "include! of outside source", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('include!("../../../src/common.rs");')));
  run("fail", "an extern block in the rules engine", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('extern "C" { fn now() -> f64; }')));
  run("fail", "a wasm link attribute", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('#[link(wasm_import_module = "env")]\nextern {}')));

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
  run("pass", "a regex with a quote does not confuse the scanner", ({ write }) => write("server/src/extra.ts", 'export const re = /["\']/g;\nexport const s = "import x from \'../../src\'";\n'));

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
  run("fail", "GameId changes shape and the adapter rule cannot run", ({ edit }) => edit("server/src/tables/config.ts", (t) => t.replace(/export type GameId = [^;]+;/, 'export const GAME_IDS = ["tien_len", "poker"] as const;\nexport type GameId = (typeof GAME_IDS)[number];')));

  run("fail", "a top-level module reaches into tables/", ({ edit }) => edit("server/src/games.ts", prepend('import { SEATS } from "./tables/config";')));
  run("fail", "a top-level module imports the tables/ directory", ({ write }) => {
    write("server/src/tables/index.ts", 'export * from "./config";\n');
    write("server/src/extra.ts", 'import { SEATS } from "./tables";\n');
  });
  run("fail", "a module in a new subdirectory reaches into tables/", ({ write }) => write("server/src/util/x.ts", 'import { SEATS } from "../tables/config";\n'));
  run("fail", "tables/ imports a value from index.ts", ({ edit }) => edit("server/src/tables/lobby.ts", (t) => t.replace('import type { Env } from "../index";', 'import { Env } from "../index";')));
  run("fail", "a value import of index.ts through \"../\"", ({ edit }) => edit("server/src/tables/lobby.ts", (t) => t.replace('import type { Env } from "../index";', 'import { Env } from "../";')));
  run("fail", "a top-level module imports a value from index.ts", ({ edit }) => edit("server/src/coins.ts", prepend('import { Env } from "./index";')));
  run("fail", "a second module loads the rules wasm", ({ edit }) => edit("server/src/tables/escrow.ts", prepend('import w from "./cards.wasm";')));
  run("fail", "a second loader with ?module", ({ edit }) => edit("server/src/tables/escrow.ts", prepend('import w from "./cards.wasm?module";')));
  run("fail", "a leaf module imports the framework", ({ edit }) => edit("server/src/tables/settle.ts", prepend('import { SEATS } from "./config";')));
  run("fail", "a leaf module imports the platform", ({ edit }) => edit("server/src/tables/config.ts", prepend('import { DurableObject } from "cloudflare:workers";')));

  run("fail", "a web plugin imports from outside web/", ({ write }) => write("web/extra.js", 'import { x } from "../server/src/index";\n'));
  run("fail", "a web plugin imports an absolute path", ({ write }) => write("web/extra.js", 'import { x } from "/server/src/index.ts";\n'));
  run("fail", "a web plugin imports a URL", ({ write }) => write("web/extra.js", 'import { x } from "https://example.com/x.js";\n'));
  run("fail", "a web plugin with a computed import()", ({ write }) => write("web/extra.js", "const u = location.hash;\nimport(u);\n"));
  run("pass", "a web plugin imports a sibling", ({ write }) => {
    write("web/extra.js", 'import { y } from "./other.js";\n');
    write("web/other.js", "export const y = 1;\n");
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures) {
  console.log(`architecture self-test: ${failures} of ${cases} cases wrong`);
  process.exit(1);
}
console.log(`architecture self-test: ${cases} cases ok`);
