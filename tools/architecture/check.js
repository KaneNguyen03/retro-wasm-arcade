"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const crypto = require("crypto");

const CRATES = {
  "retro-wasm-arcade": { workspace: ["arena", "boards", "cards", "proto"] },
  arena: { workspace: ["rng"], external: false },
  boards: { workspace: [], external: false },
  cards: { workspace: ["rng"], external: false },
  "core-wasm": { workspace: ["cards", "proto", "arcade-core", "street", "boards"], external: false },
  "arcade-core": { workspace: ["arena", "proto"], external: false },
  proto: { workspace: [], external: false },
  rng: { workspace: [], external: false },
  street: { workspace: [], external: false },
  "street-page": { workspace: ["street"], external: false },
};

const SERVER = "server/src";
const GENERATED = "gen/proto.ts";
const SERVER_LEAVES = [GENERATED, "tables/config.ts", "limits/quota.ts", "limits/budgets.ts"];
const WASM_IMPORTER = "core.ts";
const CORE_NAMES = ["core", "coreGeneration", "guarded", "readOut"];
const REGISTRY_IMPORTERS = ["tables/table.ts", "index.ts"];
const PURE_CRATES = { arena: "crates/arena/src", boards: "crates/boards/src", cards: "crates/cards/src", proto: "crates/proto/src", "arcade-core": "crates/core/src", rng: "crates/rng/src", street: "crates/street/src" };
const PAGE_CALLS = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "importScripts"];
const SOURCE = /\.[cm]?[jt]sx?$/;
const LOCAL_SPEC = /^(file|link|portal|workspace|git\+file):|^\.{0,2}\//;

const ROUTER = "index.ts";
const PLATFORM = ["core.ts", GENERATED, "wasm.d.ts"];
const DOMAINS = {
  shared: [],
  limits: [],
  auth: ["limits"],
  board: ["auth", "limits"],
  coins: ["auth", "limits"],
  runs: ["auth", "board", "coins", "limits"],
  tables: ["auth", "runs", "coins", "limits"],
  services: ["runs", "auth", "limits"],
};
const LOOSE = {};
const SHARED = ["shared/config.ts", "shared/crypto.ts", "shared/http.ts", "shared/time.ts"];
const COIN_TABLES = ["coin_settings", "coin_claims", "coin_ledger", "coin_hands", "coin_holds", "coin_table_wins", "coin_pairs", "coin_flags"];
const COIN_NAME = /\b\w*coin\w*\b/gi;
const SQL_GAP = String.raw`(?:\s|\/\*[\s\S]*?\*\/|--[^\n]*(?:\n|$))`;
const QUOTED = (name) => String.raw`["'\`[]?${name}["'\`\]]?`;
const ACCOUNTS_WRITE = new RegExp(
  String.raw`\b(INTO|UPDATE(?:${SQL_GAP}+OR${SQL_GAP}+\w+)?)${SQL_GAP}*(?:${QUOTED("\\w+")}${SQL_GAP}*\.${SQL_GAP}*)?${QUOTED("accounts")}(?![\w$])(?=${SQL_GAP}*([A-Za-z_]\w*)?)(?=([\s\S]*))`,
  "gi",
);
const SQL_AFTER_TABLE = ["AS", "SET", "INDEXED", "NOT", "VALUES", "SELECT", "DEFAULT", "WITH"];
const REPLACES = new RegExp(String.raw`\bREPLACE${SQL_GAP}+INTO\b|\bOR${SQL_GAP}+REPLACE\b`, "i");
const PREPARE_WRAPPERS = ["tables/deadline.ts"];
const WRITERS = {
  accounts: ["auth", "runs", "coins"],
  device_keys: ["auth"],
  tickets: ["runs"],
  bests: ["runs"],
  hand_points: ["runs"],
  weekly: ["board"],
  ...Object.fromEntries(COIN_TABLES.map((t) => [t, ["coins"]])),
  table_writes: ["limits"],
  table_holds: ["limits"],
  table_hands: ["limits"],
  arena_holds: ["limits"],
  arena_addresses: ["limits"],
  service_rounds: ["services"],
  rate_limits: ["limits"],
  meta: ["limits"],
};
const EXCEPTIONS = [
  {
    name: "finishRun's credit",
    owner: "runs",
    file: "runs/runs.ts",
    why: "one UPDATE accounts SET writes a run's points and its play coins; split, it would write the row twice and move the read that gives the coin ledger's balance_after",
    sql: "UPDATE accounts SET total = total + (SELECT points FROM tickets WHERE id = ?1), runs = runs + 1, day_points = CASE WHEN day = ?3 THEN day_points ELSE 0 END + (SELECT points FROM tickets WHERE id = ?1), day = ?3, coins = coins + (SELECT coins FROM tickets WHERE id = ?1), coin_day_play = CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END + (SELECT coins FROM tickets WHERE id = ?1), coin_day_loss = CASE WHEN coin_day = ?3 THEN coin_day_loss ELSE 0 END, coin_day = ?3 WHERE id = ?2",
  },
];
const DEBT = [];

const ESCAPES = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0", "\n": "", "\r": "", "\r\n": "", "\u2028": "", "\u2029": "" };
const ESCAPE = /\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]+)\}|(\r\n|[\s\S]))/;

function escapeAt(text, i) {
  const at = new RegExp(ESCAPE.source, "y");
  at.lastIndex = i;
  const m = at.exec(text);
  if (!m) return ["", 1];
  const code = parseInt(m[1] || m[2] || m[3], 16);
  return [m[4] !== undefined ? (ESCAPES[m[4]] ?? m[4]) : code <= 0x10ffff ? String.fromCodePoint(code) : "", m[0].length];
}

const posix = (p) => p.split(path.sep).join("/");

function checkCrates(meta) {
  const errors = [];
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const members = meta.workspace_members.map((id) => byId.get(id)).filter(Boolean);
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
      const where = d.target ? ` (target ${d.target})` : "";
      if (internal && !rule.workspace.includes(d.name)) {
        errors.push(`crate ${p.name} depends on workspace crate ${d.name}${where}: allowed ${rule.workspace.join(", ") || "none"}`);
      }
      if (!internal && rule.external === false) {
        errors.push(`crate ${p.name} depends on ${d.name}${where}: it may have no third-party dependencies`);
      }
    }
  }

  for (const pure of members.filter((p) => PURE_CRATES[p.name])) {
    const lib = (pure.targets || []).find((t) => t.kind.includes("lib"));
    const rel = lib ? posix(path.relative(path.dirname(pure.manifest_path), lib.src_path)) : null;
    if (rel !== "src/lib.rs") errors.push(`crate ${pure.name}: its library root is ${rel ?? "missing"}, expected src/lib.rs`);
    if ((pure.targets || []).some((t) => t.kind.includes("custom-build"))) errors.push(`crate ${pure.name}: a build script; a pure crate has none`);
  }
  return errors;
}

