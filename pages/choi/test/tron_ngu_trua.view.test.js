import assert from 'node:assert';
import test from 'node:test';
import { follow } from '../client/ease.js';
import { FULL, PATIENCE, TILE, WARN, create, step } from '../client/games/tron_ngu_trua/rules.js';
import { CAMERA, DEPTH, LESSON, RISE, WIDEST, apart, bump, camera, childZ, covering, fov, laneX, lesson, nap, pose, puff, spans, startled, taught, within } from '../client/games/tron_ngu_trua/view.js';

const SCREENS = [390 / 844, 360 / 640, 844 / 390, 1];

const seen = (z, point, aspect) => {
  const { at, to } = camera(z);
  const shape = Math.min(aspect, WIDEST);
  const pitch = Math.atan2(to[1] - at[1], at[2] - to[2]);
  const ahead = at[2] - point[2];
  const up = Math.atan2(point[1] - at[1], ahead) - pitch;
  const half = fov(shape) / 2 * Math.PI / 180;
  const side = Math.atan2(Math.abs(point[0]), Math.hypot(ahead, point[1] - at[1]));
  return { y: up / half, x: side / Math.atan(Math.tan(half) * shape) };
};

test('the camera shows the child, the next six tiles across their width, and the gate of the longest house, on every screen', () => {
  for (const aspect of SCREENS) {
    for (const z of [0, -4, -9.9]) {
      const feet = seen(z, [0, 0, z], aspect);
      const head = seen(z, [0, 1.2, z], aspect);
      assert.ok(feet.y > -.92 && head.y < 0, `child at ${z} on ${aspect}: ${feet.y} to ${head.y}`);
      for (let tile = 0; tile <= 6; tile++) {
        const edge = seen(z, [.5, 0, z - tile * DEPTH], aspect);
        assert.ok(Math.abs(edge.y) < .95 && edge.x < .95, `tile ${tile} ahead at ${z} on ${aspect}: ${edge.x}, ${edge.y}`);
      }
    }
    const foot = seen(0, [.9, 0, -11], aspect);
    const top = seen(0, [.9, 2.7, -11], aspect);
    assert.ok(foot.y > 0 && top.y < .75 && foot.x < 1, `gate on ${aspect}: ${foot.y} to ${top.y}, ${foot.x}`);
  }
  assert.deepStrictEqual(camera(-3).at, [0, CAMERA.up, -3 + CAMERA.back]);
});

test('a wide screen gets the view of the widest upright one', () => {
  assert.strictEqual(fov(844 / 390), fov(WIDEST));
  assert.ok(fov(390 / 844) > fov(WIDEST) && fov(.2) == fov(.4));
});

test('the camera follows softly, and at once when motion is reduced', () => {
  const soft = follow(0, -1, 1 / 60, false);
  assert.ok(soft < 0 && soft > -.2);
  let z = 0;
  for (let i = 0; i < 60; i++) z = follow(z, -1, 1 / 60, false);
  assert.ok(z < -.99 && z >= -1);
  assert.strictEqual(follow(0, -1, 1 / 60, true), -1);
});

test('the child is drawn between two ticks only while it creeps', () => {
  const state = create(1);
  state.pos = 90;
  assert.deepStrictEqual([childZ(state, false, .5), childZ(state, true, 0), childZ(state, true, .5)], [-.75, -.75, -91 / TILE * DEPTH]);
  state.ended = 'caught';
  assert.strictEqual(childZ(state, true, .5), -.75);
});

test('a cover shows how much of it is left, and fades through its warning', () => {
  const fan = left => ({ kind: 'fan', left, warn: left <= WARN ? left : 0, off: 0 });
  assert.deepStrictEqual(covering(fan(120), 120), { on: true, ending: false, power: 1, left: 1 });
  assert.deepStrictEqual(covering(fan(60), 120), { on: true, ending: false, power: 1, left: .5 });
  assert.deepStrictEqual(covering(fan(15), 120), { on: true, ending: true, power: .5, left: .125 });
  assert.deepStrictEqual(covering(fan(0), 0), { on: false, ending: false, power: 0, left: 0 });

  const state = create(3);
  let known = {};
  const lengths = { fan: new Set(), cicadas: new Set() };
  for (let i = 0; i < 1500; i++) {
    step(state, false);
    known = spans(known, state.covers);
    for (const c of state.covers) {
      const show = covering(c, known[c.kind]);
      assert.ok(show.left >= 0 && show.left <= 1 && show.power >= 0 && show.power <= 1);
      assert.strictEqual(show.on, known[c.kind] > 0);
      if (c.left > 0) lengths[c.kind].add(known[c.kind]);
    }
  }
  assert.deepStrictEqual([...lengths.fan], [120]);
  assert.ok(lengths.cicadas.size > 2);
});

test('grandmother sways, then turns, then drops a hand, then opens an eye, and sits up only at the end', () => {
  const at = share => nap(share * FULL, '');
  assert.deepStrictEqual(at(0), { sway: .04, turn: 0, hand: 0, eye: 0, up: 0 });
  assert.ok(at(.5).sway > at(.2).sway && at(.5).turn > 0 && at(.5).hand == 0);
  assert.ok(at(.7).turn == 1 && at(.7).hand > 0 && at(.7).eye == 0);
  assert.deepStrictEqual([at(.96).hand, at(.96).eye, at(.96).up], [1, 1, 0]);
  assert.deepStrictEqual([nap(FULL, 'caught').up, nap(200, 'time').up], [1, 1]);
});

