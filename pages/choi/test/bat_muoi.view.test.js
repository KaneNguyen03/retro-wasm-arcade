import assert from 'node:assert';
import test from 'node:test';
import { breeze, whine } from '../client/games/bat_muoi/hear.js';
import { BEAM, BITE, FACE, HEIGHT, KEEN, KINDS, NEWS, NIGHT, RUN, SLEEP, SPOTS, WIDTH, WIND, create, step } from '../client/games/bat_muoi/rules.js';
import { ARROWS, torch } from '../client/games/bat_muoi/torch.js';
import { FAN, beats, bites, closeness, crawl, daylight, fov, idle, onPage, pointed, ripple, tongue, weary } from '../client/games/bat_muoi/view.js';

const SCREENS = [[390, 844], [360, 640], [844, 390], [1280, 800], [820, 1180]];
const bug = (x, y, more) => ({ id: 1, kind: 'mosquito', mood: 'roam', x, y, left: 0, keen: KEEN, tired: 0, drawn: 0, lost: 0, bored: 0, seen: 0, ...more });

test('a finger points at what is drawn under it on every screen', () => {
  for (const [width, height] of SCREENS) for (const point of [FACE, ...SPOTS, { x: 0, y: 0 }, { x: WIDTH, y: HEIGHT }]) {
    const back = pointed(...onPage(point, width, height), width, height);
    assert.ok(Math.hypot(back.x - point.x, back.y - point.y) < 1e-6, `${width}x${height}: ${JSON.stringify(point)} came back as ${JSON.stringify(back)}`);
  }
});

test('the whole room is on the page below the bar, and the light is at least 44 px across', () => {
  for (const [width, height] of SCREENS) {
    const [left, top] = onPage({ x: 0, y: HEIGHT }, width, height), [right, low] = onPage({ x: WIDTH, y: 0 }, width, height);
    assert.ok(left >= 0 && right <= width && low <= height && top >= (width > height ? 44 : 84), `${width}x${height}: ${left}, ${top}, ${right}, ${low}`);
    const [a] = onPage({ x: 1500 - BEAM, y: 2000 }, width, height), [b] = onPage({ x: 1500 + BEAM, y: 2000 }, width, height);
    assert.ok(b - a >= 44, `${width}x${height}: ${b - a}`);
    assert.ok(fov(width / height) > 20 && fov(width / height) < 60);
  }
});

test('a whine is louder near the sleeper and comes from its own side; a moth flutters low', () => {
  const state = create(1), near = whine(state, bug(800, 600)), far = whine(state, bug(2900, 3700));
  assert.ok(near.level > 4 * far.level && near.f > far.f && near.pan < -.3 && far.pan > .8);
  assert.ok(whine(state, bug(1500, 2000, { kind: 'moth' })).f < 100);
  assert.ok(whine(state, bug(1500, 2000, { kind: 'tiger' })).f > whine(state, bug(1500, 2000)).f);
  for (const kind in KINDS) assert.ok(whine(state, bug(FACE.x, FACE.y, { kind })).level <= .12);
  assert.strictEqual(whine(state, bug(FACE.x, FACE.y, { mood: 'land' })).level, 0);
  assert.strictEqual(whine({ ...state, ended: 'dawn' }, bug(800, 600)).level, 0);
  assert.strictEqual(whine(state, undefined).level, 0);
});

test('with the sound off a ripple shows every insect, more clearly near the sleeper', () => {
  const most = (one, calm) => Math.max(...Array.from({ length: 60 }, (_, i) => ripple(one, calm ? null : i / 60).shown));
  for (const calm of [true, false]) assert.ok(most(bug(2900, 3700), calm) >= .25 && most(bug(800, 500), calm) > 2 * most(bug(2900, 3700), calm));
  assert.ok(closeness(bug(FACE.x, FACE.y)) == 1 && closeness(bug(WIDTH, HEIGHT)) < .2);
});

test('the ripple of a diving mosquito keeps an even pace, however long the page has been open', () => {
  const beat = beats(), one = bug(700, 2400, { id: 2, mood: 'dive' });
  let before = beat(one, 300);
  for (let i = 0; i < 120; i++) {
    one.y -= 16;
    const now = beat(one, 1 / 60), moved = (now - before + 1) % 1;
    assert.ok(moved > .01 && moved < .04, `${moved} of a ring in one frame`);
    before = now;
  }
});

test('the fan stands clear of every place of the gecko', () => {
  for (const spot of SPOTS) assert.ok(Math.hypot(spot.x - FAN.x, spot.y - FAN.y) > 750, `${spot.x}, ${spot.y}`);
});

test('the fan is heard only while it blows', () => {
  const state = create(1, NEWS.fan);
  assert.strictEqual(breeze(state), 0);
  state.tick = WIND.every - 1;
  assert.ok(breeze(state) > 0);
});

test('the gecko walks from one place to the next, and its tongue goes out and back', () => {
  assert.deepStrictEqual(crawl({ at: 2, from: 1, run: RUN }), { ...SPOTS[1], turn: crawl({ at: 2, from: 1, run: RUN }).turn });
  assert.deepStrictEqual(crawl({ at: 2, from: 1, run: 0 }), { ...SPOTS[2], turn: 0 });
  assert.deepStrictEqual([36, 29, 20, 0].map(chew => tongue({ chew, whole: 36 })), [0, 1, 0, 0]);
});

test('a welt shows for each bite, and the window lightens only at the end of the night', () => {
  assert.deepStrictEqual([0, 1, 2, 3].map(n => bites({ sleep: SLEEP - n * BITE })), [0, 1, 2, 3]);
  assert.strictEqual(bites({ sleep: SLEEP - 20 }), 0);
  assert.deepStrictEqual([daylight(0), daylight(NIGHT * .88), daylight(NIGHT)], [0, 0, 1]);
});

