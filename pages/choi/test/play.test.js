import assert from 'node:assert';
import test from 'node:test';

const made = [];
const node = () => {
  const one = {
    children: [], style: {}, hidden: false, textContent: '', attrs: {},
    appendChild(child) {
      one.children.push(child);
      return child;
    },
    insertBefore: child => one.appendChild(child),
    setAttribute(name, value) {
      one.attrs[name] = value;
    },
    addEventListener() {},
    replaceChildren() {
      one.children = [];
    },
    focus() {},
  };
  made.push(one);
  return one;
};
const byId = id => made.findLast(one => one.id == id);
let heard = {}, frames = [], now = 1000, stored = {}, returned = false;
const listen = (type, fn) => (heard[type] ??= []).push(fn);

Object.defineProperty(globalThis, 'performance', { value: { now: () => now } });
Object.assign(globalThis, {
  window: globalThis,
  document: { documentElement: {}, head: node(), body: node(), hidden: false, createElement: node, querySelector: () => byId('main'), addEventListener: listen },
  location: { search: '', reload() {} },
  localStorage: { getItem: key => stored[key] ?? null, setItem(key, value) { stored[key] = value; } },
  matchMedia: () => ({ matches: false }),
  requestAnimationFrame: fn => frames.push(fn),
  addEventListener: listen,
});
const { play } = await import('../client/play.js');

const TEXT = { en: { title: 'Demo', how: 'Do this', alone: 'One', pair: 'Two' }, vi: { title: 'Thử', how: 'Làm thế này', alone: 'Một', pair: 'Hai' } };
const send = (type, more = {}) => {
  const event = { type, repeat: false, target: { closest: () => null }, preventDefault() {}, ...more };
  for (const fn of heard[type] ?? []) fn(event);
};
const finger = (type, pointerId, x = 0) => send(type, { pointerId, clientX: x, clientY: 2 * x });
const run = (times = 1) => {
  for (let i = 0; i < times; i++) frames.pop()(now += 50);
};
const pass = ms => {
  now += ms;
};

function open(search, give = {}) {
  [heard, frames, stored, returned] = [{}, [], give.stored ?? {}, false];
  location.search = search;
  delete globalThis.choi;
  Object.assign(node(), { id: 'main' });
  const log = [], drawn = [];
  const game = {
    id: 'demo', text: TEXT, css: '',
    stage: () => ({ free() {} }),
    create: (seed, { round, two, query }) => (log.push(`create ${round} ${two} ${query === null ? 'free' : 'seeded'}`), { ticks: 0, ended: '' }),
    tick(state) {
      state.ticks += 1;
      if (give.end && state.ticks >= give.end) state.ended = 'over';
    },
    score: () => ('score' in give ? give.score : 7),
    result: () => ({ title: 'Over', lines: [['Points', 7]] }),
    hud: () => (assert.ok(returned), { count: 'count', hint: 'hint' }),
    draw: (state, at) => drawn.push(at),
    press: (state, at) => log.push(`press ${at.key || at.x}`),
    drop: (state, away) => log.push(`drop ${away}`),
    ...give.game,
  };
  const shell = play(game);
  returned = true;
  return { shell, log, drawn, rows: () => byId('card-rows').children.map(row => row.textContent) };
}

test('a game that follows a finger gets one press at a time and the release of that finger only', () => {
  const log = [];
  const game = { press: (s, at) => log.push(`press ${at.x}`), release: (s, at) => log.push(`release ${at.x},${at.y}`) };
  open('', { game });
  run();
  finger('pointerdown', 1, 5);
  assert.deepStrictEqual(log, [], 'the tap that starts the round is not a press');
  finger('pointerup', 1, 5);
  finger('pointermove', 1, 6);
  finger('pointerdown', 1, 10);
  finger('pointerdown', 2, 20);
  finger('pointermove', 2, 21);
  finger('pointermove', 1, 11);
  finger('pointerup', 2, 22);
  finger('pointerup', 1, 12);
  finger('pointerup', 1, 13);
  assert.deepStrictEqual(log, ['press 10', 'release 12,24']);
  send('pointerdown', { pointerId: 1, clientX: 30, target: { closest: () => ({}) } });
  send('keydown', { code: 'KeyA' });
  send('keydown', { code: 'Space', repeat: true });
  assert.strictEqual(log.length, 2, 'not on a button, not a foreign key, not a repeat');
  send('keydown', { code: 'Space' });
  send('keyup', { code: 'Space' });
  assert.deepStrictEqual(log.slice(2), ['press 0', 'release 0,0']);
});

