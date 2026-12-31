import { S2, PI, arch, ball, box, cyl, ext, flag, gwin, holes, oct, rng } from '../../parts.js';

const CREAM = 0xf4e3bf, WOOD = 0x9a6a3e, ROOF = 0xc9573c, LAMP = 0xffd27a, LEAF = 0x5fa85a, POND = 0x5fb8c4;
const FRUIT = [0xf2a03a, 0xe0564a, 0x8cc152];

const awning = (k, g, [x, y, z], w, c) => {
  const n = 6;
  for (let i = 0; i < n; i++) k.F(g, box(w / n, .07, .62, .02), i % 2 ? CREAM : c, [x + (i + .5 - n / 2) * w / n, y, z], { r: [.42, 0, 0] });
};
const stall = (k, g, p, s, c) => {
  const q = k.grp(g, p, [0, 0, 0], s);
  k.A(q, box(1.7, .5, .7, .04), WOOD, [0, .25, .2]);
  FRUIT.forEach((f, i) => { for (const dx of [-.14, .02, .16]) k.F(q, ball(.12, 10), f, [(i - 1) * .52 + dx, .58, .24]); });
  for (const a of S2) k.F(q, cyl(.05, .05, 1.5, 8), WOOD, [a * .8, .75, .45]);
  awning(k, q, [0, 1.5, .3], 1.9, c);
};
const roof = (k, g, y, w, d, c) => {
  k.A(g, ext(`mroof${w.toFixed(2)}`, [[-w * .64, 0], [w * .64, 0], [w * .56, .16], [w * .28, .62], [-w * .28, .62], [-w * .56, .16]], d, .03), c, [0, y, 0]);
  k.F(g, box(w * .66, .12, d * .3, .04), CREAM, [0, y + .66, 0]);
};
const lamps = (k, g, y, w, z) => {
  for (let i = -1; i <= 1; i++) k.N(g, ball(.11, 12), LAMP, [i * w / 2.6, y, z], { e: 1, s: [1, 1.2, 1] });
};

export const market = {
  id: 'market', glow: 0xf0b95c, name: { en: 'Old Market', vi: 'Chợ Cũ' },
  city: { en: ['Fruit', 'Rice', 'Tea', 'Noodle', 'Sweet Soup'], vi: ['Trái Cây', 'Gạo', 'Trà', 'Bún', 'Chè'] },
  ground: 0xd9bd8c, spot: 0xe8d2a6, body: 0xa9764a, rim: 0xf0b95c, deck: 0xf2e2c0, seaTag: 0x24788a,
  mini(k, g) {
    [[-3.6, 0, 1.3], [0, .4, 1.5], [3.6, 0, 1.3]].forEach(([x, z, s], i) => stall(k, g, [x, 0, z], s, [ROOF, 0x3f8fb8, LEAF][i]));
    for (const x of [-1.8, 1.8]) flag(k, g, [x, 0, 1.2], 0xf0b95c, 1.6);
  },
  floor(k, q, w, d) {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) k.N(q, box(w / 4 - .05, .02, d / 4 - .05, .004), (i * 3 + j) % 4 ? 0xeedcb6 : 0xe0bd86, [(i - 1.5) * w / 4, .065, (j - 1.5) * d / 4]);
  },
  sea(k, q, w, d) {
    const R = rng(41);
    k.N(q, box(w, .05, d, .01), POND, [0, .04, 0], { e: 1 });
    for (let i = 0; i < 9; i++) k.F(q, cyl(.2, .2, .03, 12), LEAF, [(R() - .5) * w * .8, .08 + i * .001, (R() - .62) * d * .7]);
    for (const [x, z] of [[-.7, -1], [.6, -.8]]) {
      k.F(q, ball(.16, 12), 0xf7a8c4, [x, .2, z], { s: [1, .8, 1] });
      k.N(q, ball(.07, 8), LAMP, [x, .33, z], { e: 1 });
    }
  },
  house(k, g, level, own) {
    for (let i = 0; i < level; i++) {
      const w = 1.65 - i * .22, y = i * 1.02, d = 1.2;
      k.A(g, box(w, .9, d, .04), CREAM, [0, y + .45, 0]);
      for (const s of S2) k.F(g, cyl(.07, .07, .9, 8), WOOD, [s * w / 2, y + .45, d / 2]);
      if (i) for (const s of S2) k.N(g, box(.32, .4, .05, .05), LAMP, [s * w * .22, y + .46, d / 2 + .01], { e: 1 });
      else gwin(k, g, .64, .74, [0, .02, d / 2 + .02], { c: WOOD, glow: LAMP, t: .07 });
      awning(k, g, [0, y + .94, d / 2 + .18], w + .1, own);
    }
    const w = 1.65 - (level - 1) * .22;
    roof(k, g, level * 1.02 - .08, w, 1.3, own);
    lamps(k, g, level * 1.02 - .28, w, .96);
    if (level > 2) stall(k, g, [1.1, 0, .5], .55, own);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .85);
    k.A(q, box(3.9, .26, 2.9, .05), WOOD, [0, .13, 0]);
    k.A(q, box(3.3, 1.35, 2.0, .05), CREAM, [0, .93, -.1]);
    for (const x of [-1.05, 0, 1.05]) k.F(q, holes('mgate', arch(.9, 1.15), [arch(.62, .95, 0, -.02)], .16, .02), x ? WOOD : own, [x, .28, .95]);
    for (const x of [-1.05, 0, 1.05]) k.N(q, ext('mglow', arch(.6, .92), .02, .001), LAMP, [x, .28, .93], { e: 1 });
    roof(k, q, 1.62, 3.4, 2.3, own);
    k.A(q, box(1.7, 1.0, 1.3, .05), CREAM, [0, 2.75, -.1]);
    k.F(q, cyl(.36, .36, .1, 24), WOOD, [0, 2.8, .58], { r: [PI / 2, 0, 0] });
    k.N(q, cyl(.29, .29, .12, 24), 0xfffaf0, [0, 2.8, .58], { r: [PI / 2, 0, 0], e: 1 });
    k.N(q, box(.05, .24, .03, .01), 0x3a2a20, [0, 2.89, .66]);
    k.N(q, box(.18, .05, .03, .01), 0x3a2a20, [.08, 2.8, .66]);
    roof(k, q, 3.2, 1.8, 1.6, own);
    k.F(q, oct(.12, .5, .04), LAMP, [0, 4.2, 0]);
    lamps(k, q, 1.45, 3.2, 1.25);
    for (const s of S2) stall(k, q, [s * 1.55, .24, 1.1], .6, own);
  },
};
