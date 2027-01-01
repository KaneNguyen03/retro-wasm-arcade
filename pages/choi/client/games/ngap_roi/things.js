import { C, PI, S2, ball, box, cap, cyl, dome, ext, kit, lathe, tor } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';

const TRUNK = 0x8a5a3a, LEAF = 0x6fae5a, LEAF_LIGHT = 0x9acb6a, BAG = 0xe2574c, RIPPLE = 0xe9fbff;
const SKIN = 0xf6cfa4, SHIRT = 0xa68ad0, TROUSERS = 0x3a3550, STRAW = 0xf0d48a, SANDAL = 0xe2574c, EYE = 0x2b2431, BASKET = 0xc9a66b, GREENS = 0x5fae62;
const CAB = 0x3f7fd0, BED = 0xf2b632, TYRE = 0x2b2431, GLASS = 0xbfe6f2, CREAM = 0xfbf1dc, LAMP = 0xffe9a0, GRILLE = 0x59606e;

const bob = (time, speed, calm) => (calm ? 0 : Math.sin(time * speed));

export function branch(parent, at) {
  const k = kit(2.6), g = k.grp(parent, at);
  const rings = [.42, .68].map(r => {
    const ring = k.grp(g);
    k.N(ring, tor(r, .025), RIPPLE, [0, .02, 0], { r: [PI / 2, 0, 0] });
    return ring;
  });
  const stick = k.grp(g, [.8, 0, 0]);
  k.F(stick, cyl(.035, .05, 2, 8), TRUNK, [0, .6, 0], { r: [0, 0, .08] });
  for (const [x, y, lean] of [[.16, 1.05, -.8], [-.2, 1.25, .8]]) k.F(stick, cyl(.02, .03, .42, 6), TRUNK, [x, y, 0], { r: [0, 0, lean] });
  for (const [x, y, z, r, c] of [[.36, 1.24, 0, .2, LEAF], [-.38, 1.44, .04, .21, LEAF_LIGHT], [-.07, 1.66, 0, .25, LEAF], [.13, 1.5, -.1, .17, LEAF_LIGHT]]) k.F(stick, ball(r, 10), c, [x, y, z], { s: [1, .75, 1] });
  const bag = k.grp(stick, [.05, .98, .1]);
  k.F(bag, ext('nr-bag', [[0, .1], [.34, .16], [.42, -.16], [.1, -.2]], .05, .02), BAG);
  settle(g);
  return {
    root: g,
    apply(time, calm) {
      bag.rotation.y = .5 * bob(time, 5, calm);
      stick.rotation.z = .04 * bob(time, 1.7, calm);
      rings.forEach((ring, i) => ring.scale.setScalar(1 + .12 * bob(time + i, 3, calm)));
    },
  };
}

const hat = () => lathe('nr-hat', [[0, .3], [.02, .29], [.42, 0], [.4, -.02]], 20);

export function walker(parent, at) {
  const k = kit(2.8), g = k.grp(parent, at), top = k.grp(g, [0, .55, 0]);
  const legs = S2.map(s => {
    const leg = k.grp(g, [s * .12, .6, 0]);
    k.F(leg, cap(.1, .1), TROUSERS, [0, -.06, 0]);
    k.F(leg, cap(.065, .36), SKIN, [0, -.32, 0]);
    k.F(leg, ball(.09, 8), SKIN, [0, -.56, .05], { s: [.8, .6, 1.4] });
    return leg;
  });
  k.A(top, cyl(.19, .28, .56, 16), SHIRT, [0, .3, 0]);
  const arms = S2.map(s => {
    const arm = k.grp(top, [s * .22, .5, 0], [0, 0, .5 * s]);
    k.F(arm, cap(.065, .3), SHIRT, [0, -.17, 0]);
    k.F(arm, ball(.065, 8), SKIN, [0, -.39, 0]);
    return arm;
  });
  for (const x of S2) k.F(arms[0], box(.1, .2, .035, .015), SANDAL, [x * .06, -.52, 0]);
  const basket = k.grp(arms[1], [0, -.42, 0], [0, 0, -.5]);
  k.F(basket, tor(.13, .015, PI), BASKET, [0, -.13, 0]);
  k.F(basket, cyl(.19, .14, .18, 14), BASKET, [0, -.22, 0]);
  for (const x of [-.08, .05]) k.F(basket, ball(.09, 8), GREENS, [x, -.1, .02]);
  const head = k.grp(top, [0, .82, 0]);
  k.A(head, ball(.24, 16), SKIN);
  for (const s of S2) k.N(head, ball(.028, 8), EYE, [s * .085, -.03, .225]);
  k.A(head, hat(), STRAW, [0, .1, 0]);
  settle(g);
  return {
    root: g,
    apply({ cross, glad }, time, calm) {
      const stride = bob(time, 5, calm) * (cross || glad ? 0 : 1);
      legs.forEach((leg, i) => { leg.rotation.x = .35 * stride * S2[i]; });
      arms[0].rotation.z = -.5 - (cross ? 1.9 + .3 * bob(time, 16, calm) : 0);
      arms[1].rotation.z = .5 + (glad ? .5 : 0);
      head.rotation.x = glad ? .3 : 0;
      head.rotation.z = cross ? .14 * bob(time, 14, calm) : 0;
    },
  };
}

export function truck(parent, at) {
  const k = kit(3), g = k.grp(parent, at);
  const wheels = [-1.25, 1.15].flatMap(z => S2.map(s => {
    const turning = k.grp(g, [s * .78, .42, z]);
    k.F(turning, cyl(.42, .42, .3, 18), TYRE, [0, 0, 0], { r: [0, 0, PI / 2] });
    k.N(turning, box(.32, .3, .1, .02), CREAM);
    return turning;
  }));
  k.F(g, box(1.5, .22, 4, .05), GRILLE, [0, .62, 0]);
  const cab = k.grp(g, [0, .7, 1.3]);
  k.A(cab, box(1.7, 1.45, 1.25, .16), CAB, [0, .72, 0]);
  k.F(cab, box(1.4, .56, .06, .05), GLASS, [0, 1.02, .62]);
  for (const s of S2) {
    k.F(cab, box(.06, .48, .7, .04), GLASS, [s * .84, 1.02, .05]);
    k.F(cab, cyl(.14, .14, .08, 14), LAMP, [s * .58, .34, .64], { r: [PI / 2, 0, 0], e: 1 });
  }
  k.F(cab, box(.7, .26, .06, .03), GRILLE, [0, .36, .64]);
  k.F(cab, box(1.74, .16, .14, .05), CREAM, [0, .08, .64]);
  k.A(g, box(1.8, .9, 2.5, .08), BED, [0, 1.18, -.72]);
  for (let i = 0; i < 4; i++) k.F(g, box(1.86, .92, .08, .03), CAB, [0, 1.18, -1.8 + i * .72]);
  k.F(g, dome(.8), LEAF, [0, 1.6, -.72], { s: [1, .5, 1.4] });
  const crest = k.grp(g);
  for (const s of S2) for (let i = 0; i < 4; i++) k.N(crest, ball(.34 - .04 * i, 10), RIPPLE, [s * (.75 + .3 * i), .12, 1.9 - .8 * i], { s: [1.1, .8, 1.7] });
  settle(g);
  return {
    root: g,
    apply(water, time, calm) {
      for (const one of wheels) one.rotation.x = calm ? 0 : time * 9;
      crest.position.y = water;
      cab.position.y = .7 + .015 * bob(time, 30, calm);
    },
  };
}
