export const LEVELS = [
  { ratio: 2, shadow: 2048, smooth: true },
  { ratio: 1.25, shadow: 1024, smooth: false },
  { ratio: 1, shadow: 0, smooth: false },
];
export const openAt = saved => {
  const level = Math.max(0, Math.min(LEVELS.length - 1, saved | 0));
  return { level: Math.max(0, level - 1), smooth: LEVELS[level].smooth };
};
const SLOW_MS = 40, FRAMES = 24, FEW = 5, SPAN_MS = 1500, REST_MS = 4000, SETTLE = 3;

export const watcher = (level, step, slow = SLOW_MS, undo = false) => {
  let gaps = [], skip = SETTLE, was = 0, from = 0, done = false;
  const reset = () => { gaps = []; };
  return {
    get level() { return level; },
    frame(ms, drew) {
      if (done) return;
      if (!drew || ms > REST_MS) { reset(); return; }
      if (skip > 0) { skip--; return; }
      gaps.push(ms);
      const span = gaps.reduce((n, g) => n + g, 0);
      if (gaps.length < FRAMES && !(gaps.length >= FEW && span >= SPAN_MS)) return;
      const middle = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
      reset();
      if (undo && was && middle > was * .9) {
        done = level >= LEVELS.length - 1;
        skip = SETTLE;
        step(level = done ? from : LEVELS.length - 1);
        return;
      }
      was = 0;
      if (middle <= slow || level >= LEVELS.length - 1) return;
      skip = SETTLE;
      was = middle;
      from = level;
      step(++level);
    },
  };
};
