import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { GAMES } from '../client/games.js';

const STUBS = {
  'stub:play': `
    export const el = (tag, parent, text = '', id = '') => Object.assign(parent.appendChild(document.createElement(tag)), { textContent: text, id });
    export const write = (node, text) => { node.textContent = text; };
    export const play = game => globalThis.opened(game);`,
  'stub:stage': 'export const stage = () => null;',
};
let wanted = '', copies = 0;
registerHooks({
  resolve(name, context, next) {
    if (name == './the-game.js') return { url: new URL(`../client/games/${wanted}/main.js?${++copies}`, import.meta.url).href, shortCircuit: true };
    const stub = /\/games\/\w+\/main\.js/.test(context.parentURL) && { '../../play.js': 'stub:play', './stage.js': 'stub:stage' }[name];
    if (stub) return { url: stub, shortCircuit: true };
    const found = next(name, context), copy = /\/client\/games\/.*(\?\d+)$/.exec(context.parentURL)?.[1];
    return copy && found.url.includes('/client/games/') ? { ...found, url: found.url + copy } : found;
  },
  load: (url, context, next) => (STUBS[url] ? { format: 'module', source: STUBS[url], shortCircuit: true } : next(url, context)),
});

let buttons = [];
const node = tag => {
  const one = {
    style: {}, dataset: {}, attrs: {}, children: [], parentNode: null, parentElement: null,
    appendChild(child) {
      one.children.push(child);
      return Object.assign(child, { parentNode: one, parentElement: one });
    },
    insertBefore: child => one.appendChild(child),
    prepend() {}, before() {}, focus() {}, addEventListener() {},
    contains: () => false,
    setAttribute: (name, value) => { one.attrs[name] = value; },
    getAttribute: name => one.attrs[name] ?? null,
    getBoundingClientRect: () => ({ left: 0, top: 60, right: 390, bottom: 120, width: 390, height: 60 }),
  };
  if (tag == 'button') buttons.push(one);
  return one;
};
Object.assign(globalThis, {
  innerWidth: 390, innerHeight: 844,
  matchMedia: () => ({ matches: false }),
  requestAnimationFrame() {},
});

const TRAYS = ['noodle', 'bowl', 'beef', 'bin'];
const VIEW = {
  point: (x, y) => ({ x: 7 * x, y: 5 * y }),
  column: x => Math.min(4, Math.floor(x / 78)),
  at: ({ x }) => TRAYS[Math.floor(x / 98)],
  onPage: ([x, , z]) => [195 + 20 * x, 400 + 20 * z],
  hands: who => [195, who ? 200 : 600],
};
const view = new Proxy(VIEW, { get: (known, name) => known[name] ?? (() => true) });

async function phone(id) {
  const body = node('body'), main = body.appendChild(node('main')), top = main.appendChild(node('div'));
  buttons = [];
  globalThis.document = { documentElement: {}, head: node('head'), body, activeElement: null, createElement: node, querySelector: what => (what == 'main' ? main : main.appendChild(node('div'))) };
  let game = null;
  const shell = {
    top, view, lines: top.appendChild(node('div')), calm: false, started: true, told: false, two: false, round: 1, held: false, noted: false,
    note() {},
    meter: () => {
      const row = node('div');
      return { name: row.appendChild(node('span')), fill: row.appendChild(node('i')) };
    },
    letGo() { shell.held = false; },
  };
  globalThis.opened = given => {
    game = given;
    return Object.assign(shell, { t: given.text.vi });
  };
  wanted = id;
  await import('./the-game.js');
  return { game, shell, buttons };
}

const BEAT = 14, HELD = 10, TURN = 20 * BEAT;
function presses({ game, shell, buttons }, state, tick) {
  const turn = Math.floor(tick / BEAT), part = tick % BEAT, keys = game.keys ?? ['Space'], keyed = Math.floor(tick / TURN) % 2 == 1;
  const at = keyed ? { x: 0, y: 0, key: keys[turn % keys.length] } : { x: 20 + turn * 67 % 350, y: 160 + turn * 131 % 560 + part, key: '' };
  if (part == 0) {
    shell.held = true;
    game.press?.(state, at);
    if (buttons.length) buttons[turn % buttons.length].onclick({ detail: 1 });
  }
  if (part == 3 && !keyed) game.move?.(state, { ...at, x: at.x + 25 });
  if (part == HELD) {
    shell.held = false;
    game.release?.(state, at);
  }
}

