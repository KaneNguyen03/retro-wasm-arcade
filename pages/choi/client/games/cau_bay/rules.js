import { draw } from '../../rng.js';

export const TICKS = 60;
export const GOAL = 5;
export const SIDE = 300;
export const DEEP = 540;
export const LANES = 5;
export const BAG = 45;
export const MOST = 4;
export const REACH = 100;
export const LOW = 15;
export const HIGH = 150;
export const SPEED = 7;
export const HOME = 340;
export const CATCH = 16;
export const REST = 12;
export const PAUSE = 70;
export const CAT = 42;

const WIDE = 2 * SIDE / LANES;
const AIM = 270;
export const NEAR_NET = 60;
const TOSS = { top: 210, span: 84, higher: 30, longer: 24 };
const HAND = 90;

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const over = (a, b) => Math.trunc(a / b);

export const lane = x => clamp(Math.floor((x + SIDE) / WIDE), 0, LANES - 1);
export const laneX = i => i * WIDE + WIDE / 2 - SIDE;
export const aim = (shuttleX, personX) => clamp(3 * (shuttleX - personX), -AIM, AIM);
export const peak = height => 30 + over((HIGH - clamp(height, LOW, HIGH)) * 255, HIGH - LOW);
const spanOf = (state, height) => {
  const slow = 52 + over((HIGH - clamp(height, LOW, HIGH)) * 44, HIGH - LOW);
  return over(slow * Math.max(100 - state.brisk - 3 * state.touches, 50), 100);
};
const depthOf = height => 470 - over((HIGH - clamp(height, LOW, HIGH)) * 130, HIGH - LOW);

export const landing = (state, side, height) => {
  const way = side ? 1 : -1;
  return [clamp(aim(state.shuttle.x, state.people[side].x) + state.wind, -AIM, AIM), way * depthOf(height)];
};
export const top = (state, i) => BAG * state.columns[i] + (state.cat.on && lane(state.cat.x) == i ? CAT : 0);

const along = ({ from: [fx, fy, fz], to: [tx, tz], top: high, span }, age) => ({
  x: fx + over((tx - fx) * age, span),
  y: Math.max(0, over(fy * (span - age), span) + over(4 * high * age * (span - age), span * span)),
  z: fz + over((tz - fz) * age, span),
});
const kicked = (state, side, height) => {
  const { x, z } = state.shuttle;
  return { from: [x, height, z], to: landing(state, side, height), top: peak(height), span: spanOf(state, height) };
};

export function forecast(state, side, height = Math.min(state.shuttle.y, HIGH)) {
  const path = kicked(state, side, height), away = state.shuttle.z > 0;
  let age = 1;
  while (age < path.span && along(path, age).z > 0 == away) age += 1;
  const { x, y } = along(path, age), crossed = lane(x);
  return { to: path.to, lane: crossed, clear: y >= top(state, crossed) };
}

export const shown = ({ mode, x, y, z, age, ...path }, part = 0) => {
  if (mode != 'fly' || age >= path.span) return [x, y, z];
  const next = along(path, age + 1);
  return [x + (next.x - x) * part, y + (next.y - y) * part, z + (next.z - z) * part];
};

const tossTop = (state, x, z) => Math.min(TOSS.top + TOSS.higher * state.idle, 1710 - 4 * Math.abs(x) - over(3 * Math.abs(z), 4));

const person = z => ({ x: 0, z, tap: false, want: 0, rest: 0, misses: 0 });

function toss(state, side) {
  const { x, z } = state.people[side];
  for (const one of state.people) Object.assign(one, { tap: false, want: 0, rest: 0 });
  state.touches = 0;
  state.wind = state.round >= 3 ? 30 * (draw(state, 5) - 2) : 0;
  state.shuttle = { mode: 'held', side, kind: 'toss', x, y: HAND, z, from: [x, HAND, z], to: [x, z], top: tossTop(state, x, z), age: 0, span: TOSS.span + TOSS.longer * state.idle, crossed: -1, wait: PAUSE };
}

export function create(seed, round = 1) {
  const state = {
    seed: seed >>> 0, rng: seed >>> 0, round, tick: 0, event: '', ended: '',
    points: [0, 0], kicks: 0, good: [0, 0], touches: 0, idle: 0, longest: 0, wind: 0,
    brisk: round >= 5 ? Math.min(8 + 2 * (round - 5), 18) : 0,
    columns: Array(LANES).fill(2),
    cat: { on: round >= 4, x: -SIDE + 20, way: 1 },
    people: [person(HOME), person(-HOME)], shuttle: null, last: null,
  };
  if (round >= 2) {
    const tall = draw(state, LANES);
    state.columns = state.columns.map((_, i) => (i == tall ? 3 : 1 + draw(state, 2)));
    state.columns[(tall + 2) % LANES] = 1;
  }
  toss(state, 0);
  return state;
}

