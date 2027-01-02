"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { headersOf } = require("./headers");

const site = headersOf(fs.readFileSync(path.join(__dirname, "../../../cloudflare/_headers"), "utf8"));
const SAFE = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };

test("the small games' shared file is kept for a year", () => {
  assert.deepStrictEqual(site("/choi/shared-UN22QOPR.js"), { ...SAFE, "cache-control": "public, max-age=31536000, immutable" });
});

test("no other file gets a Cache-Control, so Pages' own revalidation stays", () => {
  for (const at of ["/", "/index.html", "/retro-wasm-arcade.wasm", "/choi/", "/choi/index.html", "/choi/404.html", "/choi/licences.txt", "/choi/covers/board.webp", "/choi/tron_ngu_trua/", "/choi/tron_ngu_trua/shared-A.js", "/shared-A.js", "/board/"]) {
    assert.deepStrictEqual(site(at), SAFE, at);
  }
});

test("a header named by two rules is joined, and a line that is no rule is refused", () => {
  const two = headersOf("/*\n  A: 1\n/b.js\n  a: 2\n");
  assert.deepStrictEqual([two("/b.js"), two("/bxjs")], [{ a: "1, 2" }, { a: "1" }]);
  assert.throws(() => headersOf("  A: 1\n"), /does not know/);
  assert.throws(() => headersOf("/:id\n  A: 1\n"), /does not know/);
  assert.throws(() => headersOf("/*\n  A\n"), /does not know/);
});
