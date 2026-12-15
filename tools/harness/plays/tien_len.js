// Tiến lên: reads window.arcade.probe (JSON: the hand with each card's
// spot as a fraction of the field, the PLAY and PASS buttons, and the cards
// the HINT button would pick), taps those cards and then PLAY, or PASS when
// the hint is to pass. While the bots think it fast-forwards. It first
// picks the beginner room in the room picker that opens every session.
//
// Winning a round scores 20, so the score leaves 0 within the first rounds.
// The check opens the game with ?seed=1, which deals the same hand every
// time; played this way that hand ends in 3rd place, after winning rounds, and leaving the table
// from its results, behind, is "lost" (the unit test
// the_browser_script_plays_the_seed_one_deal_to_a_loss in
// src/games/tien_len.rs says so first if the bots change). Whether a hand
// can be won depends on the deal, so "won" is left to the unit tests.
"use strict";

const { OPEN_FRAMES } = require("../lib/driver");

function probe(st) {
  try {
    return st.probe ? JSON.parse(st.probe) : null;
  } catch (e) {
    return null;
  }
}

// One move by taps when it is the player's turn; otherwise skip ahead.
async function move(d, i, st) {
  const p = probe(st);
  // Every hand starts in the room picker: sit in the beginner room, as the
  // unit test the_browser_script_plays_the_seed_one_deal_to_a_loss does.
  if (p && p.phase === "rooms") {
    await d.point(p.rooms[0][0], p.rooms[0][1], 1);
    return;
  }
  // The end of the hand: every hand face up and the settlement; Rời bàn
  // (where PASS is) ends the run.
  if (p && p.phase === "over") {
    await d.point(p.pass[0], p.pass[1], 1);
    await d.frames(4);
    return;
  }
  if (!p || p.phase !== "play" || !p.ready) {
    await d.speed(16);
    await d.frames(1);
    await d.speed(1);
    return;
  }
  if (i === 0 && !global.tienLenDragged) {
    // Arrange the hand: hold the first card and drop it a few places right.
    global.tienLenDragged = true;
    const before = p.cards.map((c) => c.card).join(" ");
    const a = p.cards[0], b = p.cards[Math.min(3, p.cards.length - 1)];
    await d.drag(a.x, a.y, b.x, b.y, 12);
    const again = probe(await d.state());
    if (!again || again.cards.map((c) => c.card).join(" ") === before) throw new Error("dragging a card did not change the hand order");
    return;
  }
  const want = new Set(p.hint || []);
  const same = (q) => q.cards.every((c, k) => c.sel === want.has(k));
  // On a turn to beat a play, a tap picks a whole play holding the card
  // (tap to complete) and taps again go through the others: tap the first
  // hinted card until the hinted play is up.
  if (!p.lead && want.size > 0) {
    const first = Math.min(...want);
    for (let n = 0; n < 24; n++) {
      const q = probe(await d.state());
      if (!q || !q.ready) return;
      if (same(q)) break;
      await d.point(q.cards[first].x, q.cards[first].y, 1);
    }
    const q = probe(await d.state());
    if (q && q.ready && same(q)) {
      await d.point(q.play[0], q.play[1], 1);
      return;
    }
  }
  // Drop picks that are not in the hint, then pick what is.
  for (let k = 0; k < p.cards.length; k++) {
    const c = p.cards[k];
    if (c.sel !== want.has(k)) {
      await d.point(c.x, c.y, 1);
      // A picked card rises: read the new spots before the next tap.
      const again = probe(await d.state());
      if (!again || !again.ready) return;
      p.cards = again.cards;
    }
  }
  const [x, y] = p.hint ? p.play : p.pass;
  await d.point(x, y, 1);
}

