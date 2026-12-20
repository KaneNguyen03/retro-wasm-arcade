"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { ownCard, ownPlay, pointsTold, handsHeld, otherHand, retap, modal, sheetOverHand, resultsDue, nextHandAt, handAfter, lastHand, startDealt, playAgain } = require("./table");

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

test("a seat's sheet is tapped open again only when the deal moved the seat, and a throw only when it did not take", () => {
  const at = (menu, extra) => ({ chat: { open: false, menu }, fun: { sheet: false }, ...extra });
  const clear = (x) => !modal(x);
  assert.strictEqual(retap([0.9, 0.4], at(-1, { seat_3: [0.88, 0.31] }), "seat_3", modal), true, "the deal moved the seat between the probe and the press");
  assert.strictEqual(retap([0.9, 0.4], at(3, { seat_3: [0.88, 0.31] }), "seat_3", modal), false, "the sheet opened");
  assert.strictEqual(retap([0.9, 0.4], at(1, { seat_3: [0.88, 0.31] }), "seat_3", modal), false, "another seat's sheet opened: no tap into it, the throw step fails");
  assert.strictEqual(retap([0.3, 0.3], at(-1), "throw_0", clear), false, "it took: the throw went with the sheet");
  assert.strictEqual(retap([0.3, 0.3], at(3, { throw_0: [0.27, 0.36] }), "throw_0", clear), true, "the sheet is still up and the deal moved the tomato");
  assert.strictEqual(modal({ chat: { open: true, menu: -1 }, fun: { sheet: false } }), true, "the chat panel");
  assert.strictEqual(modal({ chat: { open: false, menu: -1 }, fun: { sheet: true } }), true, "the sticker sheet");
});

const table = (start, on = {}, dead = false) => {
  const s = { paused: false, presses: 0, shots: 0, ...start };
  const then = (op) => Object.assign(s, (on[op] || []).shift());
  return {
    s,
    state: async () => ({ paused: s.paused, probe: s.screen ? { screen: s.screen, phase: s.phase, ready: s.ready, hand: s.hand, ply: s.ply } : null }),
    settle: async () => then("settle"),
    toggle: async () => {
      s.paused = !dead && !s.paused;
      s.presses++;
      then("toggle");
    },
    shown: async () => s.shots++,
    wait: async () => then("wait"),
  };
};
const inPlay = { screen: "playing", phase: "play", ready: false, hand: 1, ply: 3 };
const over = { screen: "results", phase: "over" };

test("a hand that ends at once costs the ⋯ sheet nothing: it is closed again and opened over the next hand", async () => {
  const t = table(inPlay, { toggle: [over], wait: [{ screen: "playing", phase: "deal", hand: 2, ply: 0 }, { phase: "play", ready: true }, { ready: false, ply: 1 }, { ply: 2 }] });
  assert.strictEqual(await sheetOverHand(t), null, "the hand ended between the probe and the press");
  assert.deepStrictEqual([t.s.paused, t.s.presses, t.s.shots], [false, 2, 0], "the sheet is closed again, nothing was shot");
  assert.strictEqual(await sheetOverHand(t), null, "results: no press");
  await t.wait();
  assert.strictEqual(await sheetOverHand(t), null, "the next hand's deal still runs: no press");
  await t.wait();
  assert.strictEqual(await sheetOverHand(t), null, "the page's own turn: no press");
  assert.strictEqual(t.s.presses, 2);
  await t.wait();
  assert.deepStrictEqual(await sheetOverHand(t), { opened: true, hand: 2, from: 1, seen: ["playing", 2], still: true, closed: true });
  assert.deepStrictEqual([t.s.paused, t.s.presses, t.s.shots], [false, 4, 1], "one shot, of the sheet over the hand in play");
  const dead = table(inPlay, { toggle: [over] }, true);
  assert.deepStrictEqual([await sheetOverHand(dead), dead.s.presses], [null, 1], "a sheet that did not open over the ended hand is not pressed again");
});