function blankRust(text) {
  const out = text.split("");
  const blank = (a, b) => { for (let k = a; k < b; k += 1) if (out[k] !== "\n") out[k] = " "; };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i, i + 12);
    let m;
    if (text.startsWith("//", i)) { const e = text.indexOf("\n", i); const end = e < 0 ? text.length : e; blank(i, end); i = end; }
    else if (text.startsWith("/*", i)) { let d = 0, j = i; do { if (text.startsWith("/*", j)) { d += 1; j += 2; } else if (text.startsWith("*/", j)) { d -= 1; j += 2; } else j += 1; } while (d > 0 && j < text.length); blank(i, j); i = j; }
    else if ((m = /^b?r(#*)"/.exec(rest)) && !/[\w]/.test(text[i - 1] || "")) { const close = '"' + m[1]; const e = text.indexOf(close, i + m[0].length); const end = e < 0 ? text.length : e; blank(i + m[0].length, end); i = end + close.length; }
    else if (text[i] === '"') { let j = i + 1; while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1; blank(i + 1, j); i = j + 1; }
    else if ((m = /^b?'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]{1,6}\}|.)|[^\\'\n])'/.exec(text.slice(i, i + 14)))) { blank(i + 1, i + m[0].length - 1); i += m[0].length; }
    else i += 1;
  }
  return out.join("");
}

function rustFiles(dir, out = [], symlinks = []) {
  if (!fs.existsSync(dir)) return { files: out, symlinks };
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) symlinks.push(p);
    else if (e.isDirectory()) rustFiles(p, out, symlinks);
    else if (e.name.endsWith(".rs")) out.push(p);
  }
  return { files: out, symlinks };
}

function checkPureSource(root, dir) {
  const errors = [];
  const src = path.join(root, dir);
  const libFile = path.join(src, "lib.rs");
  if (!fs.existsSync(libFile)) return [`${dir}/lib.rs is missing`];
  if (!/^\s*#!\[no_std\]/.test(blankRust(fs.readFileSync(libFile, "utf8")))) {
    errors.push(`${dir}/lib.rs: #![no_std] is not the first item of the crate root`);
  }
  const { files, symlinks } = rustFiles(src);
  for (const s of symlinks) errors.push(`${posix(path.relative(root, s))}: symlink; ${dir} holds real files only`);
  for (const file of files) {
    const rel = posix(path.relative(root, file));
    const raw = fs.readFileSync(file, "utf8");
    const code = blankRust(raw);
    const lineOf = (i) => code.slice(0, i).split("\n").length;
    const isLib = rel === `${dir}/lib.rs`;
    for (const m of code.matchAll(/\bextern\b/g)) {
      const after = code.slice(m.index);
      const before = code.slice(0, m.index);
      const ok = isLib && (/^extern\s+crate\s+alloc\s*;/.test(after) || (/^extern\s+crate\s+std\s*;/.test(after) && /(^|\n)[ \t]*#\[cfg\(test\)\]\s*$/.test(before)));
      if (!ok) errors.push(`${rel}:${lineOf(m.index)}: extern (crate, block or ABI) in a pure crate; only extern crate alloc and a #[cfg(test)] extern crate std in lib.rs`);
    }
    for (const m of code.matchAll(/#\s*!?\s*\[\s*path\b/g)) {
      const exact = /^#\[path = "([^"\\]*)"\]/.exec(raw.slice(m.index));
      const inside = exact && !posix(path.relative(src, path.resolve(path.dirname(file), exact[1]))).startsWith("..");
      if (!inside) errors.push(`${rel}:${lineOf(m.index)}: a path attribute that is not #[path = "<file inside ${dir}>"]`);
    }
    for (const m of code.matchAll(/\binclude(?:_str|_bytes)?\s*!|#\s*!?\s*\[\s*(?:link|feature)\b|\bcfg_attr\b[^\]]*\b(?:path\s*=|link\s*\(|feature\s*\()/g)) {
      errors.push(`${rel}:${lineOf(m.index)}: include!, #[link], #![feature] or a cfg_attr hiding one has no place in a pure crate`);
    }
  }
  return errors;
}

function tokenize(text) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const regexAfter = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^", "return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);
  const last = () => (tokens.length ? tokens[tokens.length - 1] : null);
  const postfix = () => {
    const [a, b] = tokens.slice(-2);
    return a && b && a.type === "punct" && b.type === "punct" && a.value === b.value && (a.value === "+" || a.value === "-") && tokens.length > 2 && ["name", "number"].includes(tokens[tokens.length - 3].type);
  };
  const push = (type, value, extra = {}) => tokens.push({ type, value, line, ...extra });
  const braces = [];
  const holes = [];
  let templates = 0;
  const parens = [];
  const condition = new Set(["if", "while", "for", "with"]);
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (c === "\n") {
      line += 1;
      i += 1;
    } else if (/\s/.test(c)) {
      i += 1;
    } else if (c === "/" && n === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      line += (text.slice(i, stop).match(/\n/g) || []).length;
      i = stop;
    } else if (c === '"' || c === "'") {
      const start = line;
      let v = "";
      i += 1;
      while (i < text.length && text[i] !== c && text[i] !== "\n") {
        const [ch, n] = text[i] === "\\" ? escapeAt(text, i) : [text[i], 1];
        v += ch;
        i += n;
      }
      i += 1;
      tokens.push({ type: "string", value: v, line: start });
    } else if (c === "`" || (c === "}" && braces.length && braces[braces.length - 1] === "template")) {
      const start = line;
      if (c === "}") braces.pop();
      const hole = c === "}" ? holes.pop() : null;
      const tpl = hole ? hole.tpl : (templates += 1);
      const source = hole ? text.slice(hole.at, i) : undefined;
      let v = "";
      let expr = c === "}";
      let opens = false;
      i += 1;
      while (i < text.length && text[i] !== "`") {
        if (text[i] === "\\") {
          const [ch, n] = escapeAt(text, i);
          v += ch;
          i += n;
          continue;
        }
        if (text[i] === "$" && text[i + 1] === "{") {
          expr = true;
          braces.push("template");
          i += 2;
          holes.push({ tpl, at: i });
          opens = true;
          break;
        }
        if (text[i] === "\n") line += 1;
        v += text[i];
        i += 1;
      }
      if (text[i] === "`") i += 1;
      tokens.push({ type: "string", value: v, line: start, computed: expr || braces[braces.length - 1] === "template", opens, tpl, source });
    } else if (c === "/" && !postfix() && (!last() || (last().type !== "name" && last().type !== "string" && last().type !== "number" && !(last().type === "punct" && (last().value === ")" || last().value === "]"))) || (last().type === "punct" && last().value === ")" && last().afterCondition) || (last().type === "name" && regexAfter.has(last().value)) || (last().type === "punct" && regexAfter.has(last().value)))) {
      let inClass = false;
      const from = i;
      i += 1;
      while (i < text.length && text[i] !== "\n") {
        if (text[i] === "\\") i += 1;
        else if (text[i] === "[") inClass = true;
        else if (text[i] === "]") inClass = false;
        else if (text[i] === "/" && !inClass) break;
        i += 1;
      }
      i += 1;
      while (/[a-z]/i.test(text[i] || "")) i += 1;
      push("regex", text.slice(from, i));
    } else if (/[A-Za-z_$]/.test(c)) {
      let v = "";
      while (i < text.length && /[\w$]/.test(text[i])) v += text[i++];
      push("name", v);
    } else if (/[0-9]/.test(c)) {
      while (i < text.length && /[\w.]/.test(text[i])) i += 1;
      push("number", "");
    } else {
      if (c === "(") parens.push(Boolean(last() && last().type === "name" && condition.has(last().value)));
      if (c === ")") {
        push("punct", c, { afterCondition: parens.pop() === true });
        i += 1;
        continue;
      }
      if (c === "{") braces.push("{");
      if (c === "}") braces.pop();
      push("punct", c);
      i += 1;
    }
  }
  return tokens;
}

function imports(text) {
  const found = [];
  const t = tokenize(text);
  const literal = (tok) => tok && tok.type === "string" && !tok.computed;
  const afterDot = (k) => k > 0 && t[k - 1].type === "punct" && t[k - 1].value === ".";
  const call = (k, kind) => {
    const open = t[k + 1];
    const arg = t[k + 2];
    const close = t[k + 3];
    if (literal(arg) && close && close.type === "punct" && (close.value === ")" || close.value === ",")) {
      found.push({ spec: arg.value, typeOnly: false, line: t[k].line, kind });
    } else {
      found.push({ spec: null, line: t[k].line, kind, raw: `${t[k].value}${open.value}${arg ? arg.value || arg.type : ""}...` });
    }
  };
  const braced = (j) => {
    if (!t[j] || t[j].type !== "punct" || t[j].value !== "{") return null;
    const names = [];
    let first = true;
    for (j += 1; j < t.length && !(t[j].type === "punct" && t[j].value === "}"); j += 1) {
      if (t[j].type === "punct" && t[j].value === ",") first = true;
      else if (first && !(t[j].type === "name" && t[j].value === "type" && t[j + 1] && !(t[j + 1].type === "punct" || (t[j + 1].type === "name" && t[j + 1].value === "as")))) {
        names.push(t[j].value);
        first = false;
      }
    }
    return names;
  };
  const fromClause = (k) => {
    for (let j = k + 1; j < t.length && j < k + 400; j += 1) {
      const tok = t[j];
      if (tok.type === "punct" && tok.value === ";") return null;
      if (tok.type === "name" && tok.value === "from" && t[j + 1] && t[j + 1].type === "string") return t[j + 1];
      if (tok.type === "name" && (tok.value === "import" || tok.value === "export") && j > k + 1 && !afterDot(j)) return null;
    }
    return null;
  };
  for (let k = 0; k < t.length; k += 1) {
    const tok = t[k];
    if (tok.type !== "name" || afterDot(k)) continue;
    const next = t[k + 1];
    if (tok.value === "require" && next && next.type === "punct" && next.value === "(") {
      call(k, "require");
    } else if (tok.value === "import") {
      if (!next) continue;
      if (next.type === "punct" && next.value === ".") continue;
      if (next.type === "punct" && next.value === "(") {
        call(k, "import()");
        continue;
      }
      if (next.type === "string") {
        found.push({ spec: next.computed ? null : next.value, typeOnly: false, line: tok.line, kind: "import", raw: "import `...`" });
        continue;
      }
      const typeOnly = next.type === "name" && next.value === "type" && t[k + 2] && !(t[k + 2].type === "name" && t[k + 2].value === "from") && !(t[k + 2].type === "punct" && (t[k + 2].value === "," || t[k + 2].value === "="));
      const eq = t.slice(k + 1, k + 5).findIndex((x) => x.type === "punct" && x.value === "=");
      if (eq >= 0) continue;
      const src = fromClause(k);
      const names = braced(typeOnly ? k + 2 : k + 1);
      if (src && !src.computed) found.push({ spec: src.value, typeOnly, line: src.line, kind: "import", names });
      else found.push({ spec: null, line: tok.line, kind: "import", raw: "an import this check cannot read" });
    } else if (tok.value === "export") {
      let j = k + 1;
      let typeOnly = false;
      if (t[j] && t[j].type === "name" && t[j].value === "type") {
        typeOnly = true;
        j += 1;
      }
      if (!t[j] || t[j].type !== "punct" || (t[j].value !== "*" && t[j].value !== "{")) continue;
      const src = fromClause(k);
      if (src && !src.computed) found.push({ spec: src.value, typeOnly, line: src.line, kind: "export", names: braced(j) });
      else if (t[j].value === "*") found.push({ spec: null, line: tok.line, kind: "export", raw: "export * without a readable source" });
    }
  }
  return found;
}

function walk(dir, out = [], symlinks = []) {
  if (!fs.existsSync(dir)) return { files: out, symlinks };
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) symlinks.push(p);
    else if (e.isDirectory()) walk(p, out, symlinks);
    else if (SOURCE.test(e.name)) out.push(p);
  }
  return { files: out, symlinks };
}

