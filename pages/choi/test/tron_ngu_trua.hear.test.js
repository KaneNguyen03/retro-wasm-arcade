import assert from 'node:assert';
import test from 'node:test';
import { LEVELS, breathe, hear, snore } from '../client/games/tron_ngu_trua/hear.js';
import { FULL, WARN } from '../client/games/tron_ngu_trua/rules.js';

const cover = (kind, left) => ({ kind, left, warn: left <= WARN ? left : 0, off: left ? 0 : 99 });
const house = ({ fan = 0, cicadas = 0, bike = 0, stir = 0, ended = '' } = {}) => ({ stir, ended, covers: [cover('fan', fan), cover('cicadas', cicadas), cover('bike', bike)] });
const KNOWN = { fan: 120, cicadas: 90, bike: 180 };

test('a quiet house sounds of grandmother alone, so the silence is clear', () => {
  const h = hear(house(), KNOWN, false);
  assert.deepStrictEqual([h.fan.level, h.fan.tick, h.cicadas.level, h.bike.level, h.step], [0, 0, 0, 0, 0]);
  assert.ok(h.breath.level > 0 && h.breath.level <= LEVELS.breath);
});

test('the fan hums at one level and its blades tick slower through the last half second', () => {
  const running = hear(house({ fan: 100 }), KNOWN, false), ending = hear(house({ fan: 15 }), KNOWN, false), last = hear(house({ fan: 1 }), KNOWN, false);
  assert.deepStrictEqual([running.fan.level, running.fan.tick, running.fan.pitch], [LEVELS.fan, 9, 1]);
  const warned = hear(house({ fan: WARN }), KNOWN, false).fan;
  assert.ok(Math.abs(warned.level - .7 * LEVELS.fan) < 1e-9 && warned.pitch == 1 && ending.fan.pitch < 1 && last.fan.pitch >= .55);
  assert.ok(ending.fan.tick < running.fan.tick && last.fan.tick < ending.fan.tick && last.fan.tick >= 3);
  assert.ok(ending.fan.level < running.fan.level && last.fan.level > 0);
});

test('the cicadas thin out before they stop', () => {
  const full = hear(house({ cicadas: 80 }), KNOWN, false), ending = hear(house({ cicadas: 10 }), KNOWN, false);
  assert.deepStrictEqual([full.cicadas.level, full.cicadas.thin], [LEVELS.cicadas, 0]);
  assert.ok(ending.cicadas.thin > .6 && ending.cicadas.level < full.cicadas.level / 2);
  assert.ok(Math.abs(hear(house({ cicadas: WARN }), KNOWN, false).cicadas.level - .7 * LEVELS.cicadas) < 1e-9);
});

test('the motorbike comes, passes and leaves, falls in pitch as it goes, and is the loudest thing in the house', () => {
  const at = left => hear(house({ bike: left }), KNOWN, false).bike;
  const [coming, passing, leaving] = [170, 90, 10].map(at);
  assert.ok(coming.level < passing.level && leaving.level < passing.level && coming.level > 0 && leaving.level > 0);
  assert.ok(coming.pitch > passing.pitch && passing.pitch > leaving.pitch);
  assert.ok(Math.abs(passing.level - LEVELS.bike) < 1e-9);
  assert.ok(Object.entries(LEVELS).every(([kind, level]) => kind == 'bike' || level < LEVELS.bike));
});

test('grandmother breathes evenly while the meter is low, unevenly from a third, and mumbles near the top', () => {
  const at = share => hear(house({ stir: share * FULL }), KNOWN, false).breath;
  assert.deepStrictEqual([at(0).uneven, at(.25).uneven, at(.25).mumble, at(.6).mumble], [0, 0, 0, 0]);
  assert.ok(at(.5).uneven > 0 && at(.8).uneven == 1 && at(.8).mumble > 0 && at(.96).mumble == 1);
  assert.ok(at(.9).rate > at(.1).rate && at(.9).level > at(.1).level && at(1).level <= LEVELS.breath);
  assert.deepStrictEqual(hear(house({ stir: FULL, ended: 'caught' }), KNOWN, false).breath, { level: 0, rate: 0, uneven: 0, mumble: 0 });
});

test('bare feet are soft under cover, louder without it, and silent when the child stands or the run is over', () => {
  const covered = hear(house({ fan: 90 }), KNOWN, true).step, bare = hear(house(), KNOWN, true).step;
  assert.ok(covered > 0 && bare > covered * 2 && bare == LEVELS.step);
  assert.deepStrictEqual([hear(house(), KNOWN, false).step, hear(house({ ended: 'time' }), KNOWN, true).step], [0, 0]);
});

test('a snore is a rumble in, a pause, air out and a pause; an uneven breath changes its pace', () => {
  assert.ok(snore(.2).rumble > .9 && snore(.2).air > 0);
  assert.deepStrictEqual([snore(.47), snore(.96), snore(3.47)], [{ rumble: 0, air: 0 }, { rumble: 0, air: 0 }, { rumble: 0, air: 0 }]);
  assert.ok(snore(.72).rumble == 0 && snore(.72).air > .5);
  for (let p = 0; p < 2; p += .01) assert.ok(snore(p).rumble >= 0 && snore(p).rumble <= 1 && snore(p).air >= 0 && snore(p).air <= 1);
  let even = 0, uneven = 0;
  const paces = new Set();
  for (let i = 0; i < 600; i++) {
    even = breathe(even, { rate: .3, uneven: 0 }, 1 / 60);
    const before = uneven;
    uneven = breathe(uneven, { rate: .3, uneven: 1 }, 1 / 60);
    assert.ok(uneven > before);
    paces.add(Math.round((uneven - before) * 6000));
  }
  assert.ok(Math.abs(even - 3) < 1e-9 && paces.size > 3);
});

test('an ended run is a house without noise, whatever was on when it ended', () => {
  for (const ended of ['caught', 'time']) {
    const h = hear(house({ fan: 100, cicadas: 80, bike: 90, stir: FULL, ended }), KNOWN, true);
    assert.deepStrictEqual([h.fan.level, h.fan.tick, h.cicadas.level, h.bike.level, h.breath.level, h.step], [0, 0, 0, 0, 0, 0]);
  }
});
