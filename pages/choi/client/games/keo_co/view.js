import { clamp } from '../../ease.js';
import { BREAK, HANDS, LINE, TICKS, open, pace, toward } from './rules.js';

export const UNIT = 1000, GRIP = .66, KIDS = 3, TAIL = 7.1, FOV = 30;
const TILTS = { wide: 1.02, tall: .8, pair: 1.48 }, WIDTH = .42, LESSON = 4 * TICKS, WORD = 42;
const HIGH = 1.55, ENDS = 8.5, BROAD = 1.5;

export const upright = (w, h) => h >= w;
export const whose = (two, { x, y, key }, w, h) => {
  if (!two) return 0;
  if (key) return key == 'KeyJ' || key == 'ArrowUp' ? 1 : 0;
  return upright(w, h) ? +(y < h / 2) : +(x > w / 2);
};

/** Where the camera stands so that both teams fit between `top` and `bottom` on the page, one at each short edge; over two people on an upright page it looks straight down, so that neither side is drawn smaller. */
export function camera(w, h, top, bottom, two = false) {
  const tall = upright(w, h), half = Math.tan(FOV * Math.PI / 360);
  const spots = [-1, 1].flatMap(s => [0, HIGH].flatMap(y => [-1, 1].map(b => [s * ENDS, y, b * BROAD])));
  const tilt = TILTS[!tall ? 'wide' : two ? 'pair' : 'tall'], from = [Math.cos(tilt), Math.sin(tilt)];
  const at = ([along, y, across], away, aim) => {
    const [flat, side] = tall ? [along, across] : [across, -along];
    const deep = away - ((flat - aim) * from[0] + y * from[1]);
    return [side / (deep * half * w / h), (y * from[0] - (flat - aim) * from[1]) / (deep * half)];
  };
  const high = 1 - 2 * top / h, low = 1 - 2 * bottom / h;
  const reach = (away, aim) => {
    const seen = spots.map(spot => at(spot, away, aim));
    return { up: Math.max(...seen.map(s => s[1])), down: Math.min(...seen.map(s => s[1])), wide: Math.max(...seen.map(s => Math.abs(s[0]))) };
  };
  const aimed = away => {
    let [a, b] = [-9, 9];
    for (let i = 0; i < 30; i++) {
      const aim = (a + b) / 2, { up, down } = reach(away, aim);
      if (up + down > high + low) b = aim;
      else a = aim;
    }
    return (a + b) / 2;
  };
  let [close, far] = [12, 85];
  for (let i = 0; i < 30; i++) {
    const away = (close + far) / 2, { up, down, wide } = reach(away, aimed(away));
    if (up <= high && down >= low && wide <= .97) far = away;
    else close = away;
  }
  const aim = aimed(far), flat = aim + far * from[0], y = far * from[1];
  return tall ? { at: [0, y, flat], to: [0, 0, aim] } : { at: [flat, y, 0], to: [aim, 0, 0] };
}

/** The waves as the picture shows them, `part` of a tick after the last one. */
export const shown = (state, part) => state.waves.map(wave => ({
  at: clamp(wave.at + wave.way * pace(state, wave) * part, -HANDS - 400, HANDS + 400) / UNIT,
  way: wave.way,
  chick: wave.chick,
  size: wave.chick ? .16 : .42 + .42 * wave.force / LINE,
}));

/** How far the rope stands off its line, sideways and up, at `along` from the knot. */
export function bend(waves, along, calm) {
  let side = 0, up = 0;
  for (const { at, way, size, chick } of waves) {
    const hump = size * Math.exp(-(((along - at) / WIDTH) ** 2));
    side += (chick ? .3 : 1) * way * hump;
    up += .35 * hump;
  }
  const held = clamp((HANDS / UNIT - Math.abs(along)) / .25);
  return [side * (calm ? .7 : 1) * held, up * held];
}

const swing = (since, ticks) => (since < ticks ? Math.sin(Math.PI * since / ticks) : 0);
const fall = (since, ticks) => clamp(Math.min(since / 7, (ticks - since) / 9));

/** How child `i` of a team stands: `lean` of the trunk, `tip` of the whole body (forwards below zero), `hop` and `step`. */
export function pose(state, who, i, time, calm) {
  const { act, since } = state.sides[who], over = state.ended || state.rest;
  const won = state.ended ? state.ended == ['near', 'far'][who] : state.took == who;
  if (over && won) return { lean: 0, tip: 0, hop: calm ? .08 : .3 * Math.abs(Math.sin(time * 7 + i)), step: 0 };
  if (over && (state.rest || state.ended != 'even')) return { lean: 0, tip: -1.3 * (1 - .22 * i) * (state.rest ? clamp((BREAK - state.rest) / 8) : 1), hop: 0, step: .3 };
  const rest = { lean: .34 + (calm ? 0 : .03 * Math.sin(time * 3 + i + 2 * who)), tip: 0, hop: 0, step: .25 };
  if (act == 'heave' || act == 'sharp') return { ...rest, lean: rest.lean + .5 * swing(since - 2 * i, 24), step: .25 + .5 * swing(since, 24) };
  if (act == 'slip') return { ...rest, tip: .95 * (1 - .15 * i) * fall(since, 22), step: .7 * fall(since, 22) };
  if (act == 'yank') return { ...rest, lean: rest.lean * (1 - fall(since, 26)), tip: -1.3 * (1 - .28 * i) * fall(since, 26) };
  return rest;
}

export const ringed = (state, who) => !state.ended && !state.rest && !state.sides[who].deaf && open(state, who);
export const word = (t, state, who) => {
  const { act, since } = state.sides[who];
  if (act && since < WORD) return t.acts[act];
  return state.bout == 1 && ringed(state, who) && (state.two || !who) ? t.now : '';
};

const begun = new WeakMap();
export const lesson = (t, state) => {
  const was = begun.get(state);
  if (was?.bout != state.bout) begun.set(state, { bout: state.bout, tick: state.tick });
  const { tick } = begun.get(state);
  if (state.ended || state.rest || state.tick - tick > LESSON) return '';
  return `${t.bout} ${state.bout}: ${t.lessons[state.bout > 5 ? 5 + state.bout % 2 : state.bout - 1]}`;
};

/** Where the knot would stand if `who` missed the next wave that runs to them, or null without one. */
export function stake(state, who) {
  const [next] = state.waves.filter(wave => !wave.chick && wave.way == toward(who)).sort((a, b) => (b.at - a.at) * a.way);
  return next && !state.ended ? clamp(state.pos - toward(who) * next.force, -LINE, LINE) / UNIT : null;
}
export const count = (state, who = 0) => `${state.won[who]} : ${state.won[1 - who]} · ${Math.ceil(state.left / TICKS)}s`;
/** What the person at the far edge reads the right way up: the bout's lesson, then the result with the own bouts first. */
export const across = (t, state, told) => (told ? `${verdict(t, state).title}\n${state.won[1]} : ${state.won[0]}` : lesson(t, state));
export const verdict = (t, state) => ({
  title: (state.two ? t.pairEnds : t.ends)[state.ended],
  lines: [[t.bouts, state.won.join(' : ')], [t.rally, state.longest], ...(state.two ? [] : [[t.points, state.score]])],
});
