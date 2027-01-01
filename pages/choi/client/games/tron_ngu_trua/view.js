import { FULL, PATIENCE, STEP, TILE, WARN } from './rules.js';

const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));

export const DEPTH = .5;
export const CAMERA = { back: 3.6, up: 3.8, ahead: 4.2 };
export const WIDEST = .62;

export const fov = aspect => 2 * Math.atan(.36 / clamp(aspect, .4, WIDEST)) * 180 / Math.PI;
export const camera = z => ({ at: [0, CAMERA.up, z + CAMERA.back], to: [0, 0, z - CAMERA.ahead] });
export const follow = (from, to, seconds, calm) => (calm ? to : from + (to - from) * (1 - Math.exp(-8 * seconds)));

export const childZ = (state, holding, part) => -(state.pos + (holding && !state.ended ? STEP * part : 0)) / TILE * DEPTH;

export const laneX = (tiles, z) => {
  const cat = tiles.indexOf('cat');
  return cat < 0 ? 0 : 0 - .3 * clamp(1.4 - Math.abs(-z / DEPTH - cat - .5));
};

export const RISE = .15;
export const bump = (tiles, z) => {
  const along = -z / DEPTH, at = Math.floor(along);
  if (tiles[at] != 'creak') return 0;
  const edge = clamp(Math.min(along - at, at + 1 - along) / .25);
  return RISE * edge * edge * (3 - 2 * edge);
};

export const startled = (state, holding) => {
  const at = (state.pos - state.pos % TILE) / TILE;
  return holding && !state.ended && state.tiles[at] == 'cat' && !state.covers.some(c => c.left > 0);
};

export const LESSON = { crept: 30, stood: 60 };
export const lesson = (seen, state, holding) => {
  const covered = state.covers.some(c => c.left > 0), crept = Math.min(LESSON.crept, seen.crept + (holding && covered ? 1 : 0));
  if (seen.stood >= LESSON.stood) return seen;
  return { crept, stood: crept >= LESSON.crept && !holding && !covered ? seen.stood + 1 : 0 };
};
export const taught = seen => seen.stood >= LESSON.stood;

export const within = ([x, y], wide, top, bottom) => [clamp(x, 44, Math.max(44, wide - 44)), clamp(y, top + 14, Math.max(top + 14, bottom - 14))];
export const apart = points => points.reduce((placed, [x, y]) => {
  const near = placed.filter(([px, py]) => Math.abs(px - x) < 110 && Math.abs(py - y) < 22);
  return [...placed, [x, near.length ? Math.max(...near.map(([, py]) => py)) + 22 : y]];
}, []);

export const spans = (before, covers) => Object.fromEntries(covers.map(c => [c.kind, c.left > 0 ? Math.max(before[c.kind] || 0, c.left) : 0]));

export const covering = (cover, span) => ({
  on: cover.left > 0,
  ending: cover.warn > 0,
  power: cover.left > 0 ? (cover.warn > 0 ? cover.warn / WARN : 1) : 0,
  left: cover.left > 0 && span > 0 ? clamp(cover.left / span) : 0,
});

export const nap = (stir, ended) => {
  const s = stir / FULL;
  return { sway: .04 + .26 * s, turn: clamp((s - .3) / .3), hand: clamp((s - .55) / .2), eye: clamp((s - .8) / .15), up: ended ? 1 : 0 };
};

export const pose = (state, holding) => {
  if (state.ended) return { arms: .08, lift: 0, stride: 0, tiptoe: 0, droop: 1 };
  if (!holding) return { arms: .16, lift: 1, stride: 0, tiptoe: 0, droop: 0 };
  return { arms: 1.35, lift: 0, stride: Math.sin(state.pos % TILE / TILE * 2 * Math.PI), tiptoe: 1, droop: 0 };
};

export const puff = (state, holding) => {
  const at = (state.pos - state.pos % TILE) / TILE;
  return !holding && !state.ended && state.tiles[at] == 'bird' ? state.bird / PATIENCE : 0;
};
