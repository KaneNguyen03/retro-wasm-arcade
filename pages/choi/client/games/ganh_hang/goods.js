import { S2, cyl } from '../../../../shared/client/parts.js';
import { ball, cone, slab, solid, tor } from './shapes.js';

const LEAF = 0x4fa35a, DEEP = 0x2f7d46, PALE = 0xb6dd7a, MANGO = 0xf7b32b, BLUSH = 0xe8703a, PINE = 0xd98b2b, EYES = 0xa85f1f, STALK = 0x7a5230, TIE = 0xd8503f;

const MAKE = {
  herb(k, g) {
    for (const [x, y, z, s] of [[-.09, .05, 0, 1], [.09, .05, .02, 1], [0, .1, -.05, 1.15], [0, .06, .09, .9]]) k.A(g, ball(.1), x ? LEAF : PALE, [x, y, z], { s: [s, 1.1 * s, s] });
    k.F(g, cyl(.05, .07, .14, 8), PALE, [0, -.08, 0]);
    k.N(g, tor(.06, .018), TIE, [0, -.06, 0], { r: [Math.PI / 2, 0, 0] });
  },
  mango(k, g) {
    k.A(g, ball(.16), MANGO, [0, 0, 0], { s: [1.18, .92, .9], r: [0, .4, .25] });
    k.N(g, ball(.1), BLUSH, [.1, .05, .06], { s: [1, .8, .8] });
    k.N(g, cyl(.015, .02, .08, 6), STALK, [-.13, .12, 0], { r: [0, 0, .6] });
  },
  pineapple(k, g) {
    k.A(g, ball(.16), PINE, [0, 0, 0], { s: [1, 1.3, 1] });
    for (const y of [-.09, 0, .09]) k.N(g, tor(.155 - Math.abs(y) * .35, .012), EYES, [0, y, 0], { r: [Math.PI / 2, 0, 0] });
    for (let i = 0; i < 5; i++) k.F(g, cone(.045, .2, 5), DEEP, [.06 * Math.cos(i * 1.257), .27, .06 * Math.sin(i * 1.257)], { r: [.5 * Math.sin(i * 1.257), 0, -.5 * Math.cos(i * 1.257)] });
    k.F(g, cone(.04, .22, 5), LEAF, [0, .3, 0]);
  },
  melon(k, g) {
    k.A(g, ball(.23), DEEP, [0, 0, 0], { s: [1.12, .95, 1] });
    for (const a of [0, 1.05, 2.1]) k.N(g, tor(.228, .018), PALE, [0, 0, 0], { r: [0, a, 0], s: [1.1, .95, 1.1] });
    k.N(g, cyl(.015, .02, .09, 6), STALK, [0, .24, 0], { r: [0, 0, .4] });
  },
};

export const goods = () => Object.fromEntries(Object.entries(MAKE).map(([name, make]) => [name, solid(make, false, 2)]));

export const cat = () => solid((k, g) => {
  const FUR = 0xf29a4a, WHITE = 0xfff3dc, INKY = 0x2b2431;
  k.A(g, ball(.17), FUR, [0, .02, 0], { s: [1, 1.1, 1] });
  k.A(g, ball(.15), FUR, [0, .27, .05], { s: [1.1, .95, 1] });
  k.N(g, ball(.07), WHITE, [0, .22, .15], { s: [1.1, .8, .8] });
  for (const s of S2) {
    k.F(g, cone(.055, .11, 4), FUR, [s * .1, .42, .04]);
    k.N(g, ball(.022), INKY, [s * .06, .29, .185]);
  }
  k.F(g, tor(.13, .035, 3.6), FUR, [.17, .06, -.08], { r: [0, .6, .2] });
  k.N(g, slab(.03, .018, .02), 0xe0708a, [0, .245, .205]);
}, false, 2);
