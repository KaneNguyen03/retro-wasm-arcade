import { between, draw } from '../../rng.js';

export const TICKS = 60, TIME = 90 * TICKS, HANDS = 4200, LINE = 2000, EARLY = 11, LATE = 7, SHARP = 4, DEAF = 10, REACH = 1000, FALL = 700, FALLS = 3, BREAK = 60;
const PACE = 76, TOP = 190, QUICKEN = [18, 26], FORCE = 1300, GROW = 120, MOST = 1800, SLIDE = 130;
const SERVE = 20, GAP = 80, GRACE = 10, CHICK = 48, CHICK_EVERY = [150, 260], WIN = 10;
const MIDDLE = [[-800, 800]], PUDDLES = [[-2700, -1700], [-500, 500], [1700, 2700]];

export const ground = bout => ({
  mud: bout < 2 ? [] : bout < 5 ? MIDDLE : PUDDLES,
  waves: bout == 3 || (bout > 5 && bout % 2 == 0) ? 2 : 1,
  chicks: bout == 4 || (bout > 5 && bout % 2 == 1),
  rain: bout > 4,
});
export const toward = side => (side ? -1 : 1);
const side = way => (way > 0 ? 0 : 1);

export function create(seed, { two = false, bout = 1 } = {}) {
  const state = { rng: seed >>> 0, tick: 0, ended: '', two, left: TIME, bout, won: [0, 0], pos: 0, waves: [], mud: [], wait: SERVE, chick: 0, rest: 0, took: -1, owed: -1, score: 0, slips: 0, rally: 0, longest: 0, sides: [fresh(), fresh()], events: [] };
  lay(state);
  return state;
}
const fresh = () => ({ act: '', since: 0, deaf: 0, slid: 0, early: false });

function lay(state) {
  Object.assign(state, { pos: 0, waves: [], mud: ground(state.bout).mud, wait: SERVE, chick: between(state, ...CHICK_EVERY), rest: 0, took: -1, owed: -1, rally: 0, sides: [fresh(), fresh()] });
}

export const pace = (state, wave, at = wave.at) => {
  const on = at + state.pos;
  return state.mud.some(([from, to]) => on >= from && on <= to) ? wave.pace >> 1 : wave.pace;
};

/** Ticks until the wave is in the hands it runs to; below zero once it has gone past, never above `most`. */
export function due(state, wave, most = EARLY + 1) {
  if (wave.over) return -wave.over;
  let at = wave.at, ticks = 0;
  for (; at * wave.way < HANDS && ticks < most; ticks++) at += wave.way * pace(state, wave, at);
  return ticks;
}
export const ringing = (state, wave) => HANDS - wave.at * wave.way <= REACH && due(state, wave) <= EARLY;
const near = (state, who, chick) => state.waves.filter(wave => wave.chick == chick && side(wave.way) == who && ringing(state, wave));
export const open = (state, who) => near(state, who, false).length > 0;

const does = (state, who, act, deaf = 0) => {
  Object.assign(state.sides[who], { act, since: 0, deaf });
  state.events.push({ act, who });
};

function heave(state, who, waves) {
  const sharp = waves.some(wave => Math.abs(due(state, wave)) <= SHARP);
  for (const wave of waves) {
    Object.assign(wave, { at: wave.way * Math.min(HANDS, wave.at * wave.way), way: -wave.way, over: 0, pace: Math.min(TOP, wave.pace + QUICKEN[+sharp]), force: Math.min(MOST, wave.force + GROW) });
    plan(state, wave);
  }
  const team = state.sides[who], clean = !team.early;
  if (clean) team.slid = 0;
  team.early = false;
  does(state, who, sharp ? 'sharp' : 'heave');
  state.longest = Math.max(state.longest, ++state.rally);
  if (!who && clean) state.score += sharp ? 2 : 1;
}

export const able = (state, who) => {
  const { act, since, deaf } = state.sides[who];
  return !state.ended && !state.rest && !deaf && !((act == 'heave' || act == 'sharp') && since < GRACE);
};

