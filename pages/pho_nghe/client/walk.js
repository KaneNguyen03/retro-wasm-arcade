import { T } from './kit.js';
import { kit, V, holes, ringPts, cyl, PI } from './parts.js';

const FIG = .90, STANCE = .37;
const side = (i, [x, y, z]) => [(i ? 1 : -1) * x, y, z];

export function rig(root, color, bake) {
  root.updateMatrixWorld(true);
  const part = (objs, p) => {
    const g = new T.Group();
    g.position.set(...p);
    root.add(g);
    g.updateMatrixWorld(true);
    for (const o of objs) g.attach(o);
    const b = bake(g);
    root.remove(g);
    b.position.set(...p);
    return b;
  };
  const J = root.userData.joints, { leg, arm, ap, cp } = limbs(root, part, J);
  const b = bake(root);
  for (const m of [b, ...arm, ap, cp]) m.position.y -= J.hip;
  const k = kit(2.6), r = new T.Group();
  k.F(r, holes('rg2', ringPts(1.04, 40), [ringPts(.83, 40)], .03, .004), 0xfff4dc, [0, .085, 0], { r: [-PI / 2, 0, 0] });
  k.N(r, cyl(.85, .85, .02, 40), color, [0, .075, 0], { e: 1 });
  const ring = bake(r), ptr = new T.Group();
  k.A(ptr, new T.ConeGeometry(.62, .95, 4).rotateX(PI), color, [0, .48, 0]);
  const mark = bake(ptr);
  mark.position.y = J.top;
  mark.traverse(o => {
    if (!o.isMesh) return;
    o.material = o.material.clone();
    o.material.depthTest = false;
    o.material.transparent = true;
    o.renderOrder = o.material.side == T.BackSide ? 8 : 9;
  });
  const parts = { b, arm, ap, cp, leg, ring };
  return { ...figure({ ...parts, mark }, J), twin: () => figure(parts, J, o => o.clone()) };
}

const limbs = (root, part, J) => {
  const { b } = J, p = b.torso.localToWorld(V(J.ARM[0], J.ARM[1], J.ARM[2]));
  delete J.b;
  const arm = b.arm.map((g, i) => part([g], [(i ? 1 : -1) * p.x, p.y, p.z]));
  return {
    arm, ap: part([b.apron], J.APRON), cp: part([b.cape], J.CAPE),
    leg: b.leg.map((l, i) => ({ s: i ? 1 : -1, thigh: part([l.thigh], side(i, J.HIP)), shin: part([l.shin], side(i, J.KNEE)), foot: part([l.foot], side(i, J.FOOT)) })),
  };
};

function figure({ b, arm, ap, cp, leg, ring, mark }, J, take = o => o) {
  const { HIP, KNEE, FOOT, reach } = J;
  const L1 = Math.hypot(HIP[1] - KNEE[1], KNEE[2] - HIP[2]), L2 = Math.hypot(KNEE[1] - FOOT[1], FOOT[2] - KNEE[2]);
  const A1 = Math.atan2(KNEE[2] - HIP[2], HIP[1] - KNEE[1]), A2 = Math.atan2(FOOT[2] - KNEE[2], KNEE[1] - FOOT[1]);
  const g = new T.Group(), q = new T.Group(), torso = new T.Group(), arms = arm.map(take), apron = take(ap), cape = take(cp);
  const legs = leg.map(l => ({ s: l.s, thigh: take(l.thigh), shin: take(l.shin), foot: take(l.foot) }));
  torso.position.y = J.hip;
  torso.add(take(b), ...arms, apron, cape);
  q.add(torso);
  for (const l of legs) q.add(l.thigh, l.shin, l.foot);
  q.scale.setScalar(FIG * J.size);
  g.add(take(ring), q);
  if (mark) g.add(mark);
  const pose = (ph, w, fx = {}) => {
    const sw = Math.sin(ph * 2 * PI), A = reach * w, ST = STANCE, drop = w * (.12 + .05 * Math.cos((ph - ST / 2) * 4 * PI)) + (fx.crouch || 0);
    let kz = 0;
    for (const l of legs) {
      let t = (ph + (l.s > 0 ? 0 : .5)) % 1, z, up = 0, pitch = 0;
      if (t < 0) t += 1;
      if (t < ST) {
        const u = t / ST;
        z = A * (1 - 2 * u);
        pitch = u > .72 ? (u - .72) / .28 * .42 * w : u < .16 ? -(1 - u / .16) * .22 * w : 0;
        up = u > .72 ? (u - .72) / .28 * .10 * w : 0;
      } else {
        const u = (t - ST) / (1 - ST), e = u * u * (3 - 2 * u);
        z = A * (2 * e - 1);
        up = w * (.34 * Math.sin(u * PI) ** .9 + .10 * (1 - u) ** 2);
        pitch = w * (.42 * (1 - u) ** 1.5 - .22 * u ** 2 + .25 * Math.sin(u * PI));
      }
      z += (fx.stance || 0) * l.s;
      const Hy = HIP[1] - drop, Hz = HIP[2], Ay = FOOT[1] + up, Az = FOOT[2] + z, dy = Hy - Ay, dz = Az - Hz, R = Math.min(Math.hypot(dy, dz), L1 + L2 - 1e-4);
      const a = Math.atan2(dz, dy) + Math.acos(Math.min(1, (L1 * L1 + R * R - L2 * L2) / (2 * L1 * R))), c = a - (PI - Math.acos(Math.max(-1, (L1 * L1 + L2 * L2 - R * R) / (2 * L1 * L2))));
      const ky = Hy - L1 * Math.cos(a), k2 = Hz + L1 * Math.sin(a);
      l.thigh.position.y = Hy;
      l.thigh.position.z = Hz;
      l.thigh.rotation.x = -(a - A1);
      l.shin.position.y = ky;
      l.shin.position.z = k2;
      l.shin.rotation.x = -(c - A2);
      l.foot.position.y = ky - L2 * Math.cos(c);
      l.foot.position.z = k2 + L2 * Math.sin(c);
      l.foot.rotation.x = pitch;
      kz = Math.max(kz, k2 + .02);
    }
    torso.position.y = J.hip - drop;
    torso.rotation.set(.10 * w + (fx.lean || 0), -.10 * w * sw + (fx.twist || 0), .05 * w * sw + (fx.tilt || 0));
    arms[1].rotation.x = -.55 * w * sw + (fx.armR || 0);
    arms[0].rotation.x = .55 * w * sw + (fx.armL || 0);
    apron.rotation.x = -Math.atan(Math.max(0, kz - .16) / .72) * Math.min(1, w + (fx.crouch || 0) * 3);
    cape.rotation.x = w * (.20 + .05 * Math.cos(ph * 4 * PI)) + (fx.cape || 0);
    q.rotation.set(-(fx.fall || 0), 0, fx.spin || 0);
    q.position.y = .07 + .55 * Math.min(1, Math.abs(fx.fall || 0));
  };
  pose(0, 0);
  return { stride: 2 * reach / STANCE * FIG * J.size, g, q, mark, pose, yaw: 0, i: 0, w: 0, ph: 0 };
}