test('a game with neither move nor release gets the press of every finger', () => {
  const { log } = open('');
  run();
  finger('pointerdown', 1, 5);
  finger('pointerdown', 1, 10);
  finger('pointerdown', 2, 20);
  finger('pointerdown', 3, 30);
  finger('pointerup', 1, 10);
  assert.deepStrictEqual(log.slice(1), ['press 10', 'press 20', 'press 30']);
});

test('a pause tells the game to let go, and nothing is pressed under the panel', () => {
  const log = [];
  open('', { game: { press: () => log.push('press'), release: () => log.push('release'), drop: (s, away) => log.push(`drop ${away}`) } });
  finger('pointerdown', 1);
  finger('pointerup', 1);
  finger('pointerdown', 1);
  send('keydown', { code: 'Escape' });
  assert.ok(!byId('panel').hidden);
  finger('pointerup', 1);
  finger('pointerdown', 2);
  assert.deepStrictEqual(log, ['press', 'drop false']);
  send('keydown', { code: 'Escape' });
  finger('pointerdown', 2);
  finger('pointercancel', 2);
  assert.deepStrictEqual(log.slice(2), ['press', 'drop false']);
});

test('a lost focus forgives only while a round runs: not before the start and not after the end', () => {
  const { log } = open('', { end: 30 });
  send('blur');
  assert.ok(byId('panel').hidden);
  byId('pause').onclick();
  byId('go').onclick();
  assert.deepStrictEqual(log, ['create 1 false free']);
  finger('pointerdown', 1);
  run();
  send('blur');
  assert.deepStrictEqual(log.slice(1), ['drop true']);
  assert.ok(!byId('panel').hidden);
  byId('go').onclick();
  run(40);
  assert.ok(!byId('card').hidden);
  send('blur');
  send('visibilitychange');
  assert.strictEqual(log.length, 2);
});

test('the card gets the best score as its last row, a new best is kept, and "play again" opens the next round', () => {
  const { log, rows } = open('', { end: 3 });
  finger('pointerdown', 1);
  run(20);
  assert.ok(!byId('card').hidden && !byId('card-best').hidden);
  assert.deepStrictEqual(rows(), ['Points', '7', 'Kỷ lục', '7']);
  assert.match(stored['retro-wasm-arcade:choi.demo'], /"best":7/);
  byId('again').onclick();
  assert.deepStrictEqual(log, ['create 1 false free', 'create 2 false free']);
  assert.ok(byId('card').hidden);
});

test('a seeded round opens the asked round and keeps no best score; a round without a score shows none', () => {
  const seeded = open('?seed=7&round=3&lang=en', { end: 3 });
  finger('pointerdown', 1);
  run(20);
  assert.deepStrictEqual(seeded.log, ['create 3 false seeded']);
  assert.deepStrictEqual(seeded.rows(), ['Points', '7', 'Best', '0']);
  assert.deepStrictEqual(stored, {});
  assert.strictEqual(globalThis.choi.state.ticks, 3);
  const bare = open('', { end: 3, score: null });
  finger('pointerdown', 1);
  run(20);
  assert.deepStrictEqual(bare.rows(), ['Points', '7']);
  assert.ok(byId('card-best').hidden);
  assert.deepStrictEqual(stored, {});
});

