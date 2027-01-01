import { PI, S2, box, cyl, ext, kit, lathe } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';
import { ball, cap, dome, slab, tor } from './shapes.js';

const TRUNK = 0x8a5a3a, LEAF = 0x6fae5a, LEAF_LIGHT = 0x9acb6a, BAG = 0xe2574c, RIPPLE = 0xe9fbff;
const SKIN = 0xf6cfa4, SHIRT = 0xa68ad0, TROUSERS = 0x3a3550, STRAW = 0xf0d48a, SANDAL = 0xe2574c, EYE = 0x2b2431, BASKET = 0xc9a66b, GREENS = 0x5fae62;
const CAB = 0x3f7fd0, BED = 0xf2b632, TYRE = 0x2b2431, GLASS = 0xbfe6f2, CREAM = 0xfbf1dc, LAMP = 0xffe9a0, GRILLE = 0x59606e;

const bob = (time, speed, calm) => (calm ? 0 : Math.sin(time * speed));

export function branch(parent, at) {
  const k = kit(2.6), g = k.grp(parent, at);
  const rings = k.grp(g);
  for (const r of [.42, .68]) k.N(rings, tor(r, .025), RIPPLE, [0, .02, 0], { r: [PI / 2, 0, 0] }).castShadow = false;
  const stick = k.grp(g, [.8, 0, 0]);
  k.F(stick, cyl(.035, .05, 2, 8), TRUNK, [0, .6, 0], { r: [0, 0, .08] });
  for (const [x, y, lean] of [[.16, 1.05, -.8], [-.2, 1.25, .8]]) k.F(stick, cyl(.02, .03, .42, 6), TRUNK, [x, y, 0], { r: [0, 0, lean] });
  for (const [x, y, z, r, c] of [[.36, 1.24, 0, .2, LEAF], [-.38, 1.44, .04, .21, LEAF_LIGHT], [-.07, 1.66, 0, .25, LEAF], [.13, 1.5, -.1, .17, LEAF_LIGHT]]) k.F(stick, ball(r, 10), c, [x, y, z], { s: [1, .75, 1] });
  k.F(stick, ext('nr-bag', [[0, .1], [.34, .16], [.42, -.16], [.1, -.2]], .05, .02), BAG, [.05, .98, .1], { r: [0, .3, 0] });
  settle(g);
  return {
    root: g,
    apply(time, calm) {
      stick.rotation.z = .04 * bob(time, 1.7, calm);
      rings.scale.setScalar(1 + .12 * bob(time, 3, calm));
    },
  };
}

const hat = () => lathe('nr-hat', [[0, .3], [.02, .29], [.42, 0], [.4, -.02]], 20);

export function walker(parent, at) {
  const k = kit(2.8), g = k.grp(parent, at), top = k.grp(g, [0, .55, 0]);
  for (const s of S2) {
    k.F(top, cap(.1, .1), TROUSERS, [s * .12, -.01, 0]);
    k.F(top, cap(.065, .36), SKIN, [s * .12, -.27, 0]);
    k.F(top, ball(.09), SKIN, [s * .12, -.51, .05], { s: [.8, .6, 1.4] });
  }
  k.A(top, cyl(.19, .28, .56, 16), SHIRT, [0, .3, 0]);
  const arm = k.grp(top, [-.22, .5, 0], [0, 0, -.5]);
  k.F(arm, cap(.065, .3), SHIRT, [0, -.17, 0]);
  k.F(arm, ball(.065), SKIN, [0, -.39, 0]);
  for (const x of S2) k.F(arm, slab(.1, .2, .035), SANDAL, [x * .06, -.52, 0]);
  k.F(top, cap(.065, .3), SHIRT, [.3, .35, 0], { r: [0, 0, .5] });
  k.F(top, ball(.065), SKIN, [.41, .16, 0]);
  k.F(top, tor(.13, .015, PI), BASKET, [.42, 0, 0]);
  k.F(top, cyl(.19, .14, .18, 10), BASKET, [.42, -.09, 0]);
  for (const x of [-.08, .05]) k.F(top, ball(.09), GREENS, [.42 + x, .03, .02]);
  k.A(top, ball(.24), SKIN, [0, .82, 0]);
  for (const s of S2) k.N(top, ball(.028), EYE, [s * .085, .79, .225]);
  k.A(top, hat(), STRAW, [0, .92, 0]);
  settle(g);
  return {
    root: g,
    apply({ cross, glad }, time, calm) {
      top.rotation.set(glad ? .22 : 0, 0, cross ? .08 * bob(time, 14, calm) : glad ? 0 : .04 * bob(time, 5, calm));
      arm.rotation.z = -.5 - (cross ? 1.9 + .3 * bob(time, 16, calm) : 0);
    },
  };
}

export function truck(parent, at) {
  const k = kit(3), g = k.grp(parent, at);
  for (const z of [-1.25, 1.15]) for (const s of S2) k.F(g, cyl(.42, .42, .3, 12), TYRE, [s * .78, .42, z], { r: [0, 0, PI / 2] });
  k.F(g, slab(1.5, .22, 4), GRILLE, [0, .62, 0]);
  const y = .7, z = 1.3;
  k.A(g, box(1.7, 1.45, 1.25, .16), CAB, [0, y + .72, z]);
  k.F(g, slab(1.4, .56, .06), GLASS, [0, y + 1.02, z + .62]);
  for (const s of S2) {
    k.F(g, slab(.06, .48, .7), GLASS, [s * .84, y + 1.02, z + .05]);
    k.F(g, cyl(.14, .14, .08, 10), LAMP, [s * .58, y + .34, z + .64], { r: [PI / 2, 0, 0], e: 1 });
  }
  k.F(g, slab(.7, .26, .06), GRILLE, [0, y + .36, z + .64]);
  k.F(g, slab(1.74, .16, .14), CREAM, [0, y + .08, z + .64]);
  k.A(g, box(1.8, .9, 2.5, .08), BED, [0, 1.18, -.72]);
  for (let i = 0; i < 4; i++) k.F(g, slab(1.86, .92, .08), CAB, [0, 1.18, -1.8 + i * .72]);
  k.F(g, dome(.8), LEAF, [0, 1.6, -.72], { s: [1, .5, 1.4] });
  const crest = k.grp(g);
  for (const s of S2) for (let i = 0; i < 4; i++) k.N(crest, ball(.34 - .04 * i), RIPPLE, [s * (.75 + .3 * i), .12, 1.9 - .8 * i], { s: [1.1, .8, 1.7] });
  settle(g);
  return {
    root: g,
    apply(water, time, calm) {
      g.rotation.z = .006 * bob(time, 30, calm);
      crest.position.y = water;
    },
  };
}
