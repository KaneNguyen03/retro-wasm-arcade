import assert from 'node:assert';
import test from 'node:test';
import { breeze, whine } from '../client/games/bat_muoi/hear.js';
import { BEAM, BITE, FACE, HEIGHT, KEEN, KINDS, NEWS, NIGHT, RUN, SLEEP, SPOTS, WIDTH, WIND, create, step } from '../client/games/bat_muoi/rules.js';
import { ARROWS, torch } from '../client/games/bat_muoi/torch.js';
import { FAN, bites, closeness, crawl, daylight, fov, idle, onPage, pointed, ripple, tongue } from '../client/games/bat_muoi/view.js';

const SCREENS = [[390, 844], [360, 640], [844, 390], [1280, 800], [820, 1180]];
const bug = (x, y, more) => ({ id: 1, kind: 'mosquito', mood: 'roam', x, y, left: 0, ...more });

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
  const most = (one, calm) => Math.max(...Array.from({ length: 60 }, (_, i) => ripple(one, i / 20, calm).shown));
  for (const calm of [true, false]) assert.ok(most(bug(2900, 3700), calm) >= .25 && most(bug(800, 500), calm) > 2 * most(bug(2900, 3700), calm));
  assert.ok(closeness(bug(FACE.x, FACE.y)) == 1 && closeness(bug(WIDTH, HEIGHT)) < .2);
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

test('a held arrow sheds a moth and a mosquito, a tapped one leads the mosquito', () => {
  const led = (kind, tap) => {
    const light = torch(), state = Object.assign(create(1), { due: 1e9 });
    light.point({ x: 300, y: 3000 });
    state.gecko.at = 6;
    state.bugs = [bug(300, 3000, { kind, tx: 300, ty: 3000, mood: 'follow', thirst: 1e6, seen: 0, keen: KEEN, tired: 0, bored: 0 })];
    for (let i = 0; i < 100 && state.beam.x < WIDTH - 100; i++) {
      if (i % tap == 0) light.key('ArrowRight');
      step(state, light.next());
    }
    return state.bugs[0].mood;
  };
  assert.deepStrictEqual([led('moth', 1e9), led('mosquito', 1e9), led('mosquito', 30)], ['roam', 'roam', 'follow']);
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
