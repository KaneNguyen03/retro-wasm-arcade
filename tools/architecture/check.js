"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const CRATES = {
  "retro-wasm-arcade": { dir: ".", workspace: ["cards"] },
  cards: { dir: "crates/cards", workspace: [], external: false },
  "cards-wasm": { dir: "crates/cards-wasm", workspace: ["cards"], external: false },
};

const SERVER = "server/src";
const SERVER_LEAVES = ["tables/config.ts", "tables/settle.ts"];
const WASM_IMPORTER = "tables/rules.ts";

function shipped(kinds) {
  return kinds.some((k) => k.kind === null || k.kind === "build");
}

function checkCrates(meta) {
  const errors = [];
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const members = meta.workspace_members.map((id) => byId.get(id));
  const memberNames = new Set(members.map((p) => p.name));

  for (const p of members) {
    if (!CRATES[p.name]) {
      errors.push(`crate ${p.name}: a new workspace crate; give it a layer in tools/architecture/check.js and docs/architecture.md`);
    }
  }
  for (const name of Object.keys(CRATES)) {
    if (!memberNames.has(name)) errors.push(`crate ${name}: expected in the workspace but missing`);
  }

  for (const p of members) {
    const rule = CRATES[p.name];
    if (!rule) continue;
    for (const d of p.dependencies) {
      if (d.kind === "dev") continue;
      const internal = memberNames.has(d.name) || d.path !== undefined;
      if (internal && !rule.workspace.includes(d.name)) {
        errors.push(`crate ${p.name} depends on workspace crate ${d.name}: allowed ${rule.workspace.join(", ") || "none"}`);
      }
      if (!internal && rule.external === false) {
        errors.push(`crate ${p.name} depends on ${d.name}: it may have no third-party dependencies`);
      }
    }
  }

  const nodes = new Map((meta.resolve ? meta.resolve.nodes : []).map((n) => [n.id, n]));
  const closure = (id) => {
    const seen = new Set();
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      const node = nodes.get(cur);
      if (!node) continue;
      for (const d of node.deps) if (shipped(d.dep_kinds)) stack.push(d.pkg);
    }
    return seen;
  };
  const idOf = (name) => members.find((p) => p.name === name)?.id;
  const client = idOf("retro-wasm-arcade");
  const rules = idOf("cards");
  const serverWasm = idOf("cards-wasm");
  if (client && rules && serverWasm && nodes.size) {
    const rulesTree = closure(rules);
    const clientOnly = [...closure(client)].filter((id) => !rulesTree.has(id));
    const wasmTree = closure(serverWasm);
    const names = (ids) => {
      const list = [...new Set(ids.map((id) => byId.get(id)?.name ?? id))].sort();
      return list.slice(0, 6).join(", ") + (list.length > 6 ? ` and ${list.length - 6} more` : "");
    };
    const leaked = clientOnly.filter((id) => wasmTree.has(id));
    if (leaked.length) errors.push(`crate cards-wasm pulls in client-only crates (${names(leaked)}): the server's rules wasm may build from cards alone`);
    const extra = [...rulesTree].filter((id) => id !== rules);
    if (extra.length) errors.push(`crate cards pulls in ${names(extra)}: it must stay dependency-free`);
  }
  return errors;
}

function checkNoStd(root) {
  const errors = [];
  const lib = path.join(root, "crates/cards/src/lib.rs");
  if (!fs.existsSync(lib)) return [`crates/cards/src/lib.rs is missing`];
  const lines = fs.readFileSync(lib, "utf8").split("\n");
  if (!lines.some((l) => l.trim() === "#![no_std]")) errors.push("crates/cards/src/lib.rs: #![no_std] is missing");
  lines.forEach((l, i) => {
    if (/^\s*extern\s+crate\s+std\b/.test(l) && !/^\s*#\[cfg\(test\)\]\s*$/.test(lines[i - 1] || "")) {
      errors.push(`crates/cards/src/lib.rs:${i + 1}: extern crate std outside #[cfg(test)]`);
    }
  });
  return errors;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|mts|js|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

function imports(text) {
  const found = [];
  const re = /(?:^|[\s;])(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(text))) {
    const spec = m[2] || m[3] || m[4];
    const line = text.slice(0, m.index + m[0].lastIndexOf(spec)).split("\n").length;
    found.push({ spec, typeOnly: Boolean(m[1]), line });
  }
  return found;
}