test('the child is on tiptoe with its arms out while it creeps, on one foot when it stands, and droops when the run is over', () => {
  const state = create(1);
  const creeping = pose(state, true);
  const standing = pose(state, false);
  assert.ok(creeping.tiptoe == 1 && creeping.arms > 1 && creeping.arms < 1.6 && creeping.lift == 0);
  assert.deepStrictEqual(standing, { arms: .16, lift: 1, stride: 0, tiptoe: 0, droop: 0 });
  state.pos = TILE / 4;
  assert.ok(Math.abs(pose(state, true).stride - 1) < 1e-9);
  state.ended = 'time';
  assert.deepStrictEqual([pose(state, true), pose(state, true)].map(p => p.droop), [1, 1]);
});

test('the mynah puffs up only while the child stands at its cage', () => {
  const state = create(1);
  state.tiles = ['plain', 'bird', 'bird', 'plain'];
  state.bird = PATIENCE / 2;
  state.pos = TILE * 1.5;
  assert.deepStrictEqual([puff(state, false), puff(state, true)], [.5, 0]);
  state.pos = TILE * 3.2;
  assert.strictEqual(puff(state, false), 0);
});

test('the child steps round the cat and walks the middle of the tiles everywhere else', () => {
  const tiles = ['plain', 'plain', 'plain', 'cat', 'plain', 'plain', 'plain'];
  assert.deepStrictEqual([laneX(tiles, 0), laneX(tiles, -.95), laneX(tiles, -2.6), laneX(['plain', 'creak'], -.75)], [0, 0, 0, 0]);
  assert.ok(Math.abs(laneX(tiles, -1.75) + .3) < 1e-9 && Math.abs(laneX(tiles, -1.5) + .27) < 1e-9);
  for (let z = 0; z > -3.5; z -= .01) assert.ok(Math.abs(laneX(tiles, z) - laneX(tiles, z - .01)) < .0061);
});

test('the child steps up on a lifted tile and down again, without a jump at its edges', () => {
  const tiles = ['plain', 'creak', 'plain', 'creak', 'creak', 'plain'];
  assert.deepStrictEqual([bump(tiles, 0), bump(tiles, -.25), bump(tiles, -1.2), bump(tiles, -2.9)], [0, 0, 0, 0]);
  assert.strictEqual(bump(tiles, -.75), RISE);
  assert.ok(bump(tiles, -.55) > 0 && bump(tiles, -.55) < RISE / 2);
  for (let z = 0; z > -3; z -= .005) assert.ok(Math.abs(bump(tiles, z) - bump(tiles, z - .005)) < .012, `at ${z}`);
});

test('the cat stirs only while the child creeps over its tile with no noise on', () => {
  const state = create(1);
  state.tiles = ['plain', 'cat', 'plain'];
  state.covers = [{ kind: 'fan', left: 0, warn: 0, off: 50 }];
  state.pos = TILE * 1.5;
  assert.deepStrictEqual([startled(state, true), startled(state, false)], [true, false]);
  state.covers[0].left = 40;
  assert.strictEqual(startled(state, true), false);
  state.covers[0].left = 0;
  state.pos = TILE * 2.5;
  assert.strictEqual(startled(state, true), false);
  state.pos = TILE * 1.5;
  state.ended = 'caught';
  assert.strictEqual(startled(state, true), false);
});

test('the teaching line has done its work after half a second of creeping under a noise and a whole second of quiet in one piece', () => {
  const house = left => ({ covers: [{ kind: 'fan', left }] });
  const go = (seen, left, holding, ticks) => { for (let i = 0; i < ticks; i++) seen = lesson(seen, house(left), holding); return seen; };
  let seen = go(go({ crept: 0, stood: 0 }, 0, false, 200), 0, true, 200);
  assert.deepStrictEqual(seen, { crept: 0, stood: 0 });
  seen = go(seen, 50, true, 1);
  assert.deepStrictEqual(go(seen, 0, false, 200), { crept: 1, stood: 0 });
  seen = go(seen, 50, true, LESSON.crept - 2);
  assert.deepStrictEqual(go(seen, 0, false, 200), { crept: LESSON.crept - 1, stood: 0 });
  seen = go(seen, 50, true, 40);
  assert.deepStrictEqual(go(seen, 50, false, 200), { crept: LESSON.crept, stood: 0 });
  seen = go(seen, 0, false, LESSON.stood - 1);
  assert.ok(!taught(seen) && seen.stood == LESSON.stood - 1);
  assert.deepStrictEqual(go(seen, 50, false, 1).stood, 0);
  assert.deepStrictEqual(go(seen, 0, true, 1).stood, 0);
  seen = go(seen, 0, false, 1);
  assert.ok(taught(seen));
  assert.ok(taught(go(go(seen, 50, true, 50), 0, true, 50)));
});

test('a sound word stays between the top bar and the strip, away from the edges, and off the word before it', () => {
  assert.deepStrictEqual(within([200, 300], 390, 180, 600), [200, 300]);
  assert.deepStrictEqual(within([200, 40], 390, 180, 600), [200, 194]);
  assert.deepStrictEqual(within([-30, 700], 390, 180, 600), [44, 586]);
  assert.deepStrictEqual(within([800, 250], 390, 180, 600), [346, 250]);
  assert.deepStrictEqual(within([50, 50], 60, 180, 100), [44, 194]);
  assert.deepStrictEqual(apart([[200, 100], [420, 100], [230, 110], [260, 105]]), [[200, 100], [420, 100], [230, 122], [260, 144]]);
  assert.deepStrictEqual(apart([[200, 100], [200, 130]]), [[200, 100], [200, 130]]);
  assert.deepStrictEqual(apart([[200, 100], [210, 100], [220, 100]]), [[200, 100], [210, 122], [220, 144]]);
  assert.deepStrictEqual(apart([[200, 130], [210, 100], [220, 110]]), [[200, 130], [210, 100], [220, 152]]);
  assert.deepStrictEqual(apart([]), []);
});
