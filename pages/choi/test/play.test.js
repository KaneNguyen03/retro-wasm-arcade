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
    getBoundingClientRect: () => ({ left: 300, top: 0, right: 346, bottom: 46 }),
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
