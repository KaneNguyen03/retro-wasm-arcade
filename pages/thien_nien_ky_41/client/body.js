import { T, C, box, cyl, ball, tor, ext, loft, INK } from './kit4.js';
import { V, lin, mix, strap, tube, soldier, DARK } from './marine.js';
import { kit } from './classes.js';
import { visor, visage } from './heads.js';
import { PI, S2, holed, cut, skin, edging, leg, plate, rows, tb } from './suits.js';
import { LG, frameBody, legs, pads, pack } from './crew.js';

const open = (px, joints) => {
  const k = kit(px), root = new T.Group(), torso = k.grp(root);
  const b = {
    ...k, k, root, torso, arm: S2.map(() => k.grp(torso)), apron: k.grp(torso), cape: k.grp(torso),
    leg: S2.map(() => ({ thigh: k.grp(root), shin: k.grp(root), foot: k.grp(root) })), knee: [],
  };
  b.joints = root.userData.joints = {
    b, hip: 1.95, look: 3.55, size: 1, reach: .78, swing: [.05, .42], both: false, float: false, ...joints,
  };
  b.face = o => { b.joints.bare = true; return visage(k, b.head, o); };
  b.helmet = o => visor(k, b.head, o);
  b.both = () => { b.joints.both = true; for (const o of [...b.arm[1].children]) b.arm[0].add(o); return b.arm[0]; };
  return b;
};
const side = (s, [x, y, z]) => V(s * x, y, z);

export const hero = (P, { px = 5, sculpt = 0, belt = P.hi, collar = 1, backpack = 1, padR = [P.f, P.hi, {}], padL = [P.f, P.hi, {}], pad = [1.20, 1.0, 1.08], shine = 0, wide = .8, cap, face = 1.06, ...joints } = {}) => {
  const hip = [.26, 1.76, .02], knee = [.44 + .10 * wide, 1.07, .13 + .02 * wide], ankle = [.54 + .16 * wide, .30, .0];
  const b = open(px, { HIP: hip, KNEE: knee, FOOT: ankle, ARM: [.78, 2.96, 0], ...joints }), { k, root, torso } = b;
  const made = k.grp(root), f = frameBody(k, made, P, { sculpt, belt, collar });
  const chest = [...f.g.children], waist = made.children.filter(o => o != f.b);
  torso.add(...waist, ...chest);
  made.clear();
  b.B = f.B;
  S2.forEach((s, i) => {
    const one = k.grp(root), [q] = legs(k, one, P, `J${i}${shine ? 's' : ''}${wide}`, [[side(s, hip), side(s, knee), side(s, ankle), s * (.24 + .08 * wide)]], { cap: cap && [cap[i]], shine });
    const [thigh, rodA, rodB, boot] = one.children;
    b.leg[i].thigh.add(thigh, rodA, rodB);
    b.leg[i].foot.add(boot);
    b.leg[i].shin.add(q.q);
    b.knee[i] = q.m;
    b.leg[i].skin = q.S;
    b.leg[i].long = q.n;
    root.remove(one);
  });
  root.remove(made);
  b.head = k.grp(torso, [0, 3.60, .10], [0, 0, 0], face);
  if (backpack) { pack(k, torso, P); b.pack = torso.children[torso.children.length - 1]; }
  const hidden = [padR, padL].map(q => q || [P.f, P.hi, {}]);
  b.pads = pads(k, torso, ...hidden, pad);
  [padR, padL].forEach((q, i) => { if (!q) torso.remove(b.pads[i]); });
  return b;
};

