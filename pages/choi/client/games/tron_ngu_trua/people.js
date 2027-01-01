import { PI, S2, V, ball, box, cap, cyl, dome, kit, tor } from '../../../../shared/client/parts.js';

const SKIN = 0xf6cfa4, HAIR = 0x2b2431, GREY = 0xb9b6bd, EYE = 0x2b2431, BLUSH = 0xf2938c;
const STRIPES = [0xd8503f, 0xf6efe0, 0xd8503f, 0xf6efe0, 0xd8503f], SHORTS = 0x3b5b8c;
const BA_BA = 0xc9d6f2, NET = 0xfbf4e2, STRIPE = 0x7fb0c4, PILLOW = 0xffffff, ROPE = 0xc9a66b, BAMBOO = 0xb98746, BIRD = 0x27232e, BEAK = 0xf2b632, CAT = 0x4a4752;

export const rod = (k, g, a, b, r, c) => {
  const from = V(...a), way = V(...b).sub(from);
  const m = k.F(g, cyl(r, r, +way.length().toFixed(2), 8), c, from.clone().addScaledVector(way, .5).toArray());
  m.quaternion.setFromUnitVectors(V(0, 1, 0), way.normalize());
  return m;
};

export function child(parent) {
  const k = kit(3), root = k.grp(parent), g = k.grp(root, [0, .04, 0], [0, PI, 0], .3);
  k.A(g, cyl(.54, .58, .42, 20), SHORTS, [0, 1.27, 0]);
  [.54, .57, .58, .56, .5].forEach((r, i, all) => k.F(g, cyl(all[i + 1] ?? .42, r, .24, 20), STRIPES[i], [0, 1.6 + .24 * i, 0]));
  const head = k.grp(g, [0, 3.2, 0]);
  k.A(head, ball(.78), SKIN);
  k.A(head, dome(.81), HAIR, [0, .04, -.07], { r: [-.5, 0, 0] });
  for (const s of S2) {
    k.F(head, ball(.13, 10), SKIN, [s * .77, -.08, 0]);
    k.N(head, ball(.07, 8), EYE, [s * .28, -.02, .72]);
    k.N(head, ball(.1, 8), BLUSH, [s * .46, -.24, .6], { s: [1, .6, .5] });
  }
  const arms = S2.map(s => {
    const arm = k.grp(g, [s * .62, 2.58, 0]);
    k.F(arm, cyl(.17, .2, .26, 12), STRIPES[0], [0, -.1, 0]);
    k.F(arm, cap(.12, .6), SKIN, [0, -.56, 0]);
    k.F(arm, ball(.15, 10), SKIN, [0, -.98, 0]);
    return arm;
  });
  const legs = S2.map(s => {
    const hip = k.grp(g, [s * .27, 1.12, 0]);
    k.F(hip, cap(.15, .32), SKIN, [0, -.3, 0]);
    const knee = k.grp(hip, [0, -.58, 0]);
    k.F(knee, cap(.13, .32), SKIN, [0, -.27, 0]);
    const foot = k.F(knee, ball(.17, 10), SKIN, [0, -.55, .1], { s: [.9, .6, 1.5] });
    return { hip, knee, foot };
  });
  return {
    root,
    apply({ arms: out, lift, stride, tiptoe, droop }) {
      g.position.y = .04 + .05 * tiptoe - .03 * droop;
      head.rotation.x = .45 * droop;
      arms.forEach((arm, i) => arm.rotation.set(0, 0, S2[i] * out));
      g.rotation.z = .07 * stride;
      legs.forEach(({ hip, knee, foot }, i) => {
        const raised = i ? lift : 0;
        hip.rotation.x = .7 * raised - .6 * stride * S2[i];
        knee.rotation.x = 2 * raised + .5 * Math.max(0, stride * S2[i]);
        foot.rotation.x = .7 * tiptoe;
      });
    },
  };
}

