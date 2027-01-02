import { between, draw } from '../../rng.js';

export const TICKS = 60;
export const ROUND = 90 * TICKS;
export const STRIKES = 3;
export const PUT = 12;
export const BIN = 45;
export const GAP = 45;
export const FULL_BOWL = 3;
export const COOL = 30;
export const WAITING = 9;
export const TOPPINGS = ['onion', 'egg', 'chilli', 'beef', 'sprout'];
export const TRAYS = ['noodle', ...TOPPINGS];
export const COMES = { auntie: 1, rider: 3, teacher: 5, child: 7 };

const RIGHT = 10;
const WARM = 5;

export const level = guest => ({
  trays: Math.min(3 + (guest - guest % 3) / 3, TOPPINGS.length),
  changes: Math.min(1 + (guest - guest % 2) / 2, 4),
  glance: Math.max(66 - 3 * guest, 36),
});

const pick = (state, list) => list[draw(state, list.length)];

const empty = () => Object.fromEntries(TRAYS.map(tray => [tray, 0]));

const kindOf = state => {
  const kinds = Object.keys(COMES);
  return kinds.find(kind => COMES[kind] == state.guest) ?? pick(state, kinds.filter(kind => COMES[kind] < state.guest));
};

function plan(state) {
  const { changes, glance } = level(state.guest), { kind, open } = state;
  const mind = { ...state.want }, talk = [], habit = pick(state, open);
  let at = 30, last = '';
  for (let i = 0; i < (kind == 'rider' ? Math.min(changes, 2) : changes); i++) {
    const from = at + between(state, 15, 55);
    const others = ['noodle', ...open].filter(one => one != last), first = pick(state, others);
    const tray = kind == 'child' ? habit : first != 'noodle' && mind[first] ? pick(state, others) : first;
    const keep = kind == 'teacher' && draw(state, 2) == 0;
    if (!keep) mind[tray] = tray != 'noodle' ? 1 - mind[tray] : mind.noodle == 2 ? pick(state, [1, 3]) : 2;
    at = from + glance;
    last = tray;
    talk.push({ from, at, tray, to: mind[tray], keep });
  }
  return talk;
}

function welcome(state) {
  state.rng = (state.seed + Math.imul(state.guest, 0x9e3779b1)) >>> 0;
  state.kind = kindOf(state);
  state.open = TOPPINGS.slice(0, level(state.guest).trays);
  state.want = empty();
  state.want.noodle = between(state, 1, FULL_BOWL);
  for (const tray of state.open) state.want[tray] = draw(state, 2);
  state.want[pick(state, state.open)] = 1;
  state.talk = plan(state);
  state.hot = state.kind == 'rider' ? 120 : 180;
  state.patience = state.hot + (state.kind == 'rider' ? 210 : 360);
  state.bowl = empty();
  state.age = 0;
  state.busy = 0;
  state.next = [];
  state.look = '';
  state.said = '';
  state.gap = GAP;
}

export function create(seed, guest = 1) {
  const state = { seed: seed >>> 0, tick: 0, timeLeft: ROUND, guest, score: 0, strikes: 0, events: [], ended: '' };
  welcome(state);
  return state;
}

function part(state, event) {
  state.events.push(event);
  if (event != 'right') state.strikes += 1;
  if (state.strikes >= STRIKES) {
    state.ended = 'angry';
    return;
  }
  state.guest += 1;
  welcome(state);
}

function serve(state) {
  if (state.age < state.hot) return state.events.push('cold');
  if (TRAYS.some(tray => state.bowl[tray] != state.want[tray])) return part(state, 'wrong');
  const late = state.age - state.hot;
  state.score += RIGHT + Math.max(WARM - (late - late % COOL) / COOL, 0);
  return part(state, 'right');
}

const room = (state, tray) => (tray == 'noodle' ? FULL_BOWL : +state.open.includes(tray));

export const coming = state => state.next.reduce((bowl, tap) => {
  if (tap == 'bin') return empty();
  return tap == 'bowl' ? bowl : { ...bowl, [tap]: Math.min(bowl[tap] + 1, room(state, tap)) };
}, state.bowl);

function act(state, tap) {
  if (tap == 'bowl') return serve(state);
  if (tap == 'bin') {
    if (TRAYS.every(tray => state.bowl[tray] == 0)) return;
    state.bowl = empty();
    state.busy = BIN;
  } else {
    if (!room(state, tap)) return;
    if (state.bowl[tap] >= room(state, tap)) return state.events.push('full');
    state.bowl[tap] += 1;
    state.busy = PUT;
  }
  state.events.push(tap == 'bin' ? 'bin' : 'put');
}

function listen(state) {
  const [now] = state.talk;
  if (!now) return;
  if (state.age == now.from) {
    state.look = now.tray;
    state.events.push('look');
  }
  if (state.age < now.at) return;
  state.talk.shift();
  state.look = '';
  state.want[now.tray] = now.to;
  if (!now.keep) state.said = `${now.tray}${now.to}`;
  state.events.push(now.keep ? 'keep' : 'change');
}

export function step(state, tap) {
  state.events = [];
  if (state.ended) return state;
  state.tick += 1;
  state.timeLeft -= 1;
  if (state.gap) {
    if (--state.gap == 0) state.events.push('guest');
  } else {
    state.age += 1;
    if (state.busy) state.busy -= 1;
    if (tap && state.next.length < WAITING) state.next.push(tap);
    if (state.age == state.hot) state.events.push('hot');
    const guest = state.guest;
    if (state.next.length && !state.busy) act(state, state.next.shift());
    if (state.guest == guest && !state.ended) {
      listen(state);
      if (state.age >= state.patience) part(state, 'left');
    }
  }
  if (state.timeLeft == 0 && !state.ended) state.ended = 'closed';
  return state;
}
