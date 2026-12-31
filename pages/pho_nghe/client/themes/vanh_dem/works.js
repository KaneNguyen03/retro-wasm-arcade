import { S2, PI, ball, box, cyl, ext, holes, oct, rail, ringPts, tor } from '../../parts.js';

export const LAMP = 0xffd98a, STEEL = 0x596377, PLATE = 0x3a4252, DARK = 0x1b1f29, JET = 0x8fe6ff, WARN = 0xff5a3c;

export const lamps = (k, g, [x, y, z], s = 1, c = LAMP) => {
  for (const i of [-1, 0, 1]) k.N(g, box(.10 * s, (i ? .30 : .42) * s, .06, .01), c, [x + i * .20 * s, y, z], { e: 1 });
};
export const slope = (k, g, [x, y, z], [w, top, h, d], c, o) => k.A(g, ext(`slope${[w, top, h, d]}`, [[-w / 2, 0], [w / 2, 0], [top / 2, h], [-top / 2, h]], d, .04), c, [x, y, z], o);
export const mast = (k, g, [x, y, z], h, c = STEEL, light = LAMP) => {
  k.F(g, cyl(.05, .10, h, 6), c, [x, y + h / 2, z]);
  for (const e of [.62, .82]) k.F(g, box(.46, .05, .05, .01), c, [x, y + h * e, z]);
  k.N(g, ball(.11, 10), light, [x, y + h + .06, z], { e: 1 });
};
export const crate = (k, g, [x, y, z], s, c, turn = 0) => {
  const q = k.grp(g, [x, y, z], [0, turn, 0], s);
  k.A(q, box(.9, .6, .7, .05), c, [0, .3, 0]);
  for (const e of [-.26, .26]) k.F(q, box(.10, .66, .76, .02), DARK, [e, .3, 0]);
};
export const lander = (k, g, p, s, c, r = [0, 0, 0]) => {
  const q = k.grp(g, p, r, s);
  k.A(q, ext('barge', [[-2.0, .55], [-1.5, -.20], [1.3, -.20], [2.3, .75], [1.5, .55]], .9, .06), PLATE, [0, 0, 0], { r: [0, -PI / 2, 0] });
  k.A(q, box(.86, .34, 1.7, .08), c, [0, .66, -.4]);
  k.F(q, box(.70, .30, .60, .06), DARK, [0, .78, .66]);
  lamps(k, q, [0, .80, .98], .8);
  for (const x of S2) for (const z of [-1.0, .75]) {
    k.F(q, box(.50, .12, .20, .03), STEEL, [x * .72, .40, z]);
    k.A(q, tor(.44, .11), c, [x * 1.22, .40, z], { r: [PI / 2, 0, 0] });
    k.N(q, cyl(.32, .32, .05, 16), JET, [x * 1.22, .36, z], { e: 1 });
  }
};
export const pad = (k, q, w, d, tint) => {
  k.N(q, box(w, .05, d, .01), 0x232936, [0, .04, 0]);
  k.N(q, holes('padring', ringPts(.98, 28), [ringPts(.82, 28)], .02, .001), tint, [0, .08, -.45], { r: [-PI / 2, 0, 0], e: 1 });
  for (const x of S2) for (const z of [-1.5, .62]) k.N(q, box(.34, .05, .10, .01), tint, [x * .95, .08, z], { e: 1 });
  lander(k, q, [0, .30, -.45], .50, tint);
};
export const deck = (k, q, w, d, a, b) => {
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) k.N(q, box(w / 2 - .07, .02, d / 3 - .07, .004), (i + j) % 2 ? a : b, [(i - .5) * w / 2, .065, (j - 1) * d / 3]);
};
export const bunker = (k, g, level, own, wall, gear) => {
  for (let i = 0; i < level; i++) {
    const w = 2.0 - i * .34, y = i * .86;
    slope(k, g, [0, y, 0], [w, w - .34, .70, 1.5 - i * .22], i % 2 ? PLATE : wall);
    k.A(g, box(w - .16, .18, 1.62 - i * .22, .04), own, [0, y + .77, 0]);
    k.F(g, box(.92, .44, .10, .03), DARK, [0, y + .36, .78 - i * .11]);
    lamps(k, g, [0, y + .36, .85 - i * .11], .8);
  }
  for (const s of S2) k.F(g, box(.22, .40, .22, .03), STEEL, [s * 1.12, .20, .66]);
  gear(k, k.grp(g, [0, level * .86, 0]), own, level);
};
export const stronghold = (k, g, own, wall, gear) => {
  const q = k.grp(g, [0, 0, -.45], [0, 0, 0], .9);
  k.A(q, oct(2.1, .30, 1.95), DARK, [0, .15, 0]);
  k.A(q, oct(1.75, 1.3, 1.35), wall, [0, .95, 0]);
  k.A(q, oct(1.52, .24), own, [0, 1.70, 0]);
  k.A(q, oct(1.20, 1.0, .90), PLATE, [0, 2.30, 0]);
  k.A(q, oct(1.10, .22), own, [0, 2.88, 0]);
  for (const s of S2) {
    slope(k, q, [s * 1.62, .28, .55], [.70, .36, 1.7, .70], wall);
    k.A(q, box(.50, .16, .80, .04), own, [s * 1.62, 2.06, .55]);
    k.N(q, box(.12, .60, .06, .01), LAMP, [s * 1.62, 1.10, .93], { e: 1 });
  }
  k.F(q, box(1.10, .84, .14, .04), DARK, [0, .86, 1.52], { r: [-.30, 0, 0] });
  lamps(k, q, [0, .92, 1.64], 1.5);
  lamps(k, q, [0, 2.34, 1.04], 1.2);
  rail(k, q, 1.5, [0, 1.80, 1.35], 0, STEEL, { h: .22 });
  gear(k, k.grp(q, [0, 2.98, 0], [0, 0, 0], 1.1), own, 4);
};
