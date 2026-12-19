"use strict";
function probe(st) { try { return JSON.parse(st.probe); } catch (_) { return null; } }
async function tapHint(d, i, st) {
  const p = probe(st);
  if (!p || !p.hint) return;
  await d.press(p.hint, 1);
  await d.speed(32);
  await d.frames(1);
  await d.speed(1);
}
module.exports = {
  score: { frames: 1500, step: tapHint },
  unreached: "Its endings are played by the solitaire and solitaire-nomove scenes: a ?seed= run is a test run, never ranked (its probe shows the next hint), so this loop's points check cannot apply. Unit tests: a_tap_on_the_hints_pile_plays_the_hint_and_a_whole_game_scores_its_win, a_thousand_taps_on_the_stock_end_the_run_out_of_moves, the_engines_stuck_deal_ends_the_run_stuck, new_deal_ends_the_run_at_once_early_and_on_a_second_tap_later.",
};
