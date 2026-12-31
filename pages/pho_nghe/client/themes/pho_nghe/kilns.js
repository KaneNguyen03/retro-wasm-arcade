import { S2, PI, arch, ball, box, cyl, ext, flag, gwin, lathe, rail, rng } from '../../parts.js';

const BRICK = 0xb8603f, PALE = 0xd98a5f, STONE = 0xe6d2b0, TILE = 0x8f4a34, GLOW = 0xffb347, WOOD = 0x8a5a34, CLAY = 0xd98d5a, WATER = 0x6fb7c9;

const kiln = (k, g, p, r, own) => {
  const q = k.grp(g, p, [0, 0, 0], r);
  k.A(q, lathe('kiln', [[0, 0], [1, 0], [1.06, .5], [.98, 1.1], [.66, 1.75], [.40, 2.3], [.36, 2.9], [.44, 3.0], [0, 3.0]], 28), BRICK);
  for (const [y, w] of [[.12, 1.05], [.95, 1.04], [1.75, .70], [2.85, .43]]) k.F(q, cyl(w, w, .12, 28), PALE, [0, y, 0]);
  k.F(q, ext('kilnd', arch(.86, 1.0), .22, .02), own, [0, 0, .98]);
  k.N(q, ext('kilng', arch(.52, .7), .24, .002), GLOW, [0, .02, 1.02], { e: 1 });
  for (const s of S2) k.N(q, ball(.10, 12), GLOW, [s * .48, 1.32, .62], { e: 1 });
  return q;
};
const jar = (k, g, p, s, c) => k.F(g, lathe('jar', [[0, 0], [.16, 0], [.26, .22], [.20, .42], [.12, .48], [.17, .56], [0, .56]], 16), c, p, { s });
const logs = (k, g, p) => {
  for (const [x, y] of [[0, .12], [.25, .12], [.5, .12], [.125, .33], [.375, .33]]) k.F(g, cyl(.12, .12, .8, 10), WOOD, [p[0] + x, p[1] + y, p[2]], { r: [PI / 2, 0, 0] });
};

export const kilns = {
  id: 'kilns', glow: 0xf09a5c, name: { en: 'Kiln Lane', vi: 'Lò Gốm' },
  city: { en: ['Clay', 'Firewood', 'Glaze', 'Roof Tile', 'Big Kiln'], vi: ['Đất', 'Củi', 'Men', 'Ngói', 'Lò'] },
  ground: 0xc98f63, spot: 0xdba77c, body: 0x9a5a3c, rim: 0xd98a5f, deck: 0xe9d0a8, seaTag: 0x2f7f95,
  mini(k, g) {
    kiln(k, g, [-2.4, 0, -.6], 1.5, 0x6b3a2a);
    kiln(k, g, [2.6, 0, -.9], 1.2, 0x6b3a2a);
    logs(k, g, [-.4, 0, .9]);
    [[-4.6, 1.3, 1.6], [.9, 1.7, 1.3], [4.7, 1.0, 1.9]].forEach(([x, z, s], i) => jar(k, g, [x, 0, z], s, [CLAY, WATER, STONE][i]));
  },
  floor(k, q, w, d) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) k.N(q, box(w / 3 - .06, .02, d / 4 - .06, .004), (i + j) % 2 ? 0xdcb98c : 0xf0dcb8, [(i - 1) * w / 3, .065, (j - 1.5) * d / 4]);
  },
  sea(k, q, w, d) {
    const R = rng(17);
    k.N(q, box(w, .05, d, .01), WATER, [0, .04, 0], { e: 1 });
    for (let i = 0; i < 7; i++) k.N(q, cyl(.2, .2, .012, 14), 0xa9dbe4, [(R() - .5) * w * .75, .068 + i * .0008, (R() - .6) * d * .7], { e: 1, s: [1.6, 1, .6] });
    [[-.8, -1, 1], [.75, -1.1, .8], [.95, -.2, .7]].forEach(([x, z, s], i) => jar(k, q, [x, .06, z], s, [CLAY, STONE, CLAY][i]));
  },
  house(k, g, level, own) {
    for (let i = 0; i < level; i++) {
      const w = 1.7 - i * .24, d = 1.4 - i * .18, y = i * .95;
      k.A(g, box(w, .86, d, .06), i % 2 ? STONE : PALE, [0, y + .43, 0]);
      k.F(g, box(w + .16, .12, d + .16, .03), TILE, [0, y + .90, 0]);
      if (i) for (const s of S2) k.N(g, box(.3, .34, .05, .04), GLOW, [s * w * .22, y + .46, d / 2 + .01], { e: 1 });
      else gwin(k, g, .74, .72, [0, .06, d / 2 + .02], { c: own, glow: GLOW, t: .08 });
    }
    const y = level * .95, w = 1.7 - (level - 1) * .24;
    k.A(g, box(w * .82, .2, .95, .05), own, [0, y + .1, 0]);
    k.A(g, cyl(.13, .2, .7 + level * .15, 12), BRICK, [-w * .22, y + .5, -.1]);
    if (level > 1) jar(k, g, [w * .22, y + .2, .1], .8, CLAY);
    if (level > 2) logs(k, g, [.72, 0, .55]);
    jar(k, g, [-1.0, 0, .55], .9, WATER);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .9);
    k.A(q, box(3.6, .24, 2.6, .05), STONE, [0, .12, 0]);
    kiln(k, q, [0, .24, 0], 1.42, own);
    for (const s of S2) {
      kiln(k, q, [s * 1.4, .24, .35], .62, own);
      flag(k, q, [s * .95, 2.9, .2], own, 1.1);
    }
    rail(k, q, 1.5, [0, 2.02, 1.35], 0, WOOD, { h: .24 });
  },
};
