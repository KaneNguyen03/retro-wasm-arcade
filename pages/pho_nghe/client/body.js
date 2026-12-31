import { T, S2, V, cap, kit } from './parts.js';

export const HIP = [.26, 1.30, 0], KNEE = [.29, .80, .05], FOOT = [.31, .18, 0], ARM = [.52, 2.20, 0], HAND = [.86, 1.52, .16];

export const link = (k, g, a, b, r, c) => {
  const from = V(...a), way = V(...b).sub(from), m = k.A(g, cap(r, +way.length().toFixed(3)), c, from.clone().addScaledVector(way, .5).toArray());
  m.quaternion.setFromUnitVectors(V(0, 1, 0), way.normalize());
};
export const side = (s, [x, y, z]) => [s * x, y, z];
export const body = px => {
  const k = kit(px), root = new T.Group(), torso = k.grp(root);
  return { k, root, torso, b: { torso, arm: S2.map(() => k.grp(torso)), apron: k.grp(torso), leg: S2.map(() => ({ thigh: k.grp(root), shin: k.grp(root), foot: k.grp(root) })) } };
};
export const jointed = (root, b, own) => {
  root.userData.joints = { b, HIP, KNEE, FOOT, ARM, APRON: [0, 1.9, .46], hip: 1.3, size: 1, reach: .46, top: 4.7, tall: 4.5, eye: 3.0, ...own };
  return root;
};