test('with a choice before the round only its buttons start; two people get no best score and the same choice again', () => {
  const { log, rows } = open('', { end: 3, game: { pair: true }, stored: { 'retro-wasm-arcade:choi.demo': '{"v":1,"best":3}' } });
  const [one, two] = byId('pick').children;
  assert.deepStrictEqual([one.textContent, two.textContent], ['Một', 'Hai']);
  finger('pointerdown', 1);
  send('keydown', { code: 'Space' });
  run(5);
  assert.strictEqual(byId('card').hidden, true);
  two.onclick();
  one.onclick();
  run(20);
  assert.ok(byId('pick').hidden && !byId('card').hidden && byId('card-best').hidden);
  assert.deepStrictEqual(rows(), ['Points', '7']);
  assert.match(stored['retro-wasm-arcade:choi.demo'], /"best":3/);
  byId('again').onclick();
  assert.deepStrictEqual(log, ['create 1 false free', 'create 1 true free', 'create 2 true free']);
  const alone = open('', { end: 3, game: { pair: true } });
  byId('pick').children[0].onclick();
  run(20);
  assert.deepStrictEqual(alone.rows(), ['Points', '7', 'Kỷ lục', '7']);
});

test('a game that gives move also gets the touch that starts the round, with its moves and its release', () => {
  const log = [];
  open('', { game: { press: (s, at) => log.push(`press ${at.x}`), move: (s, at) => log.push(`move ${at.x}`), release: (s, at) => log.push(`release ${at.x}`) } });
  finger('pointerdown', 1, 5);
  finger('pointerdown', 2, 50);
  finger('pointermove', 2, 51);
  finger('pointermove', 1, 6);
  finger('pointerup', 2, 52);
  finger('pointerup', 1, 7);
  finger('pointermove', 1, 8);
  assert.deepStrictEqual(log, ['press 5', 'move 6', 'release 7']);
  const pair = [];
  open('', { game: { pair: true, press: () => pair.push('press'), move() {} } });
  finger('pointerdown', 1, 5);
  byId('pick').children[0].onclick();
  assert.deepStrictEqual(pair, []);
});

test('before the start the line on how to play stands under the start line, or under the two buttons; after it nothing is left there', () => {
  const { shell } = open('');
  run();
  const texts = () => shell.lines.children.map(line => line.textContent);
  assert.deepStrictEqual(texts(), ['', 'Chạm để bắt đầu', 'Làm thế này']);
  finger('pointerdown', 1);
  run();
  assert.deepStrictEqual(texts(), ['', 'hint', '']);
  const pair = open('?lang=en', { game: { pair: true } });
  run();
  assert.deepStrictEqual(pair.shell.lines.children.map(line => line.id || line.textContent), ['', '', 'pick', 'Do this']);
  byId('pick').children[1].onclick();
  assert.strictEqual(pair.shell.lines.children[3].textContent, '');
  assert.strictEqual(typeof pair.shell.lines.appendChild, 'function');
});

test('every key of the game has its own press and release, several at once; held covers the finger and the keys', () => {
  const log = [];
  const { shell } = open('', { game: { keys: ['Space', 'ArrowLeft'], press: (s, at) => log.push(`press ${at.key || 'finger'}`), release: (s, at) => log.push(`release ${at.key || 'finger'}`) } });
  send('keydown', { code: 'ArrowLeft' });
  assert.ok(shell.started && !shell.held, 'a key of the game starts the round');
  send('keyup', { code: 'ArrowLeft' });
  send('keydown', { code: 'ArrowLeft' });
  send('keydown', { code: 'Space' });
  send('keydown', { code: 'ArrowLeft' });
  finger('pointerdown', 1);
  finger('pointerdown', 2);
  send('keyup', { code: 'ArrowLeft' });
  assert.ok(shell.held);
  send('keyup', { code: 'Space' });
  assert.ok(shell.held);
  finger('pointerup', 1);
  assert.ok(!shell.held);
  assert.deepStrictEqual(log, ['press ArrowLeft', 'press Space', 'press finger', 'release ArrowLeft', 'release Space', 'release finger']);
  send('keydown', { code: 'Space' });
  finger('pointerdown', 1);
  shell.letGo();
  assert.ok(!shell.held);
  send('keyup', { code: 'Space' });
  finger('pointerup', 1);
  send('keydown', { code: 'ArrowLeft' });
  send('keydown', { code: 'Escape' });
  assert.ok(!shell.held, 'a pause forgets them all');
  assert.strictEqual(log.length, 9);
});

