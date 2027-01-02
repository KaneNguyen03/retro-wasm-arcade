import assert from 'node:assert';
import test from 'node:test';
import { GAP, TRAYS, create, step } from '../client/games/quan_mi/rules.js';
import { TARGETS, gaze, lesson, nearest, news, pace, seen } from '../client/games/quan_mi/view.js';

const at = (over = {}) => Object.assign(create(1), { gap: 0, age: 100, talk: [] }, over);
const bowlOf = (state, over) => ({ ...state.bowl, ...over });

test('a press finds the tray, the bowl or the bucket under it, and nothing far from all of them', () => {
  const points = Object.fromEntries(Object.entries(TARGETS).map(([name, [x, y, z]]) => [name, [200 + 110 * x, 500 + 80 * z - 60 * y]]));
  for (const [name, [x, y]] of Object.entries(points)) assert.strictEqual(nearest(points, { x: x + 15, y: y - 12 }), name);
  assert.strictEqual(nearest(points, { x: 200, y: 20 }), '');
  assert.strictEqual(nearest(points, { x: 200, y: 900 }), '');
});

test('each tray has its own stare', () => {
  const idle = gaze('');
  for (const tray of TRAYS) {
    const { turn, nod } = gaze(tray);
    assert.ok(Math.hypot(turn - idle.turn, nod - idle.nod) >= .2, `${tray}: the head hardly moves`);
  }
  const looks = TRAYS.map(tray => JSON.stringify(gaze(tray)));
  assert.strictEqual(new Set(looks).size, TRAYS.length);
  assert.ok(gaze('noodle').turn < 0 && gaze('egg').turn > 0 && gaze('onion').nod > gaze('beef').nod);
});

test('a served guest leaves with the bowl before the next one walks in', () => {
  const state = at({ guest: 2, gap: GAP, kind: 'rider' }), bowl = bowlOf(state, { egg: 1 });
  const gone = { event: 'right', kind: 'auntie', bowl };
  const first = seen(state, gone);
  assert.deepStrictEqual([first.kind, first.mood, first.here, first.bowl.egg, first.slide], ['auntie', 'glad', 1, 1, 0]);
  let last = first;
  for (; state.gap > 0; step(state, '')) {
    const now = seen(state, gone);
    assert.ok(now.here >= 0 && now.here <= 1);
    if (now.kind == 'auntie') assert.ok(now.here <= last.here && now.slide >= last.slide);
    last = now;
  }
  assert.deepStrictEqual([last.kind, seen(state, gone).kind, seen(state, gone).here, seen(state, gone).bowl.egg], ['rider', 'rider', 1, 0]);
  assert.strictEqual(seen(at({ gap: GAP }), { ...gone, event: 'left' }).mood, 'cross');
  assert.strictEqual(seen(at({ gap: GAP - 1 }), { ...gone, event: 'left' }).slide, 0);
});

test('the second meter fills until the broth is hot, then drains with the patience', () => {
  const state = at({ hot: 200, patience: 400 });
  assert.deepStrictEqual(pace(state), { hot: false, part: .5 });
  assert.deepStrictEqual(pace({ ...state, age: 200 }), { hot: true, part: 1 });
  assert.deepStrictEqual(pace({ ...state, age: 350 }), { hot: true, part: .25 });
  assert.strictEqual(seen({ ...state, age: 350 }, null).mood, 'cross');
  assert.strictEqual(seen({ ...state, age: 250 }, null).mood, 'calm');
});

test('the hint says what to do next, until it has been done once', () => {
  const learned = { bin: false, right: false }, state = at({ hot: 50 });
  assert.strictEqual(lesson(state, learned), 'how');
  assert.strictEqual(lesson({ ...state, bowl: { ...state.want } }, learned), 'howServe');
  const over = { ...state, want: { ...state.want, egg: 0 }, bowl: bowlOf(state, { egg: 1 }) };
  assert.strictEqual(lesson(over, learned), 'howBin');
  assert.strictEqual(lesson(over, { bin: true, right: false }), '');
  assert.strictEqual(lesson(state, { bin: false, right: true }), '');
  assert.strictEqual(lesson({ ...state, gap: 9 }, learned), '');
});

test('no note about the cook takes the place of a stare, and a child speaks as a child', () => {
  const state = at({ look: 'egg' });
  for (const event of ['hot', 'cold', 'full']) assert.deepStrictEqual([news(state, event, 'auntie'), news({ ...state, look: '' }, event, 'auntie')], ['', event]);
  assert.deepStrictEqual(['look', 'keep'].map(event => news(state, event, 'auntie')), ['look', 'keep']);
  assert.deepStrictEqual(['wrong', 'left', 'right'].map(event => news(state, event, 'child')), ['wrongChild', 'leftChild', 'right']);
  assert.strictEqual(news(state, 'wrong', 'teacher'), 'wrong');
  assert.deepStrictEqual([news({ ...state, kind: 'rider', guest: 3 }, 'guest', 'auntie'), news({ ...state, kind: 'rider', guest: 4 }, 'guest', 'auntie')], ['rider', '']);
});
