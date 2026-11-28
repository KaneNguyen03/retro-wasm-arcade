// Tiến lên: reads window.arcade.probe (JSON: the hand with each card's
// spot as a fraction of the field, the PLAY and PASS buttons, and the cards
// the HINT button would pick), taps those cards and then PLAY, or PASS when
// the hint is to pass. While the bots think it fast-forwards. It first
// picks the beginner room in the room picker that opens every hand.
//
// Winning a round scores 20, so the score leaves 0 within the first rounds.
// The check opens the game with ?seed=1, which deals the same hand every
// time; played this way that hand ends in 3rd place, after winning rounds: "lost" (the unit test
// the_browser_script_plays_the_seed_one_deal_to_a_loss in
// src/games/tien_len.rs says so first if the bots change). Whether a hand
// can be won depends on the deal, so "won" is left to the unit tests.
"use strict";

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
  if (!p || p.phase !== "play" || !p.ready) {
    await d.speed(16);
    await d.frames(1);
    await d.speed(1);
    return;
  }
  const want = new Set(p.hint || []);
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

module.exports = {
  score: { frames: 900, step: move },
  endings: [{ expect: "lost", frames: 2400, step: move }],
  unreached: "a win depends on the deal (seed 1 ends in 3rd place for the hint player); covered by the unit tests going_out_first_wins_and_last_loses and a_full_hand_ends_with_a_ranking_and_the_place_scores",
};