// The play conveniences, from set deals (?tlrig=n, test only; see `rig` in
// src/games/tien_len.rs): tap to complete a straight, the bomb hint on a 2,
// and the end-of-hand reveal with every hand face up and cóng players.
async function extra({ d, viewport, check, shot, open }) {
  const ready = async (test, frames = 900) => {
    for (let i = 0; i < frames; i++) {
      const p = probe(await d.state());
      if (p && p.phase === "rooms") await d.point(p.rooms[0][0], p.rooms[0][1], 1);
      else if (p && test(p)) return p;
      else await d.frames(1);
    }
    return probe(await d.state());
  };
  const cardAt = (p, name) => p.cards.find((c) => c.card === name);
  const picked = (p) => p.cards.filter((c) => c.sel).map((c) => c.card).sort().join(" ");

  // 1. BIT led 3-4-5 (top the 5 of hearts, so no 3-4-5 beats it); one tap on the 5 picks 4-5-6.
  await open({ tlrig: 1 });
  let p = await ready((x) => x.phase === "play" && x.ready);
  const five = p && cardAt(p, "5d");
  if (five) await d.point(five.x, five.y, 1);
  await d.frames(3);
  p = probe(await d.state());
  check("tap to complete: one tap on the 5 picks the straight 4-5-6 that beats 3-4-5", p && picked(p) === "4h 5d 6c" && p.legal_sel, p ? picked(p) : "no probe");
  await shot("tap-complete", "tap to complete: one tap on the 5 picked 4-5-6 to beat 3-4-5");
  if (p) await d.point(p.cards.find((c) => c.card === "6c").x, p.cards.find((c) => c.card === "6c").y, 1);
  await d.frames(2);
  p = probe(await d.state());
  check("tapped again, the next play holding the card (5-6-7)", p && picked(p) === "5d 6c 7c", p ? picked(p) : "no probe");

  // 2. BIT led the 2 of hearts; the four 9s glow; a tap on one picks all four.
  await open({ tlrig: 2 });
  p = await ready((x) => x.phase === "play" && x.ready && x.glow > 0, 300);
  check("a bomb that chops the 2 glows", p && p.glow === 4, p ? `glow ${p.glow}` : "no probe");
  await shot("bomb-hint", "bomb suggestion: a 2 on the table, the four 9s glow");
  const nine = p && cardAt(p, "9d");
  if (nine) await d.point(nine.x, nine.y, 1);
  await d.frames(2);
  p = probe(await d.state());
  check("a tap on any card of the bomb picks the whole bomb", p && picked(p) === "9c 9d 9h 9s" && p.legal_sel, p ? picked(p) : "no probe");

  // 3. The player leads a pair of aces, its whole hand (auto-finish): the others are cóng, the
  // hand ends, every hand is shown with the settlement.
  await open({ tlrig: 3, hold: OPEN_FRAMES });
  p = await ready((x) => x.phase === "over", 1500);
  await d.frames(20);
  p = probe(await d.state());
  check("the hand is played to its end and revealed (1st, three cóng)", p && p.phase === "over" && p.place === 1 && p.cong === 3, p ? `phase ${p.phase}, place ${p.place}, cóng ${p.cong}` : "no probe");
  check("the hand's last play is on the pile before the results", p && p.sheet === 0, p ? `sheet ${p.sheet}` : "no probe");
  await shot("last-play", "the hand's last play on the pile with its name, before the results");
  await d.frames(60);
  p = probe(await d.state());
  check("then the results come up over it", p && p.sheet === 1, p ? `sheet ${p.sheet}` : "no probe");
  await shot("reveal", "end of the hand: every hand face up, places, chops, left-overs, cóng (offline, units), then Rời bàn or Ván tiếp");
  const st = await d.state();
  check("the run goes on over the reveal", st.status === "running", st.status);
  const points = async () => Number((await d.page.evaluate(() => window.localStorage.getItem("retro-wasm-arcade:points.total"))) || 0);
  const banked = await points();
  check("the hand is banked on its own once its results are up", banked > 0, `points ${banked}`);
  if (p) await d.point(p.play[0], p.play[1], 1);
  await d.frames(4);
  const next = probe(await d.state());
  const dealt = next && p && next.phase === "deal" && next.room === p.room && next.tally === 1 && (await d.state()).status === "running";
  check("one tap on Ván tiếp deals the next hand in the same room", dealt, next ? `phase ${next.phase}, room ${next.room} (was ${p && p.room}), hands ${next.tally}` : "no probe");
  p = await ready((x) => x.phase === "over" && x.sheet === 1, 1500);
  await d.frames(15);
  check("the second hand is banked on its own", (await points()) > banked, `points ${banked} then ${await points()}`);
  if (p) await d.point(p.pass[0], p.pass[1], 1);
  await d.frames(4);
  check("Rời bàn ends the run, won when ahead at the table", (await d.state()).status === "won", (await d.state()).status);
  void viewport;
}

module.exports = {
  extra,
  score: { frames: 900, step: move },
  endings: [{ expect: "lost", frames: 2400, step: move }],
  unreached: "a win depends on the deal (seed 1 ends in 3rd place for the hint player); covered by the unit tests going_out_first_wins_and_last_loses and a_full_hand_ends_with_a_ranking_and_the_place_scores",
};
