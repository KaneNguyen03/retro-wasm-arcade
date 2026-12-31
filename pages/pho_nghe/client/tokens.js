import { T, S2, PI, ball, box, cyl, ext, holes, kit, ringPts, tor } from '../../shared/client/parts.js';

const RED = 0xe0564a, CREAM = 0xfbf1dc, GOLD = 0xf6c445, WOOD = 0x9a6a3e, BLUE = 0x3f97d6, GREEN = 0x5aa85a, IRON = 0xaab4bf;
const MODELS = [
  (k, g) => {
    k.A(g, ball(.95, 26), RED, [0, .55, 0], { s: [1, 1.08, 1] });
    for (const a of [-.5, .5]) k.F(g, new T.TorusGeometry(.96, .05, 8, 40), CREAM, [0, .55, 0], { r: [0, a, 0], s: [1, 1.08, 1] });
    for (const x of S2) for (const z of S2) k.F(g, cyl(.025, .025, .7, 6), WOOD, [x * .24, -.72, z * .24]);
    k.A(g, box(.66, .46, .66, .06), WOOD, [0, -1.2, 0]);
  },
  (k, g) => {
    k.A(g, box(1.7, .9, 1.2, .05), CREAM, [0, -.8, 0]);
    k.A(g, ext('tkroof', [[-1.1, 0], [1.1, 0], [0, 1.0]], 1.4, .03), RED, [0, -.35, 0]);
    k.N(g, ball(.3, 14), 0x3a2a30, [.34, .18, .62], { s: [1, .8, .3] });
    for (const [x, y, t] of [[1.0, .5, .5], [1.3, .9, 1.1], [.8, 1.1, -.4]]) k.F(g, box(.34, .1, .26, .03), RED, [x, y, .5], { r: [0, 0, t] });
  },
  (k, g) => {
    k.N(g, cyl(1.5, 1.5, .08, 30), 0x6fc3dd, [0, -1.0, 0], { e: 1 });
    k.A(g, ball(.9, 22), 0xf0d695, [0, -1.0, 0], { s: [1.1, .4, .9] });
    k.F(g, cyl(.09, .13, 1.5, 10), WOOD, [.1, -.1, 0], { r: [0, 0, -.12] });
    for (let i = 0; i < 6; i++) k.F(g, ball(.5, 12), GREEN, [.2 + Math.cos(i / 3 * PI) * .45, .66, Math.sin(i / 3 * PI) * .45], { s: [1, .22, .4], r: [0, -i / 3 * PI, 0] });
  },
  (k, g) => {
    k.A(g, box(2.1, 1.4, .1, .05), CREAM, [0, 0, 0]);
    k.F(g, ext('tkflap', [[-1.02, .68], [1.02, .68], [0, -.2]], .06, .02), 0xf0dcb8, [0, 0, .09]);
    k.F(g, cyl(.22, .22, .1, 18), RED, [0, -.12, .18], { r: [PI / 2, 0, 0] });
  },
  (k, g) => {
    k.A(g, cyl(.72, .3, 1.1, 22), GOLD, [0, .45, 0]);
    for (const s of S2) k.F(g, tor(.32, .08), GOLD, [s * .78, .55, 0]);
    k.F(g, cyl(.1, .16, .5, 12), GOLD, [0, -.35, 0]);
    k.A(g, box(1.1, .4, .8, .06), WOOD, [0, -.8, 0]);
  },
  (k, g) => {
    [[-.55, 4], [.5, 6], [0, 2]].forEach(([x, n], j) => { for (let i = 0; i < n; i++) k.F(g, cyl(.46, .46, .2, 22), GOLD, [x, -1.1 + i * .23, j == 2 ? .75 : 0]); });
  },
  (k, g) => {
    for (const s of S2) k.F(g, cyl(.08, .08, 1.9, 10), WOOD, [s * .9, -.3, 0]);
    for (const y of [.35, -.35]) for (let i = 0; i < 6; i++) k.F(g, box(.42, .4, .12, .02), i % 2 ? CREAM : RED, [(i - 2.5) * .4, y, .1]);
    k.N(g, ball(.16, 12), GOLD, [-.9, .82, 0], { e: 1 });
  },
  (k, g) => {
    for (let i = 0; i < 4; i++) k.A(g, ball(.5, 18), GREEN, [Math.cos(i * PI / 2 + PI / 4) * .56, .3 + Math.sin(i * PI / 2 + PI / 4) * .56, 0], { s: [1, 1, .3] });
    k.F(g, cyl(.06, .08, 1.3, 8), 0x3f7f45, [.22, -.7, -.05], { r: [0, 0, .3] });
    k.F(g, ball(.12, 10), GOLD, [0, .3, .14]);
  },
  (k, g) => {
    for (const [x, y] of [[-.55, -.9], [.55, -.9], [0, -.42]]) k.A(g, box(1.0, .42, .6, .05), 0xd98a5f, [x, y, 0]);
    k.A(g, cyl(.07, .07, 1.5, 10), WOOD, [.35, .55, .2], { r: [0, 0, -.6] });
    k.A(g, box(.8, .38, .4, .06), IRON, [.8, 1.12, .2], { r: [0, 0, -.6] });
    k.F(g, holes('tkring', ringPts(.2, 16), [ringPts(.1, 12)], .08, .01), BLUE, [-.7, -.4, .3]);
  },
];

export const model = n => {
  const g = new T.Group();
  MODELS[n](kit(3.4), g);
  return g;
};
