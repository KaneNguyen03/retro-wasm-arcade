import { PI, S2, ball, cap, cyl, ext, kit, tor } from '../../../../shared/client/parts.js';
import { settle } from '../tron_ngu_trua/settle.js';

const EYE = 0x2b2431, BEAK = 0xf2b632, COMB = 0xd8503f, LEG = 0xe8923a;
export const HEN = { body: 0xc8743a, breast: 0xe9a860, wing: 0x9a5230, tail: [0x6b3a28, 0x8a4a2c, 0x6b3a28], plume: .34, comb: .05 };
export const ROOSTER = { body: 0xb8402f, breast: 0xf2b632, wing: 0x7a2c28, tail: [0x2f6b52, 0x3f8f6a, 0x2b4f63], plume: .56, comb: .08 };

const feather = long => ext(`rt-plume-${long}`, [[0, 0], [.1, .05], [.17, long * .55], [.12, long], [.02, long * .8], [-.06, long * .35]], .05, .012);

export function fowl(parent, look) {
  const k = kit(2.6), root = k.grp(parent), body = k.grp(root, [0, .34, 0]);
  k.A(body, ball(.26, 18), look.body, [0, 0, 0], { s: [.92, .92, 1.15] });
  k.N(body, ball(.19, 14), look.breast, [0, -.02, .15], { s: [.95, 1, .9] });
  for (const s of S2) k.F(body, ball(.17, 14), look.wing, [s * .22, .02, -.04], { s: [.35, .75, 1.15] });
  look.tail.forEach((c, i) => k.F(body, feather(look.plume), c, [(i - 1) * .07, .1, -.2], { r: [0, -PI / 2, 0] }));
  const head = k.grp(body, [0, .16, .16]);
  k.F(head, cap(.105, .14), look.breast, [0, .08, 0], { r: [.18, 0, 0] });
  k.F(head, ball(.135, 14), look.body, [0, .24, .03]);
  for (const [z, high] of [[.09, .8], [.02, 1], [-.05, .8]]) k.F(head, ball(look.comb, 8), COMB, [0, .36 + .03 * high, z], { s: [.6, 1.1 * high + .2, .9] });
  k.F(head, cyl(0, .05, .12, 8), BEAK, [0, .23, .2], { r: [PI / 2, 0, 0] });
  k.N(head, ball(look.comb * .8, 8), COMB, [0, .15, .15], { s: [.7, 1.3, .7] });
  for (const s of S2) k.N(head, ball(.026, 6), EYE, [s * .1, .27, .11]);
  const legs = S2.map(s => {
    const leg = k.grp(root, [s * .09, .16, .02]);
    k.N(leg, cyl(.02, .02, .18, 6), LEG, [0, -.06, 0]);
    k.N(leg, ball(.05, 8), LEG, [0, -.14, .04], { s: [.9, .35, 1.5] });
    return leg;
  });
  settle(root);
  return {
    root,
    apply({ place: [x, , z], turn, hop, dip }, time, calm) {
      root.position.set(x, .07 + .09 * hop, z);
      root.rotation.y = turn;
      body.rotation.x = .75 * Math.max(dip, 0);
      head.rotation.x = 1.1 * dip + (calm || dip || hop ? 0 : .09 * Math.sin(time * 2.1));
      legs.forEach((leg, i) => { leg.rotation.x = .8 * hop * S2[i]; });
    },
  };
}

export function nestling(parent) {
  const k = kit(2), root = k.grp(parent), body = k.grp(root, [0, .13, 0]);
  k.F(body, ball(.12, 12), 0xf7d04a, [0, 0, 0], { s: [1, .95, 1.1] });
  k.F(body, ball(.085, 10), 0xffe07a, [0, .13, .05]);
  k.N(body, cyl(0, .025, .06, 6), LEG, [0, .12, .15], { r: [PI / 2, 0, 0] });
  for (const s of S2) {
    k.N(body, ball(.016, 6), EYE, [s * .06, .15, .1]);
    k.N(root, cyl(.01, .01, .08, 5), LEG, [s * .045, .04, 0]);
  }
  settle(root);
  return {
    root,
    apply({ place: [x, , z], turn, hop, dip }) {
      root.position.set(x, .07 + .07 * hop, z);
      root.rotation.y = turn;
      body.rotation.x = .9 * dip;
    },
  };
}

export function scarecrow(parent) {
  const k = kit(2.4), g = k.grp(parent), top = k.grp(g, [0, .62, 0]);
  k.F(g, cyl(.03, .035, .9, 8), 0x8a5a3a, [0, .45, 0]);
  k.F(top, cyl(.025, .025, .8, 8), 0x8a5a3a, [0, .05, 0], { r: [0, 0, PI / 2] });
  k.F(top, cyl(.12, .19, .34, 12), 0x3b5b8c, [0, -.04, 0]);
  for (const s of S2) {
    k.F(top, cyl(.06, .08, .22, 10), 0x3b5b8c, [s * .2, .05, 0], { r: [0, 0, s * PI / 2] });
    k.N(top, ball(.02, 6), EYE, [s * .05, .28, .125]);
  }
  k.F(top, ball(.14, 12), 0xf0d9a0, [0, .26, 0]);
  k.N(top, tor(.045, .01, PI), COMB, [0, .23, .13], { r: [0, 0, PI] });
  k.F(top, cyl(.01, .27, .17, 18), 0xe9cf8e, [0, .42, 0]);
  settle(g);
  return {
    root: g,
    put([x, , z]) { g.position.set(x + .28, .05, z - .5); },
    apply(time, calm) { top.rotation.z = calm ? 0 : .05 * Math.sin(time * 1.6); },
  };
}
