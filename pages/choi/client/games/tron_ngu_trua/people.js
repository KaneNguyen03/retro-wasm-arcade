import { C, PI, S2, V, ball, box, cap, cyl, dome, kit, loft, tor } from '../../../../shared/client/parts.js';
import { settle } from './settle.js';

const SKIN = 0xf6cfa4, HAIR = 0x2b2431, GREY = 0x8f95a6, EYE = 0x2b2431, BLUSH = 0xf2938c, LIP = 0xc9605a;
const STRIPES = [0xd8503f, 0xf6efe0, 0xd8503f, 0xf6efe0, 0xd8503f], SHORTS = 0x3b5b8c;
const BLOUSE = 0xa6cdf0, TROUSERS = 0x2b2431, BUTTON = 0xffffff, NET = 0xfbf4e2, ROPE = 0xc9a66b, STRING = 0xefe3c8, PILLOW = 0xffffff, BAMBOO = 0xb98746, BIRD = 0x27232e, BEAK = 0xf2b632;
const GINGER = 0xe8923a, FUR = 0xfff6e6;

export const rod = (k, g, a, b, r, c, round = false, ink = true) => {
  const from = V(...a), way = V(...b).sub(from), long = +way.length().toFixed(2);
  const m = (ink ? k.F : k.N)(g, round ? cap(r, long) : cyl(r, r, long, 6), c, from.clone().addScaledVector(way, .5).toArray());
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
  return [z, .22 + .26 * wide, .05 + .02 * wide, sagAt(z), 0, 2.2];
}), 20));

function face(k, head) {
  const eyes = ['shut', 'open'].map(kind => S2.map(s => {
    const eye = k.grp(head, [s * .11, .04, .262]);
    if (kind == 'open') k.N(eye, ball(.04, 8), EYE);
    else k.N(eye, tor(.05, .012, PI), EYE, [0, 0, .01], { r: [.1, 0, PI] });
    return eye;
  }));
  k.N(head, ball(.035, 8), SKIN, [0, -.03, .285]);
  k.N(head, tor(.04, .011, PI), LIP, [0, -.1, .262], { r: [.2, 0, PI] });
  for (const s of S2) {
    k.N(head, ball(.055, 8), BLUSH, [s * .18, -.07, .215], { s: [1, .6, .4] });
    k.F(head, ball(.06, 8), SKIN, [s * .275, 0, 0]);
  }
  k.F(head, dome(.31), GREY, [0, .03, -.02], { r: [-.3, 0, 0] });
  k.F(head, ball(.15, 12), GREY, [0, .31, -.1]);
  return eyes;
}

function blouse(k, g, from, to) {
  rod(k, g, from, to, .24, BLOUSE, true);
  const a = V(...from), way = V(...to).sub(a);
  for (const part of [.25, .5, .75]) k.N(g, ball(.028, 6), BUTTON, a.clone().addScaledVector(way, part).add(V(0, .05, .235)).toArray());
}

export function grandmother(parent, at) {
  const k = kit(3), hang = k.grp(parent, at), swing = k.grp(hang);
  for (const s of S2) {
    const hook = [-.36, .3, s * 1.95];
    k.F(hang, tor(.06, .02), ROPE, hook, { r: [0, PI / 2, 0] });
    for (const x of [-.2, -.1, 0, .1, .2]) rod(k, hang, hook, [x, 0, s * HALF_LONG], .006, STRING, false, false);
  }
  k.F(swing, cloth(), NET, [0, 0, 0], { r: [PI / 2, 0, 0] });

  const lying = k.grp(swing);
  rod(k, lying, [0, .17 - sagAt(.1), .1], [0, .19 - sagAt(.95), .95], .19, TROUSERS, true);
  for (const s of S2) k.F(lying, ball(.1, 10), SKIN, [s * .09, .2 - sagAt(1.05), 1.1], { s: [.8, .7, 1.3] });
  const chest = k.grp(lying, [0, .2 - sagAt(.1), .05], [-1.25, 0, 0]);
  blouse(k, chest, [0, 0, 0], [0, .58, 0]);
  k.F(lying, ball(.3, 12), PILLOW, [0, .12 - sagAt(-.9), -.92], { s: [1.1, .45, .8] });
  const head = k.grp(lying, [0, .42 - sagAt(-.85), -.85], [-.3, 0, 0]);
  k.F(head, ball(.28), SKIN);
  k.F(head, tor(.2, .03), BLOUSE, [0, -.24, .02], { r: [PI / 2, 0, 0] });
  const [shut, wide] = face(k, head);
  const arm = k.grp(lying, [.24, .3 - sagAt(-.4), -.4]);
  k.F(arm, cap(.07, .5), BLOUSE, [.28, 0, 0], { r: [0, 0, PI / 2] });
  k.F(arm, ball(.085, 10), SKIN, [.62, 0, 0]);

  const sitting = k.grp(hang, [.3, -SAG + .2, -.45], [0, .55, 0]);
  blouse(k, sitting, [0, .12, 0], [0, .62, 0]);
  const up = k.grp(sitting, [0, 1, 0]);
  k.F(up, ball(.28), SKIN);
  k.F(up, tor(.2, .03), BLOUSE, [0, -.24, .02], { r: [PI / 2, 0, 0] });
  for (const one of face(k, up)[0]) one.visible = false;
  for (const s of S2) {
    rod(k, sitting, [s * .12, .08, .05], [s * .14, .04, .46], .13, TROUSERS, true);
    rod(k, sitting, [s * .14, .04, .46], [s * .14, -.44, .5], .11, TROUSERS, true);
    k.F(sitting, ball(.1, 10), SKIN, [s * .14, -.52, .54], { s: [.8, .7, 1.3] });
  }
  rod(k, sitting, [-.27, .58, 0], [-.44, .34, .04], .07, BLOUSE, true);
  rod(k, sitting, [-.44, .34, .04], [-.27, .16, .12], .07, BLOUSE, true);
  rod(k, sitting, [.27, .58, 0], [.36, .36, .14], .07, BLOUSE, true);
  rod(k, sitting, [.36, .36, .14], [.25, .78, .2], .07, BLOUSE, true);
  k.F(sitting, ball(.085, 10), SKIN, [.24, .84, .22]);
  settle(hang);
  return {
    apply({ sway, turn, hand, eye, up: awake }, time, calm) {
      lying.visible = !awake;
      sitting.visible = !!awake;
      swing.rotation.z = awake ? 0 : sway * (calm ? .5 : Math.sin(time * 2.4));
      lying.rotation.z = -.2 * turn;
      head.rotation.set(-.3, .7 * turn, 0);
      arm.rotation.set(0, -1.45 * (1 - hand), -.8 * hand);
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
  const head = k.grp(g, [.2, .13, .13]);
  k.F(head, ball(.115, 12), GINGER);
  k.N(head, ball(.055, 8), FUR, [.07, -.03, .04]);
  for (const s of S2) k.F(head, cyl(0, .05, .1, 4), GINGER, [s * .065, .11, -.01]);
  k.N(head, box(.1, .012, .012, .004), EYE, [.05, .02, .09], { r: [0, -.5, 0] });
  const tail = k.grp(g, [-.22, .06, .03]);
  k.F(tail, tor(.2, .035, 2.2), GINGER, [.22, 0, 0], { r: [PI / 2, 0, 3.1] });
  settle(g);
  return {
    apply(alarm, time, calm) {
      head.position.y = .13 + .09 * alarm;
      head.rotation.z = .5 * alarm;
      tail.rotation.y = alarm * (calm ? .5 : .6 * Math.sin(time * 16));
    },
  };
}
