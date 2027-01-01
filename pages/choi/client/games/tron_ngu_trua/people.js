import { C, PI, S2, V, ball, box, cap, cyl, dome, kit, loft, tor } from '../../../../shared/client/parts.js';
import { settle } from './settle.js';

const SKIN = 0xf6cfa4, HAIR = 0x2b2431, GREY = 0xb9b6bd, EYE = 0x2b2431, BLUSH = 0xf2938c;
const STRIPES = [0xd8503f, 0xf6efe0, 0xd8503f, 0xf6efe0, 0xd8503f], SHORTS = 0x3b5b8c;
const BA_BA = 0xc9d6f2, NET = 0xfbf4e2, ROPE = 0xc9a66b, PILLOW = 0xffffff, BAMBOO = 0xb98746, BIRD = 0x27232e, BEAK = 0xf2b632;
const GINGER = 0xe8923a, FUR = 0xfff6e6;

export const rod = (k, g, a, b, r, c, round = false) => {
  const from = V(...a), way = V(...b).sub(from), long = +way.length().toFixed(2);
  const m = k.F(g, round ? cap(r, long) : cyl(r, r, long, 6), c, from.clone().addScaledVector(way, .5).toArray());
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
    const foot = k.grp(knee, [0, -.55, .1]);
    k.F(foot, ball(.17, 10), SKIN, [0, 0, 0], { s: [.9, .6, 1.5] });
    return { hip, knee, foot };
  });
  settle(root);
  return {
    root,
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

const SAG = .55, HALF_LONG = 1.3;
const sagAt = z => SAG * Math.cos(z / HALF_LONG * PI / 2);
const cloth = () => C('tnt-hammock', () => loft(Array.from({ length: 13 }, (_, i) => {
  const z = -HALF_LONG + i * HALF_LONG / 6, wide = Math.cos(z / HALF_LONG * PI / 2);
  return [z, .26 + .3 * wide, .05 + .02 * wide, sagAt(z), 0, 2.2];
}), 20));

function face(k, head, open) {
  const eyes = S2.map(s => {
    const eye = k.grp(head, [s * .11, .04, .25]);
    if (open) k.N(eye, ball(.045, 8), EYE);
    else k.N(eye, tor(.05, .013, PI), EYE, [0, 0, 0], { r: [0, 0, PI] });
    return eye;
  });
  for (const s of S2) k.N(head, ball(.06, 8), BLUSH, [s * .19, -.06, .21], { s: [1, .6, .5] });
  k.F(head, dome(.3), GREY, [0, .02, -.03], { r: [-.55, 0, 0] });
  k.F(head, ball(.14, 12), GREY, [0, .26, -.18]);
  return eyes;
}

export function grandmother(parent, at) {
  const k = kit(3), hang = k.grp(parent, at), swing = k.grp(hang);
  for (const s of S2) {
    const hook = [-.4, .3, s * 1.95];
    k.F(hang, tor(.06, .02), ROPE, hook, { r: [0, PI / 2, 0] });
    for (const x of [-.24, -.12, 0, .12, .24]) rod(k, hang, hook, [x, 0, s * HALF_LONG], .008, ROPE);
  }
  k.F(swing, cloth(), NET, [0, 0, 0], { r: [PI / 2, 0, 0] });

  const lying = k.grp(swing);
  rod(k, lying, [0, .17 - sagAt(.1), .1], [0, .19 - sagAt(.95), .95], .19, BA_BA, true);
  for (const s of S2) k.F(lying, ball(.1, 10), SKIN, [s * .09, .2 - sagAt(1.05), 1.1], { s: [.8, .7, 1.3] });
  rod(k, lying, [0, .2 - sagAt(.1), .05], [0, .24 - sagAt(-.5), -.5], .24, BA_BA, true);
  k.F(lying, ball(.3, 12), PILLOW, [0, .12 - sagAt(-.9), -.92], { s: [1.1, .45, .8] });
  const head = k.grp(lying, [0, .42 - sagAt(-.85), -.85], [-.75, 0, 0]);
  k.F(head, ball(.28), SKIN);
  const shut = face(k, head, false), wide = face(k, head, true);
  const arm = k.grp(lying, [.2, .3 - sagAt(-.4), -.4]);
  k.F(arm, cap(.07, .46), BA_BA, [.26, 0, 0], { r: [0, 0, PI / 2] });
  k.F(arm, ball(.085, 10), SKIN, [.58, 0, 0]);

  const sitting = k.grp(hang, [.12, -SAG + .1, .15], [0, .6, 0]);
  k.F(sitting, cap(.24, .42), BA_BA, [0, .36, 0]);
  const up = k.grp(sitting, [0, 1, 0]);
  k.F(up, ball(.28), SKIN);
  face(k, up, true);
  for (const s of S2) {
    rod(k, sitting, [s * .12, .08, .05], [s * .14, .04, .42], .13, BA_BA, true);
    rod(k, sitting, [s * .14, .04, .42], [s * .14, -.42, .46], .11, BA_BA, true);
    k.F(sitting, ball(.1, 10), SKIN, [s * .14, -.5, .5], { s: [.8, .7, 1.3] });
  }
  rod(k, sitting, [-.27, .58, 0], [-.44, .34, .04], .07, BA_BA, true);
  rod(k, sitting, [-.44, .34, .04], [-.27, .16, .12], .07, BA_BA, true);
  rod(k, sitting, [.27, .58, 0], [.36, .36, .14], .07, BA_BA, true);
  rod(k, sitting, [.36, .36, .14], [.25, .78, .2], .07, BA_BA, true);
  k.F(sitting, ball(.085, 10), SKIN, [.24, .84, .22]);
  settle(hang);
  return {
    apply({ sway, turn, hand, eye, up: awake }, time, calm) {
      lying.visible = !awake;
      sitting.visible = !!awake;
      swing.rotation.z = awake ? 0 : sway * (calm ? .5 : Math.sin(time * 2.4));
      lying.rotation.z = -.2 * turn;
      head.rotation.set(-.75, .7 * turn, 0);
      arm.rotation.set(0, -1.45 * (1 - hand), -1.3 * hand);
      for (const one of shut) one.visible = eye <= .3;
      for (const one of wide) {
        one.visible = eye > .3;
        one.scale.setScalar(Math.max(eye, .3));
      }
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
  settle(g);
  return { apply(share, time, calm) { bird.scale.setScalar(1 + .7 * share + (calm ? 0 : .06 * share * Math.sin(time * 30))); } };
}

export function cat(parent, at) {
  const k = kit(2.4), g = k.grp(parent, at, [0, .7, 0]);
  k.F(g, ball(.19, 14), GINGER, [0, .1, 0], { s: [1.35, .6, 1.1] });
  k.N(g, ball(.1, 10), FUR, [.06, .13, .1], { s: [1.2, .5, .9] });
  k.F(g, ball(.115, 12), GINGER, [.2, .13, .13]);
  k.N(g, ball(.055, 8), FUR, [.27, .1, .17]);
  for (const s of S2) k.F(g, cyl(0, .05, .1, 4), GINGER, [.2 + s * .065, .24, .12]);
  k.F(g, tor(.2, .035, 3.4), GINGER, [0, .05, .03], { r: [PI / 2, 0, 1.9] });
  k.N(g, box(.1, .012, .012, .004), EYE, [.25, .15, .22], { r: [0, -.5, 0] });
  return g;
}
