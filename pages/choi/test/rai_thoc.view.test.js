import assert from 'node:assert';
import test from 'node:test';
import { PLOTS, SIDE, choose, create, level, near, plan, step } from '../client/games/rai_thoc/rules.js';
import { TEXT } from '../client/games/rai_thoc/text.js';
import { PLOT, beside, bird, camera, centre, chick, finalScore, foe, foresee, grains, lesson, news, plotLabel, project, verdict, wayLabel } from '../client/games/rai_thoc/view.js';
import { EVENTS, play } from '../client/games/rai_thoc/voices.js';

const sum = list => list.reduce((a, b) => a + b, 0);
const run = (seed, round, each) => {
  const state = create(seed, round, true);
  while (!state.ended) {
    each(state);
    step(state, state.beat.kind == 'think' ? choose(structuredClone(state)) : null);
  }
  each(state);
  return state;
};
const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

test('every grain of the state is drawn once in every beat, inside its own plot while it lies there', () => {
  for (const round of [1, 5]) {
    run(11, round, state => {
      const list = grains(state);
      assert.strictEqual(list.length, sum(state.plots) + sum(state.barn) + state.hand);
      assert.ok(list.length <= 64 && list.every(({ place, size }) => place.every(Number.isFinite) && size >= 0 && size <= 1));
      if (state.beat.kind != 'think' || state.ended) return;
      let i = 0;
      state.plots.forEach((n, plot) => {
        const [x, , z] = centre(plot);
        for (let k = 0; k < n; k++) {
          const { place } = list[i++];
          assert.ok(Math.abs(place[0] - x) < PLOT.wide / 2 - .08 && Math.abs(place[2] - z) < PLOT.deep / 2 - .08, `plot ${plot}, grain ${k}: ${place}`);
        }
      });
    });
  }
});

test('grains, birds and the chick move without a jump, also from one beat to the next', () => {
  for (const round of [1, 3, 5]) {
    let before = null;
    const longest = { bird: 0, chick: 0 };
    run(5, round, state => {
      const now = { bird: state.birds.map((_, i) => bird(state, i).place), chick: [chick(state).place] };
      if (before) for (const kind in now) now[kind].forEach((place, i) => { longest[kind] = Math.max(longest[kind], far(place, before[kind][i])); });
      before = now;
    });
    assert.ok(longest.bird < .35 && longest.chick < .8, JSON.stringify(longest));
  }
  const state = create(3, 1, true), from = state.plots.findIndex((n, i) => n && i < SIDE);
  const top = () => grains(state).filter(({ place }) => place[1] > .9).length;
  step(state, { from, way: 1 });
  while (state.beat.kind == 'lift') step(state);
  assert.strictEqual(top(), state.hand);
});

test('the plots lie in a ring, and the arrows of both rows point the way they look on the screen', () => {
  for (let plot = 0; plot < PLOTS; plot++) assert.ok(far(centre(plot), centre(near(plot, 1))) <= PLOT.deep + .01);
  for (const plot of [1, 2, 3, 6, 7, 8]) assert.ok(centre(beside(plot, 1))[0] > centre(plot)[0] && centre(beside(plot, -1))[0] < centre(plot)[0]);
});

test('the sign for the hen names the plot where the rules then put her', () => {
  for (const round of [1, 4, 5]) {
    run(21, round, state => {
      if (state.beat.kind != 'think' || state.ended) return;
      const move = choose(structuredClone(state)), signs = foresee(state, move), after = structuredClone(state), eaten = after.eaten;
      const { turns } = after;
      step(after, move);
      while (!after.ended && after.turns == turns) step(after);
      assert.deepStrictEqual(signs.map(sign => sign.at), after.birds.map(one => one.at));
      const pecks = plan(state, move).filter(beat => beat.kind == 'peck').length, fed = plan(state, move).filter(beat => beat.kind == 'drop' && beat.bird >= 0).length;
      if (after.beat.kind != 'refill') assert.strictEqual(after.eaten - eaten, sum(signs.map(sign => sign.eats)) + pecks + fed);
      signs.forEach((sign, i) => sign.fed && assert.strictEqual(sign.at, state.birds[i].at));
    });
  }
});

test('the barn can shrink during a round, so only the end of a round gives a score to keep', () => {
  let most = 0, shrank = false;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    most = 0;
    const end = run(seed, 1, state => {
      if (state.ended) return;
      assert.strictEqual(finalScore(state), 0);
      shrank ||= state.score < most;
      most = Math.max(most, state.score);
    });
    assert.strictEqual(finalScore(end), end.barn[0]);
    assert.strictEqual(finalScore({ ...end, ended: 'late' }), 0);
  }
  assert.ok(shrank);
});