function gameIds(root) {
  const config = path.join(root, SERVER, "tables/config.ts");
  if (!fs.existsSync(config)) return [];
  const m = fs.readFileSync(config, "utf8").match(/export\s+type\s+GameId\s*=\s*([^;]+);/);
  return m ? [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]) : [];
}

function gameOf(rel, games) {
  if (!rel.startsWith("tables/")) return null;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const ids = [...games].sort((a, b) => b.length - a.length);
  for (const seg of rel.slice("tables/".length).split("/")) {
    const hit = ids.find((g) => norm(seg.replace(SOURCE, "")).startsWith(norm(g)));
    if (hit) return hit;
  }
  return null;
}

function resolveFile(src, from, spec) {
  const clean = spec.replace(/[?#].*$/, "");
  const target = path.resolve(path.dirname(from), clean);
  const rel = posix(path.relative(src, target));
  if (rel.startsWith("..") || path.isAbsolute(rel)) return { outside: true, rel };
  if (/\.wasm$/.test(clean)) return { rel, wasm: true };
  const stems = [target, target.replace(/\.[cm]?js$/, "")];
  const candidates = [];
  for (const s of stems) {
    candidates.push(s);
    for (const ext of [".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs", ".jsx"]) candidates.push(s + ext);
    for (const ext of ["/index.ts", "/index.js"]) candidates.push(s + ext);
  }
  const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  return hit ? { rel: posix(path.relative(src, hit)) } : { rel, missing: true };
}

function rawPaths(dir, file, text) {
  const bad = [];
  for (const m of text.matchAll(/(["'`])(\.{1,2}(?:\/|\\)[^"'`\n]*)\1/g)) {
    const rel = posix(path.relative(dir, path.resolve(path.dirname(file), m[2].replace(/[?#].*$/, ""))));
    if (m[2].includes("\\") || rel.startsWith("..")) bad.push({ spec: m[2], line: text.slice(0, m.index).split("\n").length });
  }
  return bad;
}

function domainOf(rel) {
  if (rel === ROUTER) return "router";
  if (PLATFORM.includes(rel)) return "platform";
  const top = rel.split("/")[0];
  if (rel.includes("/") && Object.hasOwn(DOMAINS, top)) return top;
  return null;
}

function cycleIn(graph) {
  const state = new Map();
  const visit = (d, trail) => {
    if (state.get(d) === "done") return null;
    if (state.get(d) === "open") return [...trail.slice(trail.indexOf(d)), d];
    state.set(d, "open");
    for (const next of graph[d] || []) {
      const cycle = visit(next, [...trail, d]);
      if (cycle) return cycle;
    }
    state.set(d, "done");
    return null;
  };
  for (const d of Object.keys(graph)) {
    const cycle = visit(d, []);
    if (cycle) return cycle;
  }
  return null;
}

function domainImport(from, to, target) {
  if (!to || to === "router" || to === "platform" || to === from || to === "shared") return null;
  if (target !== `${to}/api.ts`) return `${to}/ is reached only through ${to}/api.ts`;
  if (from === "router" || (DOMAINS[from] || []).includes(to)) return null;
  return from && Object.hasOwn(DOMAINS, from) ? `${from}/ may not use ${to}/ (it may use ${[...DOMAINS[from], "shared"].join(", ")})` : `a file outside every domain may not use ${to}/`;
}

function sqlWrites(tokens) {
  const found = [];
  for (const tok of tokens) {
    if (tok.type !== "string") continue;
    const sql = tok.value.replace(/('(?:[^']|'')*'|"(?:[^"]|"")*")|\/\*[\s\S]*?(?:\*\/|$)|--[^\n]*/g, (m, literal) => literal || " ");
    if (/\b(INSERT|REPLACE|DELETE)(\s+OR(\s+\w+)?)?\s*$/i.test(sql) || /^\s*FROM\s+\S/i.test(sql)) found.push({ table: null, line: tok.line });
    for (const m of sql.matchAll(/\b(INTO|DELETE\s+FROM|UPDATE(?:\s+OR\s+\w+)?)\b/gi)) {
      const rest = sql.slice(m.index + m[0].length);
      const update = /^update/i.test(m[1]);
      if (update && /\bDO\s+$/i.test(sql.slice(0, m.index))) continue;
      const named = (update ? /^\s+(\S+)\s+SET\b/i : /^\s+(\S+?)(?=[\s(]|$)/).exec(rest);
      const cut = tok.opens && /^\s*\S*\s*$/.test(rest);
      found.push({ table: named && !cut && /^\w+$/.test(named[1]) ? named[1] : null, line: tok.line });
    }
  }
  return found;
}

function sqlUnits(tokens, text) {
  const constants = new Map();
  tokens.forEach((t, k) => {
    const at = (j, type, value) => tokens[j]?.type === type && (value === undefined || tokens[j].value === value);
    if (!at(k, "name", "const") || !at(k + 1, "name") || at(k - 1, "name", "declare")) return;
    let j = k + 2;
    if (at(j, "punct", ":") && at(j + 1, "name", "string")) j += 2;
    if (!at(j, "punct", "=") || !at(j + 1, "string") || tokens[j + 1].opens || tokens[j + 1].source !== undefined) return;
    const value = tokens[j + 1].value;
    j += 2;
    if (at(j, "name", "as") && at(j + 1, "name", "const")) j += 2;
    if (!at(j, "punct", ";")) return;
    const name = tokens[k + 1].value;
    constants.set(name, constants.has(name) ? null : value);
  });
  const sources = tokens.filter((t) => t.source !== undefined).map((t) => t.source.trim());
  const read = (source) => {
    const value = /^[A-Za-z_$][\w$]*$/.test(source) ? constants.get(source) : undefined;
    const words = typeof value === "string" ? (text.match(new RegExp(`(?<![\\w$])${source.replace(/\$/g, "\\$")}(?![\\w$])`, "g")) || []).length : 0;
    return typeof value === "string" && words === 1 + sources.filter((x) => x === source).length ? value : "\0";
  };
  const units = [];
  const byTemplate = new Map();
  tokens.forEach((t, k) => {
    if (t.type !== "string") return;
    if (t.tpl === undefined) {
      units.push({ text: t.value, line: t.line, first: k, last: k });
      return;
    }
    if (!byTemplate.has(t.tpl)) {
      byTemplate.set(t.tpl, { text: "", line: t.line, first: k });
      units.push(byTemplate.get(t.tpl));
    }
    const unit = byTemplate.get(t.tpl);
    unit.text += (t.source === undefined ? "" : read(t.source.trim())) + t.value;
    unit.last = k;
  });
  const punct = (k, value) => tokens[k]?.type === "punct" && tokens[k].value === value;
  for (const unit of units) {
    const called = punct(unit.first - 1, "(") && tokens[unit.first - 2]?.type === "name" && tokens[unit.first - 2].value === "prepare";
    unit.prepared = called && (punct(unit.last + 1, ")") || (punct(unit.last + 1, ",") && punct(unit.last + 2, ")")));
  }
  return units;
}

function accountsWrites(text) {
  return [...text.matchAll(ACCOUNTS_WRITE)].filter((m) => !m[2] || SQL_AFTER_TABLE.includes(m[2].toUpperCase()));
}

function coinRule(unit, pinned) {
  const writes = accountsWrites(unit.text);
  if (!writes.length || pinned) return null;
  if (REPLACES.test(unit.text)) return "writes accounts with REPLACE, which resets its coin columns";
  const named = [...new Set((unit.text.match(COIN_NAME) || []).map((n) => n.toLowerCase()))].filter((n) => !COIN_TABLES.includes(n));
  if (named.length) return `writes accounts and names its coin columns (${named.join(", ")})`;
  if (!unit.prepared || unit.text.includes("\0") || writes.some((m) => /^INTO$/i.test(m[1]) && (m[2] || !new RegExp(String.raw`^${SQL_GAP}*\(`).test(m[3])))) {
    return "writes accounts in SQL this check cannot read: not the whole argument of a prepare(...) call, a ${...} that is not a string constant this file declares and uses only there, or an INSERT without its column list right after the table";
  }
  return null;
}

function checkServer(root) {
  const errors = [];
  const src = path.join(root, SERVER);
  const pkgFile = path.join(root, "server/package.json");
  const pkg = fs.existsSync(pkgFile) ? JSON.parse(fs.readFileSync(pkgFile, "utf8")) : {};
  const deps = pkg.dependencies || {};
  for (const [n, v] of Object.entries(deps)) {
    if (LOCAL_SPEC.test(String(v))) errors.push(`server/package.json: dependency ${n} (${v}) points at local code; the server may not depend on code outside server/src`);
  }
  const allowedPackages = new Set(Object.keys(deps));
  const games = gameIds(root);
  if (!games.length) errors.push(`${SERVER}/tables/config.ts: GameId not found as a union of string literals; the adapter rule cannot run`);

  const edges = new Map();
  const { files, symlinks } = walk(src);
  for (const s of symlinks) errors.push(`${posix(path.relative(root, s))}: symlink; ${SERVER} holds real files only`);
  for (const file of files) {
    const rel = posix(path.relative(src, file));
    const shown = `${SERVER}/${rel}`;
    if (!domainOf(rel)) errors.push(`${shown}: in no domain folder; put it in one (${Object.keys(DOMAINS).join(", ")}) (docs/architecture.md, "Server domains")`);
    if (domainOf(rel) === "shared" && !SHARED.includes(rel)) errors.push(`${shown}: shared/ holds only ${SHARED.join(", ")}; code with an owner goes in its domain (docs/adr/0010)`);
    const out = [];
    edges.set(rel, out);
    const text = fs.readFileSync(file, "utf8");
    if (rel !== WASM_IMPORTER && /useModule/.test(text)) {
      errors.push(`${shown}: mentions useModule, the loader's test seam, which only server/test may use`);
    }
    const toCore = [...text.matchAll(/(["'`])(\.{1,2}\/[^"'`\n]*)\1/g)].filter((m) => resolveFile(src, file, m[2]).rel === WASM_IMPORTER).length;
    if (rel !== WASM_IMPORTER && toCore > imports(text).filter((i) => i.spec !== null && resolveFile(src, file, i.spec).rel === WASM_IMPORTER).length) {
      errors.push(`${shown}: names ${WASM_IMPORTER} in a string the import scanner did not read as an import`);
    }
    for (const b of rawPaths(src, file, text)) errors.push(`${shown}:${b.line}: the string "${b.spec}" leaves server/src or has an escape (a backstop for imports the scanner may have misread)`);
    const read = new Map();
    for (const imp of imports(text)) {
      if (imp.spec === null) {
        errors.push(`${shown}:${imp.line}: ${imp.kind} with a computed or unreadable source (${imp.raw}); use a plain string literal`);
        continue;
      }
      const at = `${shown}:${imp.line} imports "${imp.spec}"`;
      const generated = rel !== GENERATED && /^\.\.?\//.test(imp.spec) && resolveFile(src, file, imp.spec).rel === GENERATED;
      if (SERVER_LEAVES.includes(rel) && !generated) {
        errors.push(`${at}: ${rel} is a leaf (pure constants and arithmetic) and imports nothing but ${GENERATED}`);
        continue;
      }
      if (!/^\.\.?(\/|$)/.test(imp.spec)) {
        const name = imp.spec.split("/").slice(0, imp.spec.startsWith("@") ? 2 : 1).join("/");
        if (!imp.spec.startsWith("cloudflare:") && !allowedPackages.has(name)) {
          errors.push(`${at}: only cloudflare: modules and server/package.json dependencies`);
        }
        continue;
      }
      const r = resolveFile(src, file, imp.spec);
      if (r.outside) {
        errors.push(`${at}: the server may not import from outside server/src (client src/, web/, crates/ ...)`);
        continue;
      }
      if (r.missing) {
        errors.push(`${at}: does not resolve to a file in server/src`);
        continue;
      }
      if (r.rel === WASM_IMPORTER && !imp.typeOnly && !(imp.names && imp.names.every((n) => CORE_NAMES.includes(n)))) {
        errors.push(`${at}: from ${WASM_IMPORTER}, import only { ${CORE_NAMES.join(", ")} } by name; its other exports (useModule) are for server/test`);
      }
      if (r.wasm && rel !== WASM_IMPORTER) {
        errors.push(`${at}: only ${SERVER}/${WASM_IMPORTER} loads the wasm`);
      }
      if (r.rel === "index.ts" && !imp.typeOnly) {
        errors.push(`${at}: only types may be imported from index.ts (use import type), so the router has no runtime cycle`);
      }
      const crossing = domainImport(domainOf(rel), domainOf(r.rel), r.rel);
      const from = domainOf(rel);
      const to = domainOf(r.rel);
      if (imp.kind === "export" && from !== "router" && to !== from && Object.hasOwn(DOMAINS, to) && to !== "shared") {
        errors.push(`${at}: re-exports another domain's code; a domain exports only its own, or its users would reach ${to}/ past the graph`);
      }
      if (crossing) errors.push(`${at}: ${crossing} (docs/architecture.md, "Server domains")`);
      read.set(r.rel, (read.get(r.rel) || 0) + 1);
      if (!imp.typeOnly && !r.wasm) out.push(r.rel);
    }
    const quoted = [...text.matchAll(/(["'])((?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\n])*)\1/g), ...text.matchAll(/`()((?:\\[\s\S]|[^\\`])*)`/g)].map((m) =>
      m[2].replace(new RegExp(ESCAPE.source, "g"), (e) => escapeAt(e, 0)[0]),
    );
    const named = new Map();
    for (const s of quoted.filter((q) => /^\.{1,2}\//.test(q))) {
      const t = resolveFile(src, file, s);
      if (!t.outside && !t.missing && domainImport(domainOf(rel), domainOf(t.rel), t.rel)) named.set(t.rel, (named.get(t.rel) || 0) + 1);
    }
    for (const [t, n] of named) {
      if (n > (read.get(t) || 0)) errors.push(`${shown}: names ${SERVER}/${t}, another domain's file, in a string the import scanner did not read as an import (a comment, or syntax it misread)`);
    }
    const tokens = tokenize(text);
    const perTable = (writes) => writes.reduce((m, w) => m.set(w.table, (m.get(w.table) || 0) + 1), new Map());
    const scanned = perTable(sqlWrites(tokens));
    for (const [table, n] of perTable(sqlWrites(quoted.map((value) => ({ type: "string", value, line: 0 }))))) {
      if (n > (scanned.get(table) || 0)) errors.push(`${shown}: an SQL write${table ? ` to ${table}` : ""} in its text that the scanner did not read in a string (a comment, or syntax it misread)`);
    }
    if (domainOf(rel) !== "coins") {
      tokens.forEach((t, k) => {
        const method = tokens[k - 1]?.type === "punct" && tokens[k - 1].value === ".";
        const assigned = tokens[k + 1]?.type === "punct" && tokens[k + 1].value === "=" && tokens[k + 2]?.value !== "=";
        const named = t.type === "name" && t.value === "prepare" && (!method || assigned);
        if (named || (t.type === "string" && t.value === "prepare" && !PREPARE_WRAPPERS.includes(rel))) {
          errors.push(`${shown}:${t.line}: a prepare of its own; outside coins/ SQL goes to D1's db.prepare(...), so the check reads what writes accounts (docs/adr/0010)`);
        }
        if (t.type === "punct" && t.value === "\\") errors.push(`${shown}:${t.line}: an escape in a name, which this check cannot read; spell the name out`);
      });
      const units = sqlUnits(tokens, text);
      for (const unit of units) {
        const pinned = EXCEPTIONS.some((e) => e.file === rel && unit.text.replace(/\s+/g, " ").trim() === e.sql);
        const broken = coinRule(unit, pinned);
        if (broken) errors.push(`${shown}:${unit.line}: ${broken}; outside coins/ only finishRun's credit in EXCEPTIONS writes them (docs/adr/0010)`);
      }
      if (accountsWrites(text).length > units.reduce((n, u) => n + accountsWrites(u.text).length, 0)) {
        errors.push(`${shown}: a write to accounts in its text, comments included, that the check did not read in a string (syntax it misread); outside coins/ every one is read (docs/adr/0010)`);
      }
    }
    for (const w of sqlWrites(tokens)) {
      const writers = w.table && Object.hasOwn(WRITERS, w.table) ? WRITERS[w.table] : null;
      if (!w.table) errors.push(`${shown}:${w.line}: an SQL write whose table this check cannot read; name the table in the SQL text itself`);
      else if (!writers) errors.push(`${shown}:${w.line} writes ${w.table}, a table no domain owns; give it one in WRITERS (tools/architecture/check.js) and docs/architecture.md`);
      else if (!writers.includes(domainOf(rel))) {
        errors.push(`${shown}:${w.line} writes ${w.table}: only ${writers.join(", ")} may; its owner builds the statement and the caller commits it in one batch (docs/adr/0010)`);
      }
    }
  }

  if (DEBT.length || Object.keys(LOOSE).length) errors.push("tools/architecture/check.js: DEBT and LOOSE stay empty since M8 (docs/adr/0010); fix a breach, never list it");
  const cycle = cycleIn(DOMAINS);
  if (cycle) errors.push(`DOMAINS in tools/architecture/check.js has a cycle (${cycle.join(" -> ")}); the domain graph has none (docs/adr/0010)`);
  for (const e of EXCEPTIONS) {
    const file = path.join(src, e.file);
    const whole = fs.existsSync(file) ? tokenize(fs.readFileSync(file, "utf8")).filter((t) => t.type === "string" && t.value.replace(/\s+/g, " ").trim() === e.sql).length : 0;
    if (whole !== 1) {
      errors.push(`${SERVER}/${e.file}: ${e.name} (owned by ${e.owner}) is ${whole ? "there more than once" : "not there whole"}: ${e.why} (docs/adr/0010); it moves only with its entry in EXCEPTIONS in tools/architecture/check.js`);
    }
  }

  const gameTargets = (f) => new Set((edges.get(f) || []).map((x) => gameOf(x, games)).filter(Boolean));
  const registry = (f) => !gameOf(f, games) && gameTargets(f).size > 1;
  for (const [from, outs] of edges) {
    for (const to of outs) {
      if (registry(to) && !REGISTRY_IMPORTERS.includes(from)) {
        errors.push(`${SERVER}/${from}: imports the games registry ${to}; only ${REGISTRY_IMPORTERS.join(" and ")} may (an adapter would reach every other adapter through it)`);
      }
    }
  }
  for (const startFile of edges.keys()) {
    const g = gameOf(startFile, games);
    if (!g) continue;
    const seen = new Map([[startFile, [startFile]]]);
    const queue = [startFile];
    while (queue.length) {
      const cur = queue.shift();
      for (const next of edges.get(cur) || []) {
        if (seen.has(next)) continue;
        if (registry(next)) continue;
        const trail = [...seen.get(cur), next];
        seen.set(next, trail);
        const h = gameOf(next, games);
        if (h && h !== g) {
          errors.push(`${SERVER}/${startFile}: the ${g} adapter reaches the ${h} adapter (${trail.join(" -> ")}); share code through the tables framework`);
          continue;
        }
        queue.push(next);
      }
    }
  }
  return errors;
}

function checkWeb(root) {
  const errors = [];
  const web = path.join(root, "web");
  const { files, symlinks } = walk(web);
  for (const s of symlinks) errors.push(`${posix(path.relative(root, s))}: symlink; web/ holds real files only`);
  for (const file of files) {
    const shown = `web/${posix(path.relative(web, file))}`;
    const text = fs.readFileSync(file, "utf8");
    for (const b of rawPaths(web, file, text)) errors.push(`${shown}:${b.line}: the string "${b.spec}" leaves web/ or has an escape`);
    for (const imp of imports(text)) {
      if (imp.spec === null) {
        errors.push(`${shown}:${imp.line}: ${imp.kind} with a computed or unreadable source (${imp.raw}); use a plain string literal`);
        continue;
      }
      const inside = /^\.\.?\//.test(imp.spec) && !posix(path.relative(web, path.resolve(path.dirname(file), imp.spec))).startsWith("..");
      if (!inside) errors.push(`${shown}:${imp.line} imports "${imp.spec}": web/ plugins import only ./ and ../ paths inside web/`);
    }
  }
  return errors;
}

const SERVICES = "services";
const SERVICE_FOLDER = ["src", "wrangler.toml"];
const WRANGLER_SCRATCH = ["tmp", "state"];
const ROOT_CONFIGS = ["wrangler.json", "wrangler.jsonc"];
const SERVICE_CORE_NAMES = ["ArenaRound", "ARENA_REPLAY_MOST", "guarded"];
const SQL_SHAPE = /\b(select\s+(\*|\d|\0|[\s\S]*\bfrom\b)|insert\s+(or\s+\w+\s+)?into\b|update\s+\S+\s+set\b|delete\s+from\b|replace\s+into\b|create\s+(\w+\s+)?(table|index|view|trigger)\b|drop\s+(table|index|view|trigger)\b|alter\s+table\b|pragma\s+\w|attach\s+database\b)/i;
const SQL_NAMES = ["sql", "prepare"];
const WAYS_OUT = ["globalThis", "self", "eval", "Function", "navigator", "EventSource"];
const LOOKED_FOR = new RegExp(`\\b(${["fetch", "WebSocket", "import", "require", ...WAYS_OUT, ...SQL_NAMES].join("|")})\\b`);

function serviceCallsOut(tokens) {
  const found = [];
  const is = (tok, type, ...values) => Boolean(tok) && tok.type === type && values.includes(tok.value);
  const named = (tok) => Boolean(tok) && tok.type === "name";
  tokens.forEach((t, k) => {
    if (is(t, "punct", "\\")) found.push({ line: t.line, what: "an escape outside a string: a game service writes its names plainly" });
    if (t.type === "regex" && (LOOKED_FOR.test(t.value) || SQL_SHAPE.test(t.value))) found.push({ line: t.line, what: "a name these checks look for, inside what reads as a regular expression: write it so that it does not" });
    if (t.type !== "name" || is(tokens[k - 1], "punct", ".")) return;
    if (WAYS_OUT.includes(t.value)) found.push({ line: t.line, what: `${t.value}: a game service does not reach for the global object or another way out` });
    const constant = is(tokens[k + 1], "punct", ".") && named(tokens[k + 2]) && /^[A-Z_]+$/.test(tokens[k + 2].value);
    if (t.value === "WebSocket" && !is(tokens[k - 1], "punct", ":") && !constant) found.push({ line: t.line, what: "WebSocket: a game service opens no socket of its own; the name is a type or a constant's home only" });
    if (t.value !== "fetch") return;
    const typed = named(tokens[k + 2]) && (is(tokens[k + 3], "punct", ":") || (is(tokens[k + 3], "punct", "?") && is(tokens[k + 4], "punct", ":")));
    const defined = is(tokens[k + 1], "punct", "(") && (is(tokens[k + 2], "punct", ")") || typed);
    if (!defined) found.push({ line: t.line, what: "fetch: a game service has no fetch of its own; it reaches the platform through its binding" });
  });
  return found;
}

function checkServices(root) {
  const errors = [];
  const server = path.join(root, SERVER);
  const homes = fs.existsSync(path.join(root, SERVICES)) ? fs.readdirSync(path.join(root, SERVICES)) : [];
  if (homes.length === 0) return errors;
  for (const name of ROOT_CONFIGS) {
    if (fs.existsSync(path.join(root, name))) errors.push(`${name}: a Wrangler config at the repo's root; Wrangler searches upward and would take it before a game service's own wrangler.toml (docs/adr/0013)`);
  }
  for (const rel of [WASM_IMPORTER, GENERATED]) {
    const file = path.join(server, rel);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const out of serviceCallsOut(tokenize(text))) errors.push(`${SERVER}/${rel}:${out.line}: ${out.what}; a game service bundles this file (docs/adr/0013)`);
    for (const imp of imports(text)) {
      const inside = imp.spec !== null && (imp.spec.endsWith(".wasm") || resolveFile(server, file, imp.spec).rel === GENERATED);
      if (!inside) errors.push(`${SERVER}/${rel}:${imp.line} imports "${imp.spec}": a file a game service bundles imports only the rules wasm and ${GENERATED} (docs/adr/0013)`);
    }
  }
  for (const service of homes) {
    const home = path.join(root, SERVICES, service);
    if (!fs.statSync(home).isDirectory()) {
      errors.push(`${SERVICES}/${service}: only a game service's folder lives in ${SERVICES}/`);
      continue;
    }
    for (const entry of fs.readdirSync(home)) {
      const at = path.join(home, entry);
      const shown = `${SERVICES}/${service}/${entry}`;
      if (fs.lstatSync(at).isSymbolicLink()) errors.push(`${shown}: symlink; a game service holds real files only`);
      else if (entry === ".wrangler") {
        const inner = fs.statSync(at).isDirectory() ? fs.readdirSync(at) : [""];
        for (const x of inner.filter((x) => !WRANGLER_SCRATCH.includes(x))) errors.push(`${shown}/${x}: only Wrangler's own scratch (${WRANGLER_SCRATCH.join(", ")}) may be under .wrangler; a config under .wrangler/deploy would be taken instead of wrangler.toml`);
      } else if (!SERVICE_FOLDER.includes(entry)) {
        errors.push(`${shown}: a game service's folder holds only ${SERVICE_FOLDER.join(" and ")}; another config file there would be the one that deploys (docs/adr/0013)`);
      }
    }
    const { files, symlinks } = walk(path.join(home, "src"));
    for (const s of symlinks) errors.push(`${posix(path.relative(root, s))}: symlink; a game service holds real files only`);
    for (const file of files) {
      const shown = posix(path.relative(root, file));
      const text = fs.readFileSync(file, "utf8");
      const tokens = tokenize(text);
      for (const unit of sqlUnits(tokens, text)) {
        if (SQL_SHAPE.test(unit.text)) errors.push(`${shown}:${unit.line}: SQL in a game service; it has no database (docs/adr/0013)`);
      }
      for (const t of tokens) {
        if ((t.type === "name" || t.type === "string") && SQL_NAMES.includes(t.value)) errors.push(`${shown}:${t.line}: ${t.value}: a game service has no database, not even its object's SQL storage (docs/adr/0013)`);
      }
      for (const out of serviceCallsOut(tokens)) errors.push(`${shown}:${out.line}: ${out.what} (docs/adr/0013)`);
      for (const imp of imports(text)) {
        const at = `${shown}:${imp.line} imports "${imp.spec}"`;
        if (imp.spec === null) {
          errors.push(`${shown}:${imp.line}: ${imp.kind} with a computed or unreadable source (${imp.raw}); use a plain string literal`);
          continue;
        }
        if (!/^\.\.?\//.test(imp.spec)) {
          if (imp.spec !== "cloudflare:workers") errors.push(`${at}: a game service imports only cloudflare:workers, its own files and two server files`);
          continue;
        }
        if (!posix(path.relative(path.join(home, "src"), path.resolve(path.dirname(file), imp.spec))).startsWith("..")) continue;
        const r = resolveFile(server, file, imp.spec);
        if (r.rel === WASM_IMPORTER && !imp.typeOnly && !(imp.names && imp.names.every((n) => SERVICE_CORE_NAMES.includes(n)))) {
          errors.push(`${at}: from ${SERVER}/${WASM_IMPORTER} a game service takes only { ${SERVICE_CORE_NAMES.join(", ")} } (docs/adr/0013)`);
        } else if (r.rel !== WASM_IMPORTER && r.rel !== GENERATED) {
          errors.push(`${at}: a game service imports only its own files under src and, from ${SERVER}, ${WASM_IMPORTER} and ${GENERATED}: never auth, coins, runs, board or limits (docs/adr/0013)`);
        }
      }
    }
  }
  return errors;
}

const FETCHERS = { "src/common.rs": () => true, "src/main.rs": (name) => name === "load_files" };

function checkClientFetches(root) {
  const errors = [];
  for (const file of rustFiles(path.join(root, "src")).files) {
    const shown = posix(path.relative(root, file));
    const allowed = FETCHERS[shown] || (() => false);
    const code = blankRust(fs.readFileSync(file, "utf8"));
    for (const m of code.matchAll(/\bload_(files?|string|ttf_font|texture|image|sound)\b/g)) {
      const after = code.slice(m.index + m[0].length);
      const field = /^\s*:(?!:)/.test(after) || (/\.\s*(r#)?$/.test(code.slice(Math.max(0, m.index - 64), m.index)) && !/^\s*(\(|::)/.test(after));
      if (!field && !allowed(m[0])) {
        errors.push(`${shown}:${code.slice(0, m.index).split("\n").length}: fetches a file (${m[0]}); only src/common.rs (load_files, over macroquad's loaders) and src/main.rs (load_files, at start) do (docs/adr/0008)`);
      }
    }
  }
  return errors;
}

const PAGE_NET = "<script>__NET__</script>";
const PAGE_SCRIPTS = [PAGE_NET, '<script type="text/plain" id="rules">__WASM__</script>', '<script type="module">__JS__</script>'];

const SPLIT_SCHEME = [..."javascript:"].join("[\\t\\n\\r]*");
const PAGE_ACTIVE = new RegExp(`<script|[\\s"'\`/]on[a-z]+\\s*=|${SPLIT_SCHEME}|<(?:iframe|object|embed|base)\\b|http-equiv|&(?:#|(?:colon|tab|newline);)`, "gi");

function pageHtml(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : pageHtml(p);
    return e.isFile() && /\.html?$/i.test(e.name) ? [p] : [];
  });
}

const SHARED_PAGE = "shared";
const PAGE_ROOM = "client/room.js";
const PAGE_FLAG = /^(\? ?)?\. board\b/;
const PAGE_TABLES = /^arcade(Net|NetNickname|Tables)$/;
const SMALL_GAMES = "choi";
const SMALL_STORE = "client/store.js";
const PICTURES = [
  { home: "choi/covers", key: "covers", what: "cover", ending: ".webp", most: 40000 },
  { home: "choi/previews", key: "previews", what: "link preview", ending: ".jpg", most: 120000 },
];
const PAGE_FILE = /\.(js|mjs|json|html)$/;
const KEPT = /localStorage|sessionStorage|indexedDB|cookie|net\.account/;
const SHARED_KIT = ["client/kit.js", "client/parts.js", "client/quality.js", "client/bake.js"];

function pagePackageLists(pages) {
  const manifests = fs.readdirSync(pages, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== SHARED_PAGE).map((e) => path.join(pages, e.name, "package.json"));
  const lists = manifests.filter((manifest) => fs.existsSync(manifest)).map((manifest) => JSON.parse(fs.readFileSync(manifest, "utf8")));
  const intersect = (sets) => (sets.length ? [...sets[0]].filter((k) => sets.every((s) => s.has(k))) : []);
  return {
    deps: intersect(lists.map((p) => new Set(Object.keys(p.dependencies || {})))),
    all: intersect(lists.map((p) => new Set(Object.keys({ ...p.dependencies, ...p.devDependencies })))),
  };
}

function pictureList(file, key) {
  if (!fs.existsSync(file)) return { named: [] };
  try {
    const list = (JSON.parse(fs.readFileSync(file, "utf8")) ?? {})[key];
    if (Array.isArray(list) && list.every((c) => typeof c?.file === "string")) return { named: list };
    return { named: [], broken: `its ${key} are no list of entries with a file` };
  } catch (e) {
    return { named: [], broken: `it cannot be read as JSON (${String(e.message).split("\n")[0]})` };
  }
}

function pagePictures(pages) {
  const errors = [];
  const shelves = PICTURES.map((shelf) => ({ ...shelf, ...pictureList(path.join(pages, shelf.home, "manifest.json"), shelf.key), seen: new Set() }));
  for (const { home, what, broken } of shelves) if (broken) errors.push(`pages/${home}/manifest.json: ${broken}, so no ${what} was held against it (docs/adr/0018)`);
  const look = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      const rel = posix(path.relative(pages, p));
      const shelf = shelves.find((s) => s.home === posix(path.dirname(rel)));
      if (e.isSymbolicLink()) {
        shelf?.seen.add(e.name);
      } else if (e.isDirectory()) {
        if (e.name !== "node_modules") look(p);
      } else if (PAGE_FILE.test(e.name)) {
        if (fs.readFileSync(p).includes(0)) errors.push(`pages/${rel}: a NUL byte; a page's .js, .mjs, .json and .html files are text (docs/adr/0018)`);
      } else {
        const entry = shelf?.named.find((c) => c.file === e.name);
        const bytes = fs.readFileSync(p);
        const why = !shelf ? `a page holds .js, .mjs, .json and .html files, and only ${PICTURES.map((s) => `pages/${s.home}/`).join(" and ")} hold pictures`
          : !e.name.endsWith(shelf.ending) ? `a ${shelf.what} is a ${shelf.ending} file`
          : bytes.length > shelf.most ? `${bytes.length} bytes, over the ${shelf.most} of a ${shelf.what}`
          : shelf.broken ? null
          : !entry ? "its manifest.json does not name it"
          : entry.sha256 !== crypto.createHash("sha256").update(bytes).digest("hex") ? "its bytes are not the ones its manifest.json records"
          : null;
        if (entry) shelf.seen.add(e.name);
        if (why) errors.push(`pages/${rel}: ${why} (docs/adr/0018)`);
      }
    }
  };
  look(pages);
  for (const { home, named, seen } of shelves) for (const c of named) if (!seen.has(c.file)) errors.push(`pages/${home}/manifest.json names ${c.file}, which is not there`);
  return errors;
}

function checkPages(root) {
  const errors = [];
  const pages = path.join(root, "pages");
  if (!fs.existsSync(pages)) return errors;
  errors.push(...pagePictures(pages));
  const sharedHome = path.join(pages, SHARED_PAGE);
  const sharedPkgs = pagePackageLists(pages);
  for (const e of fs.readdirSync(pages, { withFileTypes: true })) {
    const home = path.join(pages, e.name);
    if (!e.isDirectory()) {
      errors.push(`pages/${e.name}: pages/ holds one folder per game`);
      continue;
    }
    const isShared = e.name === SHARED_PAGE;
    const manifest = path.join(home, "package.json");
    const listed = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, "utf8")) : {};
    const files = [];
    const symlinks = [];
    for (const part of fs.readdirSync(home, { withFileTypes: true })) {
      const p = path.join(home, part.name);
      if (part.isSymbolicLink()) symlinks.push(p);
      else if (part.isDirectory() && part.name !== "node_modules") walk(p, files, symlinks);
      else if (part.isFile() && SOURCE.test(part.name)) files.push(p);
    }
    for (const s of symlinks) errors.push(`${posix(path.relative(root, s))}: symlink; a page holds real files only`);
    for (const file of pageHtml(home)) {
      const rest = PAGE_SCRIPTS.reduce((text, tag) => text.replace(tag, ""), fs.readFileSync(file, "utf8"));
      for (const m of rest.matchAll(PAGE_ACTIVE)) {
        errors.push(`${posix(path.relative(root, file))}:${rest.slice(0, m.index).split("\n").length}: ${JSON.stringify(m[0].trim())}; a page's HTML holds the script tags the build fills in, and nothing else that runs code or loads a page`);
      }
    }
    for (const file of files) {
      const rel = posix(path.relative(home, file));
      const shown = `pages/${e.name}/${rel}`;
      const text = fs.readFileSync(file, "utf8");
      const client = rel.startsWith("client/");
      const packages = isShared ? (client ? sharedPkgs.deps : sharedPkgs.all) : Object.keys({ ...listed.dependencies, ...(client ? {} : listed.devDependencies) });
      for (const imp of imports(text)) {
        if (imp.spec === null) {
          errors.push(`${shown}:${imp.line}: ${imp.kind} with a computed or unreadable source (${imp.raw}); use a plain string literal`);
          continue;
        }
        const resolved = path.resolve(path.dirname(file), imp.spec);
        const local = /^\.\.?\//.test(imp.spec);
        const own = posix(path.relative(home, resolved));
        const common = posix(path.relative(sharedHome, resolved));
        const inOwn = local && !own.startsWith("..");
        const inShared = local && !isShared && !inOwn && !common.startsWith("..");
        const near = inOwn || inShared;
        const known = packages.some((p) => imp.spec === p || imp.spec.startsWith(`${p}/`)) || (!client && imp.spec.startsWith("node:"));
        if (!near && !known) errors.push(`${shown}:${imp.line} imports "${imp.spec}": a page imports its own files, pages/shared, and the packages in its package.json`);
        if (inShared && e.name === SMALL_GAMES && !SHARED_KIT.includes(common)) errors.push(`${shown}:${imp.line} imports "${imp.spec}": a small game uses only ${SHARED_KIT.join(", ")} of pages/shared (docs/adr/0018)`);
        if (client && near && !(inOwn ? own : common).startsWith("client/")) errors.push(`${shown}:${imp.line} imports "${imp.spec}": a page's client imports only files under client/, where its server calls are looked for`);
      }
      if (!client) continue;
      const tokens = tokenize(text);
      for (const [i, t] of tokens.entries()) {
        if (t.type === "name" && PAGE_CALLS.includes(t.value)) errors.push(`${shown}:${t.line}: ${t.value}; a page calls no server`);
        const word = t.type === "name" || t.type === "string";
        const small = e.name === SMALL_GAMES || (isShared && SHARED_KIT.includes(rel));
        if (small && !(e.name === SMALL_GAMES && rel === SMALL_STORE) && word && KEPT.test(t.value)) errors.push(`${shown}:${t.line}: ${t.value}; only ${SMALL_STORE} keeps anything on the device (docs/adr/0018)`);
        if (e.name === SMALL_GAMES && rel === SMALL_STORE && ((t.type === "string" && t.value.includes("net.")) || (t.type === "name" && t.value === "clear"))) errors.push(`${shown}:${t.line}: ${t.value}; ${SMALL_STORE} touches only the small games' own keys (docs/adr/0018)`);
        if (["name", "string"].includes(t.type) && PAGE_TABLES.test(t.value) && !(isShared && rel === PAGE_ROOM) && !(t.value === "arcadeNet" && PAGE_FLAG.test(tokens.slice(i + 1, i + 4).map((x) => (["punct", "name"].includes(x.type) ? x.value : x.type)).join(" ")))) errors.push(`${shown}:${t.line}: ${t.value}; only pages/${SHARED_PAGE}/${PAGE_ROOM} talks to the tables, through web/arcade_tables.js`);
      }
    }
  }
  return errors;
}

/** Returns every architecture violation in the tree at `root`, given `cargo metadata --format-version 1 --no-deps` output; an empty list means the layers hold. */
function check({ root, metadata }) {
  return [...checkCrates(metadata), ...Object.values(PURE_CRATES).flatMap((dir) => checkPureSource(root, dir)), ...checkServer(root), ...checkServices(root), ...checkWeb(root), ...checkPages(root), ...checkClientFetches(root)];
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const root = path.resolve(opt("--root") || path.join(__dirname, "../.."));
  const metaFile = opt("--metadata");
  let metadata;
  try {
    metadata = metaFile
      ? JSON.parse(fs.readFileSync(metaFile, "utf8"))
      : JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps", "--offline"], { cwd: root, maxBuffer: 64 << 20, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  } catch (e) {
    console.log(`architecture: could not read cargo metadata: ${String(e.message).split("\n")[0]}`);
    process.exit(2);
  }
  const errors = check({ root, metadata });
  if (errors.length) {
    for (const e of errors) console.log(`  x architecture: ${e}`);
    console.log(`architecture: ${errors.length} violation${errors.length === 1 ? "" : "s"} (docs/architecture.md, "Allowed dependencies")`);
    process.exit(1);
  }
  console.log("architecture: crate layers, the pure crates' sources, server, web and page imports, the server's domains and table writers, the game services' imports, SQL and calls out, the client's fetches ok");
}

module.exports = { check, imports, cycleIn, DEBT, DOMAINS, EXCEPTIONS, LOOSE };
if (require.main === module) main();