function chase({ game, shell }, state) {
  const { shuttle } = state, me = state.people[0], mine = shuttle.mode == 'fly' && shuttle.side == 0;
  if (mine && !shell.held) {
    game.press(state, { x: 0, y: 0, key: '' });
    game.move(state, { x: (shuttle.to[0] - me.x) * innerWidth / 1000, y: (shuttle.to[1] - me.z) * innerWidth / 1000, key: '' });
    shell.held = true;
  } else if (shell.held && (!mine || (2 * shuttle.age > shuttle.span && shuttle.y <= 110))) {
    game.release(state, { key: '' });
    shell.held = false;
  }
}

const SHOW = { running: true, part: 0, ms: 1000 / 60, time: 1, whole: 1000 / 60 };
const print = state => createHash('sha1').update(JSON.stringify(state)).digest('base64');
const bare = state => createHash('sha1').update(JSON.stringify(state, (key, value) => (['seed', 'rng'].includes(key) ? undefined : value))).digest('base64');

function round(one, seed, number, { most = 2000, mark = print, player = presses } = {}) {
  const { game, shell } = one, marks = [];
  Object.assign(shell, { round: number, held: false });
  const state = game.create(seed, { round: number, two: false, query: null });
  for (let tick = 0; tick < most && !state.ended; tick++) {
    player(one, state, tick);
    game.tick(state);
    game.hud(state);
    game.draw(state, SHOW);
    if (mark) marks.push(mark(state));
  }
  return { state, marks };
}

const SEED = 4011223344;
const EARLIER = { cau_bay: { player: chase, won: 'near' } };
const ENDED_WELL = {
  keo_co: { ended: 'near', won: [3, 0], score: 50 },
  rai_thoc: { ended: 'dusk', winner: 0, barn: [30, 5], score: 30 },
  bat_muoi: { ended: 'dawn', caught: 20, score: 60 },
  tron_ngu_trua: { ended: 'time', noon: 4, score: 300 },
  hung_mua_dot: { ended: 'dawn', score: 60 },
  quan_mi: { ended: 'closed', guest: 12, score: 200 },
  thu_len_dieu: { ended: 'dusk', score: 200 },
};
const LONGEST = 60 * 60 * 10;
const same = (one, two, what) => {
  const at = one.findIndex((mark, tick) => mark !== two[tick]);
  assert.ok(at < 0 && one.length == two.length, `${what}: the rounds part at tick ${at + 1} of ${one.length} and ${two.length}`);
};

for (const { id } of GAMES) {
  test(`${id}: two phones with the same seed, round and presses play the same round, also after another round`, async () => {
    const first = round(await phone(id), SEED, 2), second = round(await phone(id), SEED, 2);
    assert.ok(first.marks.length > 100, `${id}: the round of the test ended after ${first.marks.length} ticks`);
    if (id == 'cau_bay') assert.ok(first.state.kicks > first.state.good[0] && first.state.good[0] > 0, 'both sides kicked');
    same(first.marks, second.marks, id);

    const used = await phone(id);
    const { player, won } = EARLIER[id] ?? {};
    let before = null;
    for (let seed = 1; seed <= 20 && !(before?.ended && before.ended == (won ?? before.ended)); seed++) {
      if (before) used.game.renew?.(before);
      before = round(used, seed, 1, { most: LONGEST, mark: null, player }).state;
    }
    assert.ok(before.ended && before.ended == (won ?? before.ended), `${id}: the earlier round ended ${before.ended || 'never'}`);
    Object.assign(before, ENDED_WELL[id]);
    used.game.renew?.(before);
    same(first.marks, round(used, SEED, 2).marks, `${id} after a round that ended ${before.ended}`);
  });

  test(`${id}: another seed is another round, and rounds 1, 2 and 999 start`, async () => {
    const [one, two] = [round(await phone(id), SEED, 2, { mark: bare }), round(await phone(id), SEED + 1, 2, { mark: bare })];
    assert.ok(one.marks.some((mark, tick) => mark !== two.marks[tick]), `${id}: the seed changes nothing`);
    for (const number of [1, 2, 999]) assert.ok(round(await phone(id), SEED, number, { most: 60 }).marks.length > 0, `${id} round ${number}`);
  });
}

test('cau_bay: the opponent of a late round is stronger than that of round 1, and two late rounds have the same', async () => {
  const wait = async number => {
    const { game } = await phone('cau_bay'), state = game.create(SEED, { round: number, two: false, query: null }), [, far] = state.people;
    Object.assign(far, { x: 0, z: -340 });
    Object.assign(state.shuttle, { mode: 'fly', side: 1, kind: 'kick', x: 0, y: 90, z: 340, from: [0, 90, 340], to: [0, -540], top: 285, age: 0, span: 90 });
    while (far.z == -340) game.tick(state);
    return state.shuttle.age;
  };
  const [first, late, later] = [await wait(1), await wait(8), await wait(999)];
  assert.ok(late < first && later == late, `${first} ticks before the first step in round 1, ${late} in round 8, ${later} in round 999`);
});
