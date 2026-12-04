"use strict";

const path = require("path");
const { pathToFileURL } = require("url");

let on = process.env.WIRE === "record";
const REPO = path.resolve(__dirname, "../../..");
const OUT = path.join(REPO, "harness-out", "wire", "harness");
const recordings = [];
let current = null;

function payload(data) {
  return typeof data === "string" ? data : { binary: Array.from(data) };
}

function record(page, api) {
  const rec = current;
  if (!rec) return;
  const pageNo = ++rec.pages;
  const sockets = api.replace(/^http/, "ws");
  const route = (url) => {
    const u = new URL(url);
    return u.pathname + u.search;
  };
  page.on("request", (req) => {
    if (!req.url().startsWith(api)) return;
    const step = ++rec.step;
    const name = `${req.method()} ${route(req.url())}`;
    const auth = (req.headers().authorization || "").replace(/^Bearer /, "") || null;
    rec.lines.push({ dir: "req", step, page: pageNo, route: name, auth, payload: req.postData() });
    const res = { dir: "res", step, page: pageNo, route: name, status: null, payload: null };
    rec.lines.push(res);
    rec.pending.push(
      req
        .response()
        .then(async (r) => {
          if (!r) return;
          res.status = r.status();
          res.payload = await r.text().catch(() => null);
        })
        .catch(() => {}),
    );
  });
  page.on("websocket", (ws) => {
    if (!ws.url().startsWith(sockets)) return;
    const sock = ++rec.sockets;
    rec.lines.push({ dir: "open", step: ++rec.step, page: pageNo, sock, route: `GET ${route(ws.url())}` });
    ws.on("framesent", (f) => rec.lines.push({ dir: "up", step: ++rec.step, page: pageNo, sock, payload: payload(f.payload) }));
    ws.on("framereceived", (f) => rec.lines.push({ dir: "down", page: pageNo, sock, payload: payload(f.payload) }));
    ws.on("close", () => rec.lines.push({ dir: "close", page: pageNo, sock }));
  });
}

/** With WIRE=record: every page opened from now on records what it says to the server at `api`. */
function watch(browser, api) {
  if (!on) return browser;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(api)) {
    console.error("wire: not recording: WIRE=record records only against a server on 127.0.0.1 or localhost");
    on = false;
    return browser;
  }
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    context.on("page", (page) => record(page, api));
    return context;
  };
  return browser;
}

/** Pages opened from now on belong to the recording `name`. */
function scenario(name) {
  if (!on) return;
  current = { name, lines: [], step: 0, pages: 0, sockets: 0, pending: [] };
  recordings.push(current);
}

/** Writes the recordings to harness-out/wire/harness/<name>.jsonl (not goldens: docs/backend.md, "Wire fixtures"). */
async function save() {
  if (!on) return;
  const { writeWire } = await import(pathToFileURL(path.join(REPO, "server", "test", "wire-fixtures.mjs")).href);
  let written = 0;
  for (const rec of recordings) {
    await Promise.all(rec.pending);
    try {
      writeWire(path.join(OUT, `${rec.name}.jsonl`), rec.name, rec.lines, { sample: true });
      written += 1;
    } catch (e) {
      console.error(e.message);
    }
  }
  console.log(`wire: ${written} of ${recordings.length} recordings written to ${OUT}`);
}

module.exports = { watch, scenario, save };
