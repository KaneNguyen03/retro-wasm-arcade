import { PI, S2, ball, cap, cyl, dome, kit } from '../../shared/client/parts.js';
import { settle } from './settle.js';

export const SKIN = 0xf6cfa4, EYE = 0x2b2431, BLUSH = 0xf2938c;
const HAIR = 0x2b2431, STRIPES = [0xd8503f, 0xf6efe0, 0xd8503f, 0xf6efe0, 0xd8503f], SHORTS = 0x3b5b8c;

export function child(parent, { stripes = STRIPES, shorts = SHORTS, hair = HAIR } = {}) {
  const k = kit(3), root = k.grp(parent), g = k.grp(root, [0, .04, 0], [0, PI, 0], .3);
  k.A(g, cyl(.54, .58, .42, 20), shorts, [0, 1.27, 0]);
  [.54, .57, .58, .56, .5].forEach((r, i, all) => k.F(g, cyl(all[i + 1] ?? .42, r, .24, 20), stripes[i], [0, 1.6 + .24 * i, 0]));
  const head = k.grp(g, [0, 3.2, 0]);
  k.A(head, ball(.78), SKIN);
  k.A(head, dome(.81), hair, [0, .04, -.07], { r: [-.5, 0, 0] });
  for (const s of S2) {
    k.F(head, ball(.13, 10), SKIN, [s * .77, -.08, 0]);
    k.N(head, ball(.07, 8), EYE, [s * .28, -.02, .72]);
    k.N(head, ball(.1, 8), BLUSH, [s * .46, -.24, .6], { s: [1, .6, .5] });
  }
  const arms = S2.map(s => {
    const arm = k.grp(g, [s * .62, 2.58, 0]);
    k.F(arm, cyl(.17, .2, .26, 12), stripes[0], [0, -.1, 0]);
    k.F(arm, cap(.12, .6), SKIN, [0, -.56, 0]);
    k.F(arm, ball(.15, 10), SKIN, [0, -.98, 0]);
    return arm;
  });
  const legs = S2.map(s => {
    const hip = k.grp(g, [s * .27, 1.12, 0]);
    k.F(hip, cap(.15, .32), SKIN, [0, -.3, 0]);
    const knee = k.grp(hip, [0, -.58, 0]);
    k.F(knee, cap(.13, .32), SKIN, [0, -.27, 0]);
    const foot = k.grp(knee, [0, -.55, .1]);
    k.F(foot, ball(.17, 10), SKIN, [0, 0, 0], { s: [.9, .6, 1.5] });
    return { hip, knee, foot };
  });
  settle(root);
  return {
    root,
    body: g,
    head,
    arms,
    legs,
    apply({ arms: out, lift, stride, tiptoe, droop }) {
      g.position.y = .04 + .05 * tiptoe - .03 * droop;
      g.rotation.z = .07 * stride;
      head.rotation.x = .45 * droop;
      arms.forEach((arm, i) => arm.rotation.set(0, 0, S2[i] * out));
      legs.forEach(({ hip, knee, foot }, i) => {
        const raised = i ? lift : 0;
        hip.rotation.x = .7 * raised - .6 * stride * S2[i];
        knee.rotation.x = 2 * raised + .5 * Math.max(0, stride * S2[i]);
        foot.rotation.x = .7 * tiptoe;
      });
    },
  };
}