test('after the end only Space or a tap plays again, not another key of the game, and a tap only after the guard', () => {
  const { log } = open('', { end: 3, game: { keys: ['Space', 'ArrowLeft'], renew: () => log.push('renew') } });
  const shown = () => {
    for (let i = 0; i < 40 && byId('card').hidden; i++) run();
    return !byId('card').hidden;
  };
  finger('pointerdown', 1);
  assert.ok(shown());
  pass(200);
  finger('pointerdown', 1);
  finger('pointerup', 1);
  assert.ok(!byId('card').hidden, 'a tap inside the guard leaves the card');
  pass(450);
  send('keydown', { code: 'ArrowLeft' });
  assert.ok(!byId('card').hidden);
  finger('pointerdown', 1);
  finger('pointerup', 1);
  assert.ok(byId('card').hidden, 'a tap after the guard plays again');
  assert.ok(shown());
  pass(450);
  send('keydown', { code: 'Space' });
  assert.ok(byId('card').hidden);
  assert.deepStrictEqual(log, ['create 1 false free', 'renew', 'create 2 false free', 'renew', 'create 3 false free']);
});

test('the picture is drawn before the start; ms is 0 while paused, and running stays true after the end until a pause', () => {
  const { drawn } = open('', { end: 3 });
  run();
  assert.deepStrictEqual([drawn.at(-1).running, drawn.at(-1).ms], [false, 50]);
  finger('pointerdown', 1);
  run(20);
  assert.ok(!byId('card').hidden);
  assert.deepStrictEqual([drawn.at(-1).running, drawn.at(-1).ms], [true, 50]);
  byId('pause').onclick();
  run();
  assert.deepStrictEqual([drawn.at(-1).running, drawn.at(-1).ms], [false, 0]);
});

test('the touch or key that starts the round is held until it is let go, without a press, in a game that reads held', () => {
  const { shell, log } = open('', { end: 30 });
  finger('pointerdown', 1);
  assert.ok(shell.started && shell.held);
  finger('pointerup', 1);
  assert.ok(!shell.held);
  assert.deepStrictEqual(log, ['create 1 false free']);
  const keyed = open('', { end: 3 });
  send('keydown', { code: 'Space' });
  assert.ok(keyed.shell.held);
  run(20);
  assert.ok(!keyed.shell.held, 'the end of the round forgets it');
  assert.deepStrictEqual(keyed.log, ['create 1 false free']);
});

test('in a game with release and no move the starting tap takes no finger: a second finger presses while the first is still down', () => {
  const log = [];
  const { shell } = open('', { game: { press: (s, at) => log.push(`press ${at.x}`), release: (s, at) => log.push(`release ${at.x}`) } });
  finger('pointerdown', 1, 5);
  assert.ok(shell.started && !shell.held);
  finger('pointerdown', 2, 20);
  finger('pointerup', 1, 5);
  assert.ok(shell.held);
  finger('pointerup', 2, 21);
  assert.deepStrictEqual(log, ['press 20', 'release 21']);
});

test('a player still tapping fast does not skip the results card: each refused tap starts the guard again', () => {
  const { log } = open('', { end: 3 });
  finger('pointerdown', 1);
  for (let i = 0; i < 40 && byId('card').hidden; i++) run();
  assert.ok(!byId('card').hidden);
  for (let i = 0; i < 4; i++) {
    pass(250);
    finger('pointerdown', 1);
    finger('pointerup', 1);
  }
  assert.ok(!byId('card').hidden, 'taps 250 ms apart never get through');
  pass(450);
  finger('pointerdown', 1);
  assert.ok(byId('card').hidden);
  assert.strictEqual(log.length, 2);
});

test('a first frame timed before the page began gives the game no negative time', () => {
  const { drawn } = open('');
  frames.pop()(now - 1000);
  assert.deepStrictEqual([drawn[0].ms, drawn[0].whole, drawn[0].time], [0, 0, 0]);
  frames.pop()(now - 950);
  assert.deepStrictEqual([drawn[1].ms, drawn[1].time], [50, .05]);
});
