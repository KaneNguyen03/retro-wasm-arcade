import { draw } from '../../rng.js';

export const TICKS = 60;
export const ROUND = 75 * TICKS;
export const WALK = 36;
export const LIMIT = 4;
export const GRACE = 110;
export const SPILLS = 3;
export const ROOM = 6;
export const AHEAD = 4;
export const SLOPE = 2;
export const CAT = 2;
export const WEIGHT = { herb: 1, mango: 2, pineapple: 3, melon: 4 };
export const PRICE = { herb: 2, mango: 3, pineapple: 5, melon: 7 };
export const GOODS = Object.keys(WEIGHT);
export const NEW = { slope: 2, pineapple: 2, cat: 3, pair: 4, hurry: 5, bulk: 7, heavy: 9 };

const CAT_STAYS = 4;
const STEP_UP = 25 * TICKS;
const TOP_BONUS = 10;

export const level = ({ round, tick }) => round + (tick - tick % STEP_UP) / STEP_UP;
export const patience = (now, hurry) => Math.round(Math.max(300 - 30 * Math.min(now, 5) - 6 * Math.max(now - 5, 0), 120) * (hurry ? .6 : 1));
export const weigh = basket => basket.reduce((sum, good) => sum + WEIGHT[good], 0);
export const load = (state, side) => weigh(state.baskets[side]) + (state.cat.stays && state.cat.side == side ? CAT : 0);
export const lean = state => load(state, 1) - load(state, 0) + state.slope;
export const has = (state, side, { good, count }) => state.baskets[side].filter(one => one == good).length >= count;
export const fits = (state, side, { count }) => state.baskets[side].length + count <= ROOM;
export const bonus = ({ streak }) => Math.min(2 * streak, TOP_BONUS);
export const able = (state, side, guest = state.queue[0]) => (guest.gives ? fits : has)(state, side, guest);

export const leanAfter = (state, side) => {
  const [{ gives, good, count }] = state.queue;
  return lean(state) + (gives == (side == 1) ? 1 : -1) * WEIGHT[good] * count;
};
export const rescues = state => (state.walk ? [] : [0, 1].filter(side => able(state, side) && Math.abs(leanAfter(state, side)) < Math.abs(lean(state))));

const bears = state => [0, 1].some(side => able(state, side) && Math.abs(leanAfter(state, side)) <= LIMIT);

const oneOf = (state, options) => options[draw(state, options.length)];

function expected(state) {
  const stock = Object.fromEntries(GOODS.map(good => [good, 0]));
  for (const good of state.baskets.flat()) stock[good] += 1;
  for (const { gives, good, count } of state.queue) stock[good] = Math.max(0, stock[good] + (gives ? count : -count));
  return stock;
}

function ground(state, now) {
  const [before, last] = state.queue.slice(-2).map(guest => guest.ground);
  if (now < NEW.slope || state.queue.length < 2) return 0;
  if (last) return before ? 0 : last;
  return draw(state, now > NEW.hurry ? 2 : 3) ? 0 : oneOf(state, [-SLOPE, SLOPE]);
}

function invite(state) {
  const now = level(state), stock = expected(state), all = GOODS.reduce((sum, good) => sum + stock[good], 0);
  const gives = state.invited > 1 && (all < 5 || (all < 11 && draw(state, 4) == 0));
  const sorts = GOODS.filter(good => (gives ? good != 'pineapple' || now >= NEW.pineapple : stock[good] > 0));
  const good = oneOf(state, sorts);
  const pair = now >= (gives ? NEW.bulk : NEW.pair) && WEIGHT[good] <= (now >= NEW.heavy ? 3 : 2) && (gives || stock[good] > 1) && draw(state, 3) == 0;
  const hurry = !gives && now >= NEW.hurry && draw(state, 4) == 0;
  const tame = now >= NEW.cat && !state.queue.some(guest => guest.cat >= 0) && draw(state, now > NEW.hurry ? 3 : 5) == 0;
  state.queue.push({ id: state.invited, gives, good, count: pair ? 2 : 1, hurry, ground: ground(state, now), cat: tame ? draw(state, 2) : -1 });
  state.invited += 1;
}

