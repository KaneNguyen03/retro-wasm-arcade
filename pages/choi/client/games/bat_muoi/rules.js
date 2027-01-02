import { between, draw } from '../../rng.js';

export const TICKS = 60;
export const NIGHT = 75 * TICKS;
export const SLEEP = 9000;
export const BITE = 3000;
export const WIDTH = 3000;
export const HEIGHT = 3900;
export const FACE = { x: 700, y: 330 };
export const BEAM = 430;
export const LEASH = 620;
export const REACH = 310;
export const SHY = 210;
export const WARY = 24;
export const DAZZLE = 340;
export const RUN = 45;
export const CHAIN = 110;
export const MOST = 5;
export const NOTICE = 9;
export const LAND = 80;
export const GRACE = 15;
export const KEEN = 480;
export const WORN = 120;
export const NEWS = { moth: 2, tiger: 3, fan: 4 };
export const WIND = { from: 1300, to: 2300, every: 540, blows: 200 };
export const KINDS = {
  mosquito: { speed: 20, worth: 1, chew: 36 },
  tiger: { speed: 28, worth: 3, chew: 36 },
  moth: { speed: 13, worth: 0, chew: 210 },
};
export const SPOTS = [[500, 3450], [1600, 3500], [2550, 3250], [420, 2050], [1650, 2350], [2150, 1900], [1750, 1350], [2500, 1150]].map(([x, y]) => ({ x, y }));

const GLARE = 20, BORED = 120, GUST = 9, CREW = [0, 12 * TICKS, 32 * TICKS, 54 * TICKS];
const RING = [[130, 0], [92, 92], [0, 130], [-92, 92], [-130, 0], [-92, -92], [0, -130], [92, -92]];

const apart = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
export const near = (a, b, reach) => apart(a, b) <= reach;
export const blowing = state => state.round >= NEWS.fan && state.tick % WIND.every >= WIND.every - WIND.blows;
export const home = state => SPOTS[state.gecko.at];

const aimless = (state, bug) => Object.assign(bug, { tx: between(state, 150, WIDTH - 150), ty: between(state, 1000, HEIGHT - 150) });
const patience = state => between(state, 380, 560) - 30 * Math.min(state.round - 1, 6);

export function create(seed, round = 1) {
  const state = {
    rng: seed >>> 0, round, tick: 0, score: 0, caught: 0, sleep: SLEEP, event: '', ended: '',
    beam: { on: false, x: WIDTH / 2, y: HEIGHT / 2 }, bugs: [], made: 0, due: 30, mothDue: 8 * TICKS,
    gecko: { at: 0, from: 0, run: 0, chew: 0, whole: 0, wary: 0, streak: 0, hot: 0, x: 0, y: 0 },
  };
  state.gecko.at = state.gecko.from = between(state, 3, SPOTS.length - 1);
  return state;
}

function shine(state, { on, x, y }) {
  const inside = (v, most) => Math.min(most, Math.max(0, Math.round(v)));
  state.beam = { on: !!on, x: inside(x, WIDTH), y: inside(y, HEIGHT) };
  if (on && near(state.beam, FACE, DAZZLE)) state.sleep = Math.max(0, state.sleep - GLARE);
}

function enter(state, kind) {
  const bug = { id: state.made, kind, x: draw(state, 2) * WIDTH, y: between(state, 1700, 3700), tx: 0, ty: 0, mood: 'roam', thirst: patience(state), seen: 0, keen: KEEN, tired: 0, drawn: 0, lost: 0, bored: 0, left: 0 };
  state.made += 1;
  state.bugs.push(aimless(state, bug));
}

function arrive(state) {
  const moths = state.bugs.filter(bug => bug.kind == 'moth').length;
  if (state.bugs.length - moths < CREW.filter(at => state.tick >= at).length && --state.due <= 0) {
    enter(state, state.round >= NEWS.tiger && state.made % 3 == 1 ? 'tiger' : 'mosquito');
    state.due = between(state, 50, 110);
  }
  if (state.round >= NEWS.moth && !moths && --state.mothDue <= 0) {
    enter(state, 'moth');
    state.mothDue = 10 * TICKS;
  }
}

function go(bug, { x, y }, speed) {
  const far = apart(bug, { x, y });
  if (far <= speed) {
    Object.assign(bug, { x, y });
    return true;
  }
  bug.x += Math.round((x - bug.x) * speed / far);
  bug.y += Math.round((y - bug.y) * speed / far);
  return false;
}

