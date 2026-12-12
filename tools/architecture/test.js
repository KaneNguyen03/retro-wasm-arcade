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

function run(want, what, mutate, client = false) {
  cases += 1;
  const root = path.join(tmp, `case${cases}`);
  for (const rel of ["server/src", "server/package.json", "web", ...(client ? ["src"] : []), "crates/cards/src", "crates/core/src", "crates/proto/src"]) copy(rel, root);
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
  run("pass", "the tree as it is", () => {}, true);

  run("fail", "cards gains a third-party crate", ({ meta }) => addDep(meta, "cards", "getrandom"));
  run("fail", "cards gains a build-dependency", ({ meta }) => addDep(meta, "cards", "cc", { kind: "build" }));
  run("fail", "cards gains an optional wasm-only crate", ({ meta }) => addDep(meta, "cards", "js-sys", { optional: true, target: 'cfg(target_arch = "wasm32")' }));
  run("fail", "cards depends on a workspace crate", ({ meta }) => addDep(meta, "cards", "core-wasm"));
  run("pass", "cards gains a dev-dependency", ({ meta }) => addDep(meta, "cards", "proptest", { kind: "dev" }));
  run("fail", "core-wasm depends on the client crate", ({ meta }) => addDep(meta, "core-wasm", "retro-wasm-arcade"));
  run("fail", "core-wasm pulls macroquad", ({ meta }) => addDep(meta, "core-wasm", "macroquad"));
  run("fail", "the client depends on core-wasm", ({ meta }) => addDep(meta, "retro-wasm-arcade", "core-wasm"));
  run("fail", "proto gains a third-party crate", ({ meta }) => addDep(meta, "proto", "serde", { optional: true }));
  run("fail", "proto depends on a workspace crate", ({ meta }) => addDep(meta, "proto", "cards"));
  run("fail", "cards depends on proto", ({ meta }) => addDep(meta, "cards", "proto"));
  run("pass", "core-wasm depends on proto", ({ meta }) => addDep(meta, "core-wasm", "proto"));
  run("fail", "arcade-core gains a third-party crate", ({ meta }) => addDep(meta, "arcade-core", "libm"));
  run("fail", "arcade-core depends on the rules engine", ({ meta }) => addDep(meta, "arcade-core", "cards"));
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
  run("fail", "extern crate std in a submodule", ({ edit }) => edit("crates/cards/src/rng.rs", prepend("#[cfg(test)]\nextern crate std;")));
  run("fail", "a #[path] to source outside the crate", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('#[path = "../../../src/common.rs"]\nmod common;')));
  run("fail", "include! of outside source", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('include!("../../../src/common.rs");')));
  run("fail", "an extern block in the rules engine", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('extern "C" { fn now() -> f64; }')));
  run("fail", "a wasm link attribute", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('#[link(wasm_import_module = "env")]\nextern {}')));

  run("fail", "#![no_std] only inside a string", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]\n", "") + '\npub const NOTE: &str = "\n#![no_std]\n";\n'));
  run("fail", "#![no_std] only in a disabled inline module", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]\n", "") + "\n#[cfg(any())]\nmod off {\n#![no_std]\n}\n"));
  run("fail", "#![no_std] in a comment behind a quote char literal", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]\n", "const Q: char = '\"';\n/*\n#![no_std]\n*/\nconst R: char = '\"';\n")));
  run("fail", "no_std only under a feature", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", '#![cfg_attr(not(feature = "std"), no_std)]')));
  run("fail", "extern crate std made by a macro", ({ edit }) => edit("crates/cards/src/rng.rs", prepend("macro_rules! ext { ($c:ident) => { extern crate $c; }; }\next!(std);")));
  run("fail", "extern crate r#std", ({ edit }) => edit("crates/cards/src/rng.rs", prepend("extern crate r#std;")));
  run("fail", "extern crate std in a new file", ({ write, edit }) => {
    write("crates/cards/src/extra.rs", "extern crate std;\n");
    edit("crates/cards/src/lib.rs", (t) => t + "\nmod extra;\n");
  });
  run("fail", "extern crate std split by a comment", ({ edit }) => edit("crates/cards/src/rng.rs", prepend("extern /* x */ crate\n std;")));
  run("fail", "#[cfg(test)] inside a string before extern crate std", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#[cfg(test)]\nextern crate std;", 'const S: &str = "\n#[cfg(test)]\n";extern crate std;')));
  run("fail", "a path attribute behind cfg_attr", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('#[cfg_attr(all(), path = "../../../src/common.rs")]\nmod common;')));
  run("fail", "a path attribute with a raw string", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('#[path = r"../../../src/common.rs"]\nmod common;')));
  run("fail", "a path attribute with spaces", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('# [ path = "../../../src/common.rs" ]\nmod common;')));
  run("fail", "a path attribute from a macro", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('macro_rules! m { ($p:literal) => { #[path = $p] mod common; }; }\nm!("../../../src/common.rs");')));
  run("fail", "include with a space before the bang", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('include !("../../../src/common.rs");')));
  run("fail", "include of a computed path", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('include!(concat!("../../../", "src/common.rs"));')));
  run("fail", "include_str with a raw string", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('const X: &str = include_str!(r"../../../src/common.rs");')));
  run("fail", "an extern block made by a macro", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('macro_rules! host { ($a:literal) => { extern $a { pub fn now() -> f64; } }; }\nhost!("C");')));
  run("fail", "an unsafe extern block", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('unsafe extern "C" { fn now() -> f64; }')));
  run("fail", "a link attribute behind cfg_attr", ({ edit }) => edit("crates/cards/src/rng.rs", prepend('#[cfg_attr(all(), link(wasm_import_module = "env"))]\nextern "C" {}')));
  run("fail", "a nightly feature", ({ edit }) => edit("crates/cards/src/lib.rs", (t) => t.replace("#![no_std]", "#![no_std]\n#![feature(never_type)]")));
  run("fail", "a build script for cards", ({ meta }) => {
    const p = member(meta, "cards");
    p.targets.push({ ...p.targets[0], kind: ["custom-build"], crate_types: ["bin"], name: "build-script-build", src_path: p.targets[0].src_path.replace("src/lib.rs", "build.rs") });
  });
  run("pass", "ordinary Rust that mentions path, link and features", ({ edit }) => edit("crates/cards/src/rng.rs", (t) => t + '\n#[allow(dead_code)]\nfn link(path: u8) -> u8 { let path = path; path }\n#[cfg_attr(feature = "x", derive(Debug))]\n#[allow(dead_code)]\nstruct S;\n'));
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
  run("fail", "a postfix ++ before a division, then an import into tables/", ({ edit }) => edit("server/src/games.ts", (t) => t + '\nlet a = 1; export const b = a++ / 2; import { SEATS } from "./tables/config"; export const c = SEATS;\n'));
  run("fail", "a regex with a quote after if (...), then an import into tables/", ({ edit }) => edit("server/src/games.ts", (t) => t + '\nconst q = 1; if (q) /"/.test(""); import { SEATS } from "./tables/config"; export const c = SEATS;\n'));
  run("fail", "a regex with a backtick after while (...), then an import into tables/", ({ edit }) => edit("server/src/games.ts", (t) => t + '\nlet n = 0;\nwhile (n++ < 1) /`/.test("");\nimport { SEATS } from "./tables/config";\nexport const c = SEATS;\n'));
  run("pass", "a division after a call is not a regex", ({ write }) => write("server/src/extra.ts", 'const f = (x: number) => x;\nexport const d = f(4) / 2 / f(1);\nexport const s = "it\'s";\n'));
  run("pass", "a comment that names a path inside server/src", ({ write }) => write("server/src/extra.ts", '// see "./tables/config"\nexport const k = 1;\n'));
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

  run("fail", "a top-level module reaches into tables/", ({ edit }) => edit("server/src/games.ts", prepend('import { SEATS } from "./tables/config";')));
  run("fail", "a top-level module imports the tables/ directory", ({ write }) => {
    write("server/src/tables/index.ts", 'export * from "./config";\n');
    write("server/src/extra.ts", 'import { SEATS } from "./tables";\n');
  });
  run("fail", "a module in a new subdirectory reaches into tables/", ({ write }) => write("server/src/util/x.ts", 'import { SEATS } from "../tables/config";\n'));
  run("fail", "tables/ imports a value from index.ts", ({ edit }) => edit("server/src/tables/lobby.ts", (t) => t.replace('import type { Env } from "../index";', 'import { Env } from "../index";')));
  run("fail", "a value import of index.ts through \"../\"", ({ edit }) => edit("server/src/tables/lobby.ts", (t) => t.replace('import type { Env } from "../index";', 'import { Env } from "../";')));
  run("fail", "a top-level module imports a value from index.ts", ({ edit }) => edit("server/src/coins.ts", prepend('import { Env } from "./index";')));
  run("fail", "a second module loads the wasm", ({ edit }) => edit("server/src/tables/escrow.ts", prepend('import w from "../core.wasm";')));
  run("fail", "a second loader with ?module", ({ edit }) => edit("server/src/tables/escrow.ts", prepend('import w from "../core.wasm?module";')));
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
  run("fail", "the quota leaf imports the platform", ({ edit }) => edit("server/src/quota.ts", prepend('import { DurableObject } from "cloudflare:workers";')));
  run("fail", "the quota leaf imports the framework", ({ edit }) => edit("server/src/quota.ts", prepend('import { utcDayOf } from "./time";')));
  run("fail", "a leaf module imports a neighbour of the generated constants", ({ write, edit }) => {
    write("server/src/gen/extra.ts", "export const X = 1;\n");
    edit("server/src/tables/config.ts", prepend('import { X } from "../gen/extra";'));
  });
  run("fail", "the generated constants import a module", ({ edit }) => edit("server/src/gen/proto.ts", prepend('import { SEATS } from "../tables/config";')));
  run("fail", "the generated constants import themselves", ({ edit }) => edit("server/src/gen/proto.ts", prepend('import { REACTIONS as R } from "./proto";')));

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