test("no press at a turn's start: a turn shows as the page's own only a tap guard after it began", async () => {
  const mine = table(inPlay, { settle: [{ ready: true }] });
  assert.deepStrictEqual([await sheetOverHand(mine), mine.s.presses], [null, 0], "the page's own turn showed at the second probe");
  const moved = table(inPlay, { settle: [{ ply: 4 }] });
  assert.deepStrictEqual([await sheetOverHand(moved), moved.s.presses], [null, 0], "a move came in between the probes: the turn may be the page's now");
});

test("under the ⋯ sheet a move or the results count as the table playing on; a table that stands still or is left does not", async () => {
  const ended = await sheetOverHand(table(inPlay, { wait: [over] }));
  assert.deepStrictEqual([ended.from, ended.seen, ended.still, ended.closed], [3, ["results", 3], true, true]);
  const still = await sheetOverHand(table(inPlay), 30);
  assert.deepStrictEqual([still.opened, still.seen, still.closed], [true, null, true], "nothing came in: the step fails on it");
  const left = table(inPlay, { wait: [{ screen: "error" }] });
  assert.deepStrictEqual((await sheetOverHand(left)).seen, null, "an error screen under the sheet is not the hand's end");
  const gone = table(inPlay, { wait: [{ screen: null }] });
  assert.deepStrictEqual((await sheetOverHand(gone)).seen, null, "no probe at all");
});

test("a ⋯ that does nothing is reported as not opened, and is not pressed a second time", async () => {
  const t = table(inPlay, { wait: [{ ply: 4 }] }, true);
  assert.deepStrictEqual(await sheetOverHand(t, 30), { opened: false, hand: 1, from: 3, seen: null, still: false, closed: true });
  assert.deepStrictEqual([t.s.presses, t.s.shots], [1, 0], "one press, no shot of a sheet that is not there");
  const shut = table(inPlay, { wait: [{ paused: false, ply: 4 }] });
  const under = await sheetOverHand(shut);
  assert.deepStrictEqual([under.seen, under.still, under.closed, shut.s.presses], [["playing", 4], false, true, 1], "a sheet that closed by itself is not up, and is not pressed open again");
});

test("PLAY AGAIN is proven only by a next hand that came while the results still had time to run", () => {
  const ended = (n, startsIn) => state({ phase: "results", result: { n }, startsIn });
  const dealt = (n) => state({ phase: "playing", hand: { n } });
  const frames = [dealt(1), ended(1, 60000), "not json", ended(1, 30000), dealt(2), ended(2, 60000)];
  const times = [0, 1000, 1500, 31000, 31300, 99000];
  assert.strictEqual(resultsDue(frames, times, 1), 61000, "hand 1's last results state: when it came, plus its startsIn");
  assert.strictEqual(resultsDue(frames, times, 2), 159000);
  assert.strictEqual(resultsDue(frames, times, 3), null);
  assert.strictEqual(nextHandAt(frames, times, 1), 31300, "the first state of a hand after hand 1");
  assert.strictEqual(nextHandAt(frames, times, 2), null);
  const both = ["results", "results"];
  assert.strictEqual(playAgain(both, 26000, 25700), "dealt", "tapped with 26 s left, the next hand 0.3 s later");
  assert.strictEqual(playAgain(both, 26000, 600), "nothing", "a hand 0.6 s before the room's own deal was due is the room's, within the error of the clocks");
  assert.strictEqual(playAgain(both, 26000, -200), "nothing", "tapped in time, and the next hand came only at the room's own deal");
  assert.strictEqual(playAgain(both, 26000, null), "nothing", "tapped in time, and no next hand at all");
  assert.strictEqual(playAgain(["results", "playing"], -900, null), "timer", "the room dealt by itself before the second tap");
  assert.strictEqual(playAgain(["results", "error"], 26000, 25000), "timer", "a page off the results was not tapped, whatever the time");
  assert.strictEqual(playAgain(both, 4000, 3800), "timer", "4 s left at the taps: too close to tell who dealt");
  assert.strictEqual(playAgain(both, null, null), "timer", "no results state to time it by");
});

