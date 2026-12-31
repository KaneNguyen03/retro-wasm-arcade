import { S2, PI, ball, box, cyl, dome, flag, rail, rng, tor } from '../../parts.js';
import { CREAM, LAMP, WOOD, door, lights } from './village.js';

const LEAF = 0x6fb85a, DARK = 0x4f9a4c, PINK = 0xf48fb1, SUN = 0xffd166, LILAC = 0xb79ae0, CORAL = 0xf28a6a, WALL = 0xfff0d6, GLASS = 0xcfeee6;
const BLOOMS = [PINK, SUN, LILAC, CORAL];

const flower = (k, g, [x, y, z], h, s, c) => {
  k.F(g, cyl(.035 * s, .045 * s, h, 7), DARK, [x, y + h / 2, z]);
  for (let i = 0; i < 6; i++) k.F(g, ball(.16, 10), c, [x + Math.cos(i / 3 * PI) * .19 * s, y + h + Math.sin(i / 3 * PI) * .19 * s, z + .02], { s: [s, s, .4 * s] });
  k.F(g, ball(.12, 10), c == SUN ? CORAL : SUN, [x, y + h, z + .06 * s], { s: [s, s, .6 * s] });
};
const tree = (k, g, [x, y, z], h, c = LEAF) => {
  k.F(g, cyl(.1 * h, .14 * h, h * .55, 10), WOOD, [x, y + h * .27, z]);
  for (const [dx, dy, r] of [[0, .82, .36], [-.24, .66, .26], [.25, .68, .27]]) k.A(g, ball(1, 16), c, [x + dx * h, y + dy * h, z], { s: r * h });
  for (const [dx, dy] of [[-.12, .92], [.2, .76], [.02, .68]]) k.F(g, ball(.07, 8), PINK, [x + dx * h, y + dy * h, z + .34 * h], { s: h });
};
const pots = (k, g, y, w, z) => {
  k.F(g, box(w, .14, .2, .03), WOOD, [0, y, z]);
  for (let i = 0; i < 4; i++) k.F(g, ball(.11, 9), BLOOMS[i], [(i - 1.5) * w / 4, y + .13, z + .02]);
};

export const flowers = {
  id: 'flowers', glow: 0xf08fb4, name: { en: 'Flower Wood', vi: 'Rừng Hoa' },
  city: { en: ['Roots', 'Moss', 'Mushroom', 'Leaf', 'Blossom'], vi: ['Rễ', 'Rêu', 'Nấm', 'Lá', 'Hoa'] },
  ground: 0x7fbf6a, spot: 0x98d080, body: 0x6f8a4a, rim: PINK, deck: 0xbfe0a0, seaTag: 0x3f8f7a,
  mini(k, g) {
    tree(k, g, [-3.4, 0, -.5], 3.6);
    tree(k, g, [3.4, 0, -.7], 3.2, 0x8fca6c);
    [[-1.6, 1.4], [-.4, 2.0], [.8, 1.5], [1.9, 1.9]].forEach(([x, h], i) => flower(k, g, [x, 0, .8], h, 2, BLOOMS[i]));
  },
  floor(k, q, w, d) {
    const R = rng(7);
    for (let i = 0; i < 10; i++) k.N(q, cyl(.1, .1, .02, 8), i % 3 ? 0xa6d488 : BLOOMS[i % 4], [(R() - .5) * w * .82, .062 + i * .0005, (R() - .5) * d * .82], { s: i % 3 ? [2.4, 1, 1.6] : 1 });
  },
  sea(k, q, w, d) {
    const R = rng(27);
    k.N(q, box(w, .05, d, .01), 0x7accc8, [0, .04, 0], { e: 1 });
    for (let i = 0; i < 7; i++) k.F(q, cyl(.19, .19, .03, 12), DARK, [(R() - .5) * w * .78, .08 + i * .001, (R() - .55) * d * .7]);
    [[-.8, .7], [-.2, .95], [.5, .75]].forEach(([x, h], i) => flower(k, q, [x, .05, -1.1], h, 1.1, BLOOMS[i]));
  },
  house(k, g, level, own) {
    for (let i = 0; i < level; i++) {
      const w = 1.55 - i * .2, y = i * .88;
      k.A(g, box(w, .84, 1.1, .12), i % 2 ? 0xffe2ea : WALL, [0, y + .42, 0]);
      if (i) { lights(k, g, y + .48, w, .56); pots(k, g, y + .18, w * .8, .64); }
      else door(k, g, .02, .57, own);
    }
    const w = 1.55 - (level - 1) * .2, y = level * .88 - .06;
    k.A(g, dome(1), LEAF, [0, y, 0], { s: [w * .62, .62, .72] });
    k.F(g, tor(1, .07), own, [0, y + .02, 0], { r: [PI / 2, 0, 0], s: [w * .62, .72, 1] });
    flower(k, g, [0, y + .5, .1], .3, .9 + level * .25, BLOOMS[level]);
    [[-.95, .5], [1.0, .62]].forEach(([x, h], i) => flower(k, g, [x, 0, .6], h, .9, BLOOMS[i + 1]));
    if (level > 2) tree(k, g, [1.25, 0, -.2], 1.5);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .88);
    k.A(q, cyl(1.75, 1.85, .22, 28), WOOD, [0, .11, 0]);
    k.A(q, cyl(1.3, 1.36, 1.2, 26), WALL, [0, .82, 0]);
    door(k, q, .24, 1.35, own);
    k.F(q, cyl(1.46, 1.46, .14, 26), own, [0, 1.46, 0]);
    k.A(q, dome(1.32), GLASS, [0, 1.52, 0], { s: [1, 1.1, 1] });
    for (let i = 0; i < 4; i++) k.F(q, tor(1.33, .045, PI), CREAM, [0, 1.52, 0], { r: [0, i * PI / 4, 0], s: [1, 1.1, 1] });
    k.F(q, cyl(.3, .36, .2, 16), own, [0, 3.0, 0]);
    flower(k, q, [0, 3.0, .1], .7, 2.6, PINK);
    for (const s of S2) {
      tree(k, q, [s * 1.6, .1, -.1], 2.0, s < 0 ? LEAF : 0x8fca6c);
      flower(k, q, [s * .95, .2, 1.35], .6, 1.1, s < 0 ? SUN : LILAC);
      k.N(q, ball(.13, 12), LAMP, [s * .7, 1.1, 1.2], { e: 1 });
    }
    rail(k, q, 1.2, [0, 1.52, 1.4], 0, CREAM, { h: .2, gap: .24 });
    flag(k, q, [-.8, 1.5, .9], own, .8);
  },
};
