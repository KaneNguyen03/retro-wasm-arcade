import { closeness, zeal } from './view.js';
import { WIDTH, blowing } from './rules.js';

const PITCH = { mosquito: 520, tiger: 690, moth: 84 };

export const whine = (state, bug) => {
  if (!bug || state.ended) return { f: PITCH.mosquito, pan: 0, level: 0 };
  const close = closeness(bug), still = bug.mood == 'land';
  return {
    f: PITCH[bug.kind] * (1 + .16 * close + .012 * (bug.id % 4)) * (bug.mood == 'follow' ? 1.06 : 1) * (.72 + .28 * zeal(bug)),
    pan: .9 * (2 * bug.x / WIDTH - 1),
    level: still ? 0 : (bug.kind == 'moth' ? .05 : .012 + .1 * close * close),
  };
};

export const breeze = state => (!state.ended && blowing(state) ? .09 : 0);