export const heavy = (P, { px = 5, arch = 0, padR = [P.f, P.hi, {}], padL = [P.f, P.hi, {}], pad = [1.62, 1.12, 1.32], backpack = 1, tassets = 1, face = arch ? 1.30 : 1.14, ...joints } = {}) => {
  const hip = [.34, 1.86, .02], knee = [.62, 1.30, .20], ankle = [.84, .31, .02];
  const b = open(px, { HIP: hip, KNEE: knee, FOOT: ankle, ARM: [1.02, 2.98, 0], hip: 2.05, size: 1.02, reach: .66, ...joints }), { k, root, torso: g, A, F, N, grp } = b, { f, hi } = P;
  const K = [[2.26, .42, .34, .02], [2.36, .60, .48, .04], [2.6, .72, .59, .05], [2.86, .75, .58, .02], [3.02, .71, .50, -.03], [3.10, .60, .28, -.12]];
  b.B = tb(K, .76);
  A(g, C('hch', () => loft(rows(K, 2.63), 48)), f);
  A(g, C('hhd' + !!arch, () => loft((arch ? [[2.6, .60, .44, -.36], [3.2, .66, .48, -.34], [3.6, .63, .45, -.33], [3.85, .50, .38, -.33], [3.98, .30, .27, -.33], [4.0, .15, .18, -.33]] : [[2.6, .60, .44, -.36], [3.2, .66, .48, -.34], [3.7, .63, .46, -.34], [3.92, .57, .40, -.36], [3.97, .48, .32, -.38]]).map(r => [r[0], r[1], r[2], r[3] - .10, 0, arch ? 3 : 4.4]), 44)), f);
  const n = b.hood = grp(g, [0, 3.30, .23], [-.17, 0, 0]);
  if (arch) {
    const arc = (r, y, t) => [[-r, y], ...lin(PI, 0, 26).map(a => [Math.cos(a) * r, t + Math.sin(a) * (r + .04)]), [r, y]];
    A(n, holed('lg', arc(.74, -.52, .06), .56, .67, .12), P.gold, [0, 0, -.03]);
    F(n, holed('lb', arc(.685, -.46, .06), .605, .71, .15, .01), f, [0, 0, -.02]);
  } else {
    A(n, holed('tc', [[-.64, -.46], [-.69, .30], [-.64, .74], [-.32, .80], [.32, .80], [.64, .74], [.69, .30], [.64, -.46]], .56, .67, .16), f, [0, 0, -.04]);
    F(n, box(1.0, .05, .05, .02), hi, [0, .745, .07]);
  }
  A(n, tor(.455, .085), hi, [0, -.02, .12], { s: [1, 1.2, 1.2] });
  F(n, tor(.40, .04), f, [0, -.02, .19], { s: [1, 1.2, 1] });
  N(n, ball(.44, 28), 0x0d0f18, [0, -.02, -.13], { s: [1, 1.2, .35] });
  N(n, cyl(.60, .60, .02, 40), 0x0d0f18, [0, 0, -.10], { r: [1.5708, 0, 0], s: [1, 1, 1.18] });
  for (let i = 0; i < 16; i++) { const a = i / 16 * 2 * PI + .196; N(n, box(.085, .03, .03, .008), INK, [Math.cos(a) * .468, -.02 + Math.sin(a) * .56, .222], { r: [0, 0, a + PI / 2] }); }
  for (const s of S2) {
    A(g, box(.13, .56, .26, .04), f, [s * .70, 3.30, .10], { r: [-.12, 0, s * .05] });
    F(g, box(.15, .09, .28, .03), arch ? P.gold : hi, [s * .70, 3.52, .13], { r: [-.12, 0, s * .05] });
  }
  A(g, C('hwb', () => loft(Array.from({ length: 9 }, (_, i) => [1.92 + i * .05, i % 2 ? .50 : .46, i % 2 ? .38 : .35, 0, 0, 2.6]), 36)), DARK);
  A(g, C('hwp', () => loft([[1.62, .20, .18], [1.74, .44, .32], [1.96, .52, .38]].map(r => [...r, 0, 0, 2.8]), 36)), f);
  A(g, C('hbt', () => loft([[2.0, .54, .41], [2.02, .57, .44], [2.14, .57, .44], [2.16, .54, .41]].map(r => [...r, 0, 0, 3]), 40)), P.belt ?? hi);
  b.tasset = !tassets ? [] : S2.map(s => {
    const t = grp(g, [s * .80, 1.98, .30], [-.12, s * .55, s * .52]);
    A(t, ext('hts', [[-.22, .26], [.22, .26], [.26, .02], [.17, -.12], [.17, -.30], [-.17, -.30], [-.17, -.12], [-.26, .02]], .07, .02), f);
    return t;
  });
  greaves(b, P, 'Jt', { hip, knee, ankle, yaw: .30, w0: .375, w1: .455, over: .30, arch: .40, th: .30, bs: 1.04 }, [.86, .48, -.03]);
  if (backpack) {
    const p = b.pack = grp(g, [0, 3.1, -.80]);
    A(p, box(1.1, 1.15, .46, .12), f);
    for (const s of S2) F(p, cyl(.17, .19, .32, 20), f, [s * .46, .60, 0], { r: [-.3, 0, -s * .35], px });
  }
  b.pads = [padR, padL].map((q, i) => q && plate(k, g, S2[i], [S2[i] * .80, 3.22, -.02], [0, -S2[i] * .12, .30], pad, ...q));
  b.head = grp(g, [0, 3.33, .27], [0, 0, 0], face);
  return b;
};

