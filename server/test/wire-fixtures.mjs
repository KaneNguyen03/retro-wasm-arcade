import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WIRE_DIR = path.join(HERE, "fixtures", "wire");
export const WIRE_OUT = path.join(HERE, "..", "..", "harness-out", "wire");

const B64 = "A-Za-z0-9_-";
const token = (n) => new RegExp(`(?<![${B64}])[${B64}]{${n}}(?![${B64}])`, "g");
const mixedCase = (m) => /[A-Z]/.test(m) && /[a-z]/.test(m);
const RULES = [
  { kind: "key", re: /nak_[A-Za-z0-9_-]{43}/g },
  { kind: "jwt", re: /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g },
  { kind: "recovery", re: /(?<![0-9A-Z])[0-9A-Z]{4}(?:-[0-9A-Z]{4}){4}(?![0-9A-Z])/g, typed: typedCode },
  { kind: "table", re: new RegExp(`(?<=[ph]-(?:beginner|standard|masters)-)[${B64}]{10}(?![${B64}])`, "g") },
  { kind: "room", re: new RegExp(`(?<=r-|room=|/rooms/|"code\\\\?":\\\\?")[0-9A-Z]{8}(?![${B64}])`, "g"), typed: (code) => new RegExp(`(?<=/rooms/)${code.toLowerCase()}(?![${B64}])`, "g") },
  { kind: "id", re: token(22), only: mixedCase },
  { kind: "token", re: token(32), only: mixedCase },
  { kind: "hash", re: /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g },
  { kind: "site", re: /https?:\/\/(?!localhost[:/\\"]|127\.0\.0\.1[:/\\"])[^/"\\\s?#]+/g },
];

/**
 * One recording as JSON lines: a header; what the client side did, in order
 * (`step`); then what the server sent on each socket, in order, socket after
 * socket. A body or frame is `frame` when it is JSON that gives back the
 * same bytes, `payload` (the text as sent) otherwise; values made at random
 * or naming a real host become numbered placeholders in order of first use.
 * `clock`: readings of a table clock that runs in real time become "<ms>"
 * (for a recording that is not a golden). See docs/backend.md, "Wire fixtures".
 */
export function wireText(scenario, lines, { clock = false } = {}) {
  const ips = new Map();
  const server = (l) => (l.step === undefined ? 1 : 0);
  const ordered = lines.map((l, i) => [l, i]).sort(([a, i], [b, j]) => server(a) - server(b) || (a.page ?? 0) - (b.page ?? 0) || server(a) * ((a.sock ?? 0) - (b.sock ?? 0)) || i - j);
  let text = [{ scenario }, ...ordered.map(([l]) => l)]
    .map((l) => {
      if (typeof l.ip === "string") l = { ...l, ip: ips.get(l.ip) ?? ips.set(l.ip, `<ip:${ips.size + 1}>`).get(l.ip) };
      const line = JSON.stringify(exact(l));
      return clock && l.dir === "down" ? line.replace(/"(startsIn|turnLeft|at)":\d+/g, '"$1":"<ms>"') : line;
    })
    .join("\n");
  for (const { kind, re, only, typed } of RULES) {
    const seen = new Map();
    text = text.replace(re, (m) => (only && !only(m) ? m : (seen.get(m) ?? seen.set(m, `<${kind}:${seen.size + 1}>`).get(m))));
    if (typed) for (const [value, p] of seen) text = text.replace(typed(value), `${p.slice(0, -1)}:typed>`);
  }
  return text + "\n";
}

function exact(l) {
  if (typeof l.payload !== "string") return l;
  try {
    const frame = JSON.parse(l.payload);
    if (frame !== null && typeof frame === "object" && JSON.stringify(frame) === l.payload) {
      const { payload, ...rest } = l;
      return { ...rest, frame };
    }
  } catch {}
  return l;
}

function typedCode(code) {
  const char = (c) => (c === "0" ? "[0Oo]" : c === "1" ? "[1IiLl]" : `[${c}${c.toLowerCase()}]`);
  return new RegExp(`(?<![0-9A-Za-z])${[...code.replace(/-/g, "")].map(char).join("[\\s-]*")}(?![0-9A-Za-z])`, "g");
}

function liveHosts() {
  const root = path.join(HERE, "..");
  const text = ["wrangler.toml", "src/tables/config.ts"].map((f) => fs.readFileSync(path.join(root, f), "utf8")).join("\n");
  const hosts = new Set();
  for (const [, host] of text.matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]+)/g)) {
    hosts.add(host);
    const labels = host.split(".");
    if (labels.length > 2) hosts.add(labels.slice(1).join("."));
  }
  return [...hosts];
}

