import { T, C, box, cyl, ball, tor, ext, loft, INK } from '../kit4.js';
import { V, lin, mix, padAt, shell, ss, strap } from '../marine.js';
import { beacon, lamp } from '../classes.js';
import { hero } from '../body.js';
import { PI, S2, arm, axe, bend, edging, frame, halo, hand, hose, laurel, parchment, pistol, poleAt, ribbon, skin, sunrise, sword, tabard } from '../suits.js';
import { grip, PD, jump } from '../crew.js';
import { book, gorget, mark, onPad, rifle, tassel } from '../gear.js';

const GOLD = { f: 0xb5742c, hi: 0xe2b063, gold: 0xe2b063, white: 0xe6edf1, silver: 0xa3b0bc, red: 0xa3242a, cloth: 0x6a1a26, eye: 0xff7a1a, jet: 0x4fe0d4 };
const COAL = 0x2b2f38, IRON = 0x59606c, RUBY = 0xb0221f, PAPER = 0xe3d9bd, BONE = 0xe4dcc4;

const FEATHER = [[-.05, .04], [-.10, .30], [-.105, .70], [-.075, .90], [0, 1], [.065, .92], [.10, .72], [.095, .30], [.05, .04]];
const wing = (k, g, id, s, { at, yaw, line, rows, vein, rib, edge, size = 1, rim }) => {
  const w = k.grp(g, [s * at[0], at[1], at[2]], [0, -s * yaw, 0], size);
  w.scale.x *= s;
  const L = new T.CatmullRomCurve3(line.map(p => V(...p, 0)));
  for (const [n, end, tip, wide, z, dz, c, px] of rows) for (let i = 0; i < n; i++) {
    const t = i / (n - 1) * end, p = L.getPoint(t), d = tip(t, p).sub(p), q = k.grp(w, [p.x, p.y, z + dz * i], [0, 0, Math.atan2(d.y, d.x) - PI / 2]);
    q.scale.set(wide, Math.hypot(d.x, d.y), 1);
    k.F(q, ext('angFeather', FEATHER, .028, .008), rim ?? c, [0, 0, 0], { px });
    if (rim) k.N(q, ext('angFeatherIn', FEATHER.map(([x, y]) => [x * .86, y * .980]), .040, .003), c);
    k.N(q, ext('angVein', [[-.008, .02], [-.004, .90], [.004, .90], [.008, .02]], .044, .002), vein);
  }
  const P = L.getPoints(26).map(p => p.clone().setZ(.17)), D = P.map((p, j) => P[Math.min(j + 1, 26)].clone().sub(P[Math.max(j - 1, 0)]).normalize());
  k.A(w, strap('angEdge' + id, P, D.map(d => V(-d.y, d.x, 0)), D.map(() => V(0, 0, 1)), rib, .10), edge);
  return w;
};
const along = (a, len) => (t, p) => p.clone().add(V(Math.cos(a(t)), Math.sin(a(t)), 0).multiplyScalar(len(t)));
const tips = P => { const L = new T.CatmullRomCurve3(P.map(p => V(...p, 0))); return t => L.getPoint(t); };

const sheet = (k, g, id, S, nu, nv, out, inn) => {
  const back = V(0, 0, -.045), P = [k.A(g, shell(`ang${id}In`, S, nu, nv, .03), inn), k.A(g, shell(`ang${id}Out`, (u, v) => S(u, v).add(back), nu, nv, .03), out)];
  for (const m of P) m.receiveShadow = false;
};

const gem = (k, g, p, s, c, r = [0, 0, 0]) => {
  const q = k.grp(g, p, r, s), o = [[0, .62], [.22, .16], [.34, -.12], [.26, -.40], [0, -.52], [-.26, -.40], [-.34, -.12], [-.22, .16]];
  k.F(q, ext('angGem', o, .20, .04), c, [0, 0, 0], { px: k.fine * .8 });
  k.N(q, ext('angDrop', o.map(([x, y]) => [x * .68, y * .72 - .02]), .30, .03), RUBY);
};
const bone = (k, g, p, s, r = [0, 0, 0], horns = 0, plain = 0) => {
  const q = k.grp(g, p, r, s), o = { px: k.fine * .8 };
  k.F(q, plain ? C('angSkull', () => new T.SphereGeometry(.5, 12, 7)) : ball(.5, 16), BONE, [0, .10, 0], o);
  k.F(q, ext('angJaw', [[-.27, .20], [.27, .20], [.22, -.24], [-.22, -.24]], .40, .06), BONE, [0, -.42, .14], o);
  for (const e of S2) {
    k.N(q, plain ? C('angSocket', () => new T.SphereGeometry(.145, 8, 5)) : ball(.145, 10), INK, [e * .19, .02, .40], { s: [1, 1.1, .7] });
    if (horns) k.F(q, tor(.24, .13, 4.9), BONE, [e * .62, .02, 0], { r: [0, e > 0 ? 0 : PI, -.6], px: k.fine * .8 });
  }
  k.N(q, ext('angNose', [[0, .10], [.08, -.06], [-.08, -.06]], .06, .005), INK, [0, -.20, .47]);
  for (const x of [-.10, 0, .10]) k.N(q, ext('angTeeth', [[-.012, .10], [.012, .10], [.012, -.10], [-.012, -.10]], .03, .004), INK, [x, -.50, .41]);
};
const grooves = (k, g, id, B, c, rows) => rows.forEach(([y, a0, a1, up], i) => {
  for (const s of S2) k.N(g, edging(`ang${id}${i}${s}`, (t, v) => B(s * mix(a0, a1, t), y + up * t + v), t => [t, 0], .012, .012, 9), c);
});
const MUSCLE = [...[2.72, 2.79, 2.86, 2.93, 3.0].map((y, i) => [y, .10, 1.05 - .05 * i, .10]), ...[2.50, 2.45, 2.39, 2.30, 2.25, 2.16, 2.10].map(y => [y, .05, .40, -.01]), ...[2.56, 2.48, 2.40, 2.32, 2.24, 2.16].map(y => [y, .58, 1.35, .10])];
const padWing = (k, pad, id, c, c2) => lin(0, 5, 5).forEach(i => {
  const ts = lin(0, 1, 9), at = t => padAt(mix(1.20, .10 * i - .35, t), mix(.24 - .075 * i, .20 - .115 * i, t) + .07 * Math.sin(t * PI), .035);
  const P = ts.map(at), Z = P.map(p => V(p.x, .15, p.z).normalize()), W = P.map((p, j) => P[Math.min(j + 1, 9)].clone().sub(P[Math.max(j - 1, 0)]).cross(Z[j]).normalize());
  k.F(pad, strap(`ang${id}Pad${i}`, P, W, Z, t => .046 - .020 * t, .045), i & 1 ? c2 : c, [0, 0, 0], { px: k.fine * .7 });
});
const mane = (k, g, id, cols, { long = .52, n = 8, w = .058, wave = .024 } = {}) => {
  k.F(g, skin(`ang${id}Hair`, (u, v) => {
    const a = mix(1.35, 2 * PI - 1.35, u), r = .205 + .05 * v;
    return V(Math.sin(a) * r, mix(.14, -long + .10, v), -.03 + Math.cos(a) * (r + .02));
  }, 26, 8, .03, q => V(0, q.y, -.03)), cols[0]);
  for (const s of S2) for (let i = 0; i < n; i++) {
    const q = i / (n - 1), z = (a, b) => mix(a, b, q), f = z(.06, 1.18), end = .05 * (i * 2 % 3);
    const L = new T.CatmullRomCurve3([
      [Math.sin(f) * .188, z(.225, .085), -.012 + Math.cos(f) * .218], [z(.055, .232), z(.352, .165), z(.05, .055)], [z(.15, .275), z(.235, .02), z(-.17, -.02)],
      [z(.215, .315), z(-.02, -.17), z(-.21, .01)], [z(.20, .30), z(-.28, -.36), z(-.23, .05)], [z(.20, .26), -long + end, z(-.21, .08)],
    ].map(p => V(...p)));
    const P = L.getPoints(20).map((p, t) => V(s * (p.x + (t > 7 ? wave * Math.sin(t * 1.25 + i * 1.9) : 0)), p.y, p.z + (t > 7 ? wave * Math.cos(t * 1.25 + i * 1.9) : 0) + .012 * (i & 1)));
    const Z = P.map(p => V(p.x, Math.max(0, p.y), p.z + .06).normalize()), W = P.map((p, j) => P[Math.min(j + 1, 20)].clone().sub(P[Math.max(j - 1, 0)]).cross(Z[j]).normalize());
    k.F(g, strap(`ang${id}Lock${s}${i}`, P, W, Z, t => w * (.30 + .70 * Math.sin(PI * Math.min(1, t * .88 + .10))), .045), cols[1 + (i + (s > 0 ? 1 : 0)) % 3], [0, 0, 0], { px: k.fine });
  }
};