export const gravis = (P, { px = 5, padR = [P.f, P.hi, {}], padL = [P.f, P.hi, {}], pad = [1.30, .98, 1.14], backpack = 1, hood = 1, cap, face = 1.22, ...joints } = {}) => {
  const hip = [.30, 1.80, .02], knee = [.54, 1.14, .16], ankle = [.70, .31, .0];
  const b = open(px, { HIP: hip, KNEE: knee, FOOT: ankle, ARM: [.92, 2.92, 0], size: 1.02, reach: .72, ...joints }), { k, torso: g, A, F, N, grp } = b, { f, hi } = P;
  const K = [[2.32, .50, .42, .02], [2.44, .63, .53, .05], [2.68, .73, .63, .07], [2.92, .74, .61, .04], [3.06, .68, .50, -.02], [3.12, .55, .30, -.10]];
  b.B = tb(K, .84);
  A(g, C('gch', () => loft(rows(K, 2.4), 48)), f);
  for (const i of [0, 1, 2]) {
    const y = 2.36 - i * .135, w = .60 - i * .025, d = .50 - i * .02;
    A(g, C('gab' + i, () => loft([[y - .15, w * .9, d * .9], [y - .12, w, d], [y - .02, w, d], [y + .01, w * .93, d * .93]].map(r => [...r, .03, 0, 2.6]), 44)), f, [0, 0, 0], { px: px * .8 });
    F(g, box(.30, .07, .06, .02), hi, [0, y - .07, .03 + d]);
  }
  A(g, C('gpv', () => loft([[1.55, .18, .2], [1.70, .44, .36], [1.95, .54, .43], [2.02, .50, .40]].map(r => [...r, 0, 0, 2.7]), 40)), f);
  if (hood) {
    const hc = [0, 3.42, -.08], hr = [.64, .68, .62], op = [.445, 3.50, .46];
    A(g, cut('g', hc, hr, op), f);
    N(g, ball(1, 28), 0x0d0f18, [0, 3.44, -.22], { s: [.59, .60, .32] });
    const ts = lin(0, 2 * PI, 60), pt = a => { const x = op[0] * Math.cos(a), y = op[1] + op[2] * Math.sin(a); return V(x, y, hc[2] + hr[2] * Math.sqrt(Math.max(.02, 1 - (x / hr[0]) ** 2 - ((y - hc[1]) / hr[1]) ** 2))); };
    const Q = ts.map(pt), Z = Q.map(p => V((p.x - hc[0]) / hr[0] ** 2, (p.y - hc[1]) / hr[1] ** 2, (p.z - hc[2]) / hr[2] ** 2).normalize());
    const W = Q.map((p, j) => pt(ts[j] + .02).sub(pt(ts[j] - .02)).cross(Z[j]).normalize());
    F(g, strap('gor', Q, W, Z, .042, .05), hi, [0, 0, 0], { px });
  }
  const L0 = tube([[3.36, .70, .64, 0, -.05], [3.10, .75, .70, 0, -.02], [2.88, .72, .66, 0, 0]], .9), S = (u, v) => { const a = mix(-1.75, 1.75, u); return L0(a, mix(3.05 + .24 * (Math.abs(a) / 1.75) ** 2, 2.86, v)); };
  A(g, skin('gcl', S, 40, 10, .05), f);
  F(g, edging('gce', S, t => [mix(.02, .98, t), .03], .04, .06, 40), hi);
  greaves(b, P, 'Jg', { hip, knee, ankle, yaw: .28, w0: .33, w1: .39, over: .16, arch: .34, th: .30, bs: 1.0 }, [1, .26, -.10], cap);
  if (backpack) {
    const p = b.pack = grp(g, [0, 3.15, -.86]);
    A(p, box(1.15, 1.0, .50, .14), f);
    for (const s of S2) A(p, ball(.33, 24), f, [s * .78, .42, .04]);
  }
  b.pads = [padR, padL].map((q, i) => q && plate(k, g, S2[i], [S2[i] * .90, 3.10, -.02], [0, -S2[i] * .10, .34], pad, ...q));
  b.head = grp(g, [0, 3.50, .15], [-.04, 0, 0], face);
  return b;
};
const greaves = (b, P, id, { hip, knee, ankle, yaw, ...shape }, [up, out, lean], cap) => S2.forEach((s, i) => {
  const { k, root } = b, one = k.grp(root), q = leg(k, one, id + i, s, side(s, hip), side(s, knee), side(s, ankle), s * yaw, { f: P.f, hi: P.hi, ...shape });
  const [thigh, rodA, rodB, boot] = one.children;
  b.leg[i].thigh.add(thigh, rodA, rodB);
  b.leg[i].foot.add(boot);
  b.leg[i].shin.add(q);
  b.leg[i].skin = q.userData.S;
  b.leg[i].long = q.userData.L;
  b.knee[i] = k.grp(q, [0, q.userData.L * up - (up == 1 ? .02 : 0), out], [lean, 0, 0]);
  if (up == 1) {
    k.A(b.knee[i], ball(.29, 28), cap?.[i] ?? P.f, [0, 0, .04], { s: [1, 1.08, .62] });
    k.F(b.knee[i], tor(.285, .045), P.hi, [0, 0, .05], { s: [1, 1.08, 1], px: k.px });
  }
  root.remove(one);
});

export const line = (f, { px = 5, reach = .78, size = 1, ...o } = {}) => {
  const b = open(px, { HIP: [.25, 1.88, -.01], KNEE: [.425, 1.15, .05], FOOT: [.565, .22, -.03], ARM: [.67, 3.0, 0], reach, size });
  const root = soldier(f, { px, pose: 'hold', ...o }), { trunk, legs: L, arms, pads: P } = root.userData.parts, lc = [...L.children], ac = [...arms.children];
  S2.forEach((s, i) => {
    const c = lc.slice(i * 13, i * 13 + 13);
    b.leg[i].thigh.add(c[0]);
    b.leg[i].shin.add(c[1], ...c.slice(3, 12));
    b.leg[i].foot.add(c[12]);
    b.arm[i].add(...ac.slice(i * 7, i * 7 + 6));
  });
  b.torso.add(...[...trunk.children], ...P, root.userData.head);
  b.head = root.userData.head;
  b.pads = P;
  return b;
};
