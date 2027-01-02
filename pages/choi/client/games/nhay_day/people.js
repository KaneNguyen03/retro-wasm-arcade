import { S2, V, cyl, dome, kit } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';
import { hoop, orb, pill, slab } from './shapes.js';

const SKIN = 0xf2c193, EYE = 0x2b2431, BLUSH = 0xee8f80, SHIRT = 0xfffdf5, SCARF = 0xe03a2c, SOCK = 0xffffff;
const FUR = 0xe0a050, CREAM = 0xfff0d4;
const DOWN = V(0, -1, 0), ARM = .31;
const k = kit(3);
const piece = (parent, at, make) => {
  const group = k.grp(parent, at);
  make(group);
  return group;
};

const still = (root, plain) => {
  settle(root);
  for (const group of plain) group.traverse(mesh => { mesh.castShadow = false; });
};

const HAIR = {
  crop: (g, hair) => k.F(g, pill(.05, .16), hair, [.05, .2, .17], { r: [0, 0, 1.2] }),
  tails(g, hair) {
    for (const s of S2) {
      k.F(g, orb(.085, 12), hair, [s * .28, -.03, -.06], { s: [.8, 1.5, .8] });
      k.N(g, orb(.04, 8), SCARF, [s * .26, .08, -.05]);
    }
  },
  bun(g, hair) {
    k.F(g, orb(.12, 12), hair, [0, .29, -.06]);
    k.N(g, hoop(.07, .025), 0xffc93c, [0, .22, -.05], { r: [1.3, 0, 0] });
  },
  cap(g) {
    k.F(g, dome(.275), 0x2f6fb5, [0, .05, -.01]);
    k.F(g, cyl(.17, .17, .03, 16), 0x2f6fb5, [0, .08, .2], { s: [1, 1, .9] });
  },
};

export function pupil(parent, { bottom, shoe, hair, style, skirt = false, look = 0 }) {
  const root = k.grp(parent);
  const body = piece(root, [0, .46, 0], g => {
    k.A(g, skirt ? cyl(.14, .25, .24, 18) : cyl(.155, .17, .18, 18), bottom, [0, .02, 0]);
    k.A(g, cyl(.11, .16, .3, 18), SHIRT, [0, .24, 0]);
    k.F(g, cyl(.1, .145, .06, 14), SCARF, [0, .37, 0]);
    k.F(g, orb(.035, 8), SCARF, [0, .345, .135]);
    for (const s of S2) k.F(g, slab(.05, .15, .025), SCARF, [s * .032, .27, .15], { r: [-.15, 0, s * .22] });
    const head = k.grp(g, [0, .6, 0], [0, look, 0]);
    k.A(head, orb(.25, 20), SKIN);
    k.A(head, dome(.263), hair, [0, .015, -.028], { r: [-.42, 0, 0] });
    for (const s of S2) {
      k.N(head, orb(.045, 8), SKIN, [s * .245, -.03, 0]);
      k.N(head, orb(.03, 8), EYE, [s * .09, -.005, .228], { s: [1, 1.35, .6] });
      k.N(head, orb(.038, 8), BLUSH, [s * .155, -.075, .185], { s: [1, .6, .5] });
    }
    k.N(head, orb(.036, 8), 0xa83a35, [0, -.1, .215], { s: [1.1, .65, .5] });
    HAIR[style](head, hair);
    for (const one of [...head.children]) g.attach(one);
    g.remove(head);
  });
  const arms = S2.map(s => piece(body, [s * .145, .34, 0], g => {
    k.F(g, pill(.055, .07), SHIRT, [0, -.04, 0]);
    k.F(g, pill(.036, .17), SKIN, [0, -.19, 0]);
    k.F(g, orb(.048, 8), SKIN, [0, -.31, 0]);
  }));
  const thighs = piece(body, [0, -.04, 0], g => {
    for (const s of S2) k.F(g, pill(.055, .1), skirt ? SKIN : bottom, [s * .08, -.09, 0]);
  });
  const shins = piece(thighs, [0, -.19, 0], g => {
    for (const s of S2) {
      k.F(g, pill(.045, .08), SKIN, [s * .08, -.07, 0]);
      k.N(g, cyl(.05, .05, .05, 10), SOCK, [s * .08, -.14, 0]);
      k.F(g, orb(.068, 10), shoe, [s * .08, -.185, .035], { s: [.85, .65, 1.45] });
    }
  });
  still(root, arms);
  const reach = V(0, 0, 0);
  return {
    root,
    hold(i, point) {
      root.updateMatrixWorld(true);
      body.worldToLocal(reach.set(...point)).sub(arms[i].position);
      arms[i].scale.y = reach.length() / ARM;
      arms[i].quaternion.setFromUnitVectors(DOWN, reach.normalize());
    },
    apply({ up = 0, bend = 0, fold = 0, arms: out = .2 }) {
      root.position.y = up;
      body.position.y = .46 - .09 * bend;
      arms.forEach((arm, i) => arm.rotation.set(0, 0, S2[i] * out));
      thighs.rotation.x = -.8 * bend - .5 * fold;
      shins.rotation.x = 1.5 * bend + 1.25 * fold;
    },
  };
}

export function puppy(parent) {
  const root = k.grp(parent);
  const body = piece(root, [0, .25, 0], g => {
    k.A(g, pill(.13, .22), FUR, [0, 0, 0], { r: [Math.PI / 2, 0, 0] });
    k.N(g, orb(.115, 10), CREAM, [0, -.045, .09]);
    k.A(g, orb(.16, 16), FUR, [0, .2, .2]);
    k.F(g, orb(.08, 10), CREAM, [0, .15, .33], { s: [1.1, .8, 1] });
    k.N(g, orb(.03, 8), EYE, [0, .185, .405]);
    k.F(g, hoop(.11, .025), SCARF, [0, .1, .13], { r: [.9, 0, 0] });
    for (const s of S2) {
      k.N(g, orb(.024, 8), EYE, [s * .065, .245, .335]);
      k.F(g, orb(.07, 10), 0xa8682c, [s * .145, .24, .17], { s: [.5, 1.35, .9], r: [0, 0, s * .35] });
    }
  });
  const tail = piece(body, [0, .08, -.22], g => k.F(g, pill(.03, .13), FUR, [0, .08, -.03], { r: [-.4, 0, 0] }));
  const legs = S2.map(s => piece(body, [0, -.06, s * .12], g => {
    for (const x of S2) k.F(g, pill(.036, .09), CREAM, [x * .075, -.1, 0]);
  }));
  still(root, [body]);
  return {
    root,
    apply({ up = 0, bend = 0, wag = 0 }) {
      root.position.y = up;
      body.position.y = .25 - .06 * bend;
      body.rotation.x = -.5 * up;
      tail.rotation.z = .6 * wag;
      legs.forEach((leg, i) => { leg.rotation.x = -S2[i] * 2.4 * up; });
    },
  };
}
