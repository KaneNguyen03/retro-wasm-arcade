import { between, draw } from '../../rng.js';

export const TICKS = 60;
export const RECESS = 75 * TICKS;
export const VERSE = 15 * TICKS;
export const TURN = 36000;
export const LOW = TURN / 2;
export const SLOW = 400;
export const FAST = 1000;
export const PULL = 40;
export const LIFT = 40;
export const REST = 90;
export const INVITE = 4;

const HOPS = { kid: { half: 28, lap: 100 }, dog: { half: 17, lap: 50 } };
const SWITCH = 8;
const SPREAD = 4;
const DOG = 4;

export const level = at => ({
  places: Math.min(1 + at, 4),
  dog: at >= 5,
  late: Math.min(4 + 2 * at, 14),
  period: Math.max(73 - 3 * at, 50),
  sway: at < 3 ? 0 : 4,
});

export const now = state => level(state.round + state.verse - 1);
export const friends = state => state.line.filter(friend => friend.in);
export const natural = state => (TURN - TURN % state.period) / state.period;

const timings = state => {
  const left = [-SPREAD, SPREAD, between(state, 1 - SPREAD, 0), between(state, 0, SPREAD - 1)];
  const kids = [0, 1, 2, 3].map(() => left.splice(draw(state, left.length), 1)[0]);
  return [...kids, between(state, -DOG, DOG)];
};
export const late = (state, { id, kind }) => (kind == 'dog' ? state.timing[id] : Math.trunc(now(state).late * state.timing[id] / SPREAD));

const wrap = (x, lap) => {
  const over = ((x % lap) + lap) % lap;
  return 2 * over > lap ? over - lap : over;
};
export const hop = (state, friend) => {
  const { half, lap } = HOPS[friend.kind], { period } = state;
  return { off: wrap(state.beat * 100 - (50 + late(state, friend)) * period, lap * period), half: half * period };
};
export const aloft = (state, friend) => {
  const { off, half } = hop(state, friend);
  return Math.abs(off) <= half;
};
export const gap = state => {
  const inside = friends(state);
  return {
    from: Math.max(...inside.map(friend => late(state, friend) - HOPS[friend.kind].half)),
    to: Math.min(...inside.map(friend => late(state, friend) + HOPS[friend.kind].half)),
  };
};
export const aside = state => {
  const { from, to } = gap(state);
  return 2 * wrap(state.beat * 100 - 50 * state.period, 100 * state.period) - (from + to) * state.period;
};

export function create(seed, round = 1) {
  const state = {
    seed: seed >>> 0, rng: (seed + Math.imul(round, 0x9e3779b1)) >>> 0, round, tick: 0, verse: 1,
    angle: LOW, speed: 0, rest: LIFT, beat: 0, beats: 0, period: 0, timing: [],
    line: [0, 1, 2, 3].map(id => ({ id, kind: 'kid', in: id == 0 })),
    score: 0, chain: 0, longest: 0, trips: 0, neats: 0, events: [], ended: '',
  };
  state.period = now(state).period;
  state.timing = timings(state);
  return state;
}

function invite(state) {
  const { places, dog } = now(state), inside = friends(state);
  const next = state.line.find(one => !one.in && (one.kind == 'dog' ? dog : inside.filter(other => other.kind == 'kid').length < places));
  if (!next) return;
  next.in = true;
  state.events.push(next.kind == 'dog' ? 'dogIn' : 'joined');
}

function pass(state) {
  const inside = friends(state), caught = inside.filter(friend => !aloft(state, friend));
  if (caught.length) {
    state.events.push('trip', aside(state) < 0 ? 'early' : 'late');
    state.trips += 1;
    state.chain = 0;
    state.rest = REST;
    state.angle = LOW;
    state.speed = 0;
    for (const friend of caught.slice(caught.length == inside.length ? 1 : 0)) {
      friend.in = false;
      state.line.splice(state.line.indexOf(friend), 1);
      state.line.push(friend);
    }
    return;
  }
  const { from, to } = gap(state), neat = 3 * Math.abs(aside(state)) <= (to - from) * state.period;
  state.score += inside.length * (neat ? 2 : 1);
  state.neats += neat ? 1 : 0;
  state.chain += 1;
  state.longest = Math.max(state.longest, state.chain);
  state.events.push(neat ? 'neat' : 'clean');
  if (state.chain % INVITE == 0) invite(state);
}

function callDog(state) {
  if (now(state).dog && !state.line.some(friend => friend.kind == 'dog')) {
    state.line.unshift({ id: 4, kind: 'dog', in: false });
    state.events.push('dogWaits');
  }
}

function nextBeat(state) {
  state.beat = 0;
  state.beats += 1;
  const { period, sway } = now(state), before = state.period;
  if (!sway) state.period = period;
  else if (state.beats % SWITCH == 0) state.period = period + (draw(state, 2) ? sway : -sway);
  if (state.period < before) state.events.push('faster');
  if (state.period > before) state.events.push('slower');
}

export function step(state, holding) {
  state.events = [];
  if (state.ended) return state;
  state.tick += 1;
  if (state.tick >= RECESS) {
    state.ended = 'drum';
    return state;
  }
  if (state.tick % VERSE == 0) state.verse += 1;
  if (state.tick == 1 || state.tick % VERSE == 0) callDog(state);
  if (state.rest > 0) {
    state.rest -= 1;
    state.angle = state.rest < LIFT ? LOW / LIFT * state.rest : LOW;
    state.beat = 0;
    if (!state.rest) state.speed = natural(state);
    return state;
  }
  state.beat += 1;
  if (state.beat >= state.period) nextBeat(state);
  state.speed = holding ? Math.min(FAST, state.speed + PULL) : Math.max(SLOW, state.speed - PULL);
  const before = state.angle;
  state.angle = (before + state.speed) % TURN;
  if (before < LOW && state.angle >= LOW) pass(state);
  return state;
}
