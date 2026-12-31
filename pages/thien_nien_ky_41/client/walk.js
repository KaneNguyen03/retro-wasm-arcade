import { T } from './kit4.js';
import { kit, V, holes, ringPts, cyl, PI } from './parts.js';

const FIG = .90, STANCE = .37;
const LINE = { HIP: [.25, 1.88, -.01], KNEE: [.425, 1.15, .05], FOOT: [.565, .22, -.03], hip: 1.95, size: 1, reach: .78, both: false, float: false };
const side = (i, [x, y, z]) => [(i ? 1 : -1) * x, y, z];

export function rig(name, root, color, bake) {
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
  const J = root.userData.joints ?? { ...LINE, swing: name == 'tra' ? [.42, .42] : [.05, name == 'sun' ? .147 : .42] };
  const { leg, arm, ap, cp } = (root.userData.joints ? jointed : dressed)(root, part, J);
  const b = bake(root);
  for (const m of [b, ...arm, ap, cp]) m.position.y -= J.hip;
  const k = kit(2.6), r = new T.Group();
  k.F(r, holes('rg2', ringPts(1.04, 40), [ringPts(.83, 40)], .03, .004), 0xfff4dc, [0, .085, 0], { r: [-PI / 2, 0, 0] });
  k.N(r, cyl(.85, .85, .02, 40), color, [0, .075, 0], { e: 1 });
  const ring = bake(r), ptr = new T.Group();
  k.A(ptr, new T.ConeGeometry(.62, .95, 4).rotateX(PI), color, [0, .48, 0]);
  const mark = bake(ptr);
  mark.position.y = J.top ?? 4.1;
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

const jointed = (root, part, J) => {
  const { b } = J, p = b.torso.localToWorld(V(J.ARM[0], J.ARM[1], J.ARM[2]));
  delete J.b;
  const arm = b.arm.map((g, i) => part([g], [(i ? 1 : -1) * p.x, p.y, p.z]));
  return {
    arm, ap: part([b.apron], [0, 2.0, .34]), cp: part([b.cape], [0, 3.08, -.72]),
    leg: b.leg.map((l, i) => ({ s: i ? 1 : -1, thigh: part([l.thigh], side(i, J.HIP)), shin: part([l.shin], side(i, J.KNEE)), foot: part([l.foot], side(i, J.FOOT)) })),
  };
};

const dressed = (root, part, J) => {
  const { legs, arms, trunk } = root.userData.parts, bb = new T.Box3(), mid = V(0, 0, 0);
  const box = o => {
    bb.makeEmpty();
    o.traverseVisible(m => { if (m.isMesh) bb.union(new T.Box3().setFromBufferAttribute(m.geometry.attributes.position).applyMatrix4(m.matrixWorld)); });
    bb.getCenter(mid);
    return bb;
  };
  const apron = [], cape = [], gear = [[], []];
  for (const o of root.children.filter(c => ![trunk, legs, arms].includes(c))) {
    const b = box(o), { x, y, z } = mid;
    if (b.max.y < .02 && b.max.x - b.min.x > 2.4) { root.remove(o); continue; }
    if (b.max.z < -.6 && b.max.y - b.min.y > 1.8 && b.min.y < 1.2) cape.push(o);
    else if (Math.abs(x) < .35 && b.min.z > .2 && b.max.y < 2.1 && b.min.y > .3) apron.push(o);
    else if (z > -.35 && y < 2.75 && Math.abs(x) > (y < 2 ? .68 : .55)) gear[x > 0 ? 1 : 0].push(o);
  }
  const lc = [...legs.children], ac = [...arms.children];
  const leg = [0, 1].map(i => {
    const c = lc.slice(i * 13, i * 13 + 13);
    return { s: i ? 1 : -1, thigh: part([c[0]], side(i, J.HIP)), shin: part([c[1], ...c.slice(3, 12)], side(i, J.KNEE)), foot: part([c[12]], side(i, J.FOOT)) };
  });
  const arm = [0, 1].map(i => part([...ac.slice(i * 7, i * 7 + 6), ...gear[i]], [(i ? 1 : -1) * .67, 3.0, 0]));
  return { leg, arm, ap: part(apron, [0, 2.0, .34]), cp: part(cape, [0, 3.08, -.72]) };
};

function figure({ b, arm, ap, cp, leg, ring, mark }, J, take = o => o) {
  const { HIP, KNEE, FOOT, reach, swing, both, float } = J, still = both || swing[0] < .1;
  const L1 = Math.hypot(HIP[1] - KNEE[1], KNEE[2] - HIP[2]), L2 = Math.hypot(KNEE[1] - FOOT[1], FOOT[2] - KNEE[2]);
  const A1 = Math.atan2(KNEE[2] - HIP[2], HIP[1] - KNEE[1]), A2 = Math.atan2(FOOT[2] - KNEE[2], KNEE[1] - FOOT[1]);
  const g = new T.Group(), q = new T.Group(), torso = new T.Group(), arms = arm.map(take), apron = take(ap), cape = take(cp), ay = arm[0].position.y;
  const legs = leg.map(l => ({ s: l.s, thigh: take(l.thigh), shin: take(l.shin), foot: take(l.foot) }));
  torso.position.y = J.hip;
  torso.add(take(b), ...arms, apron, cape);
  q.add(torso);
  for (const l of legs) q.add(l.thigh, l.shin, l.foot);
  q.scale.setScalar(FIG * J.size);
  g.add(take(ring), q);
  if (mark) g.add(mark);
  const pose = (ph, w, fx = {}) => {
    const sw = Math.sin(ph * 2 * PI), A = reach * w, ST = STANCE, drop = float ? (fx.crouch || 0) * .4 - w * (.10 + .05 * sw) : w * (.20 + .06 * Math.cos((ph - ST / 2) * 4 * PI)) + (fx.crouch || 0);
    let kz = 0;
    for (const l of legs) {
      if (float) { l.thigh.position.y = HIP[1] - drop; l.shin.position.y = KNEE[1] - drop; l.foot.position.y = FOOT[1] - drop; continue; }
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
    torso.rotation.set((float ? .10 : .13) * w + (fx.lean || 0), (float ? 0 : -.10 * w * sw) + (fx.twist || 0), (float ? .03 : .028) * w * sw + (fx.tilt || 0));
    arms[1].rotation.x = both ? 0 : -swing[1] * w * sw + (fx.armR || 0);
    arms[0].rotation.x = swing[0] * w * sw + (fx.armL || 0);
    if (still) arms[0].position.y = ay + .14 * w;
    apron.rotation.x = -Math.atan(Math.max(0, kz - .16) / .72) * Math.min(1, w + (fx.crouch || 0) * 3);
    cape.rotation.x = w * (.20 + .05 * Math.cos(ph * 4 * PI)) + (fx.cape || 0);
    q.rotation.set(-(fx.fall || 0), 0, fx.spin || 0);
    q.position.y = .07 + .55 * Math.min(1, Math.abs(fx.fall || 0));
  };
  pose(0, 0);
  return { stride: 2 * reach / STANCE * FIG * J.size, g, q, mark, pose, yaw: 0, i: 0, w: 0, ph: 0 };
}
