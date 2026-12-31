import { S2, PI, ball, box, cyl, ext, flag, lathe, rng, tor } from '../../parts.js';
import { CREAM, WOOD, door, lights, palm } from './village.js';

const SAND = 0xf0d28e, DEEP = 0xe0b866, WALL = 0xfff3d9, LEAF = 0xc9a65a, SHELL = 0xf7b9a6;

const thatch = (k, g, y, r, own) => {
  k.A(g, cyl(.1, r * 1.3, .62, 22), LEAF, [0, y + .31, 0]);
  k.F(g, cyl(r * 1.18, r * 1.32, .1, 22), 0xb08a42, [0, y + .06, 0]);
  k.F(g, ball(.14, 12), own, [0, y + .66, 0]);
};
const shell = (k, g, p, s) => {
  for (let i = -2; i <= 2; i++) k.F(g, ball(.16, 10), i % 2 ? SHELL : CREAM, [p[0] + i * .09 * s, p[1] + .12 * s, p[2]], { s: [.5 * s, (1.3 - Math.abs(i) * .2) * s, .4 * s], r: [0, 0, i * -.28] });
};
const pineapple = (k, g, p, s) => {
  k.F(g, ball(.18, 12), 0xe9a93a, [p[0], p[1] + .2 * s, p[2]], { s: [s, 1.35 * s, s] });
  for (const a of [-.5, 0, .5]) k.F(g, cyl(.005, .06, .26, 6), 0x5a9a4a, [p[0] - Math.sin(a) * .1 * s, p[1] + .52 * s, p[2]], { r: [0, 0, a], s });
};
const mill = (k, g, own) => {
  k.A(g, lathe('mill', [[0, 0], [1.05, 0], [.92, 1.4], [.72, 2.9], [0, 2.9]], 26), WALL);
  for (const [y, r] of [[.1, 1.08], [1.4, .95], [2.85, .76]]) k.F(g, tor(r, .05), own, [0, y, 0], { r: [PI / 2, 0, 0] });
  k.A(g, cyl(.06, .9, .85, 24), LEAF, [0, 3.3, 0]);
  const q = k.grp(g, [0, 2.75, .98], [0, 0, .35]);
  k.F(q, cyl(.16, .16, .24, 14), WOOD, [0, 0, 0], { r: [PI / 2, 0, 0] });
  for (let i = 0; i < 4; i++) {
    const arm = k.grp(q, [0, 0, .06], [0, 0, i * PI / 2]);
    k.F(arm, box(.07, 1.6, .06, .01), WOOD, [0, .85, 0]);
    k.A(arm, box(.42, 1.15, .04, .02), i % 2 ? own : CREAM, [.24, 1.02, 0]);
  }
};

export const dunes = {
  id: 'dunes', glow: 0xe8bd5a, name: { en: 'Sand Hills', vi: 'Đồi Cát' },
  city: { en: ['Seashell', 'Pineapple', 'Breeze', 'Well', 'Lookout'], vi: ['Sò', 'Dứa', 'Gió', 'Giếng', 'Chòi'] },
  ground: SAND, spot: 0xf7e0a8, body: 0xb98a4a, rim: 0xf2c96a, deck: 0xf7e2b0, seaTag: 0x2f8fa3,
  mini(k, g) {
    [[-4.0, 2.4, .15], [-1.2, 3.0, -.1], [3.6, 2.7, .2]].forEach(([x, h, t]) => palm(k, g, [x, 0, 0], h, t));
    k.A(g, ball(1.6, 20), DEEP, [1.4, -.5, .8], { s: [1.5, .7, .8] });
    shell(k, g, [-2.6, 0, 1.6], 3);
    pineapple(k, g, [4.6, 0, 1.5], 2.6);
  },
  floor(k, q, w, d) {
    const R = rng(3);
    for (let i = 0; i < 8; i++) k.N(q, cyl(.24, .24, .02, 10), i % 2 ? 0xffedc4 : 0xeccf90, [(R() - .5) * w * .75, .062 + i * .0006, (R() - .5) * d * .78], { s: [1.6, 1, .6] });
  },
  sea(k, q, w, d) {
    k.N(q, box(w, .05, d, .01), 0x67c7d3, [0, .04, 0], { e: 1 });
    k.N(q, box(w, .02, d * .34, .01), SAND, [0, .07, -d * .33]);
    k.N(q, box(w, .024, .12, .01), CREAM, [0, .07, -d * .15], { e: 1 });
    palm(k, q, [-.75, .06, -1.15], 1.1);
    shell(k, q, [.35, .08, -1.2], 1.5);
  },
  house(k, g, level, own) {
    for (let i = 0; i < level; i++) {
      const r = .84 - i * .13, y = i * .84;
      k.A(g, box(r * 1.9, .8, r * 1.55, .2), i % 2 ? 0xffe3b0 : WALL, [0, y + .4, 0]);
      if (i) lights(k, g, y + .42, r * 1.9, r * .78);
      else door(k, g, .02, r * .79, own);
    }
    thatch(k, g, level * .84 - .04, .84 - (level - 1) * .13, own);
    palm(k, g, [1.12, 0, -.1], 1.1 + level * .35, -.1);
    pineapple(k, g, [-.95, 0, .72], .9);
    if (level > 1) shell(k, g, [.72, 0, .86], 1.3);
    if (level > 2) flag(k, g, [-1.1, 0, .1], own, 1.1);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .92);
    k.A(q, cyl(1.7, 1.9, .24, 26), DEEP, [0, .12, 0]);
    mill(k, k.grp(q, [0, .24, 0]), own);
    door(k, q, .26, 1.04, own);
    for (const s of S2) palm(k, q, [s * 1.45, .2, .5], 1.9, s * -.14);
    pineapple(k, q, [.95, .24, 1.2], 1.1);
    k.F(q, ext('dmat', [[-.4, -.3], [.4, -.3], [.4, .3], [-.4, .3]], .04, .01), own, [0, .27, 1.45], { r: [-PI / 2, 0, 0] });
  },
};
