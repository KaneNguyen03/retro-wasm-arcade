import { FULL } from './rules.js';
import { alarm, wind } from './view.js';

export const LEVELS = { flute: .16, wind: .22, creak: .2 };

export function hear(state) {
  if (state.ended) return { flute: 0, pitch: 1, wind: 0, creak: 0 };
  const pull = state.pull / FULL, { power, coming } = wind(state), { share, side } = alarm(state);
  return {
    flute: LEVELS.flute * (.25 + .75 * pull),
    pitch: .75 + .5 * pull + .06 * power,
    wind: LEVELS.wind * (.2 + .3 * coming + .8 * power),
    creak: side == 'tight' ? LEVELS.creak * share : 0,
  };
}