test('the plots and the arrows say in words where the birds and the scarecrow are and where the birds will stop', () => {
  const state = Object.assign(create(1, 5), { turn: 0, plots: [1, 0, 2, 2, 2, 2, 2, 0, 2, 2], birds: [{ at: 7, way: 1 }, { at: 1, way: -1 }], scare: 3, steps: 2 });
  assert.deepStrictEqual([0, 1, 3, 7].map(plot => plotLabel(TEXT.vi, state, plot)), ['Ruộng 1, 1 hạt', 'Ruộng 2, 0 hạt, gà trống đứng đây, 2 bước', 'Ruộng 4, 2 hạt, bù nhìn', 'Ruộng 8, 0 hạt, gà mái đứng đây, 2 bước, gà con']);
  assert.strictEqual(wayLabel(TEXT.vi, state, { from: 0, way: 1 }, TEXT.vi.right), 'Rải sang phải, gà mái dừng ở ruộng 10, gà trống no, đứng yên');
  assert.strictEqual(wayLabel(TEXT.en, state, { from: 0, way: 1 }, TEXT.en.right), 'Sow to the right, the hen stops at plot 10, the rooster is fed and stays');
});

test('the card says why the round was lost, in both languages, for one person and for two', () => {
  const end = values => Object.assign(create(1), { ended: 'dusk', barn: [12, 17], winner: 1, eaten: 9, ...values });
  const { vi, en } = TEXT;
  assert.deepStrictEqual(verdict(vi, end()), { title: 'Bạn thua: máy hơn 5 hạt.', lines: [['Máy', 17], ['Thóc bạn gặt', 12], ['Gà đã ăn', 9]] });
  assert.strictEqual(verdict(en, end({ barn: [20, 17], winner: 0 })).title, 'You won by 3.');
  assert.strictEqual(verdict(vi, end({ ended: 'late' })).title, vi.late);
  assert.strictEqual(verdict(vi, end({ two: true })).title, 'Hàng trên thắng, hơn 5 hạt.');
  assert.strictEqual(verdict(vi, end({ two: true, ended: 'late' })).title, 'Hàng dưới thua: để lâu quá không rải.');
  assert.strictEqual(verdict(en, end({ winner: -1 })).title, en.even);
});

test('both languages have a line for each new thing, shown first, and then a lesson in every turn', () => {
  for (const t of Object.values(TEXT)) {
    assert.strictEqual(new Set([1, 2, 3, 4, 5].map(round => news(t, round))).size, 5);
    assert.strictEqual(news(t, 12), news(t, 5));
    const state = create(1), later = { ...state, tick: 900 };
    assert.deepStrictEqual([lesson(t, state, -1), lesson(t, state, 0)], [t.news[0], t.way]);
    assert.deepStrictEqual([lesson(t, later, -1), lesson(t, later, 0), lesson(t, { ...later, turn: 1, turns: 1 }, -1)], [t.pick, t.way, t.learn[1]]);
  }
  assert.strictEqual(level(1).steps[0], 2);
});

test('every event of the rules has a voice, and a voice is silent without sound', () => {
  const heard = new Set();
  run(7, 5, state => state.event && heard.add(state.event));
  for (const event of heard) assert.ok(event == 'rest' || EVENTS.includes(event), event);
  const state = create(1);
  for (const event of EVENTS) assert.doesNotThrow(() => play(event, state));
});

test('the child across the board thinks, sows, cheers and droops with five whole poses', () => {
  const state = create(2), poses = [
    foe(state),
    foe({ ...state, turn: 1 }),
    foe({ ...state, turn: 1, beat: { kind: 'drop' } }),
    foe({ ...state, ended: 'dusk', winner: 1 }),
    foe({ ...state, ended: 'dusk', winner: 0 }),
  ];
  assert.strictEqual(new Set(poses.map(pose => JSON.stringify(pose))).size, 5);
  for (const pose of poses) assert.deepStrictEqual(Object.keys(pose), ['arms', 'lift', 'stride', 'tiptoe', 'droop']);
});

test('on every screen the board and both baskets lie between the top bar and the arrows, and a plot is at least 44 px each way', () => {
  for (const [w, h, top] of [[390, 844, 165], [360, 640, 165], [390, 664, 165], [844, 390, 120], [667, 375, 120], [1280, 800, 120], [768, 1024, 165]]) {
    const shot = camera(w, h, top, h - 64), on = point => project(point, { at: shot.at, w, h });
    for (let plot = 0; plot < PLOTS; plot++) {
      const [x, , z] = centre(plot), [left] = on([x - PLOT.wide / 2, 0, z]), [right] = on([x + PLOT.wide / 2, 0, z]), [, high] = on([x, 0, z - PLOT.deep / 2]), [, low] = on([x, 0, z + PLOT.deep / 2]);
      assert.ok(left >= 0 && right <= w && high >= top && low <= h - 64, `plot ${plot} on ${w}x${h}: ${[left, right, high, low]}`);
      assert.ok(right - left >= 44 && low - high >= 44, `plot ${plot} on ${w}x${h} is ${right - left} by ${low - high}`);
    }
    for (const [x, , z] of shot.layout.barns) assert.ok(on([x + .62, 0, z])[0] <= w && on([x, 0, z + .62])[1] <= h - 64 && on([x, .34, z - .62])[1] >= top);
    const [x, , z] = shot.layout.foe;
    assert.ok(on([x, 1.28, z])[1] >= top && on([x - .4, 0, z])[0] >= 0, `the child on ${w}x${h}`);
  }
});
