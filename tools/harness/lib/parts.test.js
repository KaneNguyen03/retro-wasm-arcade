"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { ONE, readPart, share } = require("./parts");

const PARTS = [1, 2, 3, 4, 5, 6, 7, 8].map((part) => ({ part, parts: 8 }));
const list = (n) => Array.from({ length: n }, (_, i) => ({ id: `game_${i}` }));

test("every game is in exactly one of eight parts, and no part has more than its share", () => {
  for (let n = 1; n <= 20; n++) {
    const dealt = PARTS.map((part) => share(list(n), part).games.map((g) => g.id));
    assert.deepStrictEqual(dealt.flat().sort(), list(n).map((g) => g.id).sort(), `${n} games`);
    assert.ok(Math.max(...dealt.map((games) => games.length)) <= Math.ceil(n / 8), `${n} games`);
  }
});

test("one part alone checks the home page", () => {
  assert.strictEqual(PARTS.filter((part) => share(list(7), part).home).length, 1);
});

test("without a part every game is played and the home page checked", () => {
  assert.deepStrictEqual(share(list(7), ONE), { games: list(7), home: true });
});

test("a part is read, and one that would leave games out is refused", () => {
  assert.deepStrictEqual(readPart("2/5"), { part: 2, parts: 5 });
  for (const wrong of ["0/5", "6/5", "1/0", "2", "2/", "/5", "a/5", "1.5/5", "-1/5", "", undefined]) assert.strictEqual(readPart(wrong), null, String(wrong));
});
