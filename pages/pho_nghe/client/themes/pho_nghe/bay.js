import { S2, ball, beacon, box, cyl, ext, flag, rail, rng, tor } from '../../parts.js';
import { CREAM, WOOD, door, lights, roof } from './village.js';

const SEA = 0x3f9fba, FOAM = 0xcdeef2, BLUE = 0x5fa8cf, SAND = 0xf0dcae, CORAL = 0xe8795f;

const boat = (k, g, p, s, turn, sail) => {
  const q = k.grp(g, p, [0, turn, 0], s);
  k.A(q, ext('bhull', [[-.95, .42], [.95, .42], [.6, 0], [-.6, 0]], .62, .06), WOOD, [0, 0, 0]);
  k.F(q, box(1.9, .08, .76, .03), CREAM, [0, .44, 0]);
  k.F(q, cyl(.04, .05, 1.6, 8), WOOD, [0, 1.2, 0]);
  k.A(q, ext('bsail', [[.08, 0], [.82, .1], [.08, 1.25]], .05, .02), sail, [0, .66, 0]);
  k.F(q, ext('bjib', [[-.08, 0], [-.6, .06], [-.08, 1.0]], .05, .02), CREAM, [0, .66, 0]);
};
const pier = (k, g, w, d, h) => {
  for (const x of S2) for (const z of S2) k.F(g, cyl(.09, .1, h, 8), WOOD, [x * (w / 2 - .14), h / 2, z * (d / 2 - .14)]);
  for (let i = 0; i < 6; i++) k.F(g, box(w, .1, d / 6 - .03, .02), i % 2 ? 0xb98a5a : 0xc99a68, [0, h, (i - 2.5) * d / 6]);
};
const ring = (k, g, p) => {
  k.F(g, tor(.2, .07), CREAM, p);
  for (const a of S2) k.F(g, ball(.09, 10), CORAL, [p[0] + a * .2, p[1], p[2] + .02]);
};

export const bay = {
  id: 'bay', glow: 0x4fb3c9, name: { en: 'Windy Bay', vi: 'Vịnh Gió' },
  city: { en: ['Wave', 'Sail', 'Anchor', 'Buoy', 'Harbour'], vi: ['Sóng', 'Buồm', 'Neo', 'Phao', 'Cảng'] },
  ground: 0x58b4c9, spot: 0x74c5d6, body: 0x8a6a48, rim: 0x5fa8cf, deck: 0xdcb98a, seaTag: 0x1f6f8f,
  mini(k, g) {
    boat(k, g, [-3.2, 0, .3], 1.7, .3, CORAL);
    boat(k, g, [.4, 0, 1.0], 1.3, -.2, 0xf2c14e);
    boat(k, g, [3.8, 0, 0], 1.8, .15, BLUE);
  },
  floor(k, q, w, d) {
    for (let i = 0; i < 6; i++) k.N(q, box(w, .02, d / 6 - .05, .004), i % 2 ? 0xd2ab78 : 0xe4c698, [0, .065, (i - 2.5) * d / 6]);
  },
  sea(k, q, w, d) {
    const R = rng(23);
    k.N(q, box(w, .05, d, .01), SEA, [0, .04, 0], { e: 1 });
    for (let i = 0; i < 8; i++) k.N(q, box(.5, .012, .07, .005), FOAM, [(R() - .5) * w * .75, .07, (R() - .55) * d * .8], { e: 1 });
    boat(k, q, [-.1, .06, -.75], .72, .25, CORAL);
  },
  house(k, g, level, own) {
    pier(k, g, 2.0, 1.8, .34);
    for (let i = 0; i < level; i++) {
      const w = 1.5 - i * .2, y = .4 + i * .86;
      k.A(g, box(w, .82, 1.1, .04), i % 2 ? CREAM : BLUE, [0, y + .41, -.1]);
      if (i) lights(k, g, y + .44, w, .46);
      else door(k, g, y, .47, own);
    }
    const w = 1.5 - (level - 1) * .2, y = .4 + level * .86;
    roof(k, g, y - .02, w, 1.1, .52, own);
    ring(k, g, [.62, .82, .5]);
    if (level > 1) flag(k, g, [-.86, .38, .6], own, .8);
    if (level > 2) boat(k, g, [1.25, .02, .75], .42, .5, CORAL);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .88);
    k.A(q, cyl(1.7, 1.85, .4, 28), SAND, [0, .2, 0]);
    for (let i = 0; i < 4; i++) k.A(q, cyl(.74 - i * .09, .82 - i * .09, .92, 26), i % 2 ? own : CREAM, [0, .86 + i * .92, 0]);
    door(k, q, .42, .82, own);
    k.F(q, cyl(.72, .66, .14, 26), WOOD, [0, 4.14, 0]);
    rail(k, q, .9, [0, 4.2, .56], 0, WOOD, { h: .24, gap: .22 });
    beacon(k, q, [0, 4.2, 0], 1.15, WOOD, 0xffe08a);
    k.A(q, box(1.1, .8, .9, .04), BLUE, [1.05, .8, .35]);
    const side = k.grp(q, [1.05, 0, .35]);
    roof(k, side, 1.18, 1.1, .9, .4, own);
    boat(k, q, [-1.3, .1, 1.05], .62, .3, CORAL);
  },
};
