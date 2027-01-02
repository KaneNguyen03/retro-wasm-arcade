import { clamp } from '../../ease.js';
import { AWAY, COLS, FLOOD, NIGHT, POTS, WARN, open } from './rules.js';

const smooth = x => x * x * (3 - 2 * x);

export const SPAN = .9;
export const EAVE = 3.75;
export const JAR = [1.55, -.15, 2];
export const CAMERA = { at: [0, 6.6, 13.4], to: [0, 1.8, 0] };
const DEEP = Math.hypot(...CAMERA.at.map((x, i) => x - CAMERA.to[i]));
const WIDE = 2.55, TALL = 3.9, UPRIGHT = 4.25;

export const columnX = i => (i - (COLS - 1) / 2) * SPAN;
const half = aspect => Math.max(WIDE / aspect, aspect < 1 ? UPRIGHT : TALL);
export const fov = aspect => 2 * Math.atan(half(aspect) / DEEP) * 180 / Math.PI;
export const above = aspect => .8 * (half(aspect) - TALL) - .12;
export const daylight = tick => smooth(clamp((tick / NIGHT - .9) / .1));
export const fingerX = (px, width, height) => (2 * px / width - 1) * half(width / height) * width / height;
export const columnAt = x => clamp(Math.round(x / SPAN + (COLS - 1) / 2), 0, COLS - 1);

export const FALL = 20;
export const landing = (tick, i) => (tick + i * 7) % FALL;
export const fallen = (tick, i, part) => {
  const t = (landing(tick, i) + part) / FALL;
  return t * t;
};

export const fill = thing => (thing.away ? clamp((thing.away / AWAY - .55) / .15) : POTS[thing.kind] ? thing.water / POTS[thing.kind].cap : 0);

export const trip = away => {
  const gone = away ? 1 - away / AWAY : 0;
  const there = gone < .3 ? smooth(gone / .3) : gone < .5 ? 1 : gone ? smooth((1 - gone) / .5) : 0;
  return { there, lift: Math.sin(Math.PI * there) * .6, tilt: gone > .25 && gone < .55 ? Math.sin(Math.PI * (gone - .25) / .3) : 0 };
};

export const shake = left => (left ? 1 - (left - 1) / WARN : 0);
export const soaked = state => state.wet / FLOOD;
export const drips = state => state.roof.flatMap((tile, i) => (open(state, i) ? [i] : []));
