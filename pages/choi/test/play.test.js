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
    focus() {
      focused = one;
    },
    select() {
      selected = one;
    },
    getBoundingClientRect: () => ({ left: 300, top: 0, right: 346, bottom: 46 }),
  };
  made.push(one);
  return one;
};
const byId = id => made.findLast(one => one.id == id);
let focused = null, selected = null, coarse = false;
let heard = {}, frames = [], now = 1000, stored = {}, returned = false;
const listen = (type, fn) => (heard[type] ??= []).push(fn);

Object.defineProperty(globalThis, 'performance', { value: { now: () => now } });
Object.assign(globalThis, {
  window: globalThis,
  document: { documentElement: {}, head: node(), body: node(), hidden: false, createElement: node, querySelector: () => byId('main'), addEventListener: listen },
  location: { origin: 'https://localhost', pathname: '/choi/demo/', search: '', reload() {} },
  localStorage: { getItem: key => stored[key] ?? null, setItem(key, value) { stored[key] = value; } },
  matchMedia: what => ({ matches: coarse && what.includes('coarse') }),
  requestAnimationFrame: fn => frames.push(fn),
  addEventListener: listen,
});
Object.defineProperty(globalThis, 'navigator', { value: {}, writable: true });
const { play } = await import('../client/play.js');
const { dayOf, roundOfDay } = await import('../client/daily.js');
const { WORDS } = await import('../client/words.js');