const SCAN = [
  ["a device key", /nak_/],
  ["a JSON Web Token", /eyJ[A-Za-z0-9_-]{8,}/],
  ["a recovery code", /(?<![0-9A-Za-z])([0-9A-Z]{4}(-[0-9A-Z]{4}){4}|(?=[a-z ]*[0-9])[0-9a-z]{4}( [0-9a-z]{4}){4})(?![0-9A-Za-z])/],
  ["a table id", new RegExp(`[ph]-(beginner|standard|masters)-[${B64}]{10}`)],
  ["a room code", /(r-|room=|\/rooms\/|"code":")[0-9A-Za-z]{8}(?![<A-Za-z0-9])/],
  ["a random-looking token", /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{16,}/],
  ["a hex digest or account id", /(?<![0-9a-f])(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{32,}(?![0-9a-f])/],
  ["an address", /(?<![\d.])(?!127\.)\d{1,3}(\.\d{1,3}){3}(?![\d.])|[0-9a-f]{1,4}(:[0-9a-f]{0,4}){3,7}/i],
  ["a host other than loopback", /https?:\/\/(?!localhost[:/"]|127\.0\.0\.1[:/"])[^<]/],
];

/**
 * What in a recording must not be committed to a public repository (secrets,
 * ids, addresses, real hosts), by kind and line; never the value itself.
 */
export function wireProblems(text) {
  const hosts = liveHosts();
  const out = [];
  text.split("\n").forEach((line, i) => {
    const plain = line.replace(/\\"/g, '"');
    for (const [what, re] of SCAN) if (re.test(plain)) out.push(`${what} on line ${i + 1}`);
    if (hosts.some((h) => plain.includes(h))) out.push(`a live host name on line ${i + 1}`);
  });
  return out;
}

/** Writes one recording to `file`, refusing one that would publish a secret. */
export function writeWire(file, scenario, lines, opts) {
  const text = wireText(scenario, lines, opts);
  const problems = wireProblems(text);
  if (problems.length > 0) throw new Error(`wire: ${path.relative(process.cwd(), file)} would hold ${problems.join("; ")}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/**
 * The `WIRE` service binding of the tests (vitest.config.ts), run by Node.
 * A scenario of test/wire.test.ts is compared with its golden under
 * fixtures/wire/, or written there with `WIRE=record`, and its name added to
 * the file `WIRE_SEEN` names, if any. Any other test's
 * recording is written to harness-out/wire/tests/ with `WIRE=all`, and
 * dropped otherwise.
 */
export async function wireFixtures(request) {
  const name = decodeURIComponent(new URL(request.url).pathname.slice(1));
  if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(name)) return new Response(`wire: bad scenario name ${name}`, { status: 400 });
  const { scenario, lines } = await request.json();
  const [file, slug] = name.split("/");
  try {
    if (file !== "wire") {
      if (process.env.WIRE === "all") writeWire(path.join(WIRE_OUT, "tests", file, `${slug}.jsonl`), scenario, lines, { clock: true });
      return new Response("not a golden");
    }
    const golden = path.join(WIRE_DIR, `${slug}.jsonl`);
    if (process.env.WIRE_SEEN) fs.appendFileSync(process.env.WIRE_SEEN, `${slug}.jsonl\n`);
    if (process.env.WIRE === "record") {
      writeWire(golden, scenario, lines);
      return new Response("recorded");
    }
    if (!fs.existsSync(golden)) return new Response(`wire: no golden ${slug}.jsonl; record it with scripts/wire-fixtures.sh`, { status: 404 });
    const text = wireText(scenario, lines);
    const problems = wireProblems(text);
    if (problems.length > 0) return new Response(`wire: what the server says now in ${slug}.jsonl holds ${problems.join("; ")}`, { status: 422 });
    const want = fs.readFileSync(golden, "utf8").split("\n");
    const got = text.split("\n");
    const at = want.findIndex((l, i) => l !== got[i]);
    if (at < 0 && want.length === got.length) return new Response("same");
    const line = at < 0 ? Math.min(want.length, got.length) : at;
    const shown = (l) => (l === undefined ? "(end)" : wireProblems(l).length > 0 ? "(not shown: it fails the scan)" : l);
    return new Response(`wire: ${slug}.jsonl differs from what the server says now, at line ${line + 1}\n  golden: ${shown(want[line])}\n  now:    ${shown(got[line])}\nIf the change is meant, record again with scripts/wire-fixtures.sh and review the diff.`, { status: 409 });
  } catch (e) {
    return new Response(e.message, { status: 422 });
  }
}
