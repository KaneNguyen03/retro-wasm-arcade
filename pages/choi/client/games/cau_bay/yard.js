import { LANES, MOST, laneX } from './rules.js';
import { settle } from '../../settle.js';
import { C, PI, S2, T, ball, box, cyl, ext, kit, tor } from '../../../../shared/client/parts.js';
import { part } from './people.js';
import { UNIT, bagAt, dropped, fallen, plumb, shade } from './view.js';

const GROUND = 0xe6c9a0, COURT = 0xd98f63, CHALK = 0xfff8ea, WALL = 0xf4cf6b, TRIM = 0xfff3d6, DOOR = 0x3f8a77, PANE = 0xbfe3ee, ROOF = 0xc2553d;
const BARK = 0x7a5238, LEAF = 0x5f9e4a, BLOOM = 0xe2452f, STONE = 0xcdbfae, RUBBER = 0x2b2431, QUILL = 0xfff8ea, LEATHER = 0x8a5a3a;
const PLUMES = [0xf0568c, 0x49b265, 0xf5c542];
const BAGS = [0x3f7fc4, 0xe0603f, 0x59a95a, 0xf0b53a, 0x9a6bc0, 0xe583a6, 0x3aa6a0];
const k = kit(3);

const slab = (w, h, d) => C(`cb-slab${[w, h, d]}`, () => new T.BoxGeometry(w, h, d));

export const bag = (parent, color, at = [0, 0, 0]) => part(parent, at, g => {
  k.A(g, box(1.1, .43, .5, .1), color, [0, .225, 0]);
  k.F(g, slab(1.02, .2, .06), TRIM, [0, .31, .25]);
  for (const s of S2) {
    k.F(g, slab(.1, .24, .05), LEATHER, [s * .28, .24, .285]);
    k.N(g, slab(.13, .07, .04), 0xe2b063, [s * .28, .15, .31]);
  }
  k.F(g, slab(.26, .07, .07), LEATHER, [0, .465, 0]);
});

export const shuttlecock = parent => part(parent, [0, 0, 0], g => {
  for (const [i, r] of [.13, .12, .11].entries()) k.F(g, cyl(r, r, .03, 14), i == 1 ? BLOOM : RUBBER, [0, .015 + .034 * i, 0]);
  k.F(g, cyl(.03, .045, .14, 8), QUILL, [0, .17, 0]);
  PLUMES.forEach((color, i) => {
    const turn = k.grp(g, [0, .2, 0], [0, i * 2.094, 0]);
    k.F(turn, ext('cb-plume', [[-.02, 0], [.02, 0], [.11, .2], [.1, .36], [0, .44], [-.1, .36], [-.11, .2]], .025, .01), color, [0, 0, .05], { r: [.38, 0, 0] });
  });
});

function tree(parent, at, size) {
  part(parent, at, g => {
    k.F(g, cyl(.14, .24, 2.1, 10), BARK, [0, 1.05, 0]);
    k.F(g, cyl(.07, .1, 1, 8), BARK, [.35, 2, 0], { r: [0, 0, -.8] });
    for (const [x, y, z, r] of [[0, 2.7, 0, .85], [.8, 2.5, .1, .6], [-.75, 2.45, .1, .62], [.1, 3.1, -.2, .6]]) k.A(g, ball(r, 14), LEAF, [x, y, z], { s: [1.15, .62, 1] });
  }).scale.setScalar(size);
}

function school(parent) {
  part(parent, [0, 0, -9.4], g => {
    k.A(g, box(17, 3.1, 1, .04), WALL, [0, 1.55, 0]);
    k.F(g, box(17.2, .28, 1.2, .04), TRIM, [0, .14, .05]);
    k.A(g, box(17.8, .3, 1.9, .05), ROOF, [0, 3.2, .3]);
    for (const x of [-6.2, -2.1, 2.1, 6.2]) {
      k.F(g, box(1.15, 2.1, .1, .02), DOOR, [x, 1.3, .52]);
      for (const s of S2) k.N(g, box(.4, .7, .04, .01), PANE, [x + s * .25, 1.75, .58]);
    }
    for (const x of [-4.15, 0, 4.15]) {
      k.F(g, box(1.7, 1.15, .08, .02), TRIM, [x, 1.75, .52]);
      for (const s of S2) k.N(g, box(.7, .95, .04, .01), PANE, [x + s * .39, 1.75, .57]);
    }
  });
}