const mask = px => {
  const { f, hi, white, red, cloth, eye } = GOLD;
  const b = hero(GOLD, { px, sculpt: 1, belt: COAL, backpack: 0, shine: 1, wide: .8, face: 1.24, swing: [.05, .05], tall: 6.2, padR: [red, COAL, { rim: COAL, badge: white }], padL: [COAL, IRON, { rim: IRON, badge: white }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  sunrise(k, torso, 'angMask', B, 2.84, white, 6, .66, .20);
  lamp(k, torso, .12, hi, eye).position.set(0, 2.80, .60);
  b.head.position.set(0, 3.55, .12);
  b.head.rotation.set(-.04, -.10, 0);
  b.face({ skin: 0xc58a3c, shade: 0x5f3a14, hair: 0xa96d26, brow: 0x8a5a20, lean: 1, iris: 0x3fe0d4, ear: 0x3a3f4a });
  laurel(k, b.head, 0x1d8a58);
  N(b.head, ball(.028, 12), RUBY, [0, .175, .262]);
  halo(k, torso, [0, 4.02, -.16], .36, 0xb98746, 13, .17, { rx: -.10, w: .035 });
  jump(k, torso, GOLD);
  {
    const D = V(-.34, .93, .10).normalize(), w = grip(k, b.arm[0], 'angMask0', -1, V(-.80, 2.92, 0), V(-1.26, 2.64, .20), V(-1.56, 2.70, .58), D, { f, hi });
    F(w, cyl(.055, .055, 1.75, 14), 0x5e1d35, [0, .02, 0], { px });
    for (let i = 0; i < 8; i++) F(w, cyl(.07, .07, .045, 14), 0x7a2947, [0, -.52 + i * .12, 0], { px: 0 });
    A(w, cyl(.085, .06, .16, 14), hi, [0, -.90, 0]);
    F(w, cyl(.08, .08, .10, 14), hi, [0, .60, 0]);
    const q = grp(w, [0, .92, 0], [0, 0, 0], .92);
    axe(k, q, .22, -1, 0x147f8f, 0x9ff2ee, hi);
    beacon(k, q, [.24, .30, 0], .34, hi, eye);
    hose(k, q, V(.10, -.10, .05), V(.36, -.05, .05), V(.12, .20, .10), .03, [COAL, IRON], 8);
  }
  {
    const d = V(.62, -.04, .62).normalize(), el = V(1.20, 2.62, .20), wr = el.clone().addScaledVector(V(.55, 0, .70).normalize(), .52);
    arm(k, b.arm[1], 'angMask1', 1, V(.80, 2.92, 0), el, wr, V(.5, .5, -.4), { ...PD, f, hi });
    pistol(k, b.arm[1], wr.clone().addScaledVector(d, .34).add(V(0, .12, 0)), d, 1.12);
    ribbon(k, b.arm[1], 'angMaskWrist', bend(V(wr.x, wr.y - .16, wr.z), V(wr.x + .05, wr.y - .40, wr.z), V(wr.x - .14, wr.y - .62, wr.z + .1), 8), .05, PAPER);
  }
  [[V(-.42, 2.02, -.30), V(-1.05, 2.10, -.2), V(-1.45, 1.55, 0)], [V(-.40, 1.98, -.30), V(-1.0, 1.85, -.1), V(-1.10, 1.20, .1)]].forEach((e, i) => ribbon(k, cape, 'angMaskTail' + i, bend(...e, 14), .055, PAPER));
  tabard(k, apron, 'angMask', { w: .46, y: 2.0, len: .92, z: .36, flare: .5, sway: -.10 }, cloth);
  {
    const m = grp(torso, [0, 2.02, .42]);
    F(m, ext('angMaskBuckle', [[-.24, .08], [-.10, .10], [0, .06], [.10, .10], [.24, .08], [.14, -.08], [0, -.14], [-.14, -.08]], .05, .012), white);
    lamp(k, m, .075, hi, eye).position.z = .05;
  }
  F(torso, cyl(.11, .11, .26, 16), 0x3a3f4a, [.46, 1.90, .26], { px });
  F(torso, cyl(.125, .125, .05, 16), 0x8b929c, [.46, 1.99, .26]);
  sheet(k, cape, 'MaskTail', (u, v) => {
    const q = u * 2 - 1;
    return V(-.04 + q * .38 * (1 + .5 * v) - .50 * v ** 1.4, 1.95 - 1.72 * v - .10 * (1 - q * q) * (1 - v), -.26 - .45 * v * (1 - .35 * q * q) + .10 * (.25 + v) * Math.sin(q * 4.4 + v * 1.8) + .3 * v * Math.max(0, q) ** 3 + .15 * v * Math.max(0, -q) ** 3);
  }, 30, 10, cloth, 0x5a1420);
  for (const m of b.knee) N(m, ball(.05, 12), RUBY, [0, .02, .20], { s: [.8, 1.3, .6] });
  return b.root;
};

const soldier = px => {
  const P = { f: 0xb8241c, hi: 0xc93c27, gold: 0xe0b440, silver: 0xa9b6c2, eye: 0x7be04a }, { f, hi, gold, silver } = P, SOOT = 0x262a34;
  const b = hero(P, { px, belt: f, collar: 0, wide: .9, swing: [.05, .22], cap: [0x1b1d24, f], padR: [f, SOOT, { rim: SOOT }], padL: [f, SOOT, { rim: SOOT }] });
  const { k, torso, B, A, F, N, grp } = b;
  gorget(k, torso, 'angSoldier', f, hi, { p: [0, 3.09, -.04], s: .96 });
  sunrise(k, torso, 'angSoldier', B, 2.86, 0x333b4a, 6, .74, .24);
  lamp(k, torso, .10, silver, 0xf4f7fa).position.set(0, 2.82, .56);
  b.head.rotation.set(0, -.06, 0);
  b.helmet({ f, stripe: hi, metal: 0x59606c, eye: P.eye });
  F(b.head, box(.15, .20, .05, .02), 0x15161c, [0, -.20, .345], { r: [.06, 0, 0] });
  for (const x of [-1.5, -.5, .5, 1.5]) N(b.head, box(.016, .17, .03, .004), 0x8b929c, [x * .035, -.20, .365], { r: [.06, 0, 0] });
  for (const s of S2) F(b.head, cyl(.055, .06, .06, 16), silver, [s * .285, .02, -.02], { r: [0, 0, PI / 2] });
  A(torso, C('angSoldierBelly', () => loft([[2.06, .24, .28], [2.12, .27, .31], [2.32, .30, .33], [2.44, .33, .36]].map(q => [...q, .07, 0, 3]), 32)), f);
  b.pack.position.y += .14;
  b.pack.scale.setScalar(1.12);
  onPad(k, b.pads[1], 'ang', gold, .49, 1.12, .03);
  onPad(k, b.pads[1], 'ang', 0x15161c, .41, 1.12, .03).translateZ(.03);
  mark(k, b.knee[0], 'ang', .34, 0xf2cf3a, [0, .01, .20]);
  {
    const m = grp(torso, [0, 2.02, .42]);
    A(m, box(.36, .24, .10, .03), f);
    F(m, cyl(.10, .11, .07, 20), hi, [0, 0, .06], { r: [PI / 2, 0, 0] });
    A(torso, box(.22, .28, .20, .04), COAL, [-.52, 1.92, .20], { r: [0, -.6, 0] });
    F(torso, box(.24, .08, .22, .03), IRON, [-.52, 2.03, .20], { r: [0, -.6, 0] });
  }
  {
    const g = b.arm[0], d = V(-.60, .79, .10).normalize(), up = V(.74, .56, .30), hand = grip(k, g, 'angSoldier0', -1, V(-.78, 2.96, 0), V(-1.20, 2.46, .20), V(-1.24, 2.70, .62), up.clone(), { f, hi }).position;
    const u = rifle(k, g, hand.clone().addScaledVector(d, .12).addScaledVector(up, .24), d, { sc: 1.12, up, c: 0x24272f, metal: 0x4a505c, trim: 0x3a3f4a, glow: 0x8b929c });
    A(u, box(.26, .20, .40, .05), 0xc9a878, [0, .56, .06]);
    for (const x of [-.09, -.03, .03, .09]) N(u, box(.27, .012, .41, .004), 0x7a5a3a, [0, .56 + x, .06]);
    const at = (y, z) => u.localToWorld(V(0, y, z)), a = at(.98, .02), c = at(-.42, -.16);
    ribbon(k, g, 'angSoldierSling', new T.CatmullRomCurve3([a, a.clone().lerp(c, .2).add(V(-.10, -.42, .05)), a.clone().lerp(c, .5).add(V(-.26, -.92, .06)), a.clone().lerp(c, .8).add(V(-.10, -.55, .04)), c]).getPoints(26), .055, SOOT);
  }
  {
    const w = grip(k, b.arm[1], 'angSoldier1', 1, V(.78, 2.96, 0), V(1.18, 2.44, .06), V(1.00, 2.16, .52), V(-.15, 1, .25).normalize(), { f, hi });
    A(w, box(.19, .54, .30, .03), 0x3a3f4a, [0, .02, 0]);
    F(w, box(.15, .14, .26, .02), silver, [0, .32, 0]);
    N(w, box(.09, .05, .18, .015), 0xc9924a, [0, .40, 0]);
  }
  parchment(k, b.leg[1].shin, 'angSoldierSeal', bend(V(.86, .92, .34), V(1.0, .72, .34), V(.96, .46, .32), 8), .085);
  return b.root;
};

const seer = px => {
  const P = { f: 0xb3261e, hi: 0xd0a040, gold: 0xd0a040, white: 0xdfe8f0, silver: 0x9aa3ad, ink: 0x4a0c0c }, { f, gold, white, silver } = P, GLOVE = 0x3b3f49, NIGHT = 0x181c26, ROBE = 0x82202a, GLOW = 0x2fc4e8;
  const b = hero(P, { px, sculpt: 1, belt: 0x1b1d24, collar: 0, backpack: 0, wide: .45, face: 1.12, reach: .45, swing: [.05, .05], tall: 6.4, padR: [f, gold, { rim: gold }], padL: [f, gold, { rim: gold }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  for (const q of b.leg) {
    q.thigh.clear();
    q.shin.children[0].clear();
    F(q.shin.children[0], cyl(.22, .26, .60, 14), f, [0, .30, 0]);
  }
  grooves(k, torso, 'Seer', B, 0x6d1210, MUSCLE);
  gorget(k, torso, 'angSeer', f, 0xc93c27, { p: [0, 3.10, -.02], s: .84 });
  b.head.rotation.set(0, -.36, 0);
  b.face({ skin: 0xd3c7d3, shade: 0x9a86a2, brow: 0xcdb573, shout: 1, lean: 1, iris: GLOW, hair: 0xcdb97e });
  mane(k, b.head, 'Seer', [0x9c8654, 0xd8c48c, 0xeadcae, 0xf6ecca]);
  F(b.head, ball(.052, 14), GLOW, [.150, .120, .118], { e: 1, s: [.8, 1.25, .8] });
  N(b.head, ball(.020, 8), 0xd6f6ff, [.152, .140, .155], { e: 1 });
  {
    const S = (u, v) => { const q = u * 2 - 1, a = PI + q * 1.95; return V(Math.sin(a) * mix(.60, .84, v), mix(3.10, 4.02 + .34 * q * q, v), -.08 + Math.cos(a) * mix(.48, .60, v)); };
    A(torso, skin('angSeerCollar', S, 26, 5, .05), NIGHT);
    for (let i = 0; i < 9; i++) F(torso, cyl(.002, .035, .13, 6), IRON, S(mix(.08, .92, i / 8), 1).add(V(0, .05, 0)).toArray(), { px: k.fine * .7 });
  }
  for (const s of S2) {
    const a = V(s * .46, 3.30, .46), c = V(s * .80, 4.62, -.02), q = frame(torso, a, c.clone().sub(a), V(0, 0, 1)), L = a.distanceTo(c);
    F(q, box(.10, L, .06, .015), silver, [0, L / 2, 0], { px });
    for (let i = 0; i < 7; i++) N(q, ball(.022, 8), INK, [0, L * (.10 + i * .13), .035]);
    bone(k, torso, [a.x, a.y - .02, a.z + .05], .22);
    bone(k, torso, [c.x, c.y + .06, c.z], .27, [0, 0, -s * .12], 1);
    hose(k, torso, V(s * .50, 3.16, .46), V(s * 1.02, 2.55, .78), V(s * .62, 2.10, .06), .055, [0xeab52c, 0xb9811a], 16);
    for (const [y, z] of [[.42, .05], [.38, .24], [.38, -.14], [.30, -.30]]) F(b.pads[s < 0 ? 0 : 1], cyl(.002, .035, .11, 6), IRON, [.20, y + .03, z], { px: k.fine * .6 });
  }
  padWing(k, b.pads[1], 'Seer', white, 0xb5c6d6);
  {
    const q = grp(torso, [0, 2.93, .56], [-.12, 0, 0]);
    for (const e of [-.75, .75]) F(q, cyl(.022, .022, .34, 8), BONE, [0, -.02, -.02], { r: [0, 0, e], px: k.fine * .8 });
    lamp(k, q, .10, BONE, INK).position.set(0, .02, .02);
    for (const s of S2) ribbon(k, torso, 'angSeerCord' + s, bend(V(s * .34, 3.24, .34), V(s * .22, 3.06, .58), V(0, 2.96, .60), 8), .016, 0x1b1d24);
  }
  sunrise(k, torso, 'angSeerBelt', (a, y) => V(.54 * Math.sin(a), y, .45 * Math.cos(a)), 2.13, white, 5, 1.0, .22);
  gem(k, torso, [0, 2.09, .50], .30, gold);
  {
    const m = grp(torso, [0, 1.80, .61], [-.32, 0, 0]), o = [[-.19, .12], [.19, .12], [.14, -.16], [0, -.38], [-.14, -.16]];
    F(m, ext('angSeerCod', o, .06, .02), gold);
    F(m, ext('angSeerCodIn', o.map(([x, y]) => [x * .74, y * .80 - .02]), .10, .01), f, [0, 0, 0], { px: 0 });
    for (const y of [.02, -.06, -.14]) N(m, box(.20 + y * .3, .014, .02, .004), 0x6d1210, [0, y, .06]);
  }
  book(k, torso, 'angSeer', [.66, 1.92, .22], { r: [0, 1.0, .10], c: 0x4a2a20, trim: gold, s: .9 });
  A(torso, box(.24, .28, .20, .04), 0x4a2a20, [-.58, 1.94, .22], { r: [0, -.9, 0] });

  const robe = (a0, a1, o = 0) => (u, v) => {
    const a = mix(a0, a1, u), e = v ** .92, q = 1 + .15 * (.25 + v) * Math.sin(a * 10 + v * 1.3);
    return V(Math.sin(a) * (mix(.50, 1.24, e) * q + o), mix(2.02, .20, v), Math.cos(a) * (mix(.41, 1.10, e) * q + o));
  }, S = robe(-1.75, 1.75, .02);
  A(apron, skin('angSeerRobeFront', robe(-1.75, 1.75), 46, 7, .05), ROBE);
  A(cape, skin('angSeerRobeBack', robe(1.55, 2 * PI - 1.55), 42, 7, .05), ROBE);
  for (let i = -2; i <= 3; i++) {
    const at = v => ((2 * PI * i - PI / 2 - 1.3 * v) / 10 + 1.75) / 3.5;
    N(apron, edging('angSeerFold' + i, S, t => [at(mix(.12, .97, t)), mix(.12, .97, t)], .018, .02, 22), 0x3a0c14);
  }
  for (let i = 0; i < 11; i++) {
    const u = mix(.06, .94, i / 10), p = S(u, .90), n = S(u + .01, .90).sub(S(u - .01, .90)).cross(S(u, .92).sub(S(u, .88))).normalize(), m = grp(apron, p.toArray());
    if (n.z < 0) n.negate();
    m.quaternion.setFromUnitVectors(V(0, 0, 1), n);
    N(m, ext('angFlame', [[0, .24], [.05, .02], [.10, -.10], [.07, -.18], [-.07, -.18], [-.10, -.10], [-.05, .02]], .02, .006), 0x1d0a0e, [0, 0, 0], { s: [1, i & 1 ? .7 : 1.05, 1] });
  }
  [[.30, .30, .5], [.36, .40, .2], [.41, .33, -.1], [.46, .42, -.4]].forEach(([u, v, r], i) => {
    const q = grp(apron, S(u, v).add(V(0, 0, .10)).toArray(), [-.25, 0, r - .5]);
    F(q, cyl(.05, .05, .24, 12), i & 1 ? 0x2a4a86 : 0xb3261e);
    for (const y of [-.13, .13]) F(q, cyl(.06, .06, .05, 12), gold, [0, y, 0]);
    F(q, cyl(.030, .002, .16, 8), 0xe3cf9a, [0, -.23, 0]);
  });
  {
    const hem = new T.CatmullRomCurve3([[1.10, .34, -.85], [.35, .30, -1.15], [-.55, .38, -1.15], [-1.35, .62, -.95], [-2.05, 1.15, -.62], [-2.62, 1.90, -.36], [-2.95, 2.72, -.20]].map(p => V(...p)));
    const W = (u, v) => {
      const p = V(mix(.92, -.86, u), 3.34 - .10 * Math.cos((u * 2 - 1) * 1.5) - .25 * u ** 3, -.52 + .20 * Math.abs(u * 2 - 1) ** 3), wave = Math.sin(u * 21 + v * 1.4);
      return p.lerp(hem.getPoint(u), v ** 1.1).add(V(0, -.22 * u * u * Math.sin(v * PI) + .09 * v * wave, .19 * v ** .8 * wave - .16 * Math.sin(v * PI) * (1 - u)));
    };
    sheet(k, cape, 'SeerCloak', W, 42, 8, 0x12151d, 0x28313f);
    const away = q => V(q.x, q.y, -9), on = (n, path) => F(cape, edging('angSeerHem' + n, W, path, .022, .04, 40, away), gold, [0, 0, 0], { px: k.fine * .6 });
    for (const [i, u] of [.30, .45, .60, .74, .87].entries()) for (const [e, c] of [[0, 0x0a0c12], [.022, 0x46566e]]) N(cape, edging(`angSeerPleat${i}${e}`, W, t => [u + e - .05 * t, mix(.30, .93, t)], e ? .014 : .024, .05, 12, away), c);
    on('b', t => [mix(.03, .97, t), .955]);
    on('s', t => [.97, mix(.35, .955, t)]);
    mark(k, cape, 'ang', .34, gold, W(.88, .86).add(V(0, .02, .10)).toArray()).rotation.set(0, .2, .5);
  }
  const sleeve = (i, sh, el, wr, D) => {
    const g = b.arm[i], d = wr.clone().sub(el).normalize();
    k.limb(g, 'angSeerSleeve' + i, sh, el, [[-.05, .19, .19], [.3, .22, .22], [1, .20, .20], [1.1, .16, .16]].map(q => [...q, 0, 0, 2.4]), f);
    F(g, ball(.235, 20), f, el.toArray(), { px });
    k.limb(g, 'angSeerGlove' + i, el.clone().lerp(wr, .12), wr.clone().addScaledVector(d, .06), [[0, .20, .20], [.06, .30, .30], [.16, .30, .30], [.9, .20, .20], [1, .19, .19]].map(q => [...q, 0, 0, 2.2]), GLOVE);
    const h = hand(k, g, wr.clone().addScaledVector(d, .17), d, d.clone().cross(D).multiplyScalar(-S2[i]), PD.fs, S2[i], GLOVE);
    return poleAt(g, h.position.clone().addScaledVector(d, .05), D);
  };
  {
    const sh = V(-.78, 2.98, 0), el = V(-1.32, 2.98, .26), wr = V(-1.74, 3.06, .56), d = V(-.92, .06, .38).normalize(), g = b.arm[0];
    const h = sleeve(0, sh, el, wr, V(.06, 1, 0).normalize()).position, u = frame(g, h.clone().addScaledVector(d, .20).add(V(0, .16, .02)), d, V(0, 1, 0));
    u.scale.setScalar(1.12);
    A(u, box(.24, .62, .30, .04), COAL);
    A(u, box(.30, .34, .34, .06), 0x23262e, [0, .44, 0]);
    N(u, box(.33, .22, .20, .04), GLOW, [0, .42, .03], { e: 1 });
    for (const y of [.35, .42, .49]) N(u, box(.36, .025, .23, .008), INK, [0, y, .03]);
    A(u, cyl(.115, .14, .20, 18), 0x4a505c, [0, .70, 0]);
    F(u, tor(.105, .028), silver, [0, .80, 0], { r: [PI / 2, 0, 0] });
    N(u, cyl(.085, .085, .02, 14), INK, [0, .81, 0]);
    F(u, cyl(.09, .09, .22, 14), silver, [0, .08, .20]);
    F(u, box(.10, .13, .26, .02), 0x2b2f38, [0, -.12, -.20]);
    tassel(k, g, h.clone().add(V(.02, -.18, .06)).toArray(), { len: .34, s: .9, c: f });
  }
  {
    const sh = V(.78, 2.98, 0), el = V(1.20, 2.50, .04), wr = V(1.48, 2.16, .44);
    const w = sleeve(1, sh, el, wr, V(-.66, -.64, .40).normalize());
    F(w, cyl(.055, .055, .66, 14), 0x5e2b24, [0, -.20, 0], { px });
    for (const y of [-.12, -.26, -.40]) F(w, cyl(.068, .068, .05, 14), 0x7d3a30, [0, y, 0], { px: 0 });
    A(w, ball(.09, 14), gold, [0, -.56, 0]);
    A(w, ext('angSeerGuard', [[-.46, .10], [-.40, .28], [-.12, .22], [.12, .22], [.40, .28], [.46, .10], [.34, -.02], [.12, .08], [-.12, .08], [-.34, -.02]], .14, .03), gold, [0, .10, 0], { s: [.92, .72, 1] });
    bone(k, w, [0, .22, .12], .22, [0, 0, PI]);
    const half = [[.13, .30], [.30, .42], [.17, .50], [.34, .70], [.17, .72], [.28, .92], [.13, .98], [.105, 2.42]], o = [...half, ...half.map(([x, y]) => [-x, y]).reverse()];
    A(w, ext('angSeerBlade', o, .05, .02), 0x1c86a8);
    F(w, ext('angSeerShine', [[.03, .50], [.085, .98], [.07, 2.40], [.015, 2.40], [.02, 1.0]], .10, .004), 0x8fe6f4, [0, 0, 0], { px: 0 });
    F(w, ext('angSeerVein', [[-.09, .60], [-.02, .95], [-.07, 1.30], [-.01, 1.65], [-.06, 2.0], [-.04, 2.35], [-.075, 2.0], [-.03, 1.65], [-.09, 1.30], [-.05, .95]], .10, .003), 0x5fd0e8, [0, 0, 0], { px: 0 });
    A(w, ext('angSeerTip', [[-.11, 2.40], [-.30, 2.34], [-.16, 2.56], [-.14, 2.72], [0, 3.10], [.14, 2.72], [.16, 2.56], [.30, 2.34], [.11, 2.40]], .08, .02), 0xc3ccd6);
    gem(k, w, [0, 2.52, .06], .17, gold);
  }
  return b.root;
};

const axeman = px => {
  const P = { f: 0x7e1d26, hi: 0xcf9743, gold: 0xcf9743, white: 0xdfe4e4, silver: 0x8b929c, ink: 0x33090d }, { f, gold, silver } = P, CROW = 0x1a1f2b, SKY = 0x4f8dad, DEEP = 0x3a0c12;
  const b = hero(P, { px, sculpt: 1, belt: 0x1d2028, collar: 0, backpack: 0, shine: 1, wide: .7, face: 1.10, swing: [.05, .05], tall: 7.6, top: 5.4, padR: [f, gold, { rim: gold }], padL: [f, gold, { rim: gold }] });
  const { k, torso, apron, B, A, F, N, grp } = b, strip = (id, at, w, n) => F(torso, edging('angAxe' + id, (t, v) => at(t, v), t => [t, 0], w, .035, n), gold);
  grooves(k, torso, 'Axe', B, DEEP, MUSCLE);
  gorget(k, torso, 'angAxe', f, gold, { p: [0, 3.08, -.04], s: .82 });
  for (const s of S2) {
    strip('Pec' + s, (t, v) => B(s * mix(.10, 1.20, t), mix(2.74, 2.88, t) - .13 * Math.sin(t * PI) + v), .026, 22);
    strip('Side' + s, (t, v) => B(s * (.50 + .07 * Math.sin(t * PI)) + v * 2, mix(2.60, 2.08, t)), .024, 14);
  }
  {
    const q = grp(torso, [0, 2.90, .58], [-.12, 0, 0]);
    for (const e of [-.85, .85]) F(q, cyl(.028, .028, .42, 8), BONE, [0, -.02, -.02], { r: [0, 0, e] });
    lamp(k, q, .125, BONE, INK).position.set(0, .02, .02);
  }
  sunrise(k, torso, 'angAxeBelt', (a, y) => V(.54 * Math.sin(a), y, .45 * Math.cos(a)), 2.08, gold, 4, .80, .18);
  gem(k, torso, [0, 2.03, .50], .26, gold);
  A(torso, ext('angAxeCod', [[-.18, .12], [.18, .12], [.14, -.16], [0, -.32], [-.14, -.16]], .10, .03), f, [0, 1.84, .36]);

  b.head.rotation.set(.02, .22, 0);
  b.face({ skin: 0xc6d5de, shade: 0x8fa3b2, brow: 0x1a1a20, shout: 1, lean: 1, iris: 0xd8b04a });
  N(b.head, ball(1, 12), 0x15161c, [0, .10, -.05], { s: [.19, .255, .21] });
  mane(k, b.head, 'Axe', [0x0f1015, 0x20232d, 0x2e3340, 0x3f4657], { long: .62, w: .056, wave: .030 });
  for (const s of S2) for (const [i, [x, y, z, w]] of [[.10, -.78, .50, .050], [.27, -.92, .44, .056], [.40, -.74, .34, .050]].entries()) {
    const P = new T.CatmullRomCurve3([[.20, .10, .06], [.315, -.10, .10 - .02 * i], [.36 + .03 * i, -.36, .30 - .05 * i], [x + .06, y * .72, z + .04], [x, y, z]].map(q => V(s * q[0], ...q.slice(1)))).getPoints(14);
    ribbon(k, b.head, `angAxeLoose${s}${i}`, P, t => w * (.35 + .65 * Math.sin(PI * Math.min(1, t * .9 + .08))), [0x20232d, 0x3f4657, 0x2e3340][i]);
  }
  gem(k, b.head, [0, .165, .205], .10, gold);
  A(torso, box(.92, .50, .30, .14), f, [0, 3.76, -.44]);
  F(torso, box(.70, .10, .32, .04), 0xa52c35, [0, 3.98, -.42]);

  for (const s of S2) {
    const w = wing(k, torso, 'Axe', s, {
      at: [.30, 3.26, -.86], yaw: .10, size: .84, line: [[0, 0], [.42, .52], [1.08, .98], [1.44, 1.62], [1.72, 2.36], [2.20, 2.80]],
      rows: [
        [15, 1, tips([[.30, -1.10], [.75, -1.75], [1.25, -2.75], [1.72, -3.30], [2.20, -2.20], [2.62, -1.05], [2.92, .55]]), 1.55, 0, .003, CROW, k.fine],
        [12, .98, tips([[.35, -.60], [.85, -1.0], [1.30, -1.55], [1.75, -1.70], [2.15, -.80], [2.46, .10], [2.66, 1.35]]), 1.40, .07, .003, CROW, k.fine * .9],
        [10, .96, tips([[.30, -.25], [.75, -.30], [1.15, -.50], [1.58, -.30], [1.95, .50], [2.20, 1.20], [2.42, 2.0]]), 1.30, .14, .003, CROW, k.fine * .8],
      ], vein: SKY, rim: SKY, rib: t => .09 + .05 * Math.sin(t * PI), edge: CROW,
    });
    const hook = [[2.34, 2.98], [1.75, 2.82], [1.28, 2.46], [.98, 1.98], [.86, 1.52], [1.10, 1.84], [1.34, 1.98], [1.44, 1.60], [1.70, 1.94], [2.04, 2.44], [2.36, 2.76]];
    A(w, ext('angAxeHook', hook, .16, .03), CROW, [0, 0, .12]);
    for (const [x, y, a] of [[2.18, 2.98, .10], [1.88, 2.90, .22], [1.58, 2.76, .50], [1.30, 2.52, .70]]) F(w, cyl(.012, .045, .13, 8), silver, [x, y, .12], { r: [0, 0, a], px: k.fine * .7 });
  }
  A(torso, box(.84, 1.0, .40, .12), f, [0, 3.0, -.62]);
  bone(k, torso, [0, 3.28, -.84], .24, [0, PI, 0], 0, 1);
  A(torso, cyl(.24, .28, .22, 20), COAL, [0, 2.52, -.78], { r: [.7, 0, 0] });
  N(torso, cyl(.17, .17, .02, 18), 0x4fe0d4, [0, 2.44, -.86], { r: [.7, 0, 0], e: 1 });
  for (const s of S2) {
    F(torso, ball(.17, 16), silver, [s * .48, 2.96, -.86], { px });
    const q = grp(torso, [s * .68, 2.66, -1.02], [.10, PI, s * .42]);
    A(q, ext('angAxeFin', [[-.15, .40], [.15, .40], [.17, -.46], [-.17, -.46]], .08, .02), f);
    for (let i = 0; i < 4; i++) F(q, ext('angFeather', FEATHER, .028, .008), gold, [-.06 + i * .035, .26 - i * .05, .06], { r: [0, 0, PI - .25 + i * .16], s: [.55, .52 - i * .07, 1], px: k.fine * .6 });
  }

  b.pads.forEach((pad, i) => {
    pad.rotation.z = S2[i] * .52;
    pad.position.y += .06;
    for (const [a, y, z] of [[.95, .20, .3], [.45, .24, -.2], [1.05, -.03, -.2], [.62, .02, .1], [.20, .0, .3], [.90, -.22, .2], [.45, -.21, -.3]]) {
      const q = grp(pad, padAt(a, y, .035).toArray());
      q.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - a);
      bone(k, q, [0, 0, 0], .175, [-Math.max(0, y), 0, z], 0, 1);
    }
  });
  {
    const low = V(.33, 3.98, .52), high = V(-.15, 4.68, .48), D = high.clone().sub(low).normalize();
    [[V(-.78, 3.02, 0), V(-1.02, 3.78, .16), high], [V(.78, 3.02, 0), V(1.08, 3.50, .20), low]].forEach(([sh, el, at], i) => {
      const g = b.arm[i], d = at.clone().sub(el).normalize(), wr = at.clone().addScaledVector(d, -.20), ring = (n, a, c, t, r) => k.limb(g, `angAxe${n}${i}`, a.clone().lerp(c, t), a.clone().lerp(c, t + .16), [[0, r * .92, r * .92], [.2, r, r], [.8, r, r], [1, r * .92, r * .92]].map(q => [...q, 0, 0, 2.6]), gold);
      k.ribs(g, 'angAxeUp' + i, sh, el, .175, 5, f);
      ring('Arm', sh, el, .60, .20);
      F(g, ball(.215, 14), gold, el.toArray(), { px });
      k.ribs(g, 'angAxeFore' + i, el, wr, .165, 5, f);
      ring('Elbow', el, wr, .16, .205);
      ring('Wrist', el, wr, .84, .205);
      for (const e of [.5, PI - .5]) { const n = d.clone().cross(V(0, 0, 1)).normalize().applyAxisAngle(d, e).multiplyScalar(-.165); k.limb(g, 'angAxeBar' + i + e, el.clone().lerp(wr, .2).add(n), el.clone().lerp(wr, .95).add(n), [[0, .035, .035], [1, .035, .035]].map(q => [...q, 0, 0, 2]), gold, { px: k.fine }); }
      hand(k, g, at.clone().addScaledVector(d, -.05), d, d.clone().cross(D).multiplyScalar(-S2[i]), 1.5, S2[i], f);
    });
    const w = poleAt(b.arm[0], low, D);
    F(w, cyl(.05, .05, 2.2, 12), 0x6a6250, [0, .72, 0]);
    for (let i = 0; i < 15; i++) F(w, cyl(.095, .070, .095, 9), i & 1 ? BONE : 0xcbc2a6, [0, -.26 + i * .135, 0], { px: k.fine * .8 });
    A(w, ext('angAxeClaw', [[-.09, -.24], [.09, -.24], [.28, -.20], [.47, .02], [.44, -.23], [.24, -.41], [-.04, -.38]], .10, .03), BONE);
    A(w, box(.30, .58, .28, .04), COAL, [0, 1.94, 0]);
    F(w, box(.34, .12, .32, .03), silver, [0, 1.76, 0]);
    F(w, box(.18, .26, .20, .03), IRON, [-.20, 1.98, 0]);
    F(w, cyl(.05, .05, .34, 12), silver, [-.20, 2.14, 0]);
    hose(k, w, V(-.12, 1.66, .06), V(-.46, 1.70, .06), V(-.26, 2.0, .06), .035, [COAL, IRON], 9);
    A(w, ext('angAxeBlade', [[.08, 2.22], [.26, 2.42], [.58, 3.12], [.78, 2.50], [.80, 1.86], [.62, 1.10], [.42, 1.58], [.08, 1.72]], .07, .03), 0x15607a);
    F(w, ext('angAxeEdge', [[.60, 2.96], [.72, 2.48], [.74, 1.88], [.63, 1.30], [.66, 1.88], [.64, 2.46]], .14, .004), 0xa8eef4, [0, 0, 0], { px: 0 });
    for (const [n, o] of [['a', [[.18, 2.20], [.38, 2.14], [.44, 2.50], [.56, 2.62], [.47, 2.46], [.42, 2.10]]], ['b', [[.38, 2.13], [.52, 1.96], [.66, 2.02], [.53, 1.92], [.40, 2.08]]], ['c', [[.20, 1.86], [.42, 1.80], [.56, 1.44], [.45, 1.84], [.50, 1.96], [.42, 1.88]]]]) N(w, ext('angAxeVein' + n, o, .14, .003), 0x5fd0e8);
    b.both();
  }
  b.knee.forEach((m, i) => {
    m.clear();
    bone(k, m, [0, .05, .06], .54, [0, 0, 0], 0, 1);
    for (const u of [.35, .65]) F(b.leg[i].shin.children[0], edging(`angAxeShin${i}${u}`, b.leg[i].skin, t => [u + (u < .5 ? -.02 : .02) * Math.sin(t * PI), mix(.06, .92, t)], .030, .045, 18), gold);
  });
  parchment(k, apron, 'angAxeScroll0', bend(V(.60, 1.98, .34), V(1.06, 1.70, .40), V(.96, 1.16, .42), 10), .10);
  parchment(k, apron, 'angAxeScroll1', bend(V(.54, 1.94, .38), V(.66, 1.60, .52), V(.60, 1.32, .46), 7), .08);
  return b.root;
};

const guard = px => {
  const P = { ...GOLD, f: 0xb97a2a, hi: 0xe6b95f, gold: 0xe6b95f }, { f, hi, white, silver, red } = P;
  const b = hero(P, { px, sculpt: 1, belt: COAL, backpack: 0, shine: 1, wide: .75, face: 1.10, swing: [.05, .05], tall: 7.8, top: 5.0, padR: [f, hi, { rim: hi }], padL: [f, hi, { rim: hi }] });
  const { k, torso, apron, B, A, F, N, grp } = b;
  F(torso, edging('angGuardPlate', (t, v) => { const a = mix(-1.0, 1.0, t); return B(a, 3.0 - .05 * Math.cos(a * 1.5) + v); }, t => [t, 0], .026, .035, 30), hi);
  gem(k, torso, [-.36, 2.90, .54], .13, hi, [0, -.5, 0]);
  gem(k, torso, [.36, 2.90, .54], .13, hi, [0, .5, 0]);

  b.head.rotation.set(-.02, .06, 0);
  b.face({ skin: 0xd9a044, shade: 0x7d5018, brow: 0x9a6a24, lean: 1, iris: 0x3fe0d4, ear: hi });
  F(b.head, ball(1, 20), f, [0, .10, -.05], { s: [.205, .262, .236] });
  gem(k, b.head, [0, .200, .215], .15, hi, [-.25, 0, 0]);
  {
    const ts = lin(-.55, PI + .55, 40), arc = (id, r, w, t, c, z) => A(b.head, strap('angGuardRing' + id, ts.map(a => V(Math.cos(a) * r, .05 + Math.sin(a) * r * 1.06, z)), ts.map(a => V(Math.cos(a), Math.sin(a), 0)), ts.map(() => V(0, 0, 1)), w, t), c, [0, 0, 0], { px: k.fine });
    arc('Mid', .345, .075, .10, f, -.06);
    arc('Out', .430, .026, .17, hi, -.07);
    arc('In', .275, .020, .15, hi, -.06);
    for (const a of lin(-.2, PI + .2, 10)) N(b.head, ball(.021, 8), hi, [Math.cos(a) * .350, .05 + Math.sin(a) * .371, .045]);
  }
  jump(k, grp(torso, [0, -.20, 0], [0, 0, 0], 1.12), P, { fins: 0 });
  for (const s of S2) {
    wing(k, torso, 'Guard', s, {
      at: [.80, 3.78, -.96], yaw: .30, line: [[0, 0], [.60, .24], [1.25, .38], [1.95, .34]],
      rows: [[11, 1, tips([[.42, -.22], [1.0, -.06], [1.70, .08], [2.34, .24]]), .85, 0, .004, 0xb4c0cc, k.fine], [9, .92, tips([[.30, -.06], [.88, .10], [1.52, .20], [2.10, .28]]), .75, .06, .004, 0xdce3ea, k.fine * .8]],
      vein: 0x76889a, rib: t => .095 - .055 * t, edge: hi,
    });
    gem(k, torso, [s * 1.14, 3.16, -.50], .19, hi, [.30, s * .8, s * .42]);
  }
  padWing(k, b.pads[1], 'Guard', white, 0xb5c6d6);
  b.pads[0].rotation.z = -.62;
  b.pads[0].position.y += .08;
  {
    const at = V(-1.36, 4.36, .44), el = V(-1.08, 3.60, -.02), sh = V(-.80, 2.98, 0), D = V(.12, .99, .03).normalize(), d = at.clone().sub(el).normalize();
    const w = grip(k, b.arm[0], 'angGuard0', -1, sh, el, at.clone().addScaledVector(d, -.21), D, { f, hi });
    k.limb(b.arm[0], 'angGuardArm', sh.clone().lerp(el, .35), sh.clone().lerp(el, .95), [[0, .18, .18], [.2, .215, .215], [.8, .215, .215], [1, .18, .18]].map(q => [...q, 0, 0, 2.6]), f);
    sword(k, w, 'angGuard', { len: 2.95, w0: .155, blade: 0x128294, edge: 0x9ff2ee, guard: hi, grip: 0x6b1c33 });
    for (const s of S2) {
      const O = [[0, .10], [.20, .13], [.40, .22], [.60, .36], [.57, .22], [.50, .17], [.51, .11], [.40, .07], [.40, .01], [.27, 0], [.24, -.05], [0, -.05]].map(([x, y]) => [s * x, y]);
      A(w, ext('angGuardCross' + s, s < 0 ? O.reverse() : O, .10, .02), hi, [0, .14, .02], { px: k.fine });
      for (const [x, y, a] of [[.18, .19, 1.30], [.27, .24, 1.16]]) F(w, ext('angFeather', FEATHER, .028, .008), 0xb06a3a, [s * x, y, .08], { r: [0, 0, -s * a], s: [.32, .22, 1], px: 0 });
    }
    gem(k, w, [0, .18, .10], .20, hi);
    F(w, cyl(.030, .030, .62, 10), 0x0c4a5a, [0, .66, .06]);
    F(w, ball(.055, 12), 0xc9fbf6, [0, 1.0, .07]);
    for (const [n, o] of [['a', [[-.08, 1.20], [.02, 1.42], [-.05, 1.66], [.07, 1.92], [.01, 1.68], [.07, 1.42]]], ['b', [[.07, 1.94], [-.04, 2.12], [.03, 2.42], [.01, 2.62], [.06, 2.40], [.01, 2.14]]]]) N(w, ext('angGuardVein' + n, o, .15, .002), 0x8ff0f0);
    parchment(k, b.arm[0], 'angGuardWrist0', bend(V(-1.16, 3.98, .42), V(-1.52, 4.0, .40), V(-1.90, 3.74, .34), 8), .10);
    ribbon(k, b.arm[0], 'angGuardWrist1', bend(V(-1.16, 3.92, .40), V(-1.44, 3.80, .36), V(-1.68, 3.50, .30), 8), .085, PAPER);
  }
  {
    const g = b.arm[1], el = V(1.22, 2.50, .10), wr = V(1.26, 2.38, .60), d = V(.26, -.10, .96).normalize(), w = grip(k, g, 'angGuard1', 1, V(.80, 2.92, 0), el, wr, V(0, 1, 0), { f, hi });
    const p = w.position.clone().addScaledVector(d, .16).add(V(0, .24, 0)), u = pistol(k, g, p, d, 1.30);
    F(u, box(.24, .30, .16, .02), IRON, [0, .06, .16]);
    F(u, tor(.095, .030), silver, [0, .64, .03], { r: [PI / 2, 0, 0] });
    F(u, box(.10, .30, .16, .02), COAL, [0, .16, -.26]);
    parchment(k, g, 'angGuardSeal0', bend(V(p.x + .10, p.y + .26, p.z - .02), V(p.x + .42, p.y + .24, p.z), V(p.x + .62, p.y - .06, p.z - .02), 8), .085);
    ribbon(k, g, 'angGuardSeal1', bend(V(p.x + .10, p.y + .24, p.z - .05), V(p.x + .34, p.y + .06, p.z - .05), V(p.x + .42, p.y - .20, p.z - .06), 8), .07, PAPER);
  }
  A(torso, box(.38, .25, .11, .03), f, [0, 2.02, .42]);
  F(torso, cyl(.095, .105, .07, 20), hi, [0, 2.02, .49], { r: [PI / 2, 0, 0] });
  for (const s of S2) for (const [a, z] of [[.62, 0], [1.02, 0]]) {
    const q = grp(torso, [s * Math.sin(a) * .58, 1.95, Math.cos(a) * .48 + z], [0, s * a, 0]);
    A(q, box(.23, .29, .17, .04), COAL);
    F(q, box(.25, .11, .19, .03), 0x3d434f, [0, .10, 0]);
    N(q, ball(.022, 8), silver, [0, .06, .10]);
  }
  tabard(k, apron, 'angGuard', { w: .48, y: 1.96, len: 1.02, z: .37, flare: .55, sway: .14 }, red);
  mark(k, apron, 'ang', .30, white, [.06, 1.28, .54]);
  return b.root;
};

const herald = px => {
  const { f, hi, white, red, eye } = GOLD, SNOW = 0xe8eef3;
  const b = hero(GOLD, { px, sculpt: 1, backpack: 0, shine: 1, wide: .6, face: 1.05, swing: [.05, .12], tall: 8, padR: [red, hi, { rim: hi, badge: white }], padL: [f, hi, { rim: hi, badge: white }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, a = t => mix(-1.05, .98, t ** .8);
  for (const s of S2) wing(k, torso, 'Herald', s, {
    at: [.26, 3.02, -.80], yaw: .22, line: [[0, 0], [.40, .52], [.92, .92], [1.55, 1.38], [2.15, 2.02], [2.52, 2.62]],
    rows: [
      [17, 1, along(a, t => mix(.80, 1.72, ss(0, .85, t)) * (t > .93 ? .94 : 1)), 1.20, 0, -.006, SNOW, k.fine],
      [15, 14 / 15, along(a, t => mix(.56, .86, t)), 1.05, .07, -.004, SNOW, k.fine * .9],
      [13, 12 / 13.5, along(a, t => mix(.30, .46, t)), 1.0, .14, -.003, SNOW, k.fine * .8],
    ], vein: 0xaebdcb, rib: t => .105 - .045 * t, edge: 0xf6f8fa,
  });
  sunrise(k, torso, 'angHerald', B, 2.82, hi, 4, .56, .18);
  lamp(k, torso, .12, hi, eye).position.set(0, 2.78, .60);
  b.head.rotation.set(-.02, .06, 0);
  b.helmet({ f, stripe: hi, metal: 0xa3b0bc, eye: 0x4fe0d4 });
  for (const s of S2) {
    const q = grp(b.head, [s * .235, .08, -.02], [0, s * .25, s * -.30]);
    for (const i of [0, 1, 2]) F(q, ext('angPlume' + i, [[-.03, -.05], [-.045, .20 - i * .05], [0, .30 - i * .05], [.045, .20 - i * .05], [.03, -.05]], .02, .008), white, [s * .012 * i, 0, -.05 * i], { px: k.fine * .8 });
  }
  halo(k, torso, [0, 4.30, -.12], .36, hi, 11, .20, { rx: -.12, w: .035 });
  F(torso, cyl(.035, .05, .36, 10), hi, [0, 3.98, -.42], { r: [-.35, 0, 0] });
  A(torso, box(.70, .86, .32, .08), f, [0, 2.98, -.62]);
  {
    const D = V(-.16, .98, .10).normalize(), w = grip(k, b.arm[0], 'angHerald0', -1, V(-.80, 2.94, 0), V(-1.28, 2.86, .16), V(-1.42, 3.18, .46), D, { f, hi });
    sword(k, w, 'angHerald', { len: 2.55, w0: .145, blade: 0x128294, edge: 0x9ff2ee, guard: hi, grip: 0x6b1c33, core: 0xc9fbf6 });
    parchment(k, b.arm[0], 'angHeraldWrist', bend(V(-1.46, 3.0, .60), V(-1.62, 2.6, .66), V(-1.46, 2.25, .7), 9), .075);
  }
  grip(k, b.arm[1], 'angHerald1', 1, V(.80, 2.92, 0), V(1.18, 2.56, .20), V(1.38, 2.40, .62), V(.05, 1, 0), { f, hi });
  beacon(k, b.arm[1], [1.44, 1.52, .74], .62, hi, eye);
  F(b.arm[1], tor(.09, .02), hi, [1.44, 2.26, .74]);
  tabard(k, apron, 'angHerald', { w: .46, y: 1.98, len: 1.62, z: .37, flare: .42, sway: .16 }, red);
  F(torso, ext('angHeraldStar', lin(0, 2 * PI, 14).slice(0, -1).map((q, i) => [Math.sin(q) * (i & 1 ? .12 : .19), Math.cos(q) * (i & 1 ? .12 : .19)]), .05, .012), hi, [0, 2.0, .42]);
  N(torso, ball(.06, 12), RUBY, [0, 2.0, .46], { s: [1, 1.2, .6] });
  for (const s of S2) [['a', .115, 0xd8d0ba, [[.50, 2.35, -.62], [1.35, 1.85, -.75], [1.80, 1.15, -.60], [1.58, .50, -.35], [1.05, .06, -.10]]], ['b', .09, 0xc7bda3, [[.45, 2.25, -.72], [1.02, 1.70, -.92], [1.34, 1.05, -.85], [1.16, .48, -.62], [.78, .06, -.42]]]].forEach(([n, w, c, P]) => ribbon(k, cape, `angHeraldScroll${n}${s}`, new T.CatmullRomCurve3(P.map(([x, y, z]) => V(s * x, y, z))).getPoints(30), w, c));
  return b.root;
};

export const HEROES = { soldier, mask, seer, axe: axeman, guard, herald };
