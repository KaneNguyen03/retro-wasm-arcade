export const TICKS = 60;
export const DUSK = 80 * TICKS;
export const FULL = 10000;
export const LOOSE = 1400;
export const TIGHT = 8600;
export const WORN = 90;
export const STRANDS = 3;
export const LONG = 18000;
export const AHEAD = 200;
export const STAY = 40;
export const AFTER = 170;
export const WARN = 90;
export const BLOW = 90;

const PULL = 55;
const EASE = 5;
const PUSH = 15;
const PAIR = 170;
const FROM = { buffalo: 8 * TICKS, swallows: 20 * TICKS, gust: 36 * TICKS, pair: 52 * TICKS };

const between = (state, low, high) => {
  state.rng = state.rng * 48271 % 2147483647;
  return low + state.rng % (high - low + 1);
};

export function create(seed) {
  const state = {
    seed: seed >>> 0, rng: (seed >>> 0) % 2147483646 + 1, tick: 0, score: 0, ended: '', events: [],
    pull: 5000, speed: 0, worn: 0, frays: 0, row: 0, letters: [0], passers: [], flock: false, paired: false, next: FROM.buffalo, gust: FROM.gust,
  };
  between(state, 0, 1);
  return state;
}

const passer = (state, kind, at) => state.passers.push({ kind, need: kind == 'buffalo' ? between(state, 5400, 6400) : between(state, 3600, 4600), at, hit: false });

function send(state) {
  const late = state.tick >= FROM.pair, both = state.tick >= FROM.swallows;
  const kind = both && (!state.flock || between(state, 0, 1)) ? 'swallows' : 'buffalo';
  state.flock ||= kind == 'swallows';
  const pair = late && (!state.paired || between(state, 0, 2) > 0);
  state.paired ||= pair;
  passer(state, kind, AHEAD);
  if (pair) passer(state, kind == 'buffalo' ? 'swallows' : 'buffalo', AHEAD + PAIR);
  state.next = (pair ? PAIR : 0) + (late ? between(state, 170, 220) : between(state, 190, 280));
}

function tighten(state, holding) {
  const want = holding ? PULL : -PULL;
  state.speed += Math.max(-EASE, Math.min(EASE, want - state.speed));
  const pull = state.pull + state.speed + (state.gust <= 0 ? PUSH : 0);
  state.pull = Math.max(0, Math.min(FULL, pull));
  if (state.pull != pull) state.speed = 0;
  const worse = state.pull >= TIGHT ? state.speed >= 0 : state.pull <= LOOSE && state.speed <= 0;
  state.worn = worse ? state.worn + 1 : Math.max(0, state.worn - 1);
}

function blow(state) {
  state.gust -= 1;
  if (state.gust == 0) state.events.push('gust');
  if (state.gust <= -BLOW) state.gust = between(state, 300, 480);
}

function climb(state) {
  const pace = 30 + (state.pull - state.pull % 100) / 100 + (state.gust <= 0 ? 40 : 0);
  state.letters = state.letters.map(at => at + pace);
  if (state.letters[0] >= LONG) {
    state.letters.shift();
    state.score += 10 + 2 * Math.min(state.row, 5);
    state.row += 1;
    state.events.push('letter');
  }
  if (!state.letters.length || state.letters.at(-1) >= LONG / 3) state.letters.push(0);
}

function cross(state) {
  for (const p of state.passers) {
    p.at -= 1;
    if (p.at == -STAY && !p.hit) state.events.push('pass');
    if (p.hit || p.at > 0 || p.at <= -STAY) continue;
    if (p.kind == 'buffalo' ? state.pull >= p.need : state.pull <= p.need) continue;
    p.hit = true;
    state.frays += 1;
    state.row = 0;
    state.letters = [];
    state.events.push('touch');
  }
  state.passers = state.passers.filter(p => p.at > -AFTER);
}

export function step(state, holding) {
  state.events = [];
  if (state.ended) return state;
  state.tick += 1;
  blow(state);
  tighten(state, holding);
  climb(state);
  cross(state);
  state.next -= 1;
  if (state.next <= 0) send(state);
  if (state.frays >= STRANDS) state.ended = 'cut';
  else if (state.worn >= WORN) state.ended = state.pull >= TIGHT ? 'snap' : 'fall';
  else if (state.tick >= DUSK) state.ended = 'dusk';
  return state;
}