const TEXT = { en: { title: 'Demo', how: 'Do this', alone: 'One', pair: 'Two' }, vi: { title: 'Thử', how: 'Làm thế này', alone: 'Một', pair: 'Hai' } };
const send = (type, more = {}) => {
  const event = { type, timeStamp: now, repeat: false, target: { closest: () => null }, preventDefault() {}, ...more };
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

const onPause = { closest: what => (/button|#pause/.test(what) ? {} : null) };
const thumb = (type, pointerId, clientX = 320, clientY = 20) => send(type, { pointerId, pointerType: 'touch', clientX, clientY, target: onPause });
const mouse = type => send(type, { pointerId: 9, pointerType: 'mouse', clientX: 320, clientY: 20, target: onPause });
const click = (detail, pointerType) => byId('pause').onclick({ detail, pointerType, timeStamp: now });
const match = (give = {}) => {
  const opened = open('', { ...give, game: { pair: true, ...give.game } });
  byId('pick').children[1].onclick();
  run();
  opened.log.length = 0;
  const [link] = byId('top').children;
  return { ...opened, hidden: () => link.style.visibility == 'hidden', said: () => opened.shell.lines.children[0].textContent, panel: () => !byId('panel').hidden };
};

test('the link back is gone only while a round of two people runs', () => {
  const { hidden } = match({ end: 30 });
  assert.ok(hidden());
  send('keydown', { code: 'Escape' });
  run();
  assert.ok(!hidden(), 'under the pause panel it is as before');
  byId('go').onclick();
  run();
  assert.ok(hidden());
  for (let i = 0; i < 60 && byId('card').hidden; i++) {
    run();
    assert.strictEqual(hidden(), byId('card').hidden, 'it comes back with the results card');
  }
  assert.ok(!hidden());
  byId('again').onclick();
  run();
  assert.ok(hidden());
  open('', { game: { pair: true } });
  const [link] = byId('top').children;
  run();
  assert.ok(!link.style.visibility, 'before the choice');
  byId('pick').children[0].onclick();
  run();
  assert.ok(!link.style.visibility, 'one person');
});

test('two people: a short tap on the pause button is one press of the game and a line at the top, no pause', () => {
  const { log, said, panel } = match();
  thumb('pointerdown', 1);
  assert.deepStrictEqual(log, ['press 320'], 'on the way down');
  assert.strictEqual(byId('pause').className, 'held');
  run(7);
  thumb('pointerup', 1);
  click(1, 'touch');
  pass(300);
  click(1);
  run();
  assert.ok(!panel());
  assert.deepStrictEqual(log, ['press 320']);
  assert.strictEqual(byId('pause').className, '');
  assert.strictEqual(said(), 'Giữ nút để tạm dừng');
  run(30);
  assert.strictEqual(said(), '');
  assert.ok(!panel());
});

test('two people: 400 ms on the pause button open the panel, its first touch has counted, and the game lets go once', () => {
  const { log, said, panel } = match();
  thumb('pointerdown', 1);
  run(7);
  assert.ok(!panel());
  run();
  assert.ok(panel());
  assert.strictEqual(byId('pause').className, '');
  thumb('pointerup', 1);
  click(1);
  assert.deepStrictEqual(log, ['press 320', 'drop false']);
  assert.strictEqual(said(), '');
  byId('go').onclick();
  run(20);
  assert.ok(!panel());
});

test('two people: the hold is counted in frames of at most 100 ms, so a tap in a picture that stutters is still a tap', () => {
  const { said, panel } = match();
  const slow = ms => {
    pass(ms - 50);
    run();
  };
  thumb('pointerdown', 1);
  slow(1700);
  pass(900);
  thumb('pointerup', 1);
  click(1, 'touch');
  assert.ok(!panel());
  assert.strictEqual(said(), 'Giữ nút để tạm dừng');
  thumb('pointerdown', 1);
  for (let i = 0; i < 3; i++) slow(100);
  assert.ok(!panel());
  slow(100);
  assert.ok(panel());
});

test('two people: a finger that slides off the pause button, a cancelled touch and another finger open nothing', () => {
  const { log, said, panel } = match();
  thumb('pointerdown', 1);
  thumb('pointermove', 1, 330);
  assert.strictEqual(byId('pause').className, 'held', 'a finger that rolls stays on it');
  thumb('pointermove', 1, 320, 52);
  assert.strictEqual(byId('pause').className, 'held', 'so does one a few pixels below it');
  thumb('pointermove', 1, 320, 120);
  assert.strictEqual(byId('pause').className, '');
  thumb('pointermove', 1, 320);
  run(20);
  thumb('pointerup', 1);
  assert.ok(!panel());
  thumb('pointerdown', 2);
  thumb('pointermove', 2, 200);
  assert.strictEqual(byId('pause').className, '', 'sideways as well');
  thumb('pointercancel', 2);
  thumb('pointerdown', 2);
  run(3);
  thumb('pointercancel', 2);
  run(20);
  assert.ok(!panel());
  assert.strictEqual(said(), '');
  assert.deepStrictEqual(log, ['press 320', 'press 320', 'drop false', 'press 320', 'drop false']);
  thumb('pointerdown', 3);
  run(4);
  thumb('pointerdown', 4);
  finger('pointerdown', 5, 9);
  finger('pointermove', 5, 8);
  finger('pointerup', 5, 9);
  thumb('pointerup', 4);
  assert.strictEqual(said(), '');
  run(4);
  assert.ok(panel(), 'the first finger still holds it');
  assert.deepStrictEqual(log.slice(5), ['press 320', 'press 320', 'press 9', 'drop false']);
});

test('two people: without the finger the pause is at once', () => {
  const ways = {
    'Enter or Space': () => click(0, ''),
    'a click with detail 0 from an older browser, right after a touch': () => {
      thumb('pointerdown', 1);
      thumb('pointerup', 1);
      click(0);
    },
    'a click alone': () => click(1),
    'a click alone that names no pointer': () => click(1, ''),
    'a click alone after a touch elsewhere': () => {
      send('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 9, clientY: 300 });
      send('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 9, clientY: 300 });
      click(1);
    },
    'a click alone some time after a touch on the button': () => {
      thumb('pointerdown', 1);
      thumb('pointerup', 1);
      pass(600);
      click(1);
    },
    Escape: () => send('keydown', { code: 'Escape' }),
    P: () => send('keydown', { code: 'KeyP' }),
    'a lost focus': () => send('blur'),
    'a hidden tab': () => send('visibilitychange'),
  };
  for (const [name, way] of Object.entries(ways)) {
    const { panel } = match();
    way();
    assert.ok(panel(), name);
  }
});

test('two people: a mouse, and a screen reader that presses like one, pause with one click that is no press', () => {
  for (const named of ['mouse', undefined]) {
    const { log, said, panel } = match();
    mouse('pointerdown');
    assert.ok(byId('pause').className != 'held');
    mouse('pointerup');
    click(1, named);
    assert.ok(panel());
    assert.strictEqual(said(), '');
    assert.deepStrictEqual(log, ['drop false']);
  }
});

test('two people: a screen reader that sends a touch first and then a click of a mouse pauses', () => {
  const { panel } = match();
  thumb('pointerdown', 1);
  thumb('pointerup', 1);
  assert.ok(!panel());
  click(1, 'mouse');
  assert.ok(panel());
});

test('a hold on the pause button ends with the round', () => {
  const { said, panel } = match({ end: 12 });
  thumb('pointerdown', 1);
  run(6);
  assert.strictEqual(byId('pause').className, '');
  thumb('pointerup', 1);
  run(30);
  assert.ok(!byId('card').hidden && !panel());
  assert.strictEqual(said(), '');
  click(1);
  assert.ok(panel(), 'with the results card one tap pauses');
});

test('one person pauses with one tap, in a game for two as well, and that tap is no press', () => {
  for (const pair of [false, true]) {
    const { log, shell } = open('', { game: { pair } });
    if (pair) byId('pick').children[0].onclick();
    else finger('pointerdown', 1);
    finger('pointerup', 1);
    run();
    log.length = 0;
    thumb('pointerdown', 1);
    assert.ok(byId('pause').className != 'held');
    thumb('pointerup', 1);
    assert.strictEqual(shell.lines.children[0].textContent, '');
    click(1);
    assert.ok(!byId('panel').hidden);
    assert.deepStrictEqual(log, ['drop false']);
  }
});

const KEY = 'retro-wasm-arcade:choi.demo';
const NOON = Date.UTC(2027, 0, 2, 5), DAY = dayOf(NOON), TODAY = roundOfDay('demo', DAY);
const on = (what, more = {}) => ({ target: { closest: wanted => (wanted.split(', ').includes(what) ? {} : null) }, ...more });
const at = async (ms, work) => {
  const real = Date.now;
  Date.now = () => ms;
  try {
    return await work();
  } finally {
    Date.now = real;
  }
};
function deal(search, give = {}) {
  const dealt = [], stages = [];
  const opened = open(search, { end: 3, ...give, game: {
    create: (seed, { round, two, query }) => (dealt.push({ seed, round, two, query }), { ticks: 0, ended: '' }),
    stage: (...all) => (stages.push(all[3]), { free() {} }),
    ...give.game,
  } });
  const finish = () => {
    finger('pointerdown', 1);
    finger('pointerup', 1);
    for (let i = 0; i < 40 && byId('card').hidden; i++) run();
    assert.ok(!byId('card').hidden);
  };
  return { ...opened, dealt, stages, finish, chips: () => opened.shell.lines.children.map(line => line.textContent) };
}
const settle = () => new Promise(done => setImmediate(done));
const press = async () => {
  pass(450);
  byId('dare').onclick();
  await settle();
};

test('today\'s round: the seed of the day, round 2, the same again, and a free round for the game', () => at(NOON, () => {
  for (const search of ['?ngay', '?ngay=', '?fbclid=x.1&ngay&utm_source=zalo', '?ngay=0&zarsrc=30', '?ngay&thach=5.1', '?thach=&ngay']) {
    const { dealt, stages, chips, rows, finish } = deal(search);
    run();
    assert.deepStrictEqual(chips(), ['', WORDS.vi.ofDay, WORDS.vi.start, 'Làm thế này'], search);
    finish();
    assert.deepStrictEqual(chips().slice(0, 2), ['', '']);
    assert.deepStrictEqual(rows(), ['Points', '7', 'Hôm nay', '7', 'Kỷ lục', '7']);
    byId('again').onclick();
    assert.deepStrictEqual([dealt, stages, globalThis.choi], [[1, 2].map(() => ({ ...TODAY, two: false, query: null })), [false], undefined], search);
    assert.deepStrictEqual(JSON.parse(stored[`${KEY}.ngay`]), { v: 1, day: DAY, best: 7 });
    assert.deepStrictEqual(JSON.parse(stored[KEY]), { v: 1, best: 7 });
  }
}));

test('a challenge: its seed and round, the score to beat, and a badge only for more', () => {
  for (const [score, topped, won] of [[41, true, false], [42, true, false], [43, true, true]]) {
    for (const search of ['?thach=4294967295.7.42', '?gclid=1&thach=4294967295%2E7%2E42&utm_medium=a.b', '?thach=4294967295.7.42&ngay']) {
      const { dealt, chips, rows, finish } = deal(search, { score });
      run();
      assert.deepStrictEqual(chips(), ['', 'Bạn được thách: vượt mốc 42', WORDS.vi.start, 'Làm thế này']);
      finish();
      assert.deepStrictEqual(rows(), ['Points', '7', 'Cần vượt', '42', 'Kỷ lục', String(score)]);
      assert.deepStrictEqual([!byId('card-best').hidden, !byId('card-won').hidden], [topped, won]);
      assert.strictEqual(byId('card').attrs['aria-describedby'], won ? 'card-best card-won card-rows' : 'card-best card-rows');
      byId('again').onclick();
      assert.deepStrictEqual(dealt, [1, 2].map(() => ({ seed: 4294967295, round: 7, two: false, query: null })));
      assert.deepStrictEqual(Object.keys(stored), [KEY], 'not the round of today');
    }
  }
});

test('a challenge won under the best score shows its badge alone, with one cheer; both badges cheer once, no badge not at all', () => {
  let tones = 0;
  const part = () => new Proxy(() => {}, { get: (_, name) => (name == Symbol.toPrimitive ? () => 1 : part()), set: () => true, apply: () => part() });
  globalThis.AudioContext = class {
    state = 'running';
    sampleRate = 1;
    currentTime = 0;
    suspend = async () => {};
    resume = async () => {};
    createBuffer = () => ({ getChannelData: () => [] });
    createGain = part;
    createDynamicsCompressor = part;
    createBiquadFilter = part;
    createOscillator = () => (tones += 1, part());
  };
  try {
    for (const [best, mark, marks, badges, notes] of [[50, 3, false, [true, false], 3], [2, 3, false, [false, false], 3], [50, 9, true, [true, true], 0]]) {
      const { rows, finish } = deal(`?thach=5.1.${mark}`, { stored: { [KEY]: JSON.stringify({ v: 1, best }) } });
      tones = 0;
      finish();
      assert.deepStrictEqual([byId('card-marks').hidden, [byId('card-best').hidden, byId('card-won').hidden], tones, rows().at(-1)], [marks, badges, notes, String(Math.max(best, 7))]);
    }
  } finally {
    delete globalThis.AudioContext;
  }
});

test('a malformed challenge opens the page as without it', () => {
  for (const bad of ['', '5', '5.1', '5.1.', '.1.4', '5..4', '5.1.4.', '5.1.4.2', '5.0.4', '5.1000.4', '5.1.0', '5.1.10000000', '4294967296.1.4', '99999999999.1.4', '-5.1.4', '5.-1.4', '5.1.-4', '5.1.4e3', '0x5.1.4', '5,1,4', '5.1.4 ', ' 5.1.4', '+5.1.4', '5.1.4%0A', '٥.1.4', 'a.b.c', '1.5.1.4']) {
    const { dealt, chips, rows, finish } = deal(`?thach=${bad}`);
    run();
    assert.deepStrictEqual(chips(), ['', WORDS.vi.start, 'Làm thế này'], bad);
    finish();
    byId('again').onclick();
    assert.deepStrictEqual(dealt.map(one => one.round), [1, 2], bad);
    assert.strictEqual(rows().length, 4);
  }
});

test('a challenge passes nothing else of the address to the game, and the round of today in a link counts as today', () => at(NOON, () => {
  const foreign = deal('?thach=5.1.40&guest=20&round=9');
  assert.deepStrictEqual(foreign.dealt, [{ seed: 5, round: 1, two: false, query: null }]);
  const { chips, rows, finish } = deal(`?thach=${TODAY.seed}.2.5`);
  assert.strictEqual(chips()[1], 'Bạn được thách: vượt mốc 5');
  finish();
  assert.deepStrictEqual(rows(), ['Points', '7', 'Cần vượt', '5', 'Kỷ lục', '7']);
  assert.strictEqual(JSON.parse(stored[`${KEY}.ngay`]).best, 7);
  deal(`?thach=${TODAY.seed}.3.5`).finish();
  assert.ok(!stored[`${KEY}.ngay`]);
}));

test('with ?seed= a challenge adds only its score to beat, and ?ngay nothing', () => {
  const both = deal('?seed=9&round=3&thach=5.1.6&ngay', { game: { pair: true } });
  run();
  assert.deepStrictEqual(both.chips(), ['', 'Bạn được thách: vượt mốc 6', WORDS.vi.start, 'Làm thế này']);
  both.finish();
  assert.deepStrictEqual(both.rows(), ['Points', '7', 'Cần vượt', '6', 'Kỷ lục', '0']);
  assert.deepStrictEqual([byId('card-best').hidden, byId('card-won').hidden, byId('dare').hidden, both.stages], [true, false, true, [true]]);
  byId('again').onclick();
  assert.deepStrictEqual(both.dealt.map(({ seed, round, query }) => [seed, round, query.get('thach')]), [[9, 3, '5.1.6'], [9, 4, '5.1.6']]);
  assert.deepStrictEqual(stored, {});
  const day = deal('?seed=9&ngay', { game: { pair: true } });
  assert.ok(day.shell.lines.children.some(line => line.id == 'pick'));
  assert.deepStrictEqual(day.dealt.map(({ seed, round }) => [seed, round]), [[9, 1]]);
});

test('the day is the one in Vietnam, read once when the page opens', async () => {
  const zone = process.env.TZ;
  try {
    for (const name of ['America/Los_Angeles', 'Pacific/Kiritimati', 'UTC']) {
      process.env.TZ = name;
      const midnight = Date.UTC(2027, 0, 2, 17);
      for (const [ms, day] of [[midnight - 1000, DAY], [midnight, DAY + 1]]) await at(ms, () => {
        const { dealt, finish } = deal('?ngay');
        Date.now = () => midnight + 86400000;
        finish();
        assert.strictEqual(dealt[0].seed, roundOfDay('demo', day).seed, name);
        assert.strictEqual(JSON.parse(stored[`${KEY}.ngay`]).day, day);
      });
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('the record of the day is kept at a pause too, and a page from yesterday leaves today\'s alone', () => at(NOON, () => {
  const paused = deal('?ngay', { end: 50 });
  finger('pointerdown', 1);
  run();
  paused.shell.letGo();
  send('keydown', { code: 'Escape' });
  assert.strictEqual(JSON.parse(stored[`${KEY}.ngay`]).best, 7);
  const today = JSON.stringify({ v: 1, day: DAY + 1, best: 3 });
  const old = deal('?ngay', { stored: { [`${KEY}.ngay`]: today } });
  old.finish();
  assert.strictEqual(stored[`${KEY}.ngay`], today);
  assert.deepStrictEqual(old.rows().slice(2, 4), ['Hôm nay', '7']);
  const more = deal('?ngay', { stored: { [`${KEY}.ngay`]: JSON.stringify({ v: 1, day: DAY, best: 90 }) } });
  more.finish();
  assert.deepStrictEqual(more.rows().slice(2, 4), ['Hôm nay', '90']);
  deal('').finish();
  assert.deepStrictEqual(Object.keys(stored), [KEY], 'a free round writes no record of the day');
}));

test('a set round is for one person: no two buttons, and a tap starts it', () => {
  for (const search of ['?ngay', '?thach=5.1.4']) {
    const { shell, finish } = deal(search, { game: { pair: true } });
    assert.ok(!shell.lines.children.some(line => line.id == 'pick'));
    finish();
    assert.ok(!byId('dare').hidden);
  }
});

test('the link of a free round has the seed and the round number the game got, below 2^32', async () => {
  const links = [];
  navigator = { clipboard: { writeText: async text => void links.push(text) } };
  const { dealt, finish, shell } = deal('?fbclid=abc');
  finish();
  await press();
  assert.deepStrictEqual([shell.lines.children[0].textContent, byId('dare').textContent, byId('dare-link').hidden], ['Đã chép link', 'Đã chép link', true]);
  byId('again').onclick();
  finish();
  assert.strictEqual(byId('dare').textContent, 'Thách bạn');
  await press();
  assert.ok(dealt.every(({ seed }) => Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32));
  assert.deepStrictEqual(links, dealt.map(({ seed }, i) => `https://localhost/choi/demo/?thach=${seed}.${i + 1}.7`));
  deal('?lang=en&thach=5.9.3').finish();
  await press();
  assert.strictEqual(links.at(-1), 'https://localhost/choi/demo/?thach=5.9.7&lang=en');
});

test('a round whose link the page would not read has no button: no score, too much of it, round 1000, two people', () => {
  for (const [search, give] of [['', { score: 0 }], ['', { score: null }], ['', { score: 10000000 }], ['', { score: 2.5 }], ['?seed=5', {}]]) {
    deal(search, give).finish();
    assert.ok(byId('dare').hidden && !byId('again').hidden, JSON.stringify([search, give]));
  }
  const late = deal('?thach=5.999.3');
  late.finish();
  assert.ok(!byId('dare').hidden);
  deal('', { game: { pair: true } });
  byId('pick').children[1].onclick();
  for (let i = 0; i < 40 && byId('card').hidden; i++) run();
  assert.ok(!byId('card').hidden && byId('dare').hidden);
});

test('on a touch screen the share sheet gets one text that ends with the link; a cancelled sheet says nothing, a refused one goes on to the clipboard', async () => {
  const { TEXT: BASKET } = await import('../client/games/ganh_hang/text.js');
  const shared = [], copied = [];
  const refuse = name => async () => { throw Object.assign(new Error(name), { name }); };
  navigator = { share: async what => void shared.push(what), clipboard: { writeText: async text => void copied.push(text) } };
  const open = () => deal('?thach=5.2.3', { score: 42, game: { text: BASKET } }).finish();
  open();
  await press();
  assert.deepStrictEqual([shared, copied.length], [[], 1], 'a mouse copies');
  coarse = true;
  try {
    open();
    pass(450);
    byId('dare').onclick();
    assert.deepStrictEqual(shared, [{ text: 'Mình đạt 42 ở trò “Lấy Bên Nào?”. Bạn chơi thử đúng màn này xem! https://localhost/choi/demo/?thach=5.2.42' }], 'at once, in the press');
    await settle();
    assert.deepStrictEqual([copied.length, byId('dare').textContent], [1, 'Thách bạn']);
    navigator.share = refuse('AbortError');
    await press();
    assert.deepStrictEqual([copied.length, byId('dare').textContent, byId('dare-link').hidden], [1, 'Thách bạn', true]);
    navigator.share = refuse('NotAllowedError');
    await press();
    assert.deepStrictEqual([copied.length, byId('dare').textContent], [2, 'Đã chép link']);
    delete navigator.share;
    open();
    await press();
    assert.strictEqual(copied.length, 3);
  } finally {
    coarse = false;
  }
});

test('while the share sheet is open a second press does nothing, until it has been open for some seconds', async () => {
  const shared = [], copied = [];
  let close = null;
  const busy = () => Promise.reject(Object.assign(new Error('open'), { name: 'InvalidStateError' }));
  navigator = {
    share: what => (shared.push(what), close ? busy() : new Promise(done => { close = done; })),
    clipboard: { writeText: async text => void copied.push(text) },
  };
  coarse = true;
  try {
    deal('').finish();
    await press();
    for (const ms of [100, 450, 450, 2000]) {
      pass(ms);
      byId('dare').onclick();
      await settle();
    }
    assert.deepStrictEqual([shared.length, copied.length, byId('dare').textContent], [1, 0, 'Thách bạn']);
    close();
    close = null;
    await settle();
    await press();
    assert.strictEqual(shared.length, 2, 'a closed sheet can be opened again');
    pass(200);
    finger('pointerdown', 1);
    finger('pointerup', 1);
    assert.ok(!byId('card').hidden, 'a tap beside the card right after the press leaves it open');
    pass(5000);
    byId('dare').onclick();
    await settle();
    assert.deepStrictEqual([shared.length, copied.length, byId('dare').textContent], [3, 1, 'Đã chép link'], 'a sheet that never answers does not take the button away');
  } finally {
    coarse = false;
  }
});

test('without a clipboard the link stands in a field in place of the button, selected, and a press or a key on it is left alone', async () => {
  const broken = [{}, { clipboard: { writeText() { throw new Error('no'); } } }, { clipboard: { writeText: async () => { throw new Error('denied'); } } }];
  for (const given of broken) {
    navigator = given;
    const { dealt, finish } = deal('');
    finish();
    await press();
    const field = byId('dare-link');
    assert.deepStrictEqual([byId('dare').hidden, field.hidden, field.readOnly, field.value], [true, false, true, `https://localhost/choi/demo/?thach=${dealt[0].seed}.1.7`]);
    assert.ok(focused === field && selected === field);
    let stopped = 0;
    const more = on('#dare-link', { pointerId: 1, clientX: 0, clientY: 0, preventDefault: () => { stopped += 1; } });
    pass(450);
    for (const type of ['pointerdown', 'pointerup', 'contextmenu', 'selectstart', 'touchmove']) send(type, more);
    for (const code of ['Space', 'Enter', 'Escape', 'KeyC']) send('keydown', { ...more, code });
    assert.deepStrictEqual([stopped, byId('card').hidden, byId('panel').hidden, dealt.length], [0, false, true, 1]);
    for (const type of ['contextmenu', 'selectstart', 'touchmove']) send(type, { preventDefault: () => { stopped += 1; } });
    assert.strictEqual(stopped, 3, 'elsewhere as before');
    byId('again').onclick();
    finish();
    assert.deepStrictEqual([byId('dare').hidden, byId('dare-link').hidden], [false, true]);
  }
});

test('an answer that comes after "play again" changes nothing on the next card', async () => {
  for (const good of [true, false]) {
    let answer = null;
    navigator = { clipboard: { writeText: () => new Promise((done, fail) => { answer = good ? done : fail; }) } };
    const { finish, shell } = deal('');
    finish();
    await press();
    byId('again').onclick();
    finish();
    answer();
    await settle();
    assert.deepStrictEqual([byId('dare').hidden, byId('dare-link').hidden, byId('dare').textContent, shell.lines.children[0].textContent], [false, true, 'Thách bạn', '']);
  }
});

test('a sheet left open in one round neither blocks the button of the next card nor puts its old link on the clipboard', async () => {
  const shared = [], copied = [], refuse = [];
  navigator = {
    share: what => new Promise((done, fail) => (shared.push(what), refuse.push(fail))),
    clipboard: { writeText: async text => void copied.push(text) },
  };
  coarse = true;
  try {
    const { finish } = deal('');
    finish();
    await press();
    byId('again').onclick();
    refuse[0](new Error('late'));
    await settle();
    assert.deepStrictEqual(copied, []);
    finish();
    await press();
    byId('again').onclick();
    for (let i = 0; i < 3; i++) run();
    pass(450);
    finish();
    await press();
    assert.strictEqual(shared.length, 3);
  } finally {
    coarse = false;
  }
});

test('a press on the button inside the guard time does nothing and starts the guard again', async () => {
  const links = [];
  navigator = { clipboard: { writeText: async text => void links.push(text) } };
  deal('').finish();
  for (let i = 0; i < 4; i++) {
    pass(250);
    byId('dare').onclick();
  }
  finger('pointerdown', 1);
  finger('pointerup', 1);
  await settle();
  assert.deepStrictEqual([links.length, byId('card').hidden], [0, false]);
  await press();
  assert.strictEqual(links.length, 1);
});

test('a tap on the card beside its buttons does nothing, one beside the card plays again, and the focus starts on "play again"', () => {
  const { dealt, finish } = deal('');
  finish();
  assert.ok(focused === byId('again'));
  pass(450);
  const kept = [];
  for (const type of ['pointerdown', 'mousedown']) send(type, on('#card', { pointerId: 1, clientX: 0, clientY: 0, preventDefault: () => kept.push(type) }));
  assert.deepStrictEqual([byId('card').hidden, dealt.length, kept], [false, 1, ['pointerdown', 'mousedown']]);
  const inCard = part => ({ target: { closest: wanted => (wanted.split(', ').some(one => ['#card', part].includes(one)) ? {} : null) } });
  for (const where of [inCard('#dare-link'), inCard('button'), {}]) send('mousedown', { ...where, preventDefault: () => kept.push('more') });
  assert.strictEqual(kept.length, 2, 'the field, a button and the page beside the card keep their mouse');
  finger('pointerdown', 2);
  assert.deepStrictEqual([byId('card').hidden, dealt.length], [true, 2]);
});