export function tap(state, who) {
  const team = state.sides[who];
  if (state.ended || state.rest) return;
  if (team.deaf && team.since > 3) team.deaf = DEAF;
  if (!able(state, who)) return;
  const waves = near(state, who, false);
  if (waves.length) return heave(state, who, waves);
  const chicks = near(state, who, true);
  state.waves = state.waves.filter(wave => !chicks.includes(wave));
  if (!who) state.slips += 1;
  Object.assign(state.sides[who], { early: true, slid: state.sides[who].slid + 1 });
  does(state, who, 'slip', DEAF);
  if (chicks.length) state.events.push({ act: 'chick', who });
  shift(state, who, SLIDE * state.sides[who].slid);
}

function shift(state, loser, by) {
  state.pos -= toward(loser) * by;
  if (Math.abs(state.pos) < LINE) return;
  state.pos = -toward(loser) * LINE;
  state.took = 1 - loser;
  state.won[state.took] += 1;
  if (!state.took) state.score += WIN;
  state.rest = BREAK;
  state.waves = [];
  state.events.push({ act: 'bout', who: state.took });
}

function splash(state, who) {
  const hands = toward(who) * HANDS + state.pos, front = hands - toward(who) * FALL, own = ground(state.bout).mud.length;
  state.mud = [...state.mud.slice(0, own), ...state.mud.slice(own).slice(1 - FALLS), [Math.min(hands, front), Math.max(hands, front)]];
}

function plan(state, wave) {
  if (state.two || wave.way > 0) return;
  const clumsy = Math.max(8, 44 - 9 * state.won[0]) + (wave.pace - PACE >> 2);
  const wrong = wave.chick ? draw(state, 100) >= 20 : draw(state, 100) < clumsy;
  wave.lead = wrong ? -99 : between(state, -2, 7);
}

function send(state, chick) {
  const wave = { at: 0, way: chick || state.owed < 0 ? (draw(state, 2) ? 1 : -1) : toward(state.owed), pace: chick ? CHICK : PACE, force: chick ? 0 : FORCE, over: 0, lead: -99, chick };
  plan(state, wave);
  state.waves.push(wave);
  if (chick) state.events.push({ act: 'quack', who: side(wave.way) });
  else Object.assign(state, { wait: GAP, owed: -1 });
}

function run(state) {
  for (const wave of [...state.waves]) {
    if (!state.waves.includes(wave)) continue;
    if (wave.at * wave.way >= HANDS) wave.over += 1;
    wave.at += wave.way * pace(state, wave);
    if (wave.over <= LATE) continue;
    state.waves = state.waves.filter(one => one != wave);
    if (wave.chick) continue;
    const who = side(wave.way);
    state.waves = state.waves.filter(one => one.chick || side(one.way) != who || !ringing(state, one));
    state.sides[who].early = false;
    state.rally = 0;
    state.owed = 1 - who;
    state.wait = Math.max(state.wait, SERVE);
    does(state, who, 'yank', DEAF);
    shift(state, who, wave.force);
    splash(state, who);
    if (state.rest) return;
  }
}

/** One tick of the round; what happened in it is in `state.events`. */
export function step(state) {
  state.events = [];
  state.tick += 1;
  for (const one of state.sides) {
    one.since += 1;
    if (one.deaf) one.deaf -= 1;
  }
  if (--state.left <= 0) {
    state.ended = ['near', 'far', 'even'][winner(state)];
    return;
  }
  if (state.rest) {
    if (--state.rest) return;
    state.bout += 1;
    lay(state);
    return;
  }
  const { waves, chicks } = ground(state.bout);
  if (state.wait) state.wait -= 1;
  else if (state.waves.filter(wave => !wave.chick).length < waves) send(state, false);
  if (chicks && !--state.chick) {
    send(state, true);
    state.chick = between(state, ...CHICK_EVERY);
  }
  run(state);
  if (!state.two && able(state, 1) && state.waves.some(wave => wave.way < 0 && ringing(state, wave) && due(state, wave) <= wave.lead)) tap(state, 1);
}

export function winner({ won, pos }) {
  const lead = won[0] - won[1] || Math.trunc(pos / 200);
  return lead > 0 ? 0 : lead < 0 ? 1 : 2;
}
