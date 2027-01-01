import { PLOTS, SIDE, near, owner, plan } from './rules.js';

const clamp = x => Math.min(1, Math.max(0, x));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const smooth = t => t * t * (3 - 2 * t);
const GOLDEN = 2.399963;

export const PLOT = { wide: 1.04, deep: 1.6 };
export const HOVER = 1.15;
export const BARNS = [[1.9, 0, 2.75], [1.9, 0, -2.75]];

export const centre = plot => (owner(plot) ? [(PLOTS - 1 - plot - 2) * PLOT.wide, 0, -PLOT.deep / 2] : [(plot - 2) * PLOT.wide, 0, PLOT.deep / 2]);

const LAYER = 14;
export const spot = (plot, k) => {
  const [x, , z] = centre(plot), at = k % LAYER, r = .2 * Math.sqrt(at + .35), a = at * GOLDEN + plot;
  return [x + r * .5 * Math.cos(a), .1 + .1 * Math.floor(k / LAYER), z + .12 + r * .68 * Math.sin(a)];
};
export const heap = (seat, k) => {
  const [x, , z] = BARNS[seat], at = k % LAYER, high = Math.floor(k / LAYER), r = (.128 - .02 * high) * Math.sqrt(at + .2), a = at * GOLDEN + high;
  return [x + r * Math.cos(a), .34 + .11 * high, z + r * Math.sin(a)];
};

export const part = state => clamp(1 - state.left / (state.span || 1));
const arc = (from, to, t, high = 1) => {
  const at = mix(from, to, smooth(t));
  at[1] += high * Math.sin(Math.PI * t);
  return at;
};
const held = (from, to, t, k) => {
  const [x, , z] = mix(centre(from), centre(to), smooth(t)), a = k * GOLDEN, r = .07 * Math.sqrt(k);
  return [x + r * Math.cos(a), HOVER + .05 * (k % 3), z + r * Math.sin(a)];
};

export function grains(state, now = part(state)) {
  const { kind, at, past, bird, n } = state.ended ? { kind: '' } : state.beat, out = [];
  const put = (place, size = 1) => out.push({ place, size, turn: out.length * 1.7 });
  state.plots.forEach((count, plot) => {
    for (let k = 0; k < count; k++) {
      const home = spot(plot, k), here = plot == at;
      if (here && kind == 'lift') put(mix(home, held(plot, plot, 0, k), smooth(now)));
      else if (here && kind == 'reap') put(arc(home, heap(state.turn, state.barn[state.turn] + k), clamp(now * 1.5 - .5 * k / count), 1.4));
      else if (here && kind == 'eat') put(home, clamp(n * (1 - now) - k));
      else if (here && kind == 'peck' && k == count - 1) put(home, now < .5 ? 1 : 0);
      else put(home);
    }
  });
  const moved = clamp(now / .6), fall = clamp(now / .4 - 1.5);
  for (let k = 0; k < (kind == 'drop' ? state.hand : 0); k++) {
    const over = held(past, at, moved, k);
    if (k < state.hand - 1) put(over);
    else put(mix(over, bird < 0 ? spot(at, state.plots[at]) : [centre(at)[0], .55, centre(at)[2] + .4], fall * fall), bird >= 0 && fall == 1 ? 0 : 1);
  }
  state.barn.forEach((count, seat) => {
    const leaving = kind == 'refill' && seat == state.turn ? SIDE : 0;
    for (let k = 0; k < count; k++) {
      const out = k - (count - leaving);
      put(out < 0 ? heap(seat, k) : arc(heap(seat, k), spot(at + out, 0), now, 1.4));
    }
  });
  return out;
}

const facing = (from, to) => Math.atan2(to[0] - from[0], to[2] - from[2]);
export function bird(state, i, now = part(state)) {
  const { kind, at, bird: who } = state.ended ? { kind: '' } : state.beat, stood = state.birds[i].at, here = centre(stood), mine = who === i;
  const rest = { place: here, turn: i ? -.6 : .6, hop: 0, dip: 0 };
  if (mine && kind == 'walk') return { place: mix(here, centre(at), smooth(now)), turn: facing(here, centre(at)), hop: Math.abs(Math.sin(2 * Math.PI * now)), dip: 0 };
  if (mine && kind == 'eat') return { ...rest, turn: 0, dip: Math.sin(3 * Math.PI * now) ** 2 };
  if (mine && kind == 'drop') return { ...rest, turn: 0, dip: -.35 * Math.sin(Math.PI * now) };
  return rest;
}
export function chick(state, now = part(state)) {
  const { place: [x, , z], turn, hop } = bird(state, 0, now), home = [x - .34, 0, z + .5];
  if (state.ended || state.beat.kind != 'peck') return { place: home, turn, hop, dip: 0 };
  const there = centre(state.beat.at), go = Math.sin(Math.PI * now);
  return { place: mix(home, [there[0], 0, there[2] + .3], go), turn: facing(home, there) + (now > .5 ? Math.PI : 0), hop: Math.abs(Math.sin(6 * Math.PI * now)), dip: clamp(4 * go - 3) };
}

export function foresee(state, move) {
  const beats = plan(state, move);
  return state.birds.map(({ at }, i) => {
    const walks = beats.filter(beat => beat.kind == 'walk' && beat.bird == i), eats = beats.find(beat => beat.kind == 'eat' && beat.bird == i);
    return { fed: beats.some(beat => beat.kind == 'drop' && beat.bird == i), at: walks.at(-1)?.at ?? at, eats: eats?.n ?? 0 };
  });
}

export const rightward = plot => (owner(plot) ? -1 : 1);
export const beside = (plot, side) => near(plot, side * rightward(plot));

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, name) => values[name]);
export function verdict(t, state) {
  const [mine, theirs] = state.barn, by = Math.abs(mine - theirs), { winner, two, ended, eaten } = state;
  const title = ended == 'late'
    ? two ? fill(t.lateTwo, { who: t.rows[1 - winner] }) : t.late
    : winner < 0 ? t.even : two ? fill(t.wonTwo, { who: t.rows[winner], by }) : fill(winner ? t.lost : t.won, { by });
  return { title, lines: [[two ? t.rows[1] : t.bot, theirs], [two ? t.rows[0] : t.you, mine], [t.hen, eaten]] };
}
export const news = (t, round) => t.news[Math.min(round, t.news.length) - 1];
export const lesson = (t, state, picked) => (state.turn == 1 && !state.two ? t.learn[state.turns % t.learn.length] : picked ? t.way : t.pick);