function fly(state, bug) {
  const { beam, tick } = state, { speed } = KINDS[bug.kind], slow = Math.round(speed * .6), dart = Math.round(speed * .8);
  if (bug.bored) bug.bored -= 1;
  else if (beam.on && near(beam, bug, bug.mood == 'follow' ? LEASH : BEAM)) {
    if (bug.mood == 'follow') bug.seen = 0;
    else if (++bug.seen >= NOTICE) {
      if (bug.mood != 'roam' && ++bug.drawn > 1) {
        bug.keen -= Math.min(WORN, tick - bug.lost);
        state.event ||= 'worn';
      }
      Object.assign(bug, { mood: 'follow', seen: 0 });
    }
  } else if (bug.mood != 'follow') bug.seen = 0;
  else if (++bug.seen > GRACE) Object.assign(aimless(state, bug), { mood: 'roam', seen: 0, lost: tick });

  if (bug.mood == 'follow') {
    const [x, y] = RING[((tick >> 3) + 3 * bug.id) % RING.length];
    go(bug, { x: beam.x + x, y: beam.y + y }, speed);
    if (--bug.keen <= 0) {
      bug.tired += 1;
      Object.assign(aimless(state, bug), { mood: 'roam', lost: tick, bored: BORED, keen: KEEN >> bug.tired });
    }
  } else if (bug.mood == 'roam') {
    if (go(bug, { x: bug.tx, y: bug.ty }, slow)) aimless(state, bug);
    if (bug.kind != 'moth' && --bug.thirst <= 0) bug.mood = 'dive';
  } else if (bug.mood == 'dive') {
    if (go(bug, FACE, dart)) Object.assign(bug, { mood: 'land', left: bug.left || LAND });
  } else if (--bug.left <= 0) {
    bug.mood = 'full';
    state.sleep = Math.max(0, state.sleep - BITE);
    state.event = 'bite';
  }
  if (blowing(state) && bug.mood != 'land' && bug.y >= WIND.from && bug.y <= WIND.to) bug.x = Math.max(0, bug.x - GUST);
}

function scurry(state) {
  const { gecko } = state, next = (gecko.at + 1 + draw(state, SPOTS.length - 1)) % SPOTS.length;
  Object.assign(gecko, { from: gecko.at, at: next, run: RUN, wary: 0, streak: 0, hot: 0 });
}

function eat(state, bug) {
  const { gecko } = state, { chew, worth } = KINDS[bug.kind];
  state.bugs.splice(state.bugs.indexOf(bug), 1);
  Object.assign(gecko, { chew, whole: chew, x: bug.x, y: bug.y, hot: CHAIN + chew });
  if (!worth) return void (state.event = 'moth');
  gecko.streak = Math.min(MOST, gecko.streak + 1);
  state.caught += 1;
  state.score += worth * gecko.streak;
  state.event = gecko.streak > 1 ? 'chain' : 'catch';
}

function hunt(state) {
  const { gecko, beam, bugs } = state, place = home(state);
  if (gecko.run) return void (gecko.run -= 1);
  if (gecko.chew) gecko.chew -= 1;
  else {
    const [prey] = bugs.filter(bug => bug.mood == 'follow' && near(bug, place, REACH)).sort((a, b) => apart(a, place) - apart(b, place) || a.id - b.id);
    if (prey) return eat(state, prey);
    gecko.wary = beam.on && near(beam, place, SHY) ? gecko.wary + 1 : Math.max(0, gecko.wary - 1);
    if (gecko.wary >= WARY) {
      scurry(state);
      state.event = 'shy';
      return;
    }
  }
  if (gecko.hot && --gecko.hot == 0) scurry(state);
}

export function step(state, beam) {
  state.event = '';
  if (state.ended) return state;
  shine(state, beam);
  arrive(state);
  for (const bug of state.bugs) fly(state, bug);
  state.bugs = state.bugs.filter(bug => bug.mood != 'full');
  hunt(state);
  state.tick += 1;
  if (!state.sleep) state.ended = 'awake';
  else if (state.tick >= NIGHT) {
    state.ended = 'dawn';
    state.score += (state.sleep - state.sleep % 1000) / 1000;
  }
  return state;
}
