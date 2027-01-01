export const TICKS = 60;
export const COLS = 5;
export const NIGHT = 80 * TICKS;
export const FLOOD = 10000;
export const AWAY = 150;
export const WARN = 60;
export const POTS = {
  bowl: { cap: 1800, worth: 1 },
  pot: { cap: 3000, worth: 2 },
  bucket: { cap: 4800, worth: 4 },
  basin: { cap: 7200, worth: 7 },
};
export const STORM = { gusts: [15 * TICKS, 65 * TICKS], cat: 30 * TICKS, roll: 45 * TICKS, pour: 72 * TICKS };

const DRYING = 4;
const DRY_WORTH = 20;

export const flow = tick => 8 + (tick - tick % 900) / 900 + (tick >= STORM.pour ? 3 : 0);
export const open = (state, i) => !state.roof[i] || state.held == i;

const between = (state, low, high) => {
  state.rng = state.rng * 48271 % 2147483647;
  return low + state.rng % (high - low + 1);
};
const pick = (state, list) => list[between(state, 0, list.length - 1)];
const loose = state => state.roof.flatMap((tile, i) => (tile && state.held != i && state.cat.at != i ? [i] : []));

export function create(seed) {
  const state = {
    rng: (seed >>> 0) % 2147483646 + 1, tick: 0, score: 0, wet: 0, event: '', ended: '',
    roof: Array(COLS).fill(true), floor: [], hand: -1, held: -1,
    gust: { at: -1, left: 0 }, cat: { at: -1, left: 0, off: 1 }, roll: { to: -1, left: 0, off: 1 },
  };
  const kinds = ['mat', ...Object.keys(POTS)];
  while (kinds.length) state.floor.push({ kind: kinds.splice(between(state, 0, kinds.length - 1), 1)[0], water: 0, away: 0 });
  state.roof[pick(state, state.floor.flatMap((thing, i) => (thing.kind == 'mat' ? [] : [i])))] = false;
  return state;
}

function finger(state, hand) {
  if (hand >= 0 && state.hand < 0 && state.roof[hand]) {
    if (state.cat.at == hand) state.event = 'cat';
    else state.held = hand;
  } else if (hand < 0 && state.held >= 0) {
    if (!state.roof[state.hand]) {
      state.roof[state.held] = false;
      state.roof[state.hand] = true;
      state.event = 'lay';
    }
    state.held = -1;
  }
  state.hand = hand;
}

function wind(state) {
  const { gust } = state;
  if (STORM.gusts.includes(state.tick + WARN)) return void Object.assign(gust, { at: pick(state, loose(state)), left: WARN });
  if (!gust.left || --gust.left) return;
  const free = loose(state);
  state.roof[free.includes(gust.at) ? gust.at : pick(state, free)] = false;
  gust.at = -1;
  state.event = 'gust';
}

function prowl(state) {
  const { cat } = state;
  if (state.tick < STORM.cat) return;
  if (cat.left) {
    if (--cat.left == 0) Object.assign(cat, { at: -1, off: between(state, 120, 300) });
  } else if (--cat.off <= 0) {
    const free = loose(state);
    if (free.length) Object.assign(cat, { at: pick(state, free), left: between(state, 150, 270) });
  }
}

function turn(state) {
  const { roll, floor } = state, mat = floor.findIndex(thing => thing.kind == 'mat');
  if (roll.left) {
    if (--roll.left) return;
    [floor[mat], floor[roll.to]] = [floor[roll.to], floor[mat]];
    Object.assign(roll, { to: -1, off: between(state, 360, 600) });
    state.event = 'roll';
  } else if (state.tick >= STORM.roll && --roll.off <= 0) {
    Object.assign(roll, { to: pick(state, [mat - 1, mat + 1].filter(i => i >= 0 && i < COLS)), left: WARN });
  }
}

function rain(state) {
  const pours = flow(state.tick);
  let spilt = 0;
  for (const [i, thing] of state.floor.entries()) {
    const gone = thing.away > 0;
    if (gone) thing.away -= 1;
    if (!open(state, i)) continue;
    if (gone || thing.kind == 'mat') spilt += gone ? pours : 2 * pours;
    else if ((thing.water += pours) >= POTS[thing.kind].cap) {
      Object.assign(thing, { water: 0, away: AWAY });
      state.score += POTS[thing.kind].worth;
      state.event = 'full';
    }
  }
  state.wet = Math.min(FLOOD, Math.max(0, state.wet + (spilt || -DRYING)));
}

export function step(state, hand) {
  state.event = '';
  if (state.ended) return state;
  finger(state, hand);
  rain(state);
  state.tick += 1;
  wind(state);
  prowl(state);
  turn(state);
  if (state.wet == FLOOD) state.ended = 'flood';
  else if (state.tick >= NIGHT) {
    state.ended = 'dawn';
    const dry = (FLOOD - state.wet) * DRY_WORTH;
    state.score += (dry - dry % FLOOD) / FLOOD;
  }
  return state;
}
