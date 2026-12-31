import { S2, PI, ball, box, cyl, flag, rng, tor } from '../../parts.js';
import { LAMP, WOOD, door, lights, roof } from './village.js';

const SNOW = 0xffffff, SHADE = 0xd6e8f2, LOG = 0xa8744a, DARK = 0x7f5636, PINE = 0x3f8f73, ICE = 0x9fd6ec, CARROT = 0xf08a3c, COAL = 0x2b2431;

const pine = (k, g, [x, y, z], h) => {
  k.F(g, cyl(.07 * h, .09 * h, h * .3, 8), DARK, [x, y + h * .15, z]);
  for (const [dy, r] of [[.42, .36], [.66, .28], [.88, .19]]) {
    k.A(g, cyl(.01, r * h, h * .34, 12), PINE, [x, y + dy * h, z]);
    k.F(g, cyl(.01, r * h * .62, h * .16, 12), SNOW, [x, y + (dy + .1) * h, z]);
  }
};
const snowman = (k, g, [x, y, z], s, c) => {
  const q = k.grp(g, [x, y, z], [0, 0, 0], s);
  for (const [h, r] of [[.3, .34], [.76, .25], [1.1, .18]]) k.A(q, ball(1, 16), SNOW, [0, h, 0], { s: r });
  k.F(q, cyl(.005, .05, .24, 8), CARROT, [0, 1.1, .26], { r: [PI / 2, 0, 0] });
  for (const a of S2) k.N(q, ball(.026, 8), COAL, [a * .07, 1.16, .16]);
  k.F(q, tor(.17, .05), c, [0, .96, 0], { r: [PI / 2, 0, 0] });
};
const logs = (k, g, y, w, d) => {
  for (let i = 0; i < 4; i++) k.F(g, box(w + (i % 2) * .08, .2, d + (i % 2) * .08, .08), i % 2 ? LOG : 0xb98556, [0, y + .11 + i * .2, 0]);
};
const snowy = (k, g, y, w, d, h, own) => {
  roof(k, g, y, w, d, h, own, SNOW);
  for (const s of S2) k.F(g, ball(.3, 12), SNOW, [s * w * .3, y + h * .62, d * .2], { s: [w * .75, .5, d * 1.3], r: [0, 0, s * -.75] });
};

export const snow = {
  id: 'snow', glow: 0x6cc4e6, name: { en: 'Snow Hill', vi: 'Đồi Tuyết' },
  city: { en: ['Snowball', 'Salt', 'Pine', 'Mist', 'Cabin'], vi: ['Tuyết', 'Muối', 'Thông', 'Sương', 'Lều'] },
  ground: 0xe3f1f8, spot: 0xf5fbff, body: 0x6f93a8, rim: 0xa9d8ea, deck: 0xf4fafd, seaTag: 0x2f7fa6,
  mini(k, g) {
    [[-4.2, 3.0], [-2.2, 3.8], [3.0, 3.6], [4.8, 2.8]].forEach(([x, h]) => pine(k, g, [x, 0, -.4], h));
    snowman(k, g, [.4, 0, .9], 2.2, 0xe0564a);
  },
  floor(k, q, w, d) {
    const R = rng(5);
    for (let i = 0; i < 6; i++) k.N(q, cyl(.3, .3, .02, 12), SHADE, [(R() - .5) * w * .7, .062 + i * .0006, (R() - .5) * d * .75], { s: [1.4, 1, .7] });
  },
  sea(k, q, w, d) {
    k.N(q, box(w, .05, d, .01), ICE, [0, .04, 0], { e: 1 });
    for (const [x, z, t] of [[-.5, .1, .5], [.4, .5, -.4], [.1, -.3, .2]]) k.N(q, box(.9, .012, .035, .004), SNOW, [x, .07, z], { e: 1, r: [0, t, 0] });
    for (const x of S2) k.F(q, ball(.34, 14), SNOW, [x * w * .36, .06, -1.2], { s: [1.3, .6, 1] });
    snowman(k, q, [0, .06, -1.1], .85, 0xe0564a);
  },
  house(k, g, level, own) {
    k.F(g, cyl(1.12, 1.2, .1, 24), SNOW, [0, .04, 0]);
    for (let i = 0; i < level; i++) {
      const w = 1.55 - i * .2, y = .06 + i * .86;
      logs(k, g, y, w, 1.12);
      if (i) lights(k, g, y + .44, w, .6);
      else door(k, g, y, .60, own);
    }
    const w = 1.55 - (level - 1) * .2, y = .06 + level * .86;
    snowy(k, g, y - .04, w, 1.12, .56, own);
    k.F(g, box(.22, .5, .22, .03), 0xb8603f, [w * .28, y + .55, -.25]);
    k.F(g, box(.28, .1, .28, .03), SNOW, [w * .28, y + .82, -.25]);
    pine(k, g, [-1.1, 0, .1], .9 + level * .3);
    if (level > 1) snowman(k, g, [.95, .04, .68], .55, own);
    if (level > 2) pine(k, g, [1.2, 0, -.2], 1.4);
  },
  hotel(k, g, own) {
    const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .9);
    k.A(q, cyl(1.9, 2.0, .2, 28), SNOW, [0, .1, 0]);
    const steps = [[2.7, 1.7], [1.8, 1.4], [1.05, 1.1]];
    steps.forEach(([w, d], i) => {
      logs(k, q, .2 + i * 1.18, w, d);
      if (i) lights(k, q, .64 + i * 1.18, w, d / 2 + .06);
      else { door(k, q, .2, d / 2 + .06, own); lights(k, q, .66, w * 1.35, d / 2 + .06); }
      snowy(k, q, 1.0 + i * 1.18, w, d, i == 2 ? .75 : .34, own);
    });
    for (const s of S2) {
      pine(k, q, [s * 1.65, .1, .3], 2.0);
      k.N(q, ball(.13, 12), LAMP, [s * .5, .86, 1.0], { e: 1 });
    }
    snowman(k, q, [1.0, .18, 1.25], .7, own);
    flag(k, q, [0, 4.05, 0], own, .8);
    k.F(q, box(.8, .1, .5, .02), WOOD, [0, .22, 1.2]);
  },
};
