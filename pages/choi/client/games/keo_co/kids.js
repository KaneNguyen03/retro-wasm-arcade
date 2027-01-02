import { PI, S2, T, V, ball, cyl, dome, kit, tor } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';
import { GRIP } from './view.js';

const SKIN = 0xf3c59b, EYE = 0x2a2230, BLUSH = 0xf0917f, SOLE = 0xfff3d9;
const LOOKS = [
  { shirt: 0xe0483a, band: 0xffe08a, shorts: 0x5a4a8a, hair: [0x2a2230, 0x4a2f22, 0x2a2230] },
  { shirt: 0x2f86c9, band: 0xfff3d9, shorts: 0x3f6b46, hair: [0x4a2f22, 0x2a2230, 0x6b4428] },
];
const k = kit(2.6), UP = V(0, 1, 0);

function limb(group, from, to, r, color) {
  const a = V(...from), b = V(...to), way = b.clone().sub(a), turn = new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(UP, way.clone().normalize()));
  k.F(group, cyl(r, r, +way.length().toFixed(3), 8), color, a.add(b).multiplyScalar(.5).toArray(), { r: [turn.x, turn.y, turn.z] });
}

export function kid(parent, who, i) {
  const { shirt, band, shorts, hair } = LOOKS[who], off = i % 2 ? .2 : -.2;
  const root = k.grp(parent), trunk = k.grp(root, [0, .44, 0]);
  k.F(trunk, cyl(.17, .2, .2, 12), shorts, [0, .04, 0]);
  k.A(trunk, cyl(.12, .19, .34, 12), shirt, [0, .26, 0]);
  const head = [0, .66, -.03];
  k.A(trunk, ball(.265, 14), SKIN, head);
  k.A(trunk, dome(.28), hair[i], [0, .69, .01], { r: [.35, 0, 0] });
  k.F(trunk, dome(.292), shirt, [0, .735, .015], { r: [.2, 0, 0], s: [1, .92, 1] });
  k.F(trunk, tor(.272, .036), band, [0, .74, -.02], { r: [PI / 2 + .12, 0, 0] });
  for (const s of S2) {
    k.F(trunk, cyl(.02, .045, .18, 6), band, [s * .06, .66, .3], { r: [.5, 0, s * .45] });
    k.N(trunk, ball(.034, 8), EYE, [s * .1, .66, -.28], { s: [1, 1.4, .6] });
    k.N(trunk, ball(.045, 8), BLUSH, [s * .165, .59, -.235], { s: [1, .6, .5] });
    if (i == 1) k.F(trunk, ball(.1, 10), hair[i], [s * .31, .62, .1], { s: [.8, 1.4, .8] });
    const hand = [-off, GRIP - .44 - .06, -.36 - .09 * s];
    limb(trunk, [s * .15, .36, -.02], [(s * .15 - off) / 2, .24, -.22], .055, shirt);
    limb(trunk, [(s * .15 - off) / 2, .24, -.22], hand, .045, SKIN);
    k.F(trunk, ball(.055, 8), shirt, [(s * .15 - off) / 2, .24, -.22]);
    k.F(trunk, ball(.07, 8), SKIN, hand);
  }
  const legs = S2.map(s => {
    const leg = k.grp(root, [s * .11, .44, 0]);
    k.F(leg, cyl(.085, .1, .18, 10), shorts, [0, -.08, 0]);
    k.F(leg, cyl(.055, .06, .22, 8), SKIN, [0, -.25, 0]);
    k.F(leg, ball(.09, 10), SOLE, [0, -.38, -.04], { s: [.85, .6, 1.4] });
    return leg;
  });
  settle(root);
  root.position.x = off;
  return {
    root,
    apply({ lean, tip, hop, step }) {
      root.rotation.x = tip;
      root.position.y = hop + .1 * Math.abs(tip);
      trunk.rotation.x = lean;
      legs.forEach((leg, n) => { leg.rotation.x = S2[n] * step - .2 * Math.min(1, lean); });
    },
  };
}
