import { S2, PI, box, crag, cyl, ext, holes, ringPts, tor } from '../../parts.js';
import { DARK, LAMP, PLATE, STEEL, WARN, bunker, crate, lamps, lander, mast } from './works.js';

const RUST = 0xc8562c, SKY = 0x35a7cf;
const plateShape = [[-.62, .9], [.62, .9], [.74, .6], [.62, -.6], [0, -1.1], [-.62, -.6], [-.74, .6]];
export const pictures = [
  (k, g) => lander(k, g, [0, -.4, 0], .84, SKY, [.10, -.35, .08]),
  (k, g) => {
    for (const [x, y, s] of [[.45, .45, .62], [-.85, .75, .38], [-.25, -.20, .32]]) {
      k.A(g, crag('meteor' + x, [[-.8, .5, .5], [0, .95, .9], [.8, .5, .5]], { seed: 5, n: 8 }), 0x6a4a3c, [x, y, 0], { s });
      k.N(g, cyl(.02, s * .62, s * 1.7, 8), RUST, [x + s * .75, y + s * 1.0, -.4], { r: [0, 0, -.65], e: 1 });
    }
    const q = k.grp(g, [-.25, -1.5, 0], [0, 0, 0], .55);
    bunker(k, q, 1, STEEL, PLATE, () => {});
  },
  (k, g) => {
    mast(k, g, [0, -1.5, 0], 2.2, STEEL, WARN);
    for (const r of [.6, 1.0]) for (const x of S2) k.F(g, tor(r, .06, 1.3), 0x8d63e0, [0, .66, 0], { r: [0, 0, x > 0 ? -.65 : PI - .65] });
    k.A(g, box(2.4, .20, .20, .04), WARN, [0, -.1, .4], { r: [0, 0, .7] });
  },
  (k, g) => {
    k.A(g, crag('lure', [[0, 1.4, .9], [.3, 1.1, .8]], { seed: 8, n: 9 }), 0x4b446c, [0, -1.5, 0]);
    k.F(g, cyl(.07, .10, 1.5, 8), STEEL, [0, -.5, 0]);
    k.A(g, cyl(.24, .72, .34, 8), PLATE, [0, .88, 0]);
    k.N(g, cyl(.36, .36, .72, 12), LAMP, [0, .40, 0], { e: 1 });
    for (const x of S2) k.F(g, box(.07, .74, .07, .01), STEEL, [x * .42, .40, .1]);
    k.F(g, cyl(.52, .44, .14, 8), PLATE, [0, .02, 0]);
  },
  (k, g) => [[-1, RUST], [1, SKY]].forEach(([s, c]) => {
    const q = k.grp(g, [s * .62, 0, s * .12], [0, s * -.35, s * .16]);
    k.A(q, ext('duel', plateShape, .16, .04), c);
    k.F(q, box(.86, .46, .10, .03), DARK, [0, .34, .14]);
    lamps(k, q, [0, .34, .21], 1);
  }),
  (k, g) => {
    crate(k, g, [0, -1.4, 0], 1.5, 0x6d7446);
    k.A(g, cyl(.36, 1.25, .5, 8), LAMP, [0, .95, 0]);
    for (const x of S2) k.F(g, cyl(.03, .03, 1.5, 6), STEEL, [x * .72, .10, 0], { r: [0, 0, x * -.42] });
  },
  (k, g) => {
    bunker(k, k.grp(g, [0, -1.2, 0], [0, 0, 0], .9), 2, STEEL, PLATE, () => {});
    k.A(g, ext('flash', [[.10, 1.1], [-.62, -.2], [-.06, -.2], [-.24, -1.2], [.62, .22], [.06, .22]], .16, .03), WARN, [.2, .1, 1.2]);
  },
  (k, g) => {
    k.A(g, ext('wardplate', plateShape.map(([x, y]) => [x * 1.35, y * 1.2]), .22, .05), SKY);
    k.F(g, ext('wardin', plateShape.map(([x, y]) => [x * 1.0, y * .9]), .12, .02), DARK, [0, 0, .16]);
    lamps(k, g, [0, .05, .26], 2);
  },
  (k, g) => {
    k.A(g, holes('nut', ringPts(.95, 6), [ringPts(.46, 18)], .4, .05), STEEL, [-.35, .15, 0]);
    k.A(g, box(.30, 1.9, .24, .05), RUST, [.72, -.25, .35], { r: [0, 0, -.45] });
    k.A(g, holes('jaw', [[-.42, -.3], [.42, -.3], [.52, .42], [.2, .42], [.2, .02], [-.2, .02], [-.2, .42], [-.52, .42]], [], .24, .03), STEEL, [1.18, .82, .35], { r: [0, 0, -.45] });
  },
];
