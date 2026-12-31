import { T, ball, box, cyl, PI } from '../../parts.js';

export const hammer = (k, g) => {
  k.A(g, cyl(.11, .13, 2.7, 12), 0x8a5a30, [-1.2, 0, 0], { r: [0, 0, PI / 2] });
  k.A(g, box(1.0, 1.7, 1.1, .10), 0xb9c4d0, [-2.45, 0, 0]);
  for (const y of [-.72, .72]) k.F(g, box(1.12, .26, 1.22, .06), 0xffc83c, [-2.45, y, 0]);
};
export const lift = (k, g) => {
  k.A(g, ball(1.25, 22), 0xe0564a, [0, 2.3, 0], { s: [1, 1.08, 1] });
  for (const a of [0, PI / 3, -PI / 3]) k.F(g, new T.TorusGeometry(1.26, .05, 8, 36), 0xfbf1dc, [0, 2.3, 0], { r: [0, a, 0], s: [1, 1.08, 1] });
  for (const x of [-1, 1]) k.F(g, cyl(.03, .03, 1.7, 6), 0x9a6a3e, [x * .4, .5, 0], { r: [0, 0, x * -.24] });
};
