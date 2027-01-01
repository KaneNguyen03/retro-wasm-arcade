import { clamp } from '../../ease.js';
import { CELL, FULL, METRE, TOP, WAVE, swellOf } from './rules.js';

export const RISE = .0016;
export const SHADES = 5;

export const along = pos => -pos / METRE;
export const roadY = (state, pos) => {
  const at = Math.floor(pos / CELL), last = state.cells.at(-1), part = pos / CELL - at;
  const from = state.cells[at] ?? last, to = state.cells[at + 1] ?? last;
  return -(from + (to - from) * part) * RISE;
};
export const waterY = state => state.tide * RISE;
export const dip = (state, pos) => state.things.reduce((most, { kind, at }) => (kind == 'hole' ? Math.max(most, .16 * (1 - Math.abs(at - pos) / METRE)) : most), 0);
export const truckAhead = (state, part) => .8 * (state.wave - part - WAVE);
const ROLL = .25;
export const ridgeAhead = (state, part, phase) => ROLL * (state.wave - part - phase);
export const swellAhead = (state, part, ahead) => {
  const way = Math.max(ahead, 0), wave = state.wave - part - way / ROLL;
  return state.wave > 0 && wave > 0 ? swellOf(wave) * clamp((way - truckAhead(state, part)) / 4) : 0;
};
export const shade = depth => clamp(Math.ceil((depth - 100) / 60), 0, SHADES - 1);

export const ride = (state, depth) => {
  const wet = clamp(depth / 300), fast = state.speed / TOP, ended = state.ended ? 1 : 0;
  return {
    fast,
    feet: clamp((depth - 120) / 100),
    shake: ended ? 0 : clamp((state.stall / FULL - .25) / .75),
    spray: ended ? 0 : fast * wet,
    steam: clamp((state.soak / FULL - .25) / .75),
    droop: ended,
  };
};
