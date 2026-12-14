"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { ownCard, ownPlay, pointsTold, handsHeld, otherHand, retap } = require("./table");

const state = (o) => JSON.stringify({ t: "state", you: 1, ...o });
const playing = (last) => state({ phase: "playing", hand: { n: 1 }, last });
const results = state({ phase: "results", result: { n: 1 } });

test("a card the page's own seat played is its own play", () => {
  assert.strictEqual(ownPlay([playing({ seat: 1, move: 8, bot: false }), results]), true);
});

test("a pass is never counted: the server's auto-pass looks the same and is not the player's move", () => {
  assert.strictEqual(ownPlay([playing({ seat: 1, move: -1, bot: false }), results]), false);
});

test("stand-ins, auto-finish, another seat and an earlier hand are not the page's own play", () => {
  assert.strictEqual(ownPlay([playing({ seat: 1, move: 8, bot: true }), results]), false);
  assert.strictEqual(ownPlay([playing({ seat: 1, move: 8, bot: false, auto: true }), results]), false);
  assert.strictEqual(ownPlay([playing({ seat: 2, move: 8, bot: false }), results]), false);
  assert.strictEqual(ownPlay([state({ phase: "playing", hand: { n: 0 }, last: { seat: 1, move: 8, bot: false } }), results]), false);
  assert.strictEqual(ownPlay(["not json", playing({ seat: 1, move: 8, bot: false })]), false, "no results yet");
});

test("every page that played banks what it earned", () => {
  assert.strictEqual(pointsTold([{ own: true, earned: 24, points: 24 }, { own: false, earned: null, points: null }]), true);
  assert.strictEqual(pointsTold([{ own: true, earned: 3, points: 3 }, { own: false, earned: 6, points: 6 }]), true, "a page that only passed may still have earned");
});

test("fails when the server does not credit a page that played", () => {
  assert.strictEqual(pointsTold([{ own: true, earned: 3, points: 3 }, { own: true, earned: null, points: null }]), false);
  assert.strictEqual(pointsTold([{ own: true, earned: 6, points: null }, { own: false, earned: null, points: null }]), false, "earned, never banked");
  assert.strictEqual(pointsTold([{ own: true, earned: 6, points: 4 }, { own: false, earned: null, points: null }]), false, "banked less than earned, uncapped");
  assert.strictEqual(pointsTold([{ own: true, earned: null, points: null }, { own: false, earned: null, points: null }]), false, "played, told nothing");
  assert.strictEqual(pointsTold([{ own: false, earned: null, points: null }, { own: false, earned: null, points: null }]), false, "nobody played: nothing checked");
});

test("a card the table took from the page's own seat in a hand, before that hand's results", () => {
  assert.strictEqual(ownCard(["not json", playing({ seat: 1, move: 8, bot: false })], 1), true);
  assert.strictEqual(ownCard([playing({ seat: 1, move: 8, bot: false })], 2), false, "another hand");
  assert.strictEqual(ownCard([playing({ seat: 1, move: -1, bot: false }), playing({ seat: 1, move: 8, bot: true })], 1), false, "a pass, a stand-in's card");
  assert.strictEqual(ownCard([state({ phase: "playing", hand: { n: 1 }, last: null })], 1), false, "the table never took it");
});

test("another player's hand is a hand of the other page at the same table and in the same hand", () => {
  const dealt = (table, n, mine) => ({ t: "state", table, hand: { n, mine } });
  const theirs = handsHeld([JSON.stringify(dealt("r-A", 1, 1125899906842624)), JSON.stringify(dealt("r-A", 2, 6)), "not json"]);
  assert.strictEqual(otherHand(dealt("r-A", 1, 1125899906842624), theirs), true, "the same cards in the same hand: a leak");
  assert.strictEqual(otherHand(dealt("r-A", 2, 1125899906842624), theirs), false, "a single card both held, in different hands");
  assert.strictEqual(otherHand(dealt("r-B", 1, 1125899906842624), theirs), false, "the same hand number at another table");
  assert.strictEqual(otherHand(dealt("r-A", 1, 0), theirs), false, "no cards");
});

test("a tap is tried again only when the table moved its target under it", () => {
  const up = (x) => x.fun && x.fun.sheet;
  const after = (at, sheet) => ({ fun_open: at, fun: { sheet } });
  assert.strictEqual(retap([0.76, 0.7], after([0.76, 0.7], true), "fun_open", up), false, "it took");
  assert.strictEqual(retap([0.8, 0.62], after([0.76, 0.7], false), "fun_open", up), true, "the next hand moved the star between the probe and the press");
  assert.strictEqual(retap([0.76, 0.7], after([0.76, 0.7], false), "fun_open", up), false, "the star stayed and did nothing: the step fails");
  assert.strictEqual(retap([0.76, 0.7], null, "fun_open", up), true, "no probe: tried again, and the tap says what is missing");
});