test('the finger holds the light on, Space switches it, and the arrows move it inside the room', () => {
  const light = torch();
  light.point({ x: 900, y: 1200 });
  assert.deepStrictEqual(light.next(), { on: true, x: 900, y: 1200 });
  light.off();
  assert.strictEqual(light.next().on, false);
  light.key('Space');
  assert.strictEqual(light.next().on, true);
  light.key('ArrowLeft');
  light.key('ArrowUp');
  const { x, y } = light.next();
  assert.ok(x < 900 && y > 1200);
  for (let i = 0; i < 400; i++) light.next();
  assert.deepStrictEqual(light.next(), { on: true, x: 0, y: HEIGHT });
  light.lift('ArrowUp');
  light.key('ArrowDown');
  light.drop();
  assert.deepStrictEqual(light.next(), { on: false, x: 0, y: HEIGHT });
  assert.strictEqual(Object.keys(ARROWS).length, 4);
});

test('"play again" gives back the torch of a fresh page', () => {
  const light = torch(), fresh = torch();
  light.point({ x: 900, y: 1200 });
  light.off();
  light.key('Space');
  light.key('ArrowLeft');
  for (let i = 0; i < 60; i++) light.next();
  light.renew();
  assert.deepStrictEqual(light.next(), fresh.next());
  for (const one of [light, fresh]) one.key('ArrowUp');
  for (let i = 0; i < 5; i++) assert.deepStrictEqual(light.next(), fresh.next());
});

test('a held arrow sheds a moth and a mosquito, a tapped one leads the mosquito', () => {
  const led = (kind, tap) => {
    const light = torch(), state = Object.assign(create(1), { due: 1e9 });
    light.point({ x: 300, y: 3000 });
    state.gecko.at = 6;
    state.bugs = [bug(300, 3000, { kind, tx: 300, ty: 3000, mood: 'follow', thirst: 1e6 })];
    for (let i = 0; i < 100 && state.beam.x < WIDTH - 100; i++) {
      if (i % tap == 0) {
        light.lift('ArrowRight');
        light.key('ArrowRight');
      }
      step(state, light.next());
    }
    return state.bugs[0].mood;
  };
  const light = torch();
  light.point({ x: 300, y: 3000 });
  light.key('ArrowRight');
  for (let i = 0; i < 45; i++) light.next();
  light.key('ArrowDown');
  const { y } = light.next();
  assert.ok(y < 3000 - 30, 'a second arrow keeps the speed');
  assert.deepStrictEqual([led('moth', 1e9), led('mosquito', 1e9), led('mosquito', 30)], ['roam', 'roam', 'follow']);
});

test('a pause with the finger down switches the torch off, since nothing holds it afterwards', () => {
  const light = torch();
  light.point({ x: 900, y: 1200 });
  light.letGo();
  assert.deepStrictEqual(light.next(), { on: false, x: 900, y: 1200 });
});

test('a mosquito that tires of the light shows it and sounds it, and recovers', () => {
  const state = Object.assign(create(1), { due: 1e9 }), at = { x: 1500, y: 2500 }, one = bug(at.x, at.y, { mood: 'follow', thirst: 1e6, tx: 1500, ty: 2500 });
  state.gecko.at = 0;
  state.bugs = [one];
  const cue = () => {
    const still = { ...one, ...at };
    return [1 - ripple(still, null).tired, whine(state, { ...still, mood: 'follow' }).f, 1 - weary(one)];
  };
  const fresh = cue();
  let before = fresh, fell = 0;
  while (!one.bored) {
    step(state, { on: true, ...at });
    const now = cue();
    assert.ok(now.every((value, i) => value <= before[i]));
    if (now[0] < before[0] && now[1] < before[1]) fell += 1;
    before = now;
  }
  assert.ok(fell > 200 && before[2] == 0 && before[0] == 0 && fresh[0] == 1 && before[1] < .75 * fresh[1]);
  assert.ok(ripple(one, null).broken && ripple(one, .01).broken, 'a tired one has a broken ring at any size');
  const levels = who => new Set([0, .12, .23, .34].map(time => whine(state, who, time).level)).size;
  assert.deepStrictEqual([levels(one), levels({ ...one, kind: 'tiger' }), levels({ ...one, bored: 0, keen: KEEN })], [2, 2, 1]);
  while (one.bored) step(state, { on: false, ...at });
  assert.deepStrictEqual(cue(), fresh);
  assert.strictEqual(ripple(one, null).broken, false);
  for (const mood of ['dive', 'land']) {
    const { tired, broken } = ripple({ ...one, mood, bored: 9 }, null);
    assert.deepStrictEqual([tired, broken, ripple({ ...one, mood }, null).broken], [0, true, false], 'a biter stays red, and dashes say that it ignores the light');
  }
  assert.strictEqual(ripple({ ...one, bored: 9 }, null).shown, ripple(one, null).shown, 'a tired one is as easy to find');
});

test('a pause lets go of the keys and leaves the torch as it was', () => {
  const light = torch();
  light.key('Space');
  light.key('ArrowUp');
  const before = { ...light.next() };
  light.letGo();
  assert.deepStrictEqual(light.next(), before);
  assert.ok(before.on);
});

test('before the first touch the torch wanders inside the room', () => {
  for (let time = 0; time < 60; time += .5) for (const calm of [true, false]) {
    const { on, x, y } = idle(time, calm);
    assert.ok(on && x > 0 && x < WIDTH && y > 0 && y < HEIGHT);
  }
});
