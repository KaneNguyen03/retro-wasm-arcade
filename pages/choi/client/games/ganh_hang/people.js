import { PI, S2, cyl, lathe } from '../../../../shared/client/parts.js';
import { ball, cap, cone, copies, slab, solid, tor } from './shapes.js';

const SKIN = 0xf6cfa4, EYE = 0x2b2431, BLUSH = 0xf2938c, LIP = 0xb9473f, HAIR = 0x2b2431, GREY = 0xa9a7b0, STRAW = 0xf2dc9b, TRAY = 0xc98a4b, PAPER = 0xfffaf0, GOLD = 0xffd24a, RED = 0xe2503f;
export const HEAD = 1.46;

const hat = (k, g, y, wide = .46) => k.A(g, lathe(`gh-hat${wide}`, [[wide, 0], [0, .36], [0, .33], [wide - .04, .005]], 18), STRAW, [0, y, 0], { r: [-.12, 0, 0] });
const hair = (k, g, c) => k.F(g, ball(.3), c, [0, HEAD + .05, -.05], { s: [1.04, 1, 1] });

const LOOKS = [
  { top: 0xe06a9a, legs: 0x3b3550, wear(k, g) { hair(k, g, HAIR); hat(k, g, HEAD + .16); } },
  { top: 0x3f97d6, legs: 0x5a4a3f, wear(k, g) { hair(k, g, HAIR); k.F(g, ball(.14), HAIR, [0, HEAD + .33, -.12]); } },
  { top: 0xfff3d6, legs: 0x3b5b8c, wear(k, g) { hair(k, g, RED); k.F(g, cyl(.2, .2, .03, 12), RED, [0, HEAD + .17, .24], { r: [.15, 0, 0] }); } },
  { top: 0x7cb46b, legs: 0x3b3550, wear(k, g) { hair(k, g, GREY); k.F(g, ball(.13), GREY, [0, HEAD + .2, -.26]); } },
  { top: 0xf2a33a, legs: 0x6e3f5c, wear(k, g) { hair(k, g, HAIR); for (const s of S2) { k.F(g, ball(.11), HAIR, [s * .33, HEAD - .04, -.06]); k.N(g, ball(.05), RED, [s * .29, HEAD + .06, -.03]); } } },
];
const SUPPLIER = { top: 0x8a5fb0, legs: 0x2f4858, wear(k, g) { hair(k, g, HAIR); hat(k, g, HEAD + .16, .5); } };

const person = ({ top, legs, wear }, gives) => solid((k, g) => {
  for (const s of S2) {
    k.F(g, cap(.1, .34), legs, [s * .13, .3, 0]);
    k.N(g, ball(.1), EYE, [s * .13, .07, .05], { s: [1, .6, 1.4] });
    const out = gives ? { r: [-1.15, 0, s * .12] } : { r: [-.25, 0, s * .28] }, y = gives ? .98 : .92, z = gives ? .2 : .06;
    k.F(g, cap(.075, .3), top, [s * .3, y, z], out);
    k.N(g, ball(.085), SKIN, [s * (gives ? .27 : .36), gives ? .9 : .7, gives ? .4 : .12]);
    k.N(g, ball(.035), EYE, [s * .11, HEAD + .01, .265]);
    k.N(g, ball(.055), BLUSH, [s * .18, HEAD - .08, .225], { s: [1, .6, .5] });
  }
  k.A(g, lathe('gh-body', [[.17, 1.2], [.25, 1.05], [.29, .6], [.27, .45], [0, .45]], 14), top);
  k.A(g, ball(.29), SKIN, [0, HEAD, 0]);
  k.N(g, tor(.06, .015, PI), LIP, [0, HEAD - .09, .275], { r: [.15, 0, PI] });
  wear(k, g);
  if (gives) k.F(g, slab(.62, .05, .36), TRAY, [0, .88, .48]);
});

const board = (c, r) => solid((k, g) => {
  k.A(g, cyl(r, r, .05, 24), c, [0, 0, 0], { r: [PI / 2, 0, 0] });
  k.F(g, cone(.09, .2, 3), c, [0, -r - .06, 0], { r: [0, 0, PI] });
}, false, 3);

/** Every look and every sign of one place in the queue: made once, copied for `n` places. */
export const cast = n => {
  const looks = [...LOOKS.map(look => person(look, false)), person(SUPPLIER, true)].map(one => copies(one, n));
  const signs = { asks: board(PAPER, .36), gives: board(GOLD, .36), hurry: board(RED, .44) };
  const boards = Object.fromEntries(Object.entries(signs).map(([name, sign]) => [name, copies(sign, n)]));
  return Array.from({ length: n }, (_, i) => ({ looks: looks.map(all => all[i]), signs: Object.fromEntries(Object.keys(signs).map(name => [name, boards[name][i]])) }));
};
export const SUPPLIES = LOOKS.length;
