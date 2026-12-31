import { S2, PI, ball, box, crag, cyl, ext, holes, oct, ringPts, tor } from '../../parts.js';
import { DARK, JET, LAMP, PLATE, STEEL, WARN, crate, lamps, lander, mast, slope } from './works.js';

const PROPS = {
  Start(k, g) {
    for (const s of S2) {
      slope(k, g, [s * 1.2, 0, -.5], [.9, .5, 2.6, .8], PLATE);
      k.N(g, box(.12, 1.5, .06, .01), LAMP, [s * 1.2, 1.3, -.06], { e: 1 });
    }
    k.A(g, box(3.1, .44, .9, .06), STEEL, [0, 2.7, -.5]);
    lamps(k, g, [0, 2.72, -.02], 1.1);
    for (let j = 0; j < 3; j++) k.N(g, ext('vdchev', [[-.5, 0], [0, .36], [.5, 0], [.5, .26], [0, .62], [-.5, .26]], .02, .001), LAMP, [-.75 + j * .62, .09, .75], { r: [-PI / 2, 0, PI / 2], e: 1, s: .8 });
  },
  Isle(k, g) {
    k.A(g, crag('blind', [[0, 1.7, 1.4], [.4, 1.5, 1.2], [.7, 1.2, .95]], { seed: 9, n: 10 }), 0x39364a, [0, .05, -.3]);
    k.N(g, cyl(1.0, .9, .05, 18), 0x07060c, [0, .78, -.3]);
    k.F(g, cyl(.07, .10, 1.8, 6), STEEL, [.35, 1.5, -.3], { r: [0, 0, -.5] });
    k.F(g, box(.7, .07, .07, .01), STEEL, [.62, 1.95, -.3], { r: [0, 0, -.5] });
    k.N(g, ball(.14, 10), WARN, [.82, 2.36, -.3], { e: 1 });
  },
  Fair(k, g) {
    k.A(g, oct(1.9, .34), DARK, [0, .17, 0]);
    k.A(g, holes('coil', ringPts(1.6, 24), [ringPts(1.25, 24)], .5, .04), STEEL, [0, .36, 0], { r: [-PI / 2, 0, 0] });
    for (let i = 0; i < 6; i++) { const a = i / 6 * 2 * PI; k.A(g, box(.34, 1.0, .34, .05), PLATE, [Math.sin(a) * 1.43, .8, Math.cos(a) * 1.43], { r: [0, a, 0] }); k.N(g, box(.12, .5, .04, .01), LAMP, [Math.sin(a) * 1.62, .85, Math.cos(a) * 1.62], { r: [0, a, 0], e: 1 }); }
    k.N(g, cyl(.52, .52, 1.9, 16), JET, [0, 1.2, 0], { e: 1 });
    for (const y of [.5, 1.2, 1.9]) k.F(g, tor(.58, .10), STEEL, [0, y, 0], { r: [PI / 2, 0, 0] });
    k.A(g, oct(.74, .3, .5), PLATE, [0, 2.28, 0]);
  },
  Flight(k, g) {
    k.A(g, oct(1.5, .3), PLATE, [0, .15, -.3]);
    k.N(g, holes('launch', ringPts(1.16, 28), [ringPts(.98, 28)], .02, .001), LAMP, [0, .32, -.3], { r: [-PI / 2, 0, 0], e: 1 });
    lander(k, g, [0, 1.15, -.3], .66, 0xc4ccd6, [-.10, -.6, .08]);
  },
  Chance(k, g) {
    slope(k, g, [0, 0, -.3], [1.7, 1.2, .6, 1.2], PLATE);
    const q = k.grp(g, [0, 1.55, -.3], [-.36, 0, 0]);
    k.A(q, box(1.8, 1.5, .18, .08), DARK);
    [.34, .62, .92, .50].forEach((h, i) => k.N(q, box(.24, h, .05, .01), i == 2 ? WARN : LAMP, [(i - 1.5) * .38, h / 2 - .50, .11], { e: 1 }));
  },
  Tax(k, g) {
    crate(k, g, [-.45, 0, -.3], 1.15, 0x6d7446, .1);
    crate(k, g, [.62, 0, -.1], 1.0, 0x8a6a3a, -.2);
    crate(k, g, [.02, .70, -.25], .95, 0x59657a, .25);
    for (const x of [-.8, -.45, -.1]) { k.F(g, cyl(.13, .13, .5, 10), 0xc2913c, [x, .25, .72]); k.F(g, cyl(.02, .13, .2, 10), STEEL, [x, .60, .72]); }
  },
};
export const props = (k, g, name) => PROPS[name](k, g);
export const claim = (k, g, color) => {
  k.A(g, oct(.62, .26, .46), PLATE, [0, .13, 0]);
  k.F(g, cyl(.06, .08, 1.7, 8), STEEL, [0, 1.0, 0]);
  k.A(g, box(.74, .52, .10, .03), color, [.40, 1.42, 0]);
  lamps(k, g, [.40, 1.42, .08], .8);
  k.N(g, ball(.13, 10), LAMP, [0, 1.94, 0], { e: 1 });
};
export const centre = (k, g) => {
  k.A(g, oct(2.3, .5, 2.0), DARK, [0, .25, 0]);
  k.A(g, oct(1.6, .7, 1.2), PLATE, [0, .8, 0]);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.A(g, box(.20, 4.4, .20, .03), STEEL, [x * .52, 3.1, z * .52], { r: [z * -.07, 0, x * .07] });
  for (const y of [1.9, 2.9, 3.9]) k.A(g, box(1.34 - y * .11, .14, 1.34 - y * .11, .03), PLATE, [0, y, 0]);
  k.A(g, oct(1.0, .30), DARK, [0, 5.2, 0]);
  for (const x of [-.46, 0, .46]) k.N(g, cyl(.16, .16, x ? 1.0 : 1.5, 12), LAMP, [x, x ? 5.8 : 6.05, 0], { e: 1 });
  k.A(g, box(1.5, .16, .60, .04), STEEL, [0, 6.42, 0]);
  mast(k, g, [0, 6.4, 0], 1.0, STEEL, WARN);
};