function gameIds(root) {
  const config = path.join(root, SERVER, "tables/config.ts");
  if (!fs.existsSync(config)) return [];
  const m = fs.readFileSync(config, "utf8").match(/export\s+type\s+GameId\s*=\s*([^;]+);/);
  return m ? [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]) : [];
}

function gameOf(rel, games) {
  if (!rel.startsWith("tables/")) return null;
  const parts = rel.slice("tables/".length).split("/");
  const name = parts[0] === "games" && parts.length > 1 ? parts[1] : parts.length === 1 ? parts[0] : "";
  return games.find((g) => name === g || name.startsWith(g + ".") || name.startsWith(g + "_") || name.startsWith(g + "-")) || null;
}

function checkServer(root) {
  const errors = [];
  const src = path.join(root, SERVER);
  const pkgFile = path.join(root, "server/package.json");
  const pkg = fs.existsSync(pkgFile) ? JSON.parse(fs.readFileSync(pkgFile, "utf8")) : {};
  const allowedPackages = new Set(Object.keys(pkg.dependencies || {}));
  const games = gameIds(root);

  for (const file of walk(src)) {
    const rel = path.relative(src, file).split(path.sep).join("/");
    const shown = `${SERVER}/${rel}`;
    for (const imp of imports(fs.readFileSync(file, "utf8"))) {
      const at = `${shown}:${imp.line} imports "${imp.spec}"`;
      if (!imp.spec.startsWith(".")) {
        if (!imp.spec.startsWith("cloudflare:") && !allowedPackages.has(imp.spec.split("/").slice(0, imp.spec.startsWith("@") ? 2 : 1).join("/"))) {
          errors.push(`${at}: only cloudflare: modules and server/package.json dependencies`);
        }
        continue;
      }
      const target = path.resolve(path.dirname(file), imp.spec);
      const tRel = path.relative(src, target).split(path.sep).join("/");
      if (tRel.startsWith("..") || path.isAbsolute(tRel)) {
        errors.push(`${at}: the server may not import from outside server/src (client src/, web/, crates/ ...)`);
        continue;
      }
      if (/\.wasm$/.test(tRel) && rel !== WASM_IMPORTER) {
        errors.push(`${at}: only ${SERVER}/${WASM_IMPORTER} loads the rules wasm`);
      }
      if (!rel.includes("/") && rel !== "index.ts" && tRel.startsWith("tables/")) {
        errors.push(`${at}: only index.ts (the router) reaches into tables/`);
      }
      if (SERVER_LEAVES.includes(rel)) {
        errors.push(`${at}: ${rel} is a leaf (pure constants and arithmetic) and imports nothing from the server`);
      }
      if (rel.startsWith("tables/") && tRel.replace(/\.(ts|js)$/, "") === "index" && !imp.typeOnly) {
        errors.push(`${at}: tables/ may import only types from index.ts (use import type)`);
      }
      const from = gameOf(rel, games);
      const to = gameOf(tRel, games);
      if (from && to && from !== to) {
        errors.push(`${at}: the ${from} adapter may not import the ${to} adapter; share code through the tables framework`);
      }
    }
  }
  return errors;
}

function checkWeb(root) {
  const errors = [];
  const web = path.join(root, "web");
  for (const file of walk(web)) {
    for (const imp of imports(fs.readFileSync(file, "utf8"))) {
      if (!imp.spec.startsWith(".")) continue;
      const tRel = path.relative(web, path.resolve(path.dirname(file), imp.spec));
      if (tRel.startsWith("..")) {
        errors.push(`web/${path.relative(web, file)}:${imp.line} imports "${imp.spec}": web/ plugins stand alone and import nothing outside web/`);
      }
    }
  }
  return errors;
}

function check({ root, metadata }) {
  return [...checkCrates(metadata), ...checkNoStd(root), ...checkServer(root), ...checkWeb(root)];
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const root = path.resolve(opt("--root") || path.join(__dirname, "../.."));
  const metaFile = opt("--metadata");
  const metadata = metaFile
    ? JSON.parse(fs.readFileSync(metaFile, "utf8"))
    : JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1"], { cwd: root, maxBuffer: 64 << 20, encoding: "utf8" }));
  const errors = check({ root, metadata });
  if (errors.length) {
    for (const e of errors) console.log(`  x architecture: ${e}`);
    console.log(`architecture: ${errors.length} forbidden dependenc${errors.length === 1 ? "y" : "ies"} (docs/architecture.md, "Allowed dependencies")`);
    process.exit(1);
  }
  console.log("architecture: crate layers, no_std rules crate, server and web imports ok");
}

module.exports = { check };
if (require.main === module) main();
