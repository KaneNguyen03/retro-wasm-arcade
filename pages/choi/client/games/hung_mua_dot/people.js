import { PI, S2, ball, box, cap, cyl, dome, kit, tor } from '../../../../shared/client/parts.js';

const SKIN = 0xf3c79a, HAIR = 0x2b2431, LID = 0x2b2431, CHEEK = 0xf2938c;
const REED = 0xd9b45f, HEM = 0xb8503f, QUILT = 0x5f8fc9, DOT = 0xfff3c9, PILLOW = 0xfffaf0;
const COAT = 0x6d6a78, WHITE = 0xfff6e6, PINK = 0xe89a9a;

export function sleeper(parent) {
  const k = kit(2.4), g = k.grp(parent), body = k.grp(g, [0, .1, 0]);
  k.F(g, box(.84, .05, 1.5, .02), REED, [0, .03, 0]);
  for (const s of S2) k.N(g, box(.84, .055, .07, .02), HEM, [0, .03, s * .68]);
  k.F(body, box(.56, .16, .3, .07), PILLOW, [0, .04, -.52]);
  const head = k.grp(body, [0, .27, -.42], [-.25, 0, 0]);
  k.F(head, ball(.21), SKIN);
  k.F(head, dome(.225), HAIR, [0, .02, -.02], { r: [-.5, 0, 0] });
  for (const s of S2) {
    k.N(head, tor(.04, .011, PI), LID, [s * .08, .02, .2], { r: [0, 0, PI] });
    k.N(head, ball(.035, 8), CHEEK, [s * .13, -.05, .165], { s: [1, .7, .5] });
  }
  k.F(body, cap(.25, .5), QUILT, [0, .08, .27], { r: [PI / 2, 0, 0], s: [1.15, 1, .75] });
  for (const [x, z] of [[-.12, .1], [.13, .2], [-.06, .36], [.1, .48]]) k.N(body, ball(.045, 8), DOT, [x, .255, z], { s: [1, .3, 1] });
  return {
    root: g,
    apply(turning, time, calm) {
      const breath = calm ? 0 : Math.sin(time * 1.9);
      body.scale.y = 1 + .04 * breath;
      body.rotation.z = turning * (calm ? .2 : .28 * Math.sin(time * 11));
    },
  };
}

export function roofCat(parent) {
  const k = kit(2.2), g = k.grp(parent);
  k.F(g, ball(.2, 14), COAT, [0, .17, 0], { s: [1, 1.05, .9] });
  k.N(g, ball(.12, 10), WHITE, [0, .15, .11], { s: [1, 1.1, .7] });
  const head = k.grp(g, [0, .43, .07]);
  k.F(head, ball(.15, 14), COAT, [0, 0, 0], { s: [1.1, .92, 1] });
  for (const s of S2) {
    k.F(head, cyl(0, .06, .12, 4), COAT, [s * .09, .14, 0]);
    k.N(head, ball(.026, 8), LID, [s * .06, .02, .14]);
    k.N(g, ball(.05, 8), WHITE, [s * .08, .03, .17]);
  }
  k.N(head, ball(.018, 6), PINK, [0, -.03, .155]);
  const tail = k.grp(g, [.16, .06, -.04]);
  k.F(tail, tor(.14, .035, 3.6), COAT, [.1, .05, 0], { r: [0, 0, -1.4] });
  return {
    root: g,
    apply(time, calm) {
      tail.rotation.y = calm ? 0 : .5 * Math.sin(time * 2.2);
      head.rotation.z = calm ? 0 : .12 * Math.sin(time * 1.3);
    },
  };
}