export function grandmother(parent, at) {
  const k = kit(3), hang = k.grp(parent, at), swing = k.grp(hang);
  for (const s of S2) {
    k.F(hang, tor(.07, .02), ROPE, [-.58, 0, s * 1.75], { r: [0, PI / 2, 0] });
    rod(k, hang, [-.58, 0, s * 1.75], [0, 0, s * 1.75], .016, ROPE);
    for (const x of [-.42, 0, .42]) rod(k, swing, [0, 0, s * 1.75], [x, -.56, s * 1.05], .014, ROPE);
  }
  k.F(swing, dome(1), NET, [0, -.55, 0], { r: [PI, 0, 0], s: [.56, .5, 1.3] });
  for (const z of [-.6, 0, .6]) k.N(swing, tor(.5, .018, PI), STRIPE, [0, -.56, z], { r: [0, 0, PI], s: [1.1, .96, 1] });
  const body = k.grp(swing, [0, -.78, 0]);
  k.F(body, cap(.2, .7), BA_BA, [0, .02, .5], { r: [PI / 2, 0, 0] });
  for (const s of S2) k.F(body, ball(.1, 10), SKIN, [s * .09, .05, 1.04], { s: [.8, .7, 1.3] });
  k.F(body, ball(.3, 12), PILLOW, [0, 0, -.86], { s: [1.1, .45, .8] });
  const upper = k.grp(body);
  k.F(upper, cap(.25, .42), BA_BA, [0, .06, -.3], { r: [PI / 2, 0, 0] });
  const head = k.grp(upper, [0, .3, -.8]);
  k.F(head, ball(.28), SKIN);
  k.F(head, dome(.3), GREY, [0, 0, -.02], { r: [-1.45, 0, 0] });
  k.F(head, ball(.14, 12), GREY, [0, .14, -.3]);
  const eyes = S2.map(s => k.N(head, ball(.045, 8), EYE, [s * .11, .2, .17]));
  const lids = S2.map(s => k.N(head, tor(.05, .013, PI), EYE, [s * .11, .2, .17], { r: [-.9, 0, PI] }));
  for (const s of S2) k.N(head, ball(.06, 8), BLUSH, [s * .19, .12, .18], { s: [1, .5, .7] });
  const arm = k.grp(upper, [.22, .18, -.42]);
  k.F(arm, cap(.07, .46), BA_BA, [.26, 0, 0], { r: [0, 0, PI / 2] });
  k.F(arm, ball(.085, 10), SKIN, [.58, 0, 0]);
  return {
    apply({ sway, turn, hand, eye, up }, time, calm) {
      const open = Math.max(eye, up);
      swing.rotation.z = up ? 0 : sway * (calm ? .5 : Math.sin(time * 2.4));
      body.rotation.z = -.4 * turn * (1 - up);
      upper.rotation.x = 1.15 * up;
      head.rotation.x = .9 + .2 * turn * (1 - up) - .9 * up;
      arm.rotation.set(0, -1.45 * (1 - hand), -.7 * hand * (1 - up));
      for (const one of eyes) one.scale.setScalar(open > .3 ? open : .001);
      for (const one of lids) one.visible = open <= .3;
    },
  };
}

export function mynah(parent, at) {
  const k = kit(2.4), g = k.grp(parent, at);
  k.F(g, cyl(.3, .3, .04, 16), BAMBOO, [0, -.3, 0]);
  k.F(g, dome(.3), BAMBOO, [0, .22, 0], { s: [1, .55, 1] });
  k.F(g, tor(.05, .015), BAMBOO, [0, .42, 0]);
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * 2 * PI;
    k.N(g, cyl(.012, .012, .52, 5), BAMBOO, [Math.cos(a) * .29, -.04, Math.sin(a) * .29]);
  }
  const bird = k.grp(g, [0, -.14, 0]);
  k.F(bird, ball(.13, 12), BIRD, [0, 0, 0], { s: [1, 1, 1.25] });
  k.F(bird, ball(.085, 10), BIRD, [0, .13, .1]);
  k.N(bird, cyl(0, .035, .1, 6), BEAK, [0, .12, .21], { r: [PI / 2, 0, 0] });
  k.N(bird, ball(.03, 6), BEAK, [.06, .15, .13]);
  return { apply(share, time, calm) { bird.scale.setScalar(1 + .7 * share + (calm ? 0 : .06 * share * Math.sin(time * 30))); } };
}

export function cat(parent, at) {
  const k = kit(2.4), g = k.grp(parent, at, [0, -.9, 0]);
  k.F(g, ball(.2, 14), CAT, [0, .11, 0], { s: [1.5, .62, 1.05] });
  k.F(g, ball(.12, 12), CAT, [.27, .13, .08]);
  for (const s of S2) k.N(g, cyl(0, .045, .08, 4), CAT, [.28 + s * .06, .25, .08]);
  k.F(g, tor(.2, .035, 2.6), CAT, [-.08, .05, .12], { r: [PI / 2, 0, 2.2] });
  return g;
}