export function create(seed, round = 1) {
  const state = {
    seed: seed >>> 0, rng: seed >>> 0, round, tick: 0, timeLeft: ROUND, score: 0, sold: 0, streak: 0, spills: 0,
    baskets: [[], []], slope: 0, cat: { side: 0, stays: 0 }, queue: [], invited: 0,
    walk: WALK, wait: 0, tipping: 0, moved: null, last: null, events: [], ended: '',
  };
  const start = ['melon', 'mango', 'herb', oneOf(state, ['herb', 'mango'])];
  state.baskets = [[...start], [...start]];
  while (state.queue.length < AHEAD) invite(state);
  return state;
}

function onward(state, event, side) {
  state.events.push(event);
  state.last = { guest: state.queue.shift(), event, side, tick: state.tick };
  invite(state);
  state.walk = WALK;
}

function arrive(state) {
  const [guest] = state.queue;
  state.slope = guest.ground;
  if (state.tipping) state.tipping = 1;
  if (state.cat.stays && --state.cat.stays == 0) state.events.push('catOff');
  if (guest.cat >= 0 && !state.cat.stays) {
    state.cat = { side: guest.cat, stays: CAT_STAYS };
    state.events.push('cat');
  }
  if (guest.count > 1 && !bears(state) && !rescues(state).length) guest.count = 1;
  state.wait = patience(level(state), guest.hurry);
  state.events.push('arrive');
}

function serve(state, side) {
  const [guest] = state.queue, { good, count, gives, hurry } = guest, basket = state.baskets[side];
  if (!able(state, side)) return state.events.push(gives ? 'full' : 'lacks');
  if (state.tipping) state.tipping = rescues(state).includes(side) ? 1 : GRACE;
  state.moved = { good, count, side, what: gives ? 'take' : 'sell', tick: state.tick };
  if (gives) {
    for (let i = 0; i < count; i++) basket.push(good);
    return onward(state, 'take', side);
  }
  for (let i = 0; i < count; i++) basket.splice(basket.lastIndexOf(good), 1);
  const off = Math.abs(lean(state));
  state.streak = off <= 1 ? state.streak + 1 : 0;
  if (off <= LIMIT) state.score += PRICE[good] * count * (hurry ? 2 : 1) + bonus(state);
  state.sold += count;
  return onward(state, state.streak ? 'level' : off > LIMIT ? 'unpaid' : 'sell', side);
}

function tip(state) {
  const now = lean(state);
  if (Math.abs(now) <= LIMIT) {
    state.tipping = 0;
    return;
  }
  if (!state.tipping) state.events.push('tipping');
  else if (state.tipping < GRACE && !rescues(state).length) return;
  state.tipping += 1;
  if (state.tipping < GRACE) return;
  const side = now > 0 ? 1 : 0, basket = state.baskets[side];
  const good = GOODS.findLast(one => basket.includes(one));
  basket.splice(basket.lastIndexOf(good), 1);
  state.moved = { good, count: 1, side, what: 'spill', tick: state.tick };
  state.tipping = 0;
  state.streak = 0;
  state.spills += 1;
  state.events.push('spill');
  if (state.spills == SPILLS) state.ended = 'spilt';
}

export function step(state, side = null) {
  state.events = [];
  if (state.ended) return state;
  state.tick += 1;
  state.timeLeft -= 1;
  if (state.walk) {
    if (--state.walk == 0) arrive(state);
  } else if (!able(state, 0) && !able(state, 1)) {
    onward(state, state.queue[0].gives ? 'packed' : 'none', -1);
  } else {
    if (side !== null) serve(state, side);
    if (!state.walk && --state.wait <= 0) {
      state.streak = 0;
      onward(state, 'left', -1);
    }
  }
  tip(state);
  if (!state.timeLeft) state.ended ||= 'closed';
  return state;
}

export function turn(state, tap) {
  const walking = state.walk > 0;
  step(state, walking ? null : tap);
  return walking && !state.events.includes('tipping') ? tap : null;
}
