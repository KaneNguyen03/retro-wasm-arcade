import { T } from '../../../../shared/client/kit.js';
import { PI, S2, ball, box, cyl, kit, tor } from '../../../../shared/client/parts.js';
import { settle } from './settle.js';

const IRON = 0xaab4bf, FAN = 0x6fb3b8, CLOTH = 0xf6eeda, HEM = 0xd8503f, LEAF = 0x6fae5a, LEAF_LIGHT = 0x9acb6a, TRUNK = 0x8a5a3a, SHADOW = 0x4a3f52, CUP = 0xfbf1dc, POT = 0xd98a4e;
const RIBBONS = [0xd8503f, 0xf2b632, 0xd8503f];

const wave = (time, speed, calm) => (calm ? 0 : Math.sin(time * speed));

export function fan(parent, at) {
  const k = kit(2.6), g = k.grp(parent, at);
  k.F(g, cyl(.26, .3, .06, 20), IRON, [0, .03, 0]);
  k.F(g, cyl(.035, .035, 1.25, 8), IRON, [0, .66, 0]);
  const head = k.grp(g, [0, 1.32, 0]);
  k.F(head, cyl(.1, .1, .2, 12), FAN, [0, 0, -.08], { r: [PI / 2, 0, 0] });
  k.F(head, tor(.34, .02), IRON, [0, 0, .08]);
  k.F(head, tor(.18, .012), IRON, [0, 0, .1]);
  const blades = k.grp(head, [0, 0, .06]);
  for (let i = 0; i < 3; i++) k.N(blades, box(.3, .13, .02, .01), FAN, [Math.cos(i * 2.094) * .17, Math.sin(i * 2.094) * .17, 0], { r: [0, .3, i * 2.094] });
  const ribbons = RIBBONS.map((color, i) => {
    const ribbon = k.grp(head, [(i - 1) * .2, -.28 + .06 * (i % 2), .1]);
    k.N(ribbon, box(.045, .012, .5, .005), color, [0, 0, .25]);
    return ribbon;
  });
  settle(g);
  let spin = 0;
  return {
    apply({ power, left }, time, calm, seconds) {
      spin += power * seconds * 22;
      blades.rotation.z = spin;
      head.rotation.set(power ? 0 : .35, -.9 + (power ? (1 - 2 * left) * .7 : 0), 0);
      ribbons.forEach((ribbon, i) => ribbon.rotation.set((1 - power) * 1.5 + .14 * power * wave(time + i, 19, calm), .1 * power * wave(time + 2 * i, 13, calm), 0));
    },
  };
}

export function curtain(parent, at) {
  const k = kit(2.6), g = k.grp(parent, at);
  k.F(g, cyl(.02, .02, .9, 6), TRUNK, [0, 0, 0], { r: [PI / 2, 0, 0] });
  const cloth = k.grp(g), sheet = k.grp(cloth, [0, -.66, 0]);
  k.F(sheet, box(.05, 1.3, .8, .025), CLOTH);
  k.N(sheet, box(.054, .12, .8, .025), HEM, [0, -.5, 0]);
  settle(g);
  return {
    apply({ power }, time, calm) {
      const puffed = 1 + power * (5 + 2 * wave(time, 6, calm));
      sheet.scale.x = puffed;
      sheet.position.x = .025 * puffed;
      cloth.rotation.z = .1 * power;
    },
  };
}

export function tree(parent, at) {
  const k = kit(2.6), g = k.grp(parent, at);
  k.F(g, cyl(.12, .16, 2.8, 8), TRUNK, [0, 1.4, 0]);
  const crown = k.grp(g, [0, 3.1, 0]);
  k.F(crown, ball(.9, 14), LEAF, [0, .25, 0]);
  k.F(crown, ball(.6, 14), LEAF_LIGHT, [-.65, -.05, .1]);
  k.F(crown, ball(.55, 14), LEAF_LIGHT, [.6, .05, .1]);
  settle(g);
  return {
    apply({ power }, time, calm) {
      crown.rotation.z = .09 * power * wave(time, 23, calm);
      crown.scale.setScalar(1 + .05 * power * (calm ? 1 : Math.abs(Math.sin(time * 17))));
    },
  };
}

export function motorbike(parent, at) {
  const k = kit(0), g = k.grp(parent, at), dark = { e: 1 };
  for (const s of S2) k.N(g, cyl(.26, .26, .08, 16), SHADOW, [s * .5, .26, 0], { r: [PI / 2, 0, 0], ...dark });
  k.N(g, box(1.05, .3, .1, .05), SHADOW, [0, .52, 0], dark);
  k.N(g, box(.34, .62, .1, .05), SHADOW, [-.05, .98, 0], { r: [0, 0, -.12], ...dark });
  k.N(g, ball(.19, 12), SHADOW, [.02, 1.45, 0], dark);
  k.N(g, box(.08, .5, .1, .02), SHADOW, [.42, .78, 0], { r: [0, 0, .5], ...dark });
  settle(g);
  return { apply({ on, left }) { g.visible = on; g.position.x = at[0] + 2.6 * (left - .5); } };
}

export function teaSet(parent, at) {
  const k = kit(2.2), g = k.grp(parent, at);
  k.F(g, ball(.13, 12), POT, [0, .11, 0], { s: [1, .85, 1] });
  k.F(g, ball(.035, 6), POT, [0, .24, 0]);
  k.F(g, cyl(.02, .03, .14, 6), POT, [.15, .13, 0], { r: [0, 0, -1] });
  const cups = [[-.02, .3], [.14, .24]].map(([x, z]) => {
    const cup = k.grp(g, [x, .035, z]);
    k.F(cup, cyl(.05, .035, .07, 10), CUP);
    return cup;
  });
  settle(g);
  return {
    apply({ power }, time, calm) {
      cups.forEach((cup, i) => {
        cup.position.y = .035 + .012 * power * Math.abs(wave(time + i, 55, calm));
        cup.rotation.z = .12 * power * wave(time + i, 47, calm);
      });
    },
  };
}

const LIGHT = new T.MeshBasicMaterial({ color: 0xfff4c4, transparent: true, opacity: .42, depthWrite: false });
const STRIPE = new T.PlaneGeometry(.95, .09);

export function sunPatch(parent, at) {
  const g = new T.Group();
  g.position.set(...at);
  for (let i = 0; i < 5; i++) {
    const stripe = new T.Mesh(STRIPE, LIGHT);
    stripe.rotation.set(-PI / 2, 0, .35);
    stripe.position.set(0, 0, i * .17);
    g.add(stripe);
  }
  parent.add(g);
  return { apply({ power }, time, calm) { g.position.x = at[0] + .035 * power * wave(time + at[2], 21, calm); } };
}
