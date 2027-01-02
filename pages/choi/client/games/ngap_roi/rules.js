import { between, draw } from '../../rng.js';

export const TICKS = 60;
export const METRE = 6000;
export const CELL = 8 * METRE;
export const CELLS = 10;
export const STREET = CELLS * CELL;
export const TOP = 1000;
export const FULL = 1000;
export const GENTLE = 360;
export const SPLASH = 350;
export const THANKS = 15;
export const WARN = 75;
export const WAVE = 90;
export const KINDS = ['hole', 'truck', 'walker'];

const STREETS = 16;
const GAS = 11;
const DRAG = 8;
const DRY = 100;
export const CREST = 140;
export const ROOM = 100;
const TIDE = 640000000;
const SLOTS = [20, 36, 52, 68];

const part = (a, b) => (a - a % b) / b;

const shuffled = (state, list) => {
  const left = [...list];
  return list.map(() => left.splice(draw(state, left.length), 1)[0]);
};

export const reach = street => {
  const deep = Math.min(165 + 30 * (street - 1), 285);
  return street == 1 ? [30, DRY] : [deep - 80, deep + 30];
};

const stretches = (state, street) => {
  const [low, high] = reach(street), rise = between(state, 4, 6);
  return Array.from({ length: CELLS }, (_, i) => (i == 0 || i == rise ? between(state, 40, 70) : between(state, low, high)));
};

const mixed = (state, list) => {
  const kinds = shuffled(state, list);
  return [...kinds.filter(kind => kind != 'truck'), ...kinds.filter(kind => kind == 'truck')];
};

const kindsIn = (state, street, order) => {
  if (street == 1) return [];
  if (street == 2) return [order[0], order[0]];
  if (street == 3) return mixed(state, [order[0], order[1], order[1]]);
  const more = KINDS[draw(state, KINDS.length + 1)];
  return mixed(state, more ? [...order, more] : order);
};

export function create(seed) {
  const state = {
    seed: seed >>> 0, rng: seed >>> 0, tick: 0, street: 1, score: 0, thanks: 0, pos: 0, speed: 0,
    stall: 0, soak: 0, tide: 0, swell: 0, wave: 0, cells: [], things: [], next: 0, event: '', ended: '',
  };
  const order = shuffled(state, KINDS);
  for (let street = 1; street <= STREETS; street++) {
    state.cells.push(...stretches(state, street));
    for (const [i, kind] of kindsIn(state, street, order).entries()) {
      state.things.push({ kind, at: (street - 1) * STREET + (SLOTS[i] + between(state, 0, 4)) * METRE });
    }
  }
  return state;
}

export function depthAt(state, pos) {
  const at = part(pos, CELL), last = state.cells.at(-1);
  const from = state.cells[at] ?? last, to = state.cells[at + 1] ?? last;
  return part(from * (CELL - pos % CELL) + to * (pos % CELL), CELL) + state.tide;
}

export const band = (depth, swell) => {
  const over = Math.max(depth - DRY, 0);
  const low = part(over * 7, 10), high = Math.max(TOP - part(over * 13, 5), 0);
  return [Math.max(Math.min(low, TOP), Math.min(low + 4 * swell, high - ROOM)), high];
};

const MEET = {
  hole(state) {
    if (state.speed <= GENTLE) return '';
    state.soak += SPLASH;
    return 'hole';
  },
  walker(state) {
    if (state.speed > GENTLE) return 'splash';
    state.thanks += 1;
    return 'thanks';
  },
  truck(state) {
    state.wave = WARN + WAVE;
    return 'horn';
  },
};

export const swellOf = wave => {
  const into = Math.min(wave, WAVE);
  return wave > WAVE ? 0 : part(CREST * 4 * into * (WAVE - into), WAVE * WAVE);
};

const fill = (meter, gap, dry) => Math.min(gap > 0 ? meter + 4 + part(gap, 16) : Math.max(meter - (dry ? 10 : 4), 0), FULL);

export function step(state, holding) {
  state.event = '';
  if (state.ended) return state;
  state.tick += 1;
  state.tide = part(state.tick ** 3, TIDE);
  state.speed = holding ? Math.min(state.speed + GAS, TOP) : Math.max(state.speed - DRAG, 0);
  state.pos += state.speed;
  const street = part(state.pos, STREET) + 1;
  if (street > state.street) state.event = 'street';
  state.street = street;
  if (state.wave > 0) state.wave -= 1;
  for (; state.things[state.next]?.at <= state.pos; state.next += 1) {
    const thing = state.things[state.next];
    thing.met = MEET[thing.kind](state);
    state.event = thing.met || state.event;
  }
  state.swell = swellOf(state.wave);
  const depth = depthAt(state, state.pos), [low, high] = band(depth, state.swell);
  state.stall = fill(state.stall, low - state.speed, depth <= DRY);
  state.soak = fill(state.soak, state.speed - high, depth <= DRY);
  state.score = part(state.pos, METRE) + THANKS * state.thanks;
  if (state.soak >= FULL) state.ended = 'drowned';
  else if (state.stall >= FULL) state.ended = 'stalled';
  return state;
}
