"use strict";
function probe(st) { try { return JSON.parse(st.probe); } catch (_) { return null; } }
async function move(d, i, st, fold = false) {
  const p = probe(st);
  if (!p) return;
  // A run is several hands: NEXT HAND between them.
  const next = p.buttons.Again && p.buttons.Again[2] ? p.buttons.Again : null;
  const b = p.phase === "rooms" ? p.buttons.Easy : next || (p.ready ? p.buttons[fold ? "Fold" : "Call"] : null);
  if (b && b[2]) await d.point(b[0], b[1], 1);
  else { await d.speed(16); await d.frames(2); await d.speed(1); }
}
module.exports = {
  score: { frames: 1000, step: move },
  endings: [{ expect: "lost", frames: 2400, step: (d,i,s) => move(d,i,s,true) }],
  unreached: "Winning a run depends on the deals; both endings, runs of hands and score bounds are tested by hands_finish_and_score_with_both_endings and the_button_moves_and_folding_every_hand_earns_nothing."
};
