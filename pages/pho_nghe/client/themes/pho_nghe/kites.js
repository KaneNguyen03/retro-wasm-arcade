import { S2, PI, box, cyl, ball, ext, flag, rail, rng, tor } from '../../parts.js';

const GRASS = 0x8cc66a, STRAW = 0xe8c46a, BAMBOO = 0xc9a24f, WALL = 0xf7ead0, SKY = 0x6fb9e6, DOOR = 0x8a5a34, LAMP = 0xffdf8a;
const SAILS = [0xe8564a, 0x4a9fe0, 0xf2b53a, 0x9a6fd0];

const kite = (k, g, p, s, c, turn = 0) => {
  const q = k.grp(g, p, [-.2, 0, turn], s);
  k.A(q, ext('kite', [[0, .8], [.55, .1], [0, -.8], [-.55, .1]], .05, .02), c);
  k.F(q, box(.05, 1.6, .05, .01), WALL, [0, 0, .06]);
  k.F(q, box(1.1, .05, .05, .01), WALL, [0, .1, .06]);
  for (let i = 0; i < 4; i++) k.F(q, ball(.09, 8), i % 2 ? c : WALL, [Math.sin(i * 1.4) * .14, -1 - i * .26, 0], { s: [1.5, .6, .6] });
};
const pole = (k, g, [x, y, z], h, c, turn) => {
  k.F(g, cyl(.045, .06, h, 8), BAMBOO, [x, y + h / 2, z]);
  kite(k, g, [x, y + h + .45, z], .8, c, turn);
};
const hut = (k, g, y, r, h, own, door) => {
  k.A(g, cyl(r * .94, r, h, 20), WALL, [0, y + h / 2, 0]);
  k.F(g, tor(r * 1.0, .05), BAMBOO, [0, y + .06, 0], { r: [PI / 2, 0, 0] });
  if (door) {
    k.F(g, box(.5, h * .74, .16, .06), own, [0, y + h * .37, r * .95]);
    k.N(g, ball(.05, 8), LAMP, [.15, y + h * .37, r * 1.06], { e: 1 });
  } else for (const s of S2) {
    k.F(g, cyl(.19, .19, .1, 16), DOOR, [s * r * .42, y + h * .55, r * .88], { r: [PI / 2, 0, -s * .45] });
    k.N(g, ball(.14, 12), LAMP, [s * r * .43, y + h * .55, r * .90], { e: 1, s: [1, 1, .6] });
  }
};

export const kites = {
  id: 'kites', glow: 0x8cc66a, name: { en: 'Kite Field', vi: 'Bãi Diều' },
  city: { en: ['Grass', 'Bamboo', 'Paper', 'String', 'Whistle'], vi: ['Cỏ', 'Tre', 'Giấy', 'Dây', 'Sáo'] },
  ground: GRASS, spot: 0xa6d982, body: 0x5f9a4c, rim: 0xf2d45c, deck: 0xb9e08f, seaTag: 0x2b78ad,
  mini(k, g) {
    [[-4.4, 1.6, .3], [-1.6, 2.8, -.2], [1.6, 2.2, .25], [4.3, 3.0, -.3]].forEach(([x, h, turn], i) => pole(k, g, [x, 0, (i % 2) * .9], h, SAILS[i], turn));
  },
  floor(k, q, w, d) {
    const R = rng(5);
    for (let i = 0; i < 9; i++) k.N(q, cyl(.22, .22, .02, 10), i % 2 ? 0xa6d580 : 0xcdeba6, [(R() - .5) * w * .8, .062 + i * .0006, (R() - .5) * d * .8], { s: [1.4, 1, .8] });
  },
  sea(k, q, w, d) {
    const R = rng(13);
    k.N(q, box(w, .05, d, .01), SKY, [0, .04, 0], { e: 1 });
    for (let i = 0; i < 6; i++) k.N(q, cyl(.26, .26, .012, 14), 0xb9e2f7, [(R() - .5) * w * .7, .068 + i * .0008, (R() - .6) * d * .66], { e: 1, s: [1.7, 1, .5] });
    k.F(q, ext('pboat', [[-.6, .3], [.6, .3], [.36, 0], [-.36, 0]], .4, .02), WALL, [-.3, .08, -.9], { r: [0, .4, 0] });
    k.F(q, ext('psail', [[-.3, 0], [.3, 0], [0, .62]], .05, .01), SAILS[0], [-.3, .38, -.9], { r: [0, .4, 0] });
  },
  house(k, g, level, own) {
    for (let i = 0; i < level; i++) {
      const r = .86 - i * .14;
      hut(k, g, i * .92, r, .84, own, !i);
      if (i < level - 1) k.F(g, cyl(r * .92, r * 1.12, .12, 20), STRAW, [0, i * .92 + .88, 0]);
    }
    const r = .86 - (level - 1) * .14, y = level * .92 - .08;
    k.A(g, cyl(.05, r * 1.35, .72, 20), STRAW, [0, y + .36, 0]);
    k.F(g, cyl(.02, r * .55, .32, 20), own, [0, y + .62, 0]);
    pole(k, g, [1.05, 0, .2], .9 + level * .55, own, -.25);
    if (level > 2) pole(k, g, [-1.05, 0, .1], 1.5, SAILS[2], .3);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .85);
    k.A(q, cyl(1.75, 1.85, .26, 28), DOOR, [0, .13, 0]);
    const steps = [[.26, 1.35, 1.2], [1.62, 1.05, 1.0], [2.78, .76, .85]];
    steps.forEach(([y, r, h], i) => {
      hut(k, q, y, r, h, own, !i);
      k.A(q, cyl(r * .72, r * 1.28, .3, 24), i % 2 ? own : STRAW, [0, y + h + .06, 0]);
    });
    k.A(q, cyl(.04, .8, .8, 24), STRAW, [0, 4.1, 0]);
    rail(k, q, 1.6, [0, .26, 1.6], 0, BAMBOO, { h: .3 });
    kite(k, q, [0, 5.3, .1], 1.0, own);
    for (const s of S2) pole(k, q, [s * 1.6, .2, .4], 2.4, s < 0 ? SAILS[1] : SAILS[2], s * -.25);
    flag(k, q, [1.2, .26, 1.2], own, .8);
  },
};