test("a next hand won outright at the deal still proves PLAY AGAIN: it goes from results to results, never in play", () => {
  const ended = (n, startsIn) => state({ phase: "results", result: { n }, startsIn });
  const frames = [ended(1, 60000), ended(1, 33000), ended(2, 60000), state({ phase: "playing", hand: { n: 3 } })];
  const times = [1000, 28000, 28400, 88400];
  const due = resultsDue(frames, times, 1);
  assert.strictEqual(due, 61000, "the results of the hand that was played, not of the one won at the deal");
  assert.strictEqual(nextHandAt(frames, times, 1), 28400, "the outright hand's results are its first state");
  assert.strictEqual(playAgain(["results", "results"], due - 28100, due - nextHandAt(frames, times, 1)), "dealt");
  assert.strictEqual(playAgain(["results", "results"], due - 28100, due - 88400), "nothing", "what waiting for a hand in play would have said");
});

test("a first hand won outright at the deal is told apart from one dealt into play", () => {
  const won = (n, kind) => state({ phase: "results", result: { n, instant: kind ? { seat: 2, kind } : null } });
  const frames = [state({ phase: "waiting" }), "not json", won(1, "dragon"), state({ phase: "playing", hand: { n: 2 } }), won(2, null)];
  assert.deepStrictEqual(handAfter(frames, 0), { n: 1, outright: "dragon" }, "straight from the waiting room to results that name the win");
  assert.deepStrictEqual(handAfter(frames, 1), { n: 2, outright: null }, "dealt into play and played to its results");
  assert.strictEqual(handAfter(frames, 2), null, "no hand after hand 2 yet");
  assert.strictEqual(handAfter([state({ phase: "waiting" })], 0), null, "START has dealt nothing yet");
  assert.deepStrictEqual(handAfter([won(3, "six_pairs"), won(1, "dragon")], 2), { n: 3, outright: "six_pairs" }, "an earlier hand's win is not this one's");
});

test("START dealt a hand on both pages: in play, or won outright at the deal and at its results on both", () => {
  const waiting = state({ phase: "waiting" });
  const won = (n, kind) => state({ phase: "results", result: { n, instant: kind ? { seat: 2, kind } : null } });
  const dealt = (n) => state({ phase: "playing", hand: { n } });
  const page = (screen, ...frames) => ({ screen, frames: [waiting, ...frames] });
  const outright = [page("results", won(1, "dragon")), page("results", won(1, "dragon"))];
  assert.deepStrictEqual(startDealt(outright, 0), { ok: true, n: 1, outright: "dragon" }, "a first hand won outright at the deal passes");
  const mainRule = (pages) => pages.every((p) => p.screen === "playing");
  assert.strictEqual(mainRule(outright), false, "main's rule, both pages in play, failed that same case");
  assert.deepStrictEqual(startDealt([page("playing", dealt(1)), page("playing", dealt(1))], 0), { ok: true, n: 1, outright: null }, "a hand dealt into play passes, as before");
  assert.deepStrictEqual(startDealt([page("waiting"), page("waiting")], 0), { ok: false, n: null, outright: null }, "START dealt nothing");
  assert.deepStrictEqual(startDealt([page("playing", dealt(1)), page("waiting")], 0), { ok: false, n: null, outright: null }, "only one page heard of the hand");
  assert.strictEqual(startDealt([page("results", won(1, "dragon")), page("waiting", won(1, "dragon"))], 0).ok, false, "a page that heard the win but still shows the waiting room");
  assert.strictEqual(startDealt([page("playing", dealt(1)), page("playing", dealt(2))], 0).ok, false, "the two pages on different hands");
  assert.strictEqual(startDealt([page("results", won(1, null)), page("results", won(1, null))], 0).ok, false, "results that name no win");
  assert.deepStrictEqual(startDealt([page("results", won(1, "dragon")), page("results", won(1, null))], 0), { ok: false, n: 1, outright: null }, "only one page's results name the win");
  const earlier = [won(3, "dragon"), waiting];
  assert.strictEqual(lastHand(earlier), 3);
  assert.strictEqual(lastHand([waiting, "not json"]), 0);
  const later = [page("playing", ...earlier, dealt(4)), page("playing", ...earlier, dealt(4))];
  assert.deepStrictEqual(startDealt(later, lastHand(earlier)), { ok: true, n: 4, outright: null }, "counted from the hand before START, an earlier hand's win is not this one's");
  assert.strictEqual(startDealt(later, 0).n, 3, "counted from hand 0, the earlier hand 3 is taken for START's");
});
