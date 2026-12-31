import { S2, PI, box, cyl, flag, rng, tor } from '../../parts.js';
import { CREAM, LAMP, WOOD, cloth, door, lights, roof } from './village.js';

const INDIGO = 0x4a63c9, SAFFRON = 0xf2b53a, ROSE = 0xe57a9c, GREEN = 0x6fb58a, WALL = 0xf0dcb4, BEAM = 0x7a5232;
const DYES = [INDIGO, SAFFRON, ROSE, GREEN];

const tub = (k, g, [x, y, z], r, c) => {
  k.A(g, cyl(r, r * .86, r * .9, 20), WOOD, [x, y + r * .45, z]);
  for (const h of [.2, .74]) k.F(g, tor(r * (.88 + h * .12), .03), BEAM, [x, y + r * h, z], { r: [PI / 2, 0, 0] });
  k.N(g, cyl(r * .88, r * .88, .03, 20), c, [x, y + r * .9, z], { e: 1 });
};
const rack = (k, parent, at, w, h, colors, turn = 0, lean = 0) => {
  const g = k.grp(k.grp(parent, at, [0, turn, 0]), [0, 0, 0], [lean, 0, 0]);
  for (const s of S2) k.F(g, cyl(.045, .055, h, 8), BEAM, [s * w / 2, h / 2, 0]);
  k.F(g, cyl(.04, .04, w + .2, 8), BEAM, [0, h, 0], { r: [0, 0, PI / 2] });
  colors.forEach((c, i) => cloth(k, g, [(i + .5 - colors.length / 2) * w / colors.length, h, .02], w / colors.length - .08, h * (.62 + (i % 2) * .14), c));
};

export const dyes = {
  id: 'dyes', glow: 0x6f8fe8, name: { en: 'Dye Yard', vi: 'Xưởng Nhuộm' },
  city: { en: ['Indigo', 'Turmeric', 'Thread', 'Cotton', 'Silk'], vi: ['Chàm', 'Nghệ', 'Tơ', 'Vải', 'Lụa'] },
  ground: 0xd6bd92, spot: 0xe6d2ab, body: 0x8a6a48, rim: 0x8f9fe6, deck: 0xecd9b4, seaTag: 0x3a50b0,
  mini(k, g) {
    rack(k, g, [-2.6, 0, -.9], 3.4, 3.0, [INDIGO, ROSE, SAFFRON], -1.1, -.5);
    rack(k, g, [2.4, 0, -.9], 3.2, 2.6, [GREEN, CREAM, INDIGO], -1.1, -.5);
    [[-3.6, 1.5], [-1.4, 1.8], [1.0, 1.4], [3.4, 1.7]].forEach(([x, z], i) => tub(k, g, [x, 0, z], .72, DYES[i]));
  },
  floor(k, q, w, d) {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) k.N(q, box(w / 4 - .05, .02, d / 5 - .05, .004), (i * 2 + j) % 3 ? 0xe8d3aa : 0xd9be8e, [(i - 1.5) * w / 4, .065, (j - 2) * d / 5]);
  },
  sea(k, q, w, d) {
    const R = rng(19);
    k.N(q, box(w, .05, d, .01), 0x7fb4e0, [0, .04, 0], { e: 1 });
    DYES.forEach((c, i) => k.N(q, cyl(.34, .34, .012, 18), c, [(R() - .5) * w * .6, .07 + i * .001, (R() - .35) * d * .5], { e: 1, s: [1.9, 1, .32] }));
    rack(k, q, [.55, .05, 0], w * .72, 1.05, [INDIGO, SAFFRON, ROSE], -PI / 2, -.5);
  },
  house(k, g, level, own) {
    for (let i = 0; i < level; i++) {
      const w = 1.65 - i * .2, y = i * .9, d = 1.15;
      k.A(g, box(w, .86, d, .03), WALL, [0, y + .43, 0]);
      for (const s of S2) k.F(g, box(.1, .88, .1, .02), BEAM, [s * (w / 2 - .02), y + .44, d / 2]);
      k.F(g, box(w + .08, .09, d + .08, .02), BEAM, [0, y + .88, 0]);
      if (i) lights(k, g, y + .44, w, d / 2 + .01);
      else door(k, g, .02, d / 2 + .02, own);
    }
    roof(k, g, level * .9, 1.65 - (level - 1) * .2, 1.15, .48, own);
    tub(k, g, [-.92, 0, .76], .27, DYES[level]);
    if (level > 1) rack(k, g, [1.2, 0, .5], .7, 1.2, [INDIGO, SAFFRON]);
    if (level > 2) tub(k, g, [.4, 0, 1.0], .22, ROSE);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .86);
    k.A(q, box(3.7, .22, 2.8, .05), WOOD, [0, .11, 0]);
    k.A(q, box(2.7, 1.2, 1.6, .04), WALL, [0, .82, -.35]);
    roof(k, q, 1.42, 2.7, 1.6, .5, own);
    door(k, q, .24, .47, own);
    lights(k, q, .86, 3.6, .47);
    for (const s of S2) k.F(q, cyl(.08, .09, 4.2, 10), BEAM, [s * 1.2, 2.3, .72]);
    for (const [y, c] of [[4.3, [INDIGO, SAFFRON, ROSE]], [3.0, [GREEN, CREAM, INDIGO]]]) {
      k.F(q, cyl(.06, .06, 2.7, 10), BEAM, [0, y, .72], { r: [0, 0, PI / 2] });
      c.forEach((x, i) => cloth(k, q, [(i - 1) * .78, y, .74], .7, .95 + (i % 2) * .16, x));
    }
    DYES.slice(0, 3).forEach((c, i) => tub(k, q, [(i - 1) * 1.15, .22, 1.08], .36, c));
    for (const s of S2) flag(k, q, [s * 1.2, 4.3, .72], own, .7);
    k.N(q, cyl(.12, .12, .2, 12), LAMP, [0, 1.62, .62], { e: 1 });
  },
};