function ground(parent) {
  part(parent, [0, 0, 0], g => {
    k.N(g, box(44, .1, 40, .01), GROUND, [0, -.06, 0]);
    k.N(g, box(6.9, .04, 11.6, .01), COURT, [0, 0, 0]);
    for (const s of S2) {
      k.N(g, box(.08, .02, 11, .004), CHALK, [s * 3.2, .025, 0]);
      k.N(g, box(6.48, .02, .08, .004), CHALK, [0, .025, s * 5.5]);
      k.N(g, box(6.4, .02, .05, .004), CHALK, [0, .025, s * 2]);
    }
    for (const [x, z] of [[-5, -5.4], [5, -5.4]]) {
      k.F(g, box(1.7, .1, .5, .03), STONE, [x, .42, z]);
      for (const s of S2) k.F(g, box(.16, .4, .4, .02), STONE, [x + s * .6, .2, z]);
    }
  });
  tree(parent, [-5.6, 0, -6.6], 1.15);
  tree(parent, [6.1, 0, -6.9], 1);
}

const flat = (parent, make) => part(parent, [0, .05, 0], make);

export function yard(scene) {
  const root = k.grp(scene);
  school(root);
  ground(root);
  const piles = Array.from({ length: LANES }, (_, i) => Array.from({ length: MOST }, (_, n) => {
    const one = bag(root, BAGS[(i * 3 + n * 2) % BAGS.length], bagAt(i, n));
    one.rotation.y = .09 * ((i * 5 + n * 3) % 3 - 1);
    return one;
  }));
  const loose = BAGS.map(color => bag(root, color)), shown = Array(LANES).fill(-1), since = Array(LANES).fill(99);
  const cock = shuttlecock(root);
  const spot = flat(root, g => k.N(g, cyl(.16, .16, .01, 16), 0x6d4634));
  const line = flat(root, g => k.N(g, cyl(.03, .03, 1, 6), CHALK, [0, .5, 0], { e: 1 }));
  const target = flat(root, g => k.N(g, tor(1, .07), CHALK, [0, 0, 0], { r: [PI / 2, 0, 0], e: 1 }));
  const close = flat(root, g => k.N(g, tor(1, .1), 0xffd23f, [0, 0, 0], { r: [PI / 2, 0, 0], e: 1 }));
  const good = flat(root, g => {
    k.N(g, tor(.34, .06), 0x2f9e4f, [0, 0, 0], { r: [PI / 2, 0, 0], e: 1 });
    k.N(g, cyl(.14, .14, .02, 16), 0x2f9e4f, [0, 0, 0], { e: 1 });
  });
  const bad = part(root, [0, 0, 0], g => {
    for (const s of S2) k.F(g, box(.62, .13, .08, .02), 0xd62f2f, [0, 0, 0], { r: [0, 0, s * PI / 4], e: 1 });
  });
  settle(root);
  let falling = null;

  return {
    root,
    bags(columns, knocked, way, ticks) {
      const fell = columns[knocked] < shown[knocked];
      columns.forEach((count, i) => {
        if (shown[i] >= 0 && count > shown[i]) since[i] = 0;
        since[i] += ticks;
        shown[i] = count;
        piles[i].forEach((one, n) => {
          one.visible = n < count;
          one.position.y = bagAt(i, n)[1] + (n == count - 1 ? dropped(since[i]) : 0);
        });
      });
      if (fell) {
        const n = columns[knocked];
        falling = { way, lane: knocked, age: 0, n, one: loose[(knocked * 3 + n * 2) % BAGS.length] };
      }
      for (const one of loose) one.visible = false;
      if (!falling) return;
      falling.age += ticks;
      const { y, z, turn } = fallen(falling.age), [x, high] = bagAt(falling.lane, falling.n);
      falling.one.visible = falling.age < 70;
      falling.one.position.set(x, high * (1 - Math.min(falling.age / 40, 1)) + y, falling.way * z);
      falling.one.rotation.x = falling.way * turn;
      if (falling.age >= 70) falling = null;
    },
    shuttle([x, y, z], time, flying, mine) {
      cock.position.set(x, y + .04, z);
      cock.rotation.set(flying ? .25 * Math.sin(time * 9) : 0, time * (flying ? 9 : 0), 0);
      if (!flying && y < .05) cock.rotation.z = 1.35;
      spot.position.set(x, .05, z);
      spot.scale.setScalar(shade(y));
      line.visible = flying && plumb(y, mine);
      line.position.set(x, .05, z);
      line.scale.y = y;
    },
    marks(landing, kick) {
      target.visible = !!landing && !landing.near;
      close.visible = !!landing && landing.near;
      if (landing) for (const one of [target, close]) {
        one.position.set(landing.at[0], .05, landing.at[1]);
        one.scale.set(landing.size, 1, landing.size);
      }
      good.visible = !!kick?.clear;
      bad.visible = !!kick && !kick.clear;
      if (!kick) return;
      good.position.set(kick.to[0] / UNIT, .06, kick.to[1] / UNIT);
      bad.position.set(laneX(kick.lane) / UNIT, bagAt(0, shown[kick.lane])[1] + .5, .3);
    },
  };
}
