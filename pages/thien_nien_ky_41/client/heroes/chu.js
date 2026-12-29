import { T, C, box, cyl, ball, tor, ext, loft, ringSkin, INK } from '../kit4.js';
import { V, lin, mix, strap, tube, padAt, DARK } from '../marine.js';
import { beacon, lamp } from '../classes.js';
import { hero, heavy, gravis } from '../body.js';
import { PI, S2, arm, bend, cut as bowl, edging, flow, frame, halo, hose, parchment, pistol, ribbon, rope, skin, sunrise } from '../suits.js';
import { grip, PD } from '../crew.js';
import { badge, banner, book, sawBlade, gorget, kneeRim, mantle, mark, onPad, shinBand, strips, tassel, wrap, cut } from '../gear.js';

const BLUE = { f: 0x1f4699, hi: 0x142c63, gold: 0xc9924a, white: 0xe6e9ee, silver: 0xa9b6c2, eye: 0x8fe6ff };
const RED = 0x8e2a26, HIDE = 0x7a3427;

const lean = (g, y, x, turn, z = 0) => {
  g.rotation.set(x, turn, 0);
  g.position.copy(V(0, y, z).sub(V(0, y, 0).applyEuler(g.rotation)));
};

const captain = px => {
  const b = hero(BLUE, { px, belt: BLUE.f, collar: 0, swing: [.30, .05], padR: [BLUE.f, BLUE.gold, {}], padL: [BLUE.f, BLUE.gold, {}] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi, gold, white, silver } = BLUE;
  gorget(k, torso, 'tt', f, hi, { studs: silver, s: 1.02 });
  b.face({ skin: 0xc9977a, shade: 0x7a4634, brow: 0x2a2220, scar: 1, lean: 1 });
  cut(k, b.head, 'tt', [0x15110f, 0x1c1714, 0x2a221e, 0x3b302a], { line: .185 });
  b.pack.position.y += .22;
  sunrise(k, torso, 'tt', B, 2.80, gold, 5, .56, .18);
  N(torso, ball(.075, 14), white, [0, 2.80, .60]);
  const cord = (y, dip) => rope(k, torso, lin(-1, 1, 30).map(t => B(t * 1.05, y - dip * (1 - t * t)).add(V(Math.sin(t) * .05, 0, .06))), .052, RED, 0x5e1518);
  cord(3.10, .10);
  cord(3.00, .14);
  mantle(k, torso, 'tt', { cols: [0x5a4a38, 0x7d6a50, 0x9c8766, 0xb8a27c], a0: .74, y: 3.62, rx: [.52, 1.56], rz: [.38, .94], drop: .94, dip: .10, len: .27, w: .048, n: 52, m: 12, lift: .42 });
  badge(k, torso, 'chu', [-.66, 2.98, .74], .50, { shape: 'cross', c: gold, in: 0xe4dcc4, r: [-.05, -.35, 0] });
  tassel(k, torso, [-.72, 2.74, .74], { len: .36, s: 1.05, c: RED });
  tassel(k, torso, [-.58, 2.74, .78], { len: .48, s: 1.05, c: RED, r: [0, 0, .08] });
  {
    const h = halo(k, torso, [0, 4.36, -.40], .40, gold, 12, .24, { w: .055 });
    A(h, cyl(.37, .37, .05, 32), 0x8a4a22, [0, 0, -.03], { r: [PI / 2, 0, 0] });
    mark(k, h, 'chu', .46, white, [0, 0, .04]);
    F(torso, cyl(.06, .09, .36, 12), gold, [0, 3.86, -.46]);
  }
  F(torso, box(.34, .27, .10, .03), f, [0, 2.02, .42], { px });
  mark(k, torso, 'chu', .30, white, [0, 2.02, .49]);
  strips(k, apron, 'tt', { n: 7, half: .82, y: 1.94, rx: .40, rz: .40, len: 1.10, w: .15, stud: silver, tip: white, end: 'disc' }, HIDE, 0x6a2c22);
  badge(k, torso, 0, [.50, 1.72, .44], .34, { shape: 'shield', c: gold, on: 0x9a7a3a, r: [-.05, .5, .05] });
  wrap(k, cape, 'tt', { a0: 1.05, a1: 2 * PI - 1.30, y0: 3.05, y1: .42, r0: [1.16, .62], r1: [1.66, .95], dx: .72, dz: -.12, folds: 6, amp: .10, lift: .30 }, RED, 0xb9a57e);
  {
    const D = V(.02, 1, .05).normalize(), w = grp(grip(k, b.arm[1], 'tt1', 1, V(.78, 2.96, 0), V(1.18, 2.52, .10), V(1.10, 2.58, .62), D, { f, hi, cuff: gold }), [0, 0, 0], [PI, 0, 0]);
    sawBlade(k, w, 'tt', { len: 2.45, wide: .17, teeth: 1, trim: gold });
  }
  {
    const wr = V(-1.16, 1.98, .34), d = V(.05, -1, .12).normalize();
    arm(k, b.arm[0], 'tt0', -1, V(-.78, 2.96, 0), V(-1.14, 2.44, .02), wr, V(-1, 0, .1), { ...PD, f, hi, cuff: gold });
    const u = pistol(k, b.arm[0], wr.clone().add(V(.0, -.44, .16)), d, 1.45);
    F(u, box(.23, .36, .12, .02), gold, [0, .10, .12]);
    for (let i = 0; i < 4; i++) N(u, box(.24, .035, .10, .006), 0x23262f, [0, -.02 + i * .085, .14]);
  }
  kneeRim(k, b, 0, 'tt', gold);
  kneeRim(k, b, 1, 'tt', gold);
  mark(k, b.knee[0], 'chu', .30, white, [0, .02, .21]);
  shinBand(k, b, 0, 'tt', 0xd9c79f);
  return b.root;
};

const LORD = { f: 0x1a479c, hi: 0x2a63bd, gold: 0xa88548, silver: 0xa3b0bc, white: 0xdfe8ec, leather: 0x5c1f2a, cloth: 0xdcd5bf, lining: 0x94202b, eye: 0xff7a1a };

const fists = px => {
  const b = heavy(LORD, { px, arch: 1, face: 1.42, swing: [.10, .10], padR: [LORD.f, LORD.hi, { fan: [LORD.gold, 0xd8ae66] }], padL: [LORD.f, LORD.hi, { badge: LORD.silver }] });
  const { k, torso: g, apron, cape, hood, B, A, F, N, grp } = b, { f, hi, gold, silver, white, leather, eye } = LORD;
  const nail = p => N(hood, ball(.024, 8), 0x5a3420, p);
  for (const s of S2) for (const y of [-.42, -.2, .02]) nail([s * .715, y, .05]);
  for (const a of [.45, 1.1, 2.04, 2.69]) nail([Math.cos(a) * .715, .06 + Math.sin(a) * .755, .05]);
  b.head.rotation.y = -.06;
  b.face({ hair: 0xd3dae0, skin: 0xcf9a7c, shade: 0x8a5040, shout: 1, lean: 1, lens: 0xff7a1a, brow: 0xb9bfc4 });
  F(g, C('chuFiCollar', () => loft([[2.86, .30, .25, .30], [2.98, .31, .26, .29], [3.0, .27, .22, .28]].map(r => [...r, 0, 2.2]), 30)), hi);
  for (const dy of [0, -.17]) rope(k, g, lin(-1, 1, 30).map(t => {
    const a = t * 1.02, y = 2.93 + dy - .20 * Math.sin((1 - Math.abs(t)) * PI * .5) * (.55 + .45 * Math.sin(Math.abs(t) * PI));
    return B(a, y).add(V(Math.sin(a) * .05, 0, .05));
  }), .05, 0x54191a, 0x7a2824);
  {
    const m = grp(g, [0, 2.60, .70]);
    F(m, box(.19, .30, .10, .03), hi);
    lamp(k, m, .10, gold, eye).position.z = .06;
  }
  {
    const m = grp(g, [.60, 2.97, .60], [-.05, .5, 0]);
    F(m, ext('chuFiStar', lin(0, 2 * PI, 16).slice(0, -1).map((a, i) => { const r = i & 1 ? .13 : i % 4 ? .23 : .34; return [Math.sin(a) * r, Math.cos(a) * r]; }), .05, .012), gold, [0, 0, 0], { px });
    F(m, cyl(.12, .12, .04, 20), white, [0, 0, .05], { r: [PI / 2, 0, 0] });
    N(m, ball(.055, 12), eye, [0, 0, .075], { e: 1, s: [1, 1, .6] });
  }
  {
    const h = grp(g, [0, 4.18, .12], [-.10, 0, 0]);
    A(h, tor(.30, .045), gold);
    for (let i = -3; i <= 3; i++) F(grp(h, [0, 0, 0], [0, 0, -i * .56]), cyl(.002, .045, i ? .20 : .28, 8), gold, [0, i ? .42 : .46, 0], { px });
    beacon(k, h, [0, -.24, 0], .42, gold, eye);
  }
  S2.forEach((s, i) => {
    lamp(k, b.tasset[i], .10, gold, eye).position.z = .055;
    F(g, box(.16, .17, .14, .03), 0x3a4152, [s * .45, 2.06, .40]);
  });
  A(g, cyl(.35, .37, .20, 34), f, [0, 2.04, .57], { r: [PI / 2, 0, 0] });
  F(g, tor(.31, .02), hi, [0, 2.04, .68]);
  lamp(k, g, .18, white, eye).position.set(0, 2.02, .70);
  for (let i = 0; i < 6; i++) {
    const x = i - 2.5, t = grp(apron, [.02 + x * .125, 1.78, .50 - .012 * x * x], [-.15, x * .10, .07 + x * .065]);
    F(t, ext('chuFiStrap', [[-.05, .06], [.05, .06], [.072, -1.0], [-.072, -1.0]], .035, .012), leather, [0, 0, .05 * (i % 2)], { px: k.fine * 1.2 });
    for (const y of [-.15, -.42, -.70]) N(t, ball(.02, 8), 0xe8dcc0, [0, y, .045]);
    F(t, box(.19, .10, .07, .02), gold, [0, -1.03, .01]);
    F(t, tor(.062, .022), white, [0, -1.15, .01], { px: k.fine * .8 });
  }
  {
    const w = grp(apron, [.56, 2.20, .72], [.02, -.1, .50]);
    F(w, ext('chuFiSheath', [[-.085, 0], [.085, 0], [.065, -1.45], [-.065, -1.45]], .08, .02), leather, [0, 0, 0], { px });
    F(w, ext('chuFiSheathTop', [[-.07, 0], [.07, 0], [.05, -.62], [0, -.72], [-.05, -.62]], .12, .012), gold, [0, -.02, 0]);
    F(w, ext('chuFiSheathTip', [[-.085, 0], [.085, 0], [.075, -.26], [0, -.33], [-.075, -.26]], .10, .018), 0x9c6a3c, [0, -1.34, 0], { px });
    F(w, box(.30, .13, .15, .04), gold, [0, .05, 0], { px });
    F(w, cyl(.055, .055, .34, 12), DARK, [0, .28, 0], { px });
    F(w, box(.15, .14, .13, .03), gold, [0, .50, 0], { px });
  }
  flow(k, cape, 'chuFi', { x0: -.75, x1: .80, y: 3.15, z: -.60, len: 2.85, dx: .75, wide: 1.45, lift: .9, out: .5, folds: 2.4, amp: .13, curl: .35 }, LORD.lining, LORD.cloth);
  for (const m of b.knee) {
    F(m, tor(.075, .03), silver, [0, .20, 0]);
    F(m, box(.075, .52, .06, .02), silver, [0, -.10, 0]);
    F(m, box(.30, .07, .06, .02), silver, [0, .07, 0]);
    const ts = lin(-2.75, -.39, 18);
    F(m, strap('chuFiAnchor', ts.map(a => V(Math.cos(a) * .23, -.13 + Math.sin(a) * .25, 0)), ts.map(a => V(Math.cos(a), Math.sin(a), 0)), ts.map(() => V(0, 0, 1)), .036, .035), silver);
    for (const s of S2) F(m, ext('chuFiFluke', [[-.075, -.04], [.075, -.04], [0, .12]], .05, .01), silver, [s * .215, -.20, 0], { r: [0, 0, -s * .35] });
  }
  [[V(-1.02, 2.98, 0), V(-1.16, 2.44, .20), V(-1.56, 2.38, .70), V(-.5, .9, .2)], [V(1.02, 2.98, 0), V(1.30, 2.58, .22), V(1.50, 2.70, .82), V(.8, .6, 0)]].forEach(([sh, el, wr, back], i) => {
    const s = S2[i], q = b.arm[i], h = arm(k, q, 'chuFi' + i, s, sh, el, wr, back, { r: .21, R: .40, fs: 2.75, f, hi, ho: .14 });
    const d = wr.clone().sub(el).normalize(), at = (t, y) => wr.clone().addScaledVector(d, t).add(V(0, y, 0)), u = frame(q, at(-.10, -.56).add(V(s * .04, 0, -.02)), d, V(0, 1, 0));
    A(u, box(.24, .80, .24, .04), 0x20222a);
    F(u, box(.27, .20, .28, .03), 0x3a3d48, [0, .12, 0]);
    A(u, cyl(.085, .085, .42, 16), 0x9aa0a8, [0, .56, 0]);
    N(u, cyl(.05, .05, .02, 12), INK, [0, .775, 0]);
    N(u, box(.06, .10, .02, .01), gold, [0, -.12, .125]);
    F(q, box(.14, .34, .14, .03), 0x3a3d48, at(-.15, -.38).toArray());
    for (let j = 0; j < 9; j++) {
      const t = j / 8, p = at(-.45, -.56).lerp(V(s * .62, 2.30, -.40), t).add(V(0, -.22 * Math.sin(t * PI), 0));
      F(q, box(.09, .20, .13, .02), j & 1 ? 0x2a2c35 : 0x4a4e5a, p.toArray(), { r: [0, s * .5, s * .3 * (1 - 2 * t)] });
    }
    for (const z of [-.09, -.03, .03, .09]) F(h, ball(.022, 10), gold, [s * .12, 0, z], { px: 0 });
  });
  lean(g, 2.05, .09, .05);
  lean(apron, 2.05, -.10, 0, .07);
  return b.root;
};

const burst = (n, a, b) => lin(0, 2 * PI, n * 2).slice(1).map((t, i) => { const r = i & 1 ? a : b; return [Math.sin(t + .1 * (i & 1)) * r, Math.cos(t + .1 * (i & 1)) * r]; });
const LEAF = () => ext('chuLeaf', [[0, -.06], [.045, .02], [.035, .09], [0, .15], [-.035, .09], [-.045, .02]], .025, .010);
const taper = (k, g, id, P, r, c, o = {}, m = 12) => k.A(g, C('chuTp' + id, () => {
  const n = P.length - 1;
  let X = V(.31, .2, .93);
  return ringSkin(P.map((p, i) => {
    const t = P[Math.min(n, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize(), R = r(i / n);
    X = X.clone().addScaledVector(t, -X.dot(t)).normalize();
    const Y = t.clone().cross(X);
    return lin(0, 2 * PI, m).slice(1).map(a => p.clone().addScaledVector(X, Math.cos(a) * R).addScaledVector(Y, Math.sin(a) * R).toArray());
  }));
}), c, [0, 0, 0], o);
const hornLamp = (k, g, p, s, { horn = 0x6b737d, glass = 0x7ff0ff, white = 0xefece0, orbs = 0 } = {}) => {
  const q = k.grp(g, p, [0, 0, 0], s);
  lamp(k, q, .27, white, glass).position.set(0, .02, .04);
  for (const e of S2) {
    const ts = lin(0, 1, 18), at = t => { const a = mix(2.3, -3.0, t), r = mix(.27, .10, t); return V(e * (.33 + Math.cos(a) * r), .08 + Math.sin(a) * r, .02 + .14 * t); };
    taper(k, q, 'horn' + e, ts.map(at), t => (.105 * (1 - t) ** .7 + .018) * (1 + .10 * Math.cos(t * 18 * PI)), horn, { px: k.px * .7 });
    if (orbs) { k.F(q, cyl(.09, .10, .10, 18), 0x59606c, [e * .20, -.26, .16], { r: [PI / 2, 0, 0] }); k.N(q, ball(.075, 14), glass, [e * .20, -.26, .21], { e: 1 }); }
  }
  return q;
};
const spread = (k, h, s, c) => {
  h.clear();
  const { A, F } = k, bone = (a, b, r) => {
    const m = F(h, C(`chuBone${r}${a.distanceTo(b).toFixed(3)}`, () => new T.CapsuleGeometry(r, a.distanceTo(b), 3, 8)), c, a.clone().lerp(b, .5).toArray(), { px: k.fine * 1.1 });
    m.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
  };
  A(h, box(.09, .20, .25, .03), c, [0, .02, 0]);
  [.10, .035, -.035, -.10].forEach((z, i) => {
    const l = [.9, 1.05, 1, .8][i], a = V(s * .01, -.08, z), m = V(s * .045, -.08 - .10 * l, z * 1.5), e = V(-s * .03, -.08 - .20 * l, z * 1.9);
    bone(a, m, .030);
    bone(m, e, .024);
  });
  bone(V(0, .03, .12), V(-s * .03, -.05, .21), .032);
  bone(V(-s * .03, -.05, .21), V(-s * .07, -.14, .23), .026);
};

const SEER = { f: 0x1f63a3, hi: 0x49a8dc, navy: 0x1c3476, gold: 0xd0a03c, cream: 0xdedbb8, shade: 0xb99a5c, grey: 0x5b616b, silver: 0xb4bec8, pink: 0xc8487c, wood: 0x4a3626, leather: 0x4b332a, white: 0xf0f2f4, glow: 0x7ff0ff };

const seer = px => {
  const { f, hi, navy, gold, cream, shade, grey, silver, pink, wood, leather, white, glow } = SEER;
  const b = hero(SEER, { px, belt: leather, collar: 0, face: 1.10, swing: [.05, .14], reach: .58, tall: 6.7, padR: [navy, hi, { rim: hi }], padL: [navy, hi, { rim: hi }] });
  const { k, torso: g, apron, cape, head, pack, B, A, F, N, grp } = b;
  {
    const c = [0, 3.56, -.10], r = [.56, .62, .55], o = [.425, 3.60, .475], n = 60;
    A(g, bowl('chuSeHood', c, r, o, 48, 32), f);
    N(g, ball(1, 24), 0x0d0f18, [0, 3.58, -.20], { s: [.51, .54, .28] });
    const at = a => { const x = o[0] * Math.cos(a), y = o[1] + o[2] * Math.sin(a); return V(x, y, c[2] + r[2] * Math.sqrt(Math.max(.02, 1 - (x / r[0]) ** 2 - ((y - c[1]) / r[1]) ** 2))); };
    const ts = lin(0, 2 * PI, n), Q = ts.map(at), Z = Q.map(p => V((p.x - c[0]) / r[0] ** 2, (p.y - c[1]) / r[1] ** 2, (p.z - c[2]) / r[2] ** 2).normalize());
    const W = Q.map((p, j) => at(ts[j] + .02).sub(at(ts[j] - .02)).cross(Z[j]).normalize());
    F(g, strap('chuSeHoodRim', Q, W, Z, .036, .06), hi, [0, 0, 0], { px });
    hornLamp(k, g, [0, 4.20, .20], .56, { orbs: 1 });
  }
  b.face({ skin: 0xd99d8c, shade: 0x8a4038, brow: 0x7a4a40, iris: 0x9ff6ff, shout: 1, lean: 1 });
  for (const s of S2) N(head, ball(.026, 12), glow, [s * .072, .030, .205], { e: 1, s: [1.25, .62, .5] });
  A(head, ball(1, 26), 0x4c5a69, [0, .175, -.035], { s: [.186, .185, .205], px: k.fine });
  {
    const ts = lin(.72, 2.7, 16), P = ts.map(t => V(0, .10 + .275 * Math.sin(t), -.035 + .225 * Math.cos(t)));
    F(head, strap('chuSeCap', P, ts.map(() => V(1, 0, 0)), ts.map(t => V(0, Math.sin(t), Math.cos(t))), t => .062 - .012 * t, .03), hi);
    F(head, box(.10, .07, .05, .015), f, [0, .235, .165], { r: [-.5, 0, 0] });
    N(head, ball(.020, 10), glow, [0, .235, .197], { e: 1 });
  }
  for (const s of S2) hose(k, head, V(s * .085, .26, .13), V(s * .19, .40, .04), V(s * .20, .07, -.05), .026, [0xd23226, 0x8e1c18], 9);
  hose(k, head, V(.14, .20, .13), V(.29, .22, .06), V(.205, -.06, .0), .026, [0xf0b81e, 0x20222a], 9);
  sunrise(k, g, 'chuSe', B, 2.86, gold, 6, .44, .24);
  mark(k, g, 'chu', .36, white, [0, 2.82, .585]);
  {
    const K = tube([[3.14, .50, .36, 0, -.05], [3.02, .64, .50, 0, -.02], [2.88, .70, .575, 0, .02], [2.68, .69, .60, 0, .05], [2.40, .57, .50, 0, .05], [2.0, .50, .43, 0, .03]], .84);
    for (const s of S2) {
      const S = (u, v) => K(s * mix(mix(.62, .10, v ** 1.2), 2.5, u), mix(3.13, 2.0, v));
      A(g, skin('chuSeCoat' + s, S, 20, 10, .045), cream);
      F(g, edging('chuSeCoatEdge' + s, S, t => [.02, mix(.01, .97, t)], .045, .06, 26), 0xf2efd2, [0, 0, 0], { px: k.fine * .8 });
      F(g, edging('chuSeCoatFold' + s, S, t => [.13, mix(.10, .97, t)], .020, .05, 22), shade, [0, 0, 0], { px: 0 });
      hose(k, g, V(s * .46, 3.14, .36), V(s * .60, 2.62, .98), V(s * .80, 2.56, .18), .062, [0xeba522, 0xb06f16], 14);
      hose(k, g, V(s * .38, 3.10, .42), V(s * .46, 2.54, 1.0), V(s * .74, 2.48, .20), .040, [0xaab3bd, 0x646c77], 14);
    }
  }
  A(g, C('chuSeBelt', () => loft([[1.96, .52, .46], [1.98, .55, .49], [2.09, .55, .49], [2.11, .52, .46]].map(r => [...r, .02, 0, 2.6]), 40)), leather);
  {
    const q = grp(g, [0, 2.04, .52]);
    A(q, cyl(.18, .19, .08, 28), gold, [0, 0, 0], { r: [PI / 2, 0, 0] });
    for (const s of S2) taper(k, q, 'buckle' + s, lin(0, 1, 12).map(t => { const a = mix(1.9, -1.7, t); return V(s * (.06 + Math.cos(a) * .19), Math.sin(a) * .17, .05); }), t => .045 * (1 - t) + .010, gold, { px: k.fine });
    lamp(k, q, .085, white, 0xffb03a).position.set(0, 0, .05);
  }
  wrap(k, cape, 'chuSe', { a0: .70, a1: 2 * PI - .70, y0: 2.16, y1: .34, r0: [.53, .45], r1: [2.02, 1.35], z0: -.02, folds: 9, amp: .13, bow: 1.25, lift: .30 }, cream, shade);
  cape.children[0].clear();
  const front = (u, v) => V((u - .5) * .62 * (1 + .45 * v) + .10 * v * v, 2.02 - 1.55 * v, .43 + .10 * v + .05 * (.3 + v) * Math.sin(u * 15));
  A(apron, skin('chuSeFront', front, 26, 10, .03, V(0, 1, -3)), cream);
  for (const [u, w] of [[.13, .024], [.55, .034], [.86, .020]]) F(apron, edging('chuSeFrontFold' + u, front, t => [u, mix(.08, .96, t)], w, .045, 14, V(0, 1, -3)), shade, [0, 0, 0], { px: 0 });
  {
    const q = grp(apron, [.03, 1.72, .60], [0, 0, -.05]);
    A(q, cyl(.095, .095, .54, 18), silver, [0, .02, 0], { r: [0, 0, PI / 2] });
    for (const x of [-.27, -.08, .10, .27]) F(q, cyl(.110, .110, .05, 18), Math.abs(x) > .2 ? 0x7d8792 : silver, [x, .02, 0], { r: [0, 0, PI / 2] });
    for (const s of S2) F(q, box(.05, .22, .05, .01), 0x7d8792, [s * .17, .15, -.03]);
    [[-.17, -.12, .62], [.02, .06, .70], [.21, .22, .60]].forEach(([x, dx, l], i) => {
      parchment(k, q, 'chuSeSeal' + i, bend(V(x, -.13, .08), V(x - .03, -.15 - l * .5, .15), V(x + dx * .6, -.13 - l, .13), 4), .062);
      F(q, cyl(.066, .070, .05, 14), pink, [x, -.13, .13], { r: [PI / 2, 0, 0] });
    });
  }
  {
    const q = grp(g, [.47, 1.86, .42], [-.06, .55, .10]);
    F(q, box(.22, .46, .14, .02), pink, [.13, -.06, .02], { px: k.px * .8 });
    F(q, box(.13, .48, .16, .015), 0xe0cf94, [.12, -.04, .02]);
    F(q, tor(.095, .024), silver, [-.10, -.05, .10]);
    for (const [x, y, r] of [[-.06, -.32, .10], [-.16, -.28, -.18]]) { const e = grp(q, [x, y, .12], [0, 0, r]); F(e, box(.032, .26, .03, .008), gold); F(e, tor(.040, .014), gold, [0, .15, 0]); F(e, box(.09, .035, .03, .006), gold, [.03, -.10, 0]); }
  }
  A(g, cyl(.085, .085, .46, 16), leather, [-.56, 1.78, .34], { r: [.25, 0, -.75] });
  for (const e of S2) F(g, cyl(.10, .10, .06, 16), 0x6b4a3a, [-.56 + e * .15, 1.78 + e * .16, .34 - e * .04], { r: [.25, 0, -.75] });
  F(pack, cyl(.27, .29, .07, 30), f, [0, .0, -.21], { r: [PI / 2, 0, 0], px });
  F(pack, tor(.25, .025), silver, [0, .0, -.25]);
  for (let i = -2; i <= 2; i++) N(pack, box(.035, .13, .04, .008), INK, [i * .085, .33, -.20]);
  {
    const q = grp(g, [.40, 5.78, -.60], [.05, -.04, -.04]);
    banner(k, q, 'chuSe', { w: 1.42, h: 1.72, c: navy, trim: gold, bar: gold, tails: 0 });
    for (const s of S2) for (let i = 0; i < 5; i++) F(q, cyl(.088, .088, .085, 14), i & 1 ? hi : f, [s * (.24 + i * .095), 0, 0], { r: [0, 0, PI / 2 - .25], px: k.fine * .8 });
    F(q, cyl(.080, .080, .26, 14), gold, [0, 0, .01], { r: [0, 0, PI / 2] });
    F(q, cyl(.055, .070, .22, 12), gold, [0, .12, 0]);
    mark(k, q, 'chu', .56, white, [0, .46, 0], .06);
    F(q, ext('chuSeFire', burst(15, .68, .47), .03, .01), 0xf6c23a, [0, -.74, .055], { s: [.92, 1, 1] });
    N(q, ext('chuSeFire2', burst(15, .56, .40), .05, .004), 0xe4602a, [0, -.74, .055], { s: [.92, 1, 1] });
    hornLamp(k, q, [0, -.50, .10], .62, { glass: 0xffa52e });
    book(k, q, 'chuSe', [0, -1.02, .13], { open: 1, s: .92, c: 0x33465c });
    for (const s of S2) F(q, tor(.075, .024, 4.2), white, [s * .56, -1.42, .08], { r: [0, 0, s > 0 ? 2.2 : -.8] });
    F(q, cyl(.045, .045, 2.6, 12), 0x23262f, [-.02, -1.28, -.06], { px });
    F(g, cyl(.08, .10, .30, 14), grey, [.29, 3.46, -.70]);
  }
  onPad(k, b.pads[0], 'chu', white, .60, .85, -.02);
  F(b.pads[0], ball(.09, 12), gold, padAt(.35, .22, .03).toArray(), { s: [.7, 1, 1] });
  F(onPad(k, b.pads[1], 'chu', gold, .52, .80, .02).parent, tor(.32, .026), white, [0, 0, 0]);
  mark(k, b.knee[0], 'chu', .34, white, [0, .02, .21]);
  kneeRim(k, b, 0, 'chuSe', hi);
  kneeRim(k, b, 1, 'chuSe', hi);
  const glove = (i, s, sh, el, wr, back) => {
    const q = b.arm[i], d = wr.clone().sub(el).normalize(), at = t => el.clone().addScaledVector(d, t), l = el.distanceTo(wr), h = arm(k, q, 'chuSe' + i, s, sh, el, wr, back, { ...PD, R: .20, fs: 1.62, f: grey, hi: silver, cuff: grey });
    A(q, ball(.225, 22), f, el.toArray());
    k.limb(q, 'chuSeVam' + i, at(-.02), at(l * .45), [[0, .20, .20], [.2, .245, .245], [.8, .25, .25], [1, .22, .22]].map(r => [...r, 0, 0, 2.8]), f);
    k.limb(q, 'chuSeCuff' + i, at(l * .42), at(l * .66), [[0, .265, .265], [.25, .285, .285], [1, .215, .215]].map(r => [...r, 0, 0, 2.4]), grey);
    for (const [j, c] of [[[grey, 0x8b929c], 0], [[0x8e2630, 0x5e1518], .13]]) hose(k, q, el.clone().add(V(-s * .02, -.17, -c * .4)), V(s * 1.10, 1.96 - c, -.52), V(s * .42, 2.62 - c, -.70), .045, j, 14);
    return [h, d];
  };
  {
    const D = V(.25, .965, -.04).normalize(), el = V(-1.30, 2.70, .20), wr = V(-1.58, 2.94, .62), d = wr.clone().sub(el).normalize(), [h] = glove(0, -1, V(-.78, 2.96, 0), el, wr, d.clone().cross(D));
    const w = frame(b.arm[0], h.position.clone().addScaledVector(d, .05), D, V(0, 0, 1)), y0 = -2.25, y1 = 1.42;
    A(w, cyl(.065, .065, y1 - y0, 14), wood, [0, (y0 + y1) / 2, 0]);
    F(w, C('chuSeWind', () => new T.TubeGeometry(new T.CatmullRomCurve3(lin(0, 1, 132).map(t => V(Math.cos(t * 26 * PI) * .070, mix(y0 + .30, y1 - .12, t), Math.sin(t * 26 * PI) * .070))), 160, .024, 4)), 0xb08434, [0, 0, 0], { px: k.fine * .7 });
    A(w, cyl(.095, .080, .32, 14), grey, [0, y0 + .10, 0]);
    for (const y of [y0 + .02, y0 + .18]) F(w, cyl(.105, .105, .05, 14), silver, [0, y, 0]);
    A(w, box(.24, .40, .22, .04), grey, [0, y1 + .10, 0]);
    for (const s of S2) A(w, box(.17, .28, .20, .035), 0x777e89, [s * .19, y1 + .16 - s * .04, 0]);
    hose(k, w, V(-.20, y1 + .26, 0), V(-.56, y1 + .56, 0), V(-.24, y1 + .84, 0), .040, [0x8b929c, grey], 12);
    const c = y1 + .66;
    A(w, tor(.245, .055), 0x1d6a37, [0, c, 0]);
    for (let i = 0; i < 20; i++) { const a = -PI / 2 + (i & 1 ? 1 : -1) * (.18 + (i >> 1) * .30), e = i & 1 ? 1 : -1; F(w, LEAF(), i % 4 < 2 ? 0x46b565 : 0x2a8a47, [Math.cos(a) * .27, c + Math.sin(a) * .27, .05], { r: [.25, 0, a + (e > 0 ? .45 : -.45 + PI)], s: 1.35, px: k.fine * .9 }); }
    F(w, box(.08, .12, .16, .02), gold, [0, c - .27, .02]);
    mark(k, w, 'chu', .40, white, [0, c - .03, .05]);
    hornLamp(k, w, [0, c + .50, .02], .95, { horn: 0x59616c });
    for (const [i, e] of [[0, V(.04, y1 - .86, .16)], [1, V(.28, y1 - .78, .14)]]) parchment(k, w, 'chuSeTag' + i, bend(V(.04 + i * .05, y1 - .14, .11), V(.10 + i * .16, y1 - .44, .20), e, 5), .062);
    F(w, tor(.060, .030), pink, [.04, y1 - .16, .14]);
    F(w, cyl(.095, .095, .10, 14), pink, [0, y1 - .16, 0]);
  }
  {
    const [h] = glove(1, 1, V(.78, 2.96, 0), V(1.28, 2.62, .14), V(1.70, 2.50, .42), V(0, 1, .25));
    spread(k, h, 1, grey);
  }
  return b.root;
};

const CHAMP = { f: 0x2b52a8, hi: 0x18347c, gold: 0xc99a3e, bronze: 0x8c7440, green: 0x2f8a3c, white: 0xe9ecef, silver: 0xb4bec8, black: 0x23262d, steel: 0x59606c, red: 0x8e2430, leather: 0x4a2f26, paper: 0xd9c79f, eye: 0xff3340 };

const champion = px => {
  const { f, hi, gold, bronze, green, white, silver, black, steel, red, leather, paper, eye } = CHAMP;
  const b = gravis(CHAMP, { px, hood: 0, face: 1.16, swing: [.05, .05], reach: .62, padR: [green, gold, { fan: [gold, green] }], padL: [f, green, { rim: bronze }] });
  const { k, torso: g, head, pack, B, A, F, N, grp } = b;
  head.position.set(0, 3.68, .14);
  gorget(k, g, 'chuCh', f, gold, { p: [0, 3.05, -.01], s: 1.16, lean: .30 });
  F(g, cyl(.30, .34, .40, 22), DARK, [0, 3.20, .02]);
  b.helmet({ f, stripe: f, metal: steel, eye });
  for (const s of S2) { F(head, cyl(.070, .080, .10, 20), steel, [s * .150, -.235, .315], { r: [PI / 2 - .1, 0, -s * .45] }); N(head, cyl(.048, .048, .02, 16), silver, [s * .173, -.240, .364], { r: [PI / 2 - .1, 0, -s * .45] }); }
  for (const s of S2) for (let i = 0; i < 5; i++) for (const e of [0, 1]) {
    const a = s * mix(.62, 1.72, i / 4), q = grp(head, [Math.sin(a) * .232, .185 - .012 * i + e * .055, -.035 + Math.cos(a) * .262], [0, a, 0]);
    F(q, LEAF(), gold, [0, 0, 0], { r: [-.35, 0, -s * (e ? .75 : 1.45)], s: .78, px: k.fine * .7 });
  }
  F(badge(k, head, 0, [0, .200, .262], .15, { shape: 'star', c: gold, r: [-.35, 0, 0] }), ball(.20, 10), 0xe9c777, [0, 0, .05], { px: 0 });
  {
    const at = t => V(0, .02 + .385 * Math.sin(t), -.045 + .30 * Math.cos(t)), ts = lin(1.02, 2.35, 16);
    A(head, strap('chuChComb', ts.map(at), ts.map(() => V(1, 0, 0)), ts.map(t => V(0, Math.sin(t), Math.cos(t))), .070, .055), gold);
    const n = 22, cols = i => i < 12 ? [0xb9dfe4, 0x93c4cc][i & 1] : i < 15 ? 0x9b2530 : i < 17 ? 0xb9dfe4 : [0x9b2530, 0x6e1822][i & 1];
    for (let i = 0; i <= n; i++) for (const e of [-1.5, -.5, .5, 1.5]) {
      const t = mix(1.08, 2.30, i / n), q = grp(head, at(t).add(V(e * .026, 0, 0)).toArray(), [mix(.62, -1.0, i / n), 0, -e * .11]);
      F(q, ext('chuChBrush' + i % 3, [[-.016, .03], [.016, .03], [.026, .37 + .02 * (i % 3)], [0, .42 - .02 * (i % 3)], [-.026, .37]], .020, .005), cols(i + (e > 0)), [0, 0, 0], { px: k.fine * .5 });
    }
  }
  sunrise(k, g, 'chuCh', B, 2.80, gold, 8, 1.05, .16);
  F(g, edging('chuChArch', (t, v) => B(mix(-1.15, 1.15, t), 2.44 + .14 * Math.cos(mix(-1.15, 1.15, t) * 1.5) + v), t => [t, 0], .035, .045, 40), bronze);
  mark(k, g, 'chu', .30, white, [0, 2.70, .70]);
  for (const s of S2) for (let i = 0; i < 3; i++) F(g, ext('chuChWing' + i, [[0, -.02], [.30 - i * .06, .02], [.24 - i * .06, .045], [0, .03]], .03, .008), 0xe3bd6a, [s * .03, 3.02 - i * .045, .665], { r: [0, s < 0 ? PI : 0, .16 - i * .12], px: k.fine * .7 });
  {
    const p = B(.42, 2.68), q = grp(g, [p.x * 1.10, p.y, p.z * 1.13], [0, .42, 0]);
    F(q, box(.25, .07, .09, .015), gold, [0, .13, 0], { px: k.px * .8 });
    F(q, box(.20, .24, .07, .02), gold, [0, 0, 0], { px: k.px * .8 });
    F(q, box(.25, .07, .09, .015), gold, [0, -.13, 0], { px: k.px * .8 });
    lamp(k, q, .085, white, 0xffb03a).position.set(0, .01, .045);
    rope(k, q, lin(0, 1, 5).map(t => V(0, .18 + .20 * t, -.01)), .030, green, 0x1c5a2a);
  }
  for (let i = 0; i < 4; i++) {
    const P = lin(0, 1, 28).map(t => {
      const a = mix(.30, -1.30, t), y = mix(3.05, 2.60, t) - (.10 + .02 * i) * Math.sin(t * PI) - i * (.045 + .050 * t);
      return B(a, y).add(V(Math.sin(a) * .07, 0, .07));
    });
    taper(k, g, 'cord' + i, P.map(p => p.clone().add(V(0, 0, -.02))), () => .034, 0x163f22, { px: k.fine }, 8);
    rope(k, g, P, .034, 0x46a552, 0x2a7a3c);
  }
  A(g, C('chuChBelt', () => loft([[1.86, .54, .43], [1.88, .57, .46], [2.02, .57, .46], [2.04, .54, .43]].map(r => [...r, .01, 0, 2.7]), 40)), leather);
  F(g, box(.34, .22, .10, .03), gold, [0, 1.95, .47], { px });
  mark(k, g, 'chu', .20, white, [0, 1.95, .53]);
  for (const s of S2) A(grp(g, [s * .62, 1.76, .16], [-.05, s * 1.0, s * .22]), ext('chuChHip', [[-.22, .22], [.22, .22], [.27, -.24], [.12, -.36], [-.12, -.36], [-.27, -.24]], .06, .02), f);
  {
    const q = grp(g, [.94, 1.62, -.06], [.10, .25, .16]);
    A(q, box(.24, .86, .32, .04), black);
    for (let i = 0; i < 5; i++) F(q, box(.27, .05, .34, .01), steel, [0, .28 - i * .13, 0], { px: 0 });
    F(q, box(.10, .92, .10, .02), red, [-.10, .02, .17]);
  }
  {
    const L = b.pads[1];
    L.scale.multiplyScalar(1.16);
    const as = lin(-1.5, 1.5, 34);
    F(L, strap('chuChBand', as.map(a => padAt(a, -.215 - .09 * Math.cos(a) ** 2)), as.map(() => V(0, 1, 0)), as.map(a => V(Math.cos(a), 0, Math.sin(a))), .100, .062), green, [0, 0, 0], { px: k.px * .8 });
    const ts = lin(-2.1, 2.1, 44), y = a => Math.abs(a) < PI / 2 ? .45 * Math.cos(a) : -(Math.abs(a) - PI / 2) * .45, at = a => padAt(Math.sign(-a) * PI / 2, y(a)), up = a => { const q = Math.min(PI / 2, Math.abs(a)); return V(0, Math.cos(q), -Math.sign(a) * Math.sin(q)); };
    F(L, strap('chuChRidge', ts.map(a => at(a).add(V(-.02, 0, 0))), ts.map(() => V(1, 0, 0)), ts.map(up), .085, .10), bronze, [0, 0, 0], { px });
    for (const a of lin(-1.9, 1.9, 9)) F(L, ball(.028, 8), gold, at(a).addScaledVector(up(a), .105).toArray(), { px: 0 });
    const m = onPad(k, L, 'chu', white, .50, .72, .08).parent;
    F(m, tor(.275, .028), gold);
    N(m, cyl(.265, .265, .012, 30), hi, [0, 0, -.004], { r: [PI / 2, 0, 0] });
    F(L, strap('chuChScroll', lin(-.35, 1.35, 22).map(a => padAt(a, -.20 - .07 * Math.cos(a) ** 2, .075)), lin(-.35, 1.35, 22).map(() => V(0, 1, 0)), lin(-.35, 1.35, 22).map(a => V(Math.cos(a), 0, Math.sin(a))), .062, .025), paper, [0, 0, 0], { px: k.fine * .9 });
    for (let i = 0; i < 8; i++) { const a = -.15 + i * .18; N(L, box(.05, .05, .012, .004), 0x6a5236, padAt(a, -.20 - .07 * Math.cos(a) ** 2, .10).toArray(), { r: [0, PI / 2 - a, 0] }); }
    const R = b.pads[0];
    F(R, strap('chuChBandR', as.map(a => padAt(a, -.225 - .09 * Math.cos(a) ** 2)), as.map(() => V(0, 1, 0)), as.map(a => V(Math.cos(a), 0, Math.sin(a))), .070, .055), gold, [0, 0, 0], { px: k.fine });
    parchment(k, g, 'chuChSeal', bend(V(1.10, 2.98, .72), V(1.13, 2.66, .80), V(1.08, 2.34, .74), 8), .070);
    F(g, cyl(.105, .11, .06, 18), red, [1.10, 2.99, .76], { r: [PI / 2, 0, 0] });
    for (const [i, e] of [[0, V(-2.02, 2.32, -.24)], [1, V(-1.86, 2.10, -.10)]]) ribbon(k, g, 'chuChTie' + i, bend(V(-1.30, 3.06, -.34), V(-1.72, 3.02 - i * .1, -.34), e, 10), .055, i ? 0x6e1822 : red);
  }
  {
    const q = grp(g, [0, 4.46, -.72], [.06, 0, 0]);
    A(q, cyl(.36, .38, .10, 34), hi, [0, 0, 0], { r: [PI / 2, 0, 0] });
    F(q, tor(.345, .05), gold, [0, 0, .04], { px });
    F(q, tor(.235, .024), bronze, [0, 0, .06]);
    lamp(k, q, .17, 0xe9c777, 0xffa52e).position.set(0, -.01, .07);
    for (const s of S2) for (let i = 0; i < 4; i++) A(q, ext(`chuChFeather${s}${i}`, [[.0, -.05], [.40 - i * .03, .02], [.47 - i * .03, .08], [.38 - i * .03, .11], [0, .07]].map(([x, y]) => [s * x, y]).sort(() => 0), .05, .012), i & 1 ? bronze : gold, [s * .28, .20 - i * .115, -.02 - i * .012], { r: [0, 0, s * (.62 - i * .20)], px: k.px * .7 });
    F(g, cyl(.07, .09, .46, 12), steel, [0, 3.90, -.76], { px });
  }
  for (const s of S2) { const d = V(s * .55, .35, .75).normalize(), q = frame(pack, V(s * .78, .42, .04).addScaledVector(d, .24), d, V(0, 1, 0)); F(q, cyl(.20, .24, .14, 22), steel); N(q, cyl(.14, .14, .02, 18), INK, [0, .08, 0]); }
  const o = { r: .18, R: .275, fs: 1.8, f, hi, cuff: gold, ho: .14 }, hold = V(-.36, 1.90, 1.04), D = V(.883, -.30, .36).normalize();
  [[V(-.92, 2.92, 0), V(-1.34, 2.44, .10), V(-1.16, 2.24, .56), V(-.8, .5, .3)], [V(.92, 2.92, 0), V(1.26, 2.44, .52), V(.70, 2.22, 1.06), V(.25, .8, .5)]].forEach(([sh, el, wr, back], i) => {
    const s = S2[i], q = b.arm[i], d = wr.clone().sub(el).normalize(), Y = d.clone().negate(), X = back.clone().addScaledVector(Y, -Y.dot(back)).normalize();
    arm(k, q, 'chuCh' + i, s, sh, el, wr, back, o);
    const e = frame(q, el.clone().lerp(wr, .52).addScaledVector(X, .27), d, X);
    F(e, ext('chuChBracer', [[-.17, -.22], [.17, -.22], [.20, .10], [0, .22], [-.20, .10]], .05, .014), gold, [0, 0, 0], { px: k.px * .8 });
    F(e, ext('chuChBracerIn', [[-.13, -.18], [.13, -.18], [.155, .08], [0, .175], [-.155, .08]], .075, .006), f, [0, 0, 0], { px: 0 });
    for (const w of S2) for (let j = 0; j < 3; j++) F(e, box(.030, .19 - j * .035, .03, .008), gold, [w * (.045 + j * .034), .01 - j * .02, .045], { r: [0, 0, -w * (.40 + j * .18)], px: k.fine * .5 });
  });
  const both = b.both();
  {
    const u = frame(both, hold, D, V(0, 1, 0)), frameOf = (y, w, h, z, c = gold) => { for (const e of S2) { F(u, box(.40, w, .045, .012), c, [.02, y, z + e * h / 2], { px: k.fine * .8 }); F(u, box(.40, .045, h, .012), c, [.02, y + e * w / 2, z], { px: k.fine * .8 }); } };
    A(u, box(.34, 1.10, .46, .05), black, [0, -.18, .02]);
    A(u, box(.40, .66, .30, .04), f, [.02, -.12, .10]);
    frameOf(-.12, .66, .30, .10);
    F(u, box(.42, .44, .13, .012), paper, [.02, -.12, .12], { px: k.fine * .8 });
    for (const z of [.09, .15]) N(u, box(.43, .30, .014, .003), 0x6a5236, [.02, -.12, z]);
    A(u, box(.36, 1.05, .40, .05), f, [.0, .98, .06]);
    frameOf(.98, 1.03, .40, .06);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) if (i + j & 1) N(u, box(.03, .085, .085, .006), white, [.182, 1.08 + (i - 2.5) * .088, .05 + (j - 1) * .088]);
    mark(k, grp(u, [.19, .68, .06], [PI / 2, PI / 2, 0]), 'chu', .22, gold);
    A(u, box(.26, .50, .16, .03), steel, [0, .95, -.22]);
    A(u, cyl(.15, .15, .46, 22), steel, [0, 1.68, .08]);
    for (const y of [1.60, 1.72, 1.84]) F(u, cyl(.175, .175, .05, 22), black, [0, y, .08]);
    A(u, cyl(.20, .18, .18, 24), gold, [0, 1.98, .08]);
    N(u, cyl(.12, .12, .02, 20), INK, [0, 2.075, .08]);
    A(u, cyl(.075, .075, .60, 14), 0x9aa0a8, [0, 1.70, -.16]);
    F(u, cyl(.095, .095, .10, 14), gold, [0, 1.98, -.16]);
    A(u, cyl(.33, .33, .36, 26), 0x343a40, [.02, .12, -.40], { r: [0, 0, PI / 2] });
    for (let i = 0; i < 9; i++) { const a = i / 9 * 2 * PI; F(u, box(.40, .07, .10, .015), steel, [.02, .12 + Math.cos(a) * .32, -.40 + Math.sin(a) * .32], { r: [a, 0, 0], px: k.fine * .6 }); }
    F(u, tor(.17, .030), gold, [.21, .12, -.40], { r: [0, PI / 2, 0] });
    mark(k, grp(u, [.21, .12, -.40], [PI / 2, PI / 2, 0]), 'chu', .26, gold);
    F(u, cyl(.050, .050, .56, 14), silver, [0, .76, .43], { px });
    for (const y of [.50, 1.02]) F(u, box(.10, .08, .22, .02), steel, [0, y, .34]);
    A(u, box(.14, .16, .34, .03), black, [0, -.80, -.06]);
    F(u, box(.10, .10, .50, .02), steel, [0, -.98, -.02]);
    F(u, box(.12, .34, .09, .02), black, [0, -.86, .20]);
    F(u, tor(.17, .045), gold, [.10, 1.30, -.34], { r: [0, PI / 2, 0], px });
    hose(k, u, V(0, -.30, -.30), V(-.10, -.95, -1.05), V(-.30, -1.05, .10), .060, [black, 0x3a3f49], 18);
  }
  for (const i of [0, 1]) kneeRim(k, b, i, 'chuCh', gold);
  mark(k, b.knee[0], 'chu', .32, white, [0, .02, .235]);
  return b.root;
};

export const HEROES = { captain, fists, seer, champion };
