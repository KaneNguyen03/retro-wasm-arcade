export const PACE = 1_050;
const ANSWER = 4_000;

export const record = (clock = () => performance.now()) => {
  const r = { n: 0, steps: [], chances: [], done: 0, used: 0, at: -PACE, forced: new Set(), ended: null, turn: -1, until: 0 };
  let wake = [];
  const stir = why => { for (const go of wake.splice(0)) go(why); };
  const changed = ms => new Promise(go => {
    const timer = ms === undefined ? 0 : setTimeout(go, ms, 'late');
    wake.push(why => { clearTimeout(timer); go(why); });
  });
  return Object.assign(r, {
    changed,
    behind: () => r.steps.length - r.done,
    left: () => Math.max(0, r.until - clock()),
    wait: () => Math.max(0, r.at + PACE - clock()),
    answer: () => changed(ANSWER),
    restart: () => { r.done = r.used = 0; },
    refused(why) { if (why != 'stale') r.at = Math.max(r.at, clock()); stir(why); },
    take(state) {
      const { record: news, hand, last, seats, result } = state, before = r.steps.length;
      if (!hand) return false;
      if (hand.n != r.n) Object.assign(r, { n: hand.n, steps: [], chances: [], done: 0, used: 0, forced: new Set(), ended: null });
      if (news?.n == r.n && news.from[0] <= r.steps.length && news.from[1] <= r.chances.length) {
        r.steps = [...r.steps.slice(0, news.from[0]), ...news.steps];
        r.chances = [...r.chances.slice(0, news.from[1]), ...news.chances];
      }
      r.turn = hand.turn;
      r.until = clock() + hand.turnLeft;
      if (hand.turn >= 0) r.at = clock() - (hand.turnTotal - hand.turnLeft);
      if (last?.bot && seats[last.seat]?.kind == 'human' && r.steps.length) r.forced.add(r.steps.length - 1);
      if (result && !result.aborted) r.ended = { winner: result.winner, how: result.how };
      const grew = r.steps.length > before || !!r.ended;
      if (grew) stir('step');
      return grew;
    },
    next(X) {
      const step = r.steps[r.done], used = X.replay(step, r.chances[r.used] ?? 9_999);
      if (!used) throw new Error(`refused step ${step} at ${r.done}`);
      r.done++;
      r.used += used - 1;
      return 1;
    },
  });
};

export const opened = step => ({ choice: step % 64, target: Math.floor(step / 64) % 64 - 1 });
