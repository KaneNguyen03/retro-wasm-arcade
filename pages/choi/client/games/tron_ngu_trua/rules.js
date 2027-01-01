export const TICKS = 60;
export const TILE = 60;
export const STEP = 2;
export const WARN = 30;
export const FULL = 1000;
export const PATIENCE = 90;

const CREAK = 350;
const CALL = 300;
const CAT = 40;

export const level = noon => ({
  tiles: Math.min(12 + noon, 20),
  time: Math.max(1830 - 30 * noon - 150 * Math.max(noon - 5, 0), 0),
  creep: Math.min(7 + 2 * noon, 30),
  creaks: noon < 2 ? 0 : Math.min(noon, 6),
  bird: noon >= 3,
  bike: noon >= 4,
  cat: noon >= 5,
  fan: [Math.max(126 - 6 * noon, 96), Math.min(112 + 8 * noon, 160)],
});

const draw = (state, n) => {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let x = state.rng;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) % n;
};
const between = (state, low, high) => low + draw(state, high - low + 1);

const SPANS = {
  fan: (state, on) => level(state.noon).fan[on ? 0 : 1],
  cicadas: (state, on) => (on ? between(state, 50, 110) : between(state, 80, 200)),
  bike: (state, on) => (on ? 180 : between(state, 480, 780)),
};

const cover = (kind, off) => ({ kind, left: 0, off, warn: 0 });

function startNoon(state) {
  const { tiles, creaks, bird, bike, cat } = level(state.noon);
  state.rng = (state.seed + Math.imul(state.noon, 0x9e3779b1)) >>> 0;
  const kinds = Array(tiles).fill('plain');
  const place = (kind, width) => {
    for (let tries = 0; tries < 20; tries++) {
      const at = between(state, 1, tiles - 1 - width);
      if (kinds.slice(at - 1, at + width + 1).every(k => k == 'plain')) return kinds.fill(kind, at, at + width);
    }
  };
  if (bird) place('bird', 2);
  if (cat) place('cat', 1);
  for (let i = 0; i < creaks; i++) place('creak', 1);
  state.tiles = kinds;
  state.covers = [cover('fan', between(state, 80, 150)), cover('cicadas', between(state, 100, 180))];
  if (bike) state.covers.push(cover('bike', between(state, 120, 480)));
  state.pos = 0;
  state.stir = 0;
  state.bird = 0;
  state.moving = false;
  state.timeLeft = level(state.noon).time;
}

export function create(seed) {
  const state = { seed: seed >>> 0, rng: seed >>> 0, tick: 0, noon: 1, score: 0, event: '', ended: '' };
  startNoon(state);
  return state;
}

const tileAt = (state, pos) => state.tiles[(pos - pos % TILE) / TILE] ?? 'plain';

export function step(state, holding) {
  if (state.ended) {
    state.event = '';
    return state;
  }
  const covered = state.covers.some(c => c.left > 0);
  state.tick += 1;
  state.event = '';
  if (holding) {
    const before = state.pos - state.pos % TILE;
    state.pos += STEP;
    if (state.pos - state.pos % TILE > before) state.score += 1;
    if (!covered) state.stir += level(state.noon).creep + (tileAt(state, state.pos) == 'cat' ? CAT : 0);
  } else {
    const kind = tileAt(state, state.pos);
    if (kind != 'bird') state.bird = 0;
    if (state.moving && kind == 'creak') {
      state.stir += CREAK;
      state.event = 'creak';
    }
    if (kind == 'bird' && ++state.bird >= PATIENCE) {
      state.bird = 0;
      state.stir += CALL;
      state.event = 'call';
    }
  }
  if (!holding && !state.event) state.stir = Math.max(state.stir - 1, 0);
  state.moving = holding;
  for (const c of state.covers) {
    if (c.left > 0) {
      if (--c.left == 0) c.off = SPANS[c.kind](state, false);
    } else if (--c.off == 0) c.left = SPANS[c.kind](state, true);
    c.warn = c.left <= WARN ? c.left : 0;
  }
  state.timeLeft -= 1;
  if (state.stir >= FULL) {
    state.stir = FULL;
    state.ended = 'caught';
  } else if (state.pos >= state.tiles.length * TILE) {
    state.score += (state.timeLeft - state.timeLeft % TICKS) / TICKS;
    state.noon += 1;
    startNoon(state);
    state.event = 'gate';
  } else if (state.timeLeft <= 0) state.ended = 'time';
  return state;
}
