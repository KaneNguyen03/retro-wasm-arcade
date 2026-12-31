import { box, cyl, PI } from '../../parts.js';
import { DARK, LAMP, PLATE, STEEL, lander } from './works.js';

export const hammer = (k, g) => {
  k.A(g, box(2.3, .34, .40, .06), PLATE, [-1.2, .1, 0]);
  k.F(g, cyl(.10, .10, 1.9, 10), STEEL, [-1.1, -.18, 0], { r: [0, 0, PI / 2] });
  k.A(g, cyl(.52, .52, .9, 8), STEEL, [-2.45, .2, 0]);
  k.A(g, cyl(.62, .70, .40, 8), DARK, [-2.45, -.62, 0]);
  k.N(g, cyl(.55, .55, .10, 8), LAMP, [-2.45, -.30, 0], { e: 1 });
};
export const lift = (k, g) => {
  lander(k, g, [0, 1.7, 0], 1.0, 0xc4ccd6);
  for (const x of [-1, 1]) k.F(g, cyl(.03, .03, 1.3, 6), STEEL, [x * .42, .85, 0], { r: [0, 0, x * -.12] });
};
