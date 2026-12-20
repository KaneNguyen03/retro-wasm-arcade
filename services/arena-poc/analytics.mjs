#!/usr/bin/env node
const USAGE = `usage: CLOUDFLARE_ACCOUNT_ID=<id> CLOUDFLARE_ANALYTICS_TOKEN=<a token that may read Account Analytics; CLOUDFLARE_API_TOKEN is used without it> node services/arena-poc/analytics.mjs <mode>
  fields               the fields Cloudflare's GraphQL API has today for the three datasets, and every dataset named after Workers or Durable Objects
  snapshot <file>      today's sums (UTC day) per script and namespace, written to <file>: keep it out of the repository
  diff <file>          today's sums now, less the snapshot in <file>
Reads only. It asks Cloudflare which fields exist and queries only those (docs/arena-poc.md).`;

const API = process.env.ARENA_POC_GRAPHQL ?? "https://api.cloudflare.com/client/v4/graphql";
const WANT = {
  workersInvocationsAdaptive: { sum: ["requests", "subrequests", "errors"], dimensions: ["scriptName"] },
  durableObjectsInvocationsAdaptiveGroups: { sum: ["requests", "errors", "wallTime"], dimensions: ["scriptName", "namespaceId", "type"] },
  durableObjectsPeriodicGroups: { sum: ["duration", "activeTime", "cpuTime", "inboundWebsocketMsgCount", "outboundWebsocketMsgCount", "subrequests"], max: ["activeWebsocketConnections"], dimensions: ["namespaceId"] },
};
const [mode, file] = process.argv.slice(2);
const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN ?? process.env.CLOUDFLARE_API_TOKEN ?? "";

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function gql(query, variables) {
  const res = await fetch(API, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ query, variables }) });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.errors?.length) fail(`Cloudflare's GraphQL API answered ${res.status}: ${JSON.stringify(body?.errors ?? body)}`);
  return body.data;
}

const named = (type) => (type && !type.name ? named(type.ofType) : type?.name);
const TYPE = "name ofType { name ofType { name ofType { name } } }";

async function typeOf(name) {
  const data = await gql(`{ __type(name: "${name}") { fields { name type { ${TYPE} } args { name type { ${TYPE} } } } inputFields { name } } }`);
  return { fields: new Map((data.__type?.fields ?? []).map((f) => [f.name, f])), inputs: (data.__type?.inputFields ?? []).map((f) => f.name) };
}

async function schema() {
  const root = (await gql("{ __schema { queryType { name } } }")).__schema.queryType.name;
  const viewer = named((await typeOf(root)).fields.get("viewer")?.type);
  const accounts = named((await typeOf(viewer)).fields.get("accounts")?.type);
  const datasets = (await typeOf(accounts)).fields;
  const out = { all: [...datasets.keys()].filter((n) => /durableObjects|workers/i.test(n)).sort(), sets: {} };
  for (const [set, want] of Object.entries(WANT)) {
    const field = datasets.get(set);
    if (!field) continue;
    const parts = (await typeOf(named(field.type))).fields;
    const filter = (await typeOf(named(field.args.find((a) => a.name === "filter")?.type))).inputs;
    const has = {};
    for (const part of Object.keys(want)) has[part] = parts.has(part) ? [...(await typeOf(named(parts.get(part).type))).fields.keys()] : [];
    out.sets[set] = { has, day: ["date", "datetime_geq"].find((f) => filter.includes(f)) ?? null };
  }
  return out;
}

async function sums() {
  const found = await schema();
  const day = new Date().toISOString().slice(0, 10);
  const rows = {};
  const missing = [];
  for (const [set, want] of Object.entries(WANT)) {
    const known = found.sets[set];
    if (!known?.day) {
      missing.push(`${set} (the dataset, or a day filter on it)`);
      continue;
    }
    const pick = (part) => (want[part] ?? []).filter((f) => known.has[part].includes(f) || (missing.push(`${set}.${part}.${f}`), false));
    const parts = ["sum", "max", "dimensions"].map((part) => [part, pick(part)]).filter(([, fields]) => fields.length);
    const filter = known.day === "date" ? `{ date: "${day}" }` : `{ datetime_geq: "${day}T00:00:00Z" }`;
    const data = await gql(`query ($account: string) { viewer { accounts(filter: { accountTag: $account }) { ${set}(limit: 1000, filter: ${filter}) { ${parts.map(([part, fields]) => `${part} { ${fields.join(" ")} }`).join(" ")} } } } }`, { account });
    for (const row of data.viewer.accounts[0]?.[set] ?? []) {
      const key = `${set} ${Object.entries(row.dimensions ?? {}).map(([k, v]) => `${k}=${v}`).join(" ")}`.trim();
      rows[key] ??= {};
      for (const [k, v] of Object.entries({ ...row.sum, ...row.max })) rows[key][k] = (rows[key][k] ?? 0) + Number(v);
    }
  }
  return { at: new Date().toISOString(), day, rows, missing };
}

function show(title, rows, missing) {
  console.log(title);
  for (const key of Object.keys(rows).sort()) console.log(`  ${key}: ${Object.entries(rows[key]).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (missing.length) console.log(`not in Cloudflare's schema today, so not read: ${missing.join(", ")}`);
}

if (!["fields", "snapshot", "diff"].includes(mode) || (mode !== "fields" && !file)) fail(USAGE);
if (!/^[0-9a-f]{32}$/.test(account) || !token) fail(`CLOUDFLARE_ACCOUNT_ID and a token must be set\n${USAGE}`);
const fs = await import("node:fs");
if (mode === "fields") {
  const found = await schema();
  console.log(`datasets named after Workers or Durable Objects: ${found.all.join(", ")}`);
  for (const [set, known] of Object.entries(found.sets)) console.log(`${set}: ${Object.entries(known.has).map(([part, fields]) => `${part} { ${fields.join(" ")} }`).join(" ")}; day filter: ${known.day}`);
} else if (mode === "snapshot") {
  const now = await sums();
  fs.writeFileSync(file, JSON.stringify(now, null, 1), { mode: 0o600 });
  show(`${now.at}: the UTC day ${now.day} so far, saved to ${file}`, now.rows, now.missing);
} else {
  const before = JSON.parse(fs.readFileSync(file, "utf8"));
  const now = await sums();
  if (now.day !== before.day) fail(`the snapshot is of ${before.day} and today is ${now.day} (UTC): the day's sums started again, so take both readings in one UTC day`);
  const grew = {};
  for (const [key, row] of Object.entries(now.rows)) {
    const delta = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, k === "activeWebsocketConnections" ? v : v - (before.rows[key]?.[k] ?? 0)]));
    if (Object.values(delta).some((v) => v !== 0)) grew[key] = delta;
  }
  show(`${before.at} to ${now.at}: what the UTC day ${now.day} grew by (activeWebsocketConnections is the day's most, not a growth)`, grew, now.missing);
}
