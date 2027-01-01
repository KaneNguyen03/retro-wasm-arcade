import { POTS, flow } from './rules.js';
import { drips, landing, soaked } from './view.js';

const NOTES = { bowl: 880, pot: 587, bucket: 392, basin: 262 };

export const rainLevel = state => (state.ended == 'dawn' ? 0 : .08 + .008 * flow(state.tick));

export const landings = state => (state.ended ? [] : drips(state).filter(i => landing(state.tick, i) == 0).map(i => {
  const { kind, water, away } = state.floor[i];
  if (away || kind == 'mat') return { on: kind == 'mat' ? 'mat' : 'floor', f: 0 };
  return { on: 'pot', f: NOTES[kind] * (1 + .5 * water / POTS[kind].cap) };
}));

export const slosh = state => (state.ended ? 0 : .12 * soaked(state));
