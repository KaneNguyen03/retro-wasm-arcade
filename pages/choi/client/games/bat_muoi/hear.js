import { closeness, weary } from './view.js';
import { WIDTH, blowing } from './rules.js';

const PITCH = { mosquito: 520, tiger: 690, moth: 84 };

export const whine = (state, bug, time = 0) => {
  if (!bug || state.ended) return { f: PITCH.mosquito, pan: 0, level: 0 };
  const close = closeness(bug), still = bug.mood == 'land', tired = weary(bug);
  return {
    f: PITCH[bug.kind] * (1 + .16 * close + .012 * (bug.id % 4)) * (bug.mood == 'follow' ? 1.06 : 1) * (1 - .28 * tired),
    pan: .9 * (2 * bug.x / WIDTH - 1),
    level: still ? 0 : (bug.kind == 'moth' ? .05 : .012 + .1 * close * close) * (1 - .85 * tired * (Math.floor(time * 9) % 2)),
  };
};

export const breeze = state => (!state.ended && blowing(state) ? .09 : 0);