function move(state, side, { x, z }) {
  const one = state.people[side], sign = side ? -1 : 1;
  const dx = clamp(Math.round(x), -SIDE, SIDE) - one.x, dz = sign * clamp(sign * Math.round(z), NEAR_NET, DEEP) - one.z;
  const far = Math.ceil(Math.hypot(dx, dz));
  if (far <= SPEED) {
    one.x += dx;
    one.z += dz;
  } else {
    one.x += Math.round(dx * SPEED / far);
    one.z += Math.round(dz * SPEED / far);
  }
}

export const reaches = (state, side) => {
  const { shuttle: s, people } = state, one = people[side];
  return s.mode == 'fly' && s.side == side && (side ? s.z < 0 : s.z > 0) && s.y <= HIGH && 2 * s.age > s.span && Math.hypot(s.x - one.x, s.z - one.z) <= REACH;
};

function kick(state, side) {
  Object.assign(state.shuttle, kicked(state, side, state.shuttle.y), { side: 1 - side, kind: 'kick', age: 0, crossed: -1 });
  state.touches += 1;
  state.kicks += 1;
  state.event = 'kick';
}

export function letGo(state, side) {
  Object.assign(state.people[side], { tap: false, want: 0 });
}

function rallyOver(state, winner, why, fell) {
  const s = state.shuttle;
  s.mode = 'down';
  s.wait = PAUSE;
  state.idle = state.touches ? 0 : state.idle + 1;
  state.people.forEach((_, side) => letGo(state, side));
  state.points[winner] += 1;
  state.longest = Math.max(state.longest, state.touches);
  state.last = { winner, why, lane: fell };
  state.event = why;
  if (state.points[winner] >= GOAL) state.ended = winner ? 'far' : 'near';
}

function fly(state) {
  const s = state.shuttle, before = s.z;
  s.age += 1;
  Object.assign(s, along(s, s.age));
  if (s.kind == 'kick' && (before > 0) != (s.z > 0)) {
    const i = lane(s.x), kicker = 1 - s.side;
    s.crossed = i;
    if (s.y < top(state, i)) {
      const why = s.y >= BAG * state.columns[i] ? 'cat' : 'bag';
      if (why == 'bag') state.columns[i] = Math.max(state.columns[i] - 1, 1);
      return rallyOver(state, 1 - kicker, why, i);
    }
    state.good[kicker] += 1;
  }
  if (s.age >= s.span) {
    if (s.crossed >= 0) state.columns[s.crossed] = Math.min(state.columns[s.crossed] + 1, MOST);
    rallyOver(state, 1 - s.side, 'ground', s.crossed);
  }
}

export function step(state, inputs) {
  state.event = '';
  if (state.ended) return state;
  state.tick += 1;
  const s = state.shuttle, { cat } = state;
  if (cat.on) {
    cat.x += cat.way;
    if (Math.abs(cat.x) >= SIDE - 20) cat.way = cat.x > 0 ? -1 : 1;
  }
  inputs.forEach((input, side) => {
    const one = state.people[side];
    move(state, side, input);
    if (input.kick && s.mode == 'fly') one.tap = true;
    if (one.rest > 0) one.rest -= 1;
    else if (one.tap && !one.want) {
      one.tap = false;
      one.want = CATCH;
    }
  });
  if (s.mode == 'fly') fly(state);
  else if (--s.wait <= 0) {
    if (s.mode == 'down') toss(state, 1 - state.last.winner);
    else {
      s.mode = 'fly';
      state.event = 'toss';
    }
  } else if (s.mode == 'held') {
    const { x, z } = state.people[s.side];
    Object.assign(s, { x, z, from: [x, HAND, z], to: [x, z], top: tossTop(state, x, z) });
  }
  if (state.ended) return state;
  state.people.forEach((one, side) => {
    if (!one.want) return;
    if (reaches(state, side)) {
      kick(state, side);
      one.tap = false;
      one.want = 0;
      one.rest = CATCH;
    } else if ((s.kind != 'toss' || s.side != side) && --one.want == 0) {
      one.rest = REST;
      one.misses += 1;
      if (!state.event) state.event = 'miss';
    }
  });
  return state;
}

export const score = (state, side = 0) => 10 * state.points[side] + state.good[side];
