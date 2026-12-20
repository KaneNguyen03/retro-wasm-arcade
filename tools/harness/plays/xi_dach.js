"use strict";
function probe(st) { try { return JSON.parse(st.probe); } catch (_) { return null; } }
async function step(d, i, st) {
  const p = probe(st);
  if (!p || !p.ready || p.over) {
    await d.speed(8);
    await d.frames(1);
    await d.speed(1);
    return;
  }
  await d.press(p.settled ? "next" : p.points < 17 ? "hit" : "stand", 1);
}
module.exports = {
  score: { frames: 1500, step },
  unreached: "Its endings are played by the xi_dach-run scene: a ?seed= run is a test run, never ranked, so this loop's points check cannot apply. Unit tests: a_run_played_by_taps_scores_the_engines_tally_and_moves_the_table_only_through_apply, a_run_that_runs_out_of_chips_ends_early_lost_and_says_after_how_many_hands, play_again_starts_a_fresh_run_and_the_card_keeps_the_sessions_best.",
};
