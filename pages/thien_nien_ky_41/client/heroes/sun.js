import { T, C, box, cyl, ball, tor, ext, loft, INK } from '../kit4.js';
import { V, lin, mix, padAt, strap } from '../marine.js';
import { lamp } from '../classes.js';
import { hero, heavy, gravis } from '../body.js';
import { PI, S2, arm, bend, edging, frame, hose, holed, parchment, ribbon, skin, sunrise } from '../suits.js';
import { PD, grip, square } from '../crew.js';
import { badge, fur, gorget, hair, kneeRim, mark, rifle, wrap, cut } from '../gear.js';

const Y = { f: 0xf0be24, hi: 0xc99216, gold: 0xb9814e, white: 0xece8de, silver: 0xa3abb4, ink: 0x2b2f3a, eye: 0x39d3e6 };
const BONE = 0xe6dcc4, WAX = 0x7a2348, RED = 0x9a2a26;

const mirror = q => q.map(([x, y]) => [-x, y]).reverse();
const both = half => [...half, ...mirror(half).filter(([x]) => x < -.001)];
const disc = (r, n = 36) => lin(0, 2 * PI, n).slice(0, -1).map(a => [Math.cos(a) * r, Math.sin(a) * r]);

const feather = (L, w, bow) => {
  const c = t => [L * t, bow * L * t * t], h = t => w * (.34 + .66 * Math.min(1, t * 1.5)) * (t > .82 ? Math.sqrt(Math.max(0, 1 - ((t - .82) / .18) ** 2)) : 1), ts = lin(0, 1, 11);
  return [...ts.map(t => [c(t)[0], c(t)[1] - h(t)]), ...ts.slice(0, -1).reverse().map(t => [c(t)[0], c(t)[1] + h(t)])];
};
const plume = (k, g, id, s, { p = [0, 0, 0], n = 7, a0 = 1.2, a1 = -.2, l0 = 1, l1 = .5, w = .09, bow = .12, d = .035, step = .012, px = k.fine * .8 }, c, c2 = c) => {
  const q = k.grp(g, p);
  q.scale.x = s;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    k.F(q, ext(id + i, feather(mix(l0, l1, t ** 1.1), w, bow), d, .008), i & 1 ? c2 : c, [0, 0, (n - i) * step], { r: [0, 0, mix(a0, a1, t)], px });
  }
  return q;
};
const wreath = (k, g, id, { r = .3, ry = r, a0, a1, n = 8, s = 1 }, c, c2 = c) => {
  const o = [[0, 0], [.035, .03], [.045, .07], [.03, .12], [0, .15], [-.03, .12], [-.045, .07], [-.035, .03]].map(([x, y]) => [x * s, y * s]), e = Math.sign(a1 - a0);
  for (let i = 0; i < n; i++) {
    const a = mix(a0, a1, i / (n - 1)), t = Math.atan2(ry * Math.cos(a) * e, -r * Math.sin(a) * e) - PI / 2;
    for (const u of S2) k.F(g, ext('sunLf' + id, o, .03, .006), i & 1 ? c2 : c, [Math.cos(a) * r, Math.sin(a) * ry, .012 * u], { r: [0, 0, t + u * .55], px: k.fine * .55 });
  }
};
const scroll = (k, g, id, p, { w = 1, h = .2, bow = .08, r = [0, 0, 0], tail = .26, c = BONE } = {}) => {
  const q = k.grp(g, p, r), y = x => bow * (1 - (2 * x / w) ** 2), xs = lin(-w / 2, w / 2, 12);
  k.F(q, ext('sunSc' + id, [...xs.map(x => [x, y(x) - h / 2]), ...[...xs].reverse().map(x => [x, y(x) + h / 2])], .04, .01), c);
  for (const s of S2) k.F(q, ext('sunSt' + id + s, (s < 0 ? mirror : e => e)([[w * .36, -h * .95], [w / 2 + tail, -h * 1.15], [w / 2 + tail * .6, -h * .62], [w / 2 + tail * 1.05, -h * .12], [w * .40, .05 * h]]), .03, .01), c, [0, 0, -.045], { px: k.fine * .8 });
  for (let i = 0; i < 9; i++) { const x = (i - 4) * w * .095; k.N(q, box(w * .055, h * (i % 3 ? .34 : .5), .01, .002), 0x4a3c30, [x, y(x), .032]); }
  return q;
};
const lens = (k, g, p, r, c = Y.eye, rot = [0, 0, 0], shell = 0x4a505e) => {
  const q = k.grp(g, p, rot);
  k.F(q, cyl(r * 1.3, r * 1.4, r * 1.1, 20), shell, [0, 0, 0], { r: [PI / 2, 0, 0] });
  k.N(q, cyl(r * 1.05, r * 1.05, .02, 20), INK, [0, 0, r * .56], { r: [PI / 2, 0, 0] });
  k.N(q, ball(r * .86, 16), c, [0, 0, r * .50], { s: [1, 1, .55], e: 1 });
  k.N(q, ball(r * .24, 8), 0xf2ffff, [-r * .3, r * .32, r * .95], { e: 1 });
  return q;
};
const studs = (k, g, L, c = Y.silver, r = .026) => L.forEach(p => k.N(g, ball(r, 8), c, p));
const drape = (k, pad, id, { a0 = 1.25, a1 = -1.75, low = -.30, folds = 4, amp = .035, up = .05 } = {}, c) =>
  k.A(pad, skin('sunDr' + id, (u, v) => {
    const e = Math.min(1, u * 1.6), top = mix(.12, .447, Math.sin(e * PI / 2)), y = mix(top, mix(-.12, low, u), v);
    return padAt(mix(a0, a1, u), y, up + amp * (1 + Math.sin(v * folds * 2 * PI + u * 2)) * (.4 + .6 * e));
  }, 26, 20, .04, V(-.3, -.5, 0)), c);
const links = (k, g, P, r, c) => P.forEach((p, i) => {
  const d = P[Math.min(i + 1, P.length - 1)].clone().sub(P[Math.max(0, i - 1)]).normalize(), m = k.F(g, C('sunLink', () => new T.TorusGeometry(1, .34, 6, 12)), c, p.toArray(), { s: [r, r * 1.4, r], px: k.fine * .8 });
  m.quaternion.setFromUnitVectors(V(0, 1, 0), d);
  m.rotateY(i & 1 ? PI / 2 : .2);
});
const cord = (k, g, P, r, c1, c2, n = 7) => P.slice(1).forEach((p, i) => {
  const d = p.clone().sub(P[i]), m = k.F(g, C('sunCord' + n, () => new T.CylinderGeometry(1, 1, 1, n)), i & 1 ? c1 : c2, p.clone().add(P[i]).multiplyScalar(.5).toArray(), { s: [r, d.length() * 1.15, r], px: k.fine * .8 });
  m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
});
const lacing = (k, w, id, y0, y1, r, c, turns = 5) => {
  const ts = lin(0, 1, turns * 9);
  for (const e of S2) k.N(w, strap('sunLc' + id + e, ts.map(t => V(Math.cos(e * t * turns * 2 * PI) * r, mix(y0, y1, t), Math.sin(e * t * turns * 2 * PI) * r)), ts.map(() => V(0, 1, 0)), ts.map(t => V(Math.cos(e * t * turns * 2 * PI), 0, Math.sin(e * t * turns * 2 * PI))), .012, .012), c);
};
const pattee = (k, g, p, s, c) => {
  const q = k.grp(g, p, [0, 0, 0], s);
  for (let i = 0; i < 4; i++) k.F(q, ext('sunPt', [[-.07, .10], [.07, .10], ...lin(PI / 2 - .56, PI / 2 + .56, 8).map(a => [Math.cos(a) * .5, Math.sin(a) * .5])], .05, .012), c, [0, 0, 0], { r: [0, 0, i * PI / 2] });
  k.F(q, cyl(.17, .17, .10, 24), c, [0, 0, 0], { r: [PI / 2, 0, 0] });
  return q;
};

const hawkHammer = (k, w) => {
  const { A, F, N } = k, BRZ = 0x8e6a4a, q = k.grp(w, [0, 1.50, 0], [0, 0, 0], .86);
  F(w, cyl(.075, .075, 1.75, 16), 0x6d2228, [0, -.24, 0], { px: k.px });
  lacing(k, w, 'hm', -1.05, .52, .073, 0x3e1218);
  A(w, cyl(.11, .11, .14, 16), 0x8d939c, [0, -1.12, 0]);
  A(w, ball(.13, 16), 0x7d838d, [0, -1.29, 0]);
  A(w, cyl(.105, .105, .13, 16), 0x9aa0a8, [0, .58, 0]);
  F(w, cyl(.085, .085, .50, 14), 0x30343f, [0, .86, 0], { px: k.px });
  A(w, box(.30, .34, .26, .04), 0x8d939c, [.03, 1.10, 0]);
  for (const y of [1.03, 1.14]) N(w, box(.15, .05, .27, .02), INK, [.07, y, 0]);
  A(q, box(.46, .52, .44, .06), 0x2b2f3a);
  for (let i = 0; i < 4; i++) F(q, box(.09, .20, .47, .03), 0x444b59, [-.155 + i * .105, .12, 0], { px: k.fine * .7 });
  mark(k, q, 'sun', .30, 0xb9c0c8, [0, -.12, .235]);
  F(q, box(.12, .46, .40, .03), 0x8d939c, [-.29, 0, 0]);
  A(q, box(.46, .62, .58, .05), 0x1c93a8, [-.58, 0, 0]);
  A(q, box(.12, .70, .66, .04), 0x35bfd2, [-.80, 0, 0]);
  N(q, box(.02, .52, .48, .02), 0x9df3f6, [-.865, 0, 0], { e: 1 });
  for (const z of S2) N(q, ext('sunBolt', [[-.05, .28], [.03, .28], [-.02, .08], [.08, .10], [-.03, -.28], [.0, -.02], [-.10, -.02]], .02, .003), 0xb8fbff, [-.56, 0, z * .30], { e: 1 });
  const h = k.grp(q, [.24, 0, 0]);
  F(h, box(.09, .60, .50, .04), 0x8d939c, [.03, 0, 0]);
  A(h, ext('sunHk', [[.05, -.30], [.34, -.29], [.46, -.16], [.56, -.08], [.70, .0], [.76, .20], [.56, .31], [.28, .33], [.05, .28]], .30, .07), BRZ);
  A(h, ext('sunHk2', [[.50, -.04], [.62, -.10], [.74, -.10], [.84, -.20], [.90, -.38], [.96, -.16], [.92, .06], [.82, .20], [.66, .27], [.52, .22]], .30, .055), 0xc7a47c, [.0, .0, 0], { px: k.px * .8 });
  for (const z of S2) {
    N(h, ball(.05, 12), INK, [.46, .12, z * .225]);
    F(h, box(.20, .045, .06, .015), 0xd8bb94, [.46, .19, z * .215], { r: [0, 0, -.25], px: k.fine * .7 });
    N(h, box(.30, .024, .05, .006), 0x4a2c1c, [.70, -.0, z * .19], { r: [0, 0, -.30] });
    N(h, ball(.022, 8), 0x4a2c1c, [.74, .12, z * .205]);
    for (const [x, y] of [[.12, .18], [.10, .02], [.10, -.14], [.25, .10], [.24, -.06], [.24, -.20], [.38, .0], [.37, -.14]]) F(h, ext('sunHf', [[0, .06], [-.13, .045], [-.17, 0], [-.13, -.045], [0, -.06]], .03, .01), 0xc7a47c, [x + .06, y, z * .225], { r: [0, 0, .15], px: k.fine * .9 });
  }
  hose(k, w, V(.56, 1.26, 0), V(.66, .96, 0), V(.17, 1.00, 0), .048, [0x3a3f4c, 0x6a707c], 9);
};

const hammerShield = (k, g) => {
  const { A, F, N } = k, o = both([[0, 1.10], [.20, 1.12], [.38, 1.22], [.50, 1.40], [.92, 1.42], [.93, 1.02], [.84, .92], [.83, .42], [.93, .30], [.91, -.22], [.74, -.74], [.42, -1.18], [0, -1.46]].reverse());
  const inset = (m, t) => o.map(([x, y]) => [x * m, y * t]);
  A(g, ext('sunSh0', o, .13, .03), 0x8c7c6d);
  F(g, ext('sunSh1', inset(.90, .935), .20, .012), 0x4a3f3a);
  N(g, ext('sunSh2', inset(.865, .91), .225, .006), 0x7a2226);
  for (const s of S2) {
    plume(k, g, 'sunShA', s, { p: [s * .10, .10, .10], n: 8, a0: 1.10, a1: -.18, l0: 1.16, l1: .58, w: .085, bow: .10, px: k.fine * 1.1 }, 0xf1ede4, 0xd3cabb);
    plume(k, g, 'sunShB', s, { p: [s * .08, .16, .19], n: 5, a0: 1.02, a1: .05, l0: .56, l1: .34, w: .075, bow: .10, px: k.fine * 1.1 }, 0xf7f4ec, 0xddd5c6);
    wreath(k, k.grp(g, [0, -.78, .11]), 'sh', { r: .43, ry: .42, a0: -PI / 2 + s * .30, a1: -PI / 2 + s * 1.75, n: 6, s: .95 }, 0x7f9a5c, 0xc9c79a);
  }
  F(g, ext('sunShT', [[-.10, .10], [.10, .10], [.22, -.42], [.10, -.36], [0, -.48], [-.10, -.36], [-.22, -.42]], .10, .012), 0xe6e0d4, [0, .06, .12]);
  mark(k, g, 'sun', 1.10, 0x5e2426, [0, .45, .255], .05);
  mark(k, g, 'sun', .94, 0xfdfbf5, [0, .46, .29], .05);
  scroll(k, g, 'sh', [0, -.10, .22], { w: 1.12, h: .20, bow: .05, tail: .20 });
  badge(k, g, 'sun', [0, -.74, .13], .56, { shape: 'shield', c: 0x59606c, on: 0x23262f, in: 0xd9b45a });
  parchment(k, g, 'sunShP0', bend(V(-.60, -.02, .16), V(-.62, -.24, .24), V(-.74, -.46, .18), 8), .075);
  parchment(k, g, 'sunShP1', bend(V(.66, -.30, .16), V(.66, -.48, .24), V(.52, -.70, .18), 7), .06);
};

const hammer = px => {
  const b = heavy(Y, { px, belt: Y.f, face: 1.36, look: 3.42, tall: 6.3, top: 5.1, swing: [.05, .05], padL: [Y.f, Y.hi, { badge: Y.white }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi, gold, white, silver, ink } = Y;
  b.face({ skin: 0xdcb6a8, shade: 0x8a4f58, shout: 1, lean: 1, scar: 1, brow: 0x6e4340 });
  b.head.rotation.y = .10;
  fur(k, b.head, 'sunHmH', (u, v) => { const t = mix(.62, -1.2, v), x = mix(-.075, .075, u); return V(x, .055 + .285 * Math.cos(t), -.018 + .215 * Math.sin(t)); }, { n: 6, m: 6, len: .07, w: .022, lift: .25, cols: [0xcfc6c2, 0xc9c2be, 0xe6e2de, 0xf7f5f1], px: k.fine * .7, out: () => V(0, 0, 0) });
  F(b.head, ext('sunHmB', [[-.028, .03], [.028, .03], [.034, -.02], [0, -.07], [-.034, -.02]], .03, .010), 0xf1efea, [0, -.285, .135], { px: k.fine * .7 });
  F(b.head, cyl(.085, .095, .08, 24), ink, [-.205, .02, -.01], { r: [0, 0, PI / 2] });
  F(b.head, tor(.065, .014), 0x7d848f, [-.25, .02, -.01], { r: [0, PI / 2, 0], px: 0 });
  F(b.head, box(.06, .09, .12, .02), 0xb5332c, [-.185, -.125, .06], { r: [.5, -.3, 0] });
  for (const s of S2) hose(k, torso, V(s * .11, 2.98, .40), V(s * .13, 3.02, .74), V(s * .09, 2.76, .70), .062, [0x23262f, 0x3a3f4c], 8);
  hose(k, torso, V(0, 2.98, .44), V(0, 3.0, .74), V(0, 2.78, .72), .034, [0xb5332c, 0x7a1f1c], 8);
  {
    const q = grp(torso, [0, 2.54, .70], [.02, 0, 0]);
    A(q, ext('sunHmC', [[-.20, .26], [.20, .26], [.27, .14], [.27, -.12], [.16, -.30], [-.16, -.30], [-.27, -.12], [-.27, .14]], .10, .03), f);
    mark(k, q, 'sun', .42, ink, [0, .02, .085], .05);
    studs(k, q, S2.map(s => [s * .23, .0, .085]));
  }
  links(k, torso, bend(V(-.34, 2.55, .66), V(-.62, 2.44, .66), V(-.80, 2.62, .42), 8), .045, 0x6a707c);
  {
    const q = grp(torso, [-.52, 3.86, .16], [-.05, -.10, .12]);
    A(q, ext('sunHmL', [[-.17, .10], [-.06, .19], [.19, .19], [.19, .08], [.02, .08], [.02, -.10], [-.17, -.10]], .22, .02), f);
    F(q, ext('sunHmM', [[-.13, .08], [.06, .10], [.10, -.08], [.02, -.24], [-.13, -.20]], .18, .02), ink, [0, -.02, .05]);
    lens(k, q, [-.01, .02, .17], .055, 0xe0392c, [0, 0, 0], 0x8d939c);
    lens(k, q, [-.05, -.14, .17], .036, 0xe0392c, [0, 0, 0], 0x8d939c);
  }
  {
    const h = grp(torso, [0, 4.76, -.24], [-.06, 0, 0]);
    A(h, holed('sunHmR', disc(.45), .29, .29, .05), gold);
    F(h, tor(.44, .030), 0x9a6638);
    for (let i = 0; i < 9; i++) { const a = mix(-.10, PI + .10, i / 8), L = i == 4 ? .42 : i & 1 ? .20 : .27, q = grp(h, [0, 0, 0], [0, 0, a - PI / 2]); F(q, cyl(.004, .046, L, 8), 0xc9966a, [0, .45 + L / 2, 0], { px: px * .6 }); }
    mark(k, h, 'sun', .58, ink, [0, .02, 0], .09);
    F(h, ext('sunHmS', [[-.16, -.30], [.16, -.30], [.13, -.46], [0, -.62], [-.13, -.46]], .06, .015), ink);
    scroll(k, h, 'hh', [0, -.42, .07], { w: .72, h: .17, bow: -.03, tail: .17 });
    F(torso, cyl(.055, .075, .40, 12), 0x6a707c, [0, 4.10, -.22]);
  }
  drape(k, b.pads[0], 'hm', {}, RED);
  {
    const q = grp(torso, [-.86, 3.22, .72], [-.10, -.42, 0]);
    A(q, cyl(.23, .24, .07, 30), 0x8f7458, [0, 0, 0], { r: [PI / 2, 0, 0] });
    F(q, tor(.205, .026), 0xb79a78, [0, 0, .04]);
    mark(k, q, 'sun', .27, 0xd8bc98, [0, .01, .05]);
  }
  wrap(k, cape, 'sunHm', { a0: 1.50, a1: 2 * PI - 1.78, y0: 3.50, y1: .42, r0: [1.10, .62], r1: [2.15, 1.10], dx: -.62, dz: .20, z0: -.18, folds: 6, amp: .10, lift: .60 }, RED, 0xaca387);
  for (const [y, dip] of [[3.36, .45], [3.34, .75], [3.30, 1.0]]) cord(k, cape, lin(0, 1, 18).map(t => V(mix(.86, -.38, t), y - dip * Math.sin(t * PI) ** .9, mix(-.92, -1.17, t) - .10 * Math.sin(t * PI))), .036, 0xd9d6cc, 0xa9a69c);
  for (const s of S2) cord(k, cape, lin(0, 1, 14).map(t => V(-.38 + s * .06 * Math.sin(t * PI), 3.30 - 1.25 * t, -1.18 - .20 * t)), .036, 0xd9d6cc, 0xa9a69c);
  F(cape, box(.24, .24, .08, .03), gold, [-.38, 3.34, -1.18]);
  mark(k, badge(k, cape, 0, [-.38, 1.80, -1.44], .52, { shape: 'shield', c: 0x59606c, on: ink, r: [.10, PI, 0] }), 'sun', .70, 0xd9b45a, [0, .02, .07]);
  {
    const q = b.pack;
    for (const s of S2) for (let i = 0; i < 4; i++) N(q, box(.34, .06, .04, .01), INK, [s * .25, .30 - i * .12, -.235]);
  }
  {
    const wr = V(-1.60, 2.54, .46), D = V(-.36, .93, .05).normalize();
    hawkHammer(k, grip(k, b.arm[0], 'sunHm0', -1, V(-1.02, 2.98, 0), V(-1.28, 2.64, .02), wr, D, { f, hi: ink, cuff: f, r: .20, R: .33, fs: 2.0, ho: .13 }));
  }
  arm(k, b.arm[1], 'sunHm1', 1, V(1.02, 2.98, 0), V(1.34, 2.48, .16), V(1.30, 2.28, .58), V(.9, .3, .1), { f, hi: ink, cuff: f, r: .20, R: .33, fs: 2.0, ho: .13 });
  hammerShield(k, grp(b.arm[1], [1.28, 1.98, 1.08], [-.10, .20, .33], .98));
  {
    A(apron, ext('sunHm2', [[-.34, .16], [.34, .16], [.34, -.44], [.24, -.56], [-.24, -.56], [-.34, -.44]], .07, .02), f, [0, 1.92, .54]);
    A(apron, ext('sunHm3', [[-.31, .2], [.31, .2], [.31, -.28], [.19, -.42], [-.19, -.42], [-.31, -.28]], .06, .02), f, [0, 1.28, .50]);
    studs(k, apron, S2.flatMap(s => [[s * .29, 1.99, .60], [s * .28, 1.54, .60], [s * .26, 1.10, .555]]));
    A(apron, cyl(.23, .24, .09, 30), f, [0, 2.02, .60], { r: [PI / 2, 0, 0] });
    mark(k, apron, 'sun', .30, ink, [0, 2.03, .655]);
    links(k, apron, lin(0, 1, 8).map(t => V(.46 + .02 * t, 1.98 - .72 * t, .56 + .06 * t)), .045, 0x4a505e);
    F(apron, C('sunHmF', () => loft([[-.34, .06, .06], [-.28, .10, .10], [-.16, .07, .07], [-.12, .11, .11], [-.02, .08, .08], [.06, .04, .04]].map(r => [...r, 0, 0, 2]), 18)), 0x7d6a58, [.48, 1.20, .62], { px });
    parchment(k, apron, 'sunHmP2', bend(V(-.18, 2.16, .62), V(-.30, 2.10, .72), V(-.44, 1.98, .62), 7), .075);
  }
  for (const s of S2) studs(k, b.tasset[s < 0 ? 0 : 1], [[-.17, .20, .05], [.17, .20, .05], [-.12, -.25, .05], [.12, -.25, .05]]);
  parchment(k, b.tasset[0], 'sunHmP1', bend(V(.14, .16, .08), V(-.02, .10, .16), V(-.26, .12, .10), 7), .08);
  mark(k, pattee(k, b.knee[0], [.02, -.02, .03], .66, white), 'sun', .30, ink, [0, .01, .055]);
  parchment(k, b.leg[0].shin, 'sunHmP3', bend(V(-.80, .98, .50), V(-.92, .80, .56), V(-1.10, .72, .44), 7), .065);
  mark(k, b.knee[1], 'sun', .40, ink, [0, .0, .02]);
  return b.root;
};

const backGear = (k, g) => {
  const { A, F, N, grp } = k, { f, hi, silver, ink } = Y;
  A(g, box(1.22, .62, .56, .14), f, [0, 3.98, -.80]);
  for (const s of S2) { F(g, box(.34, .11, .40, .03), f, [s * .34, 4.31, -.72]); F(g, box(.18, .10, .30, .03), hi, [s * .34, 4.39, -.72]); }
  {
    const q = grp(g, [-.64, 4.74, -.55], [.02, -.06, 0]);
    F(g, cyl(.13, .17, .22, 16), silver, [-.60, 4.36, -.60], { px: k.px });
    F(g, cyl(.09, .09, .20, 14), 0x59606c, [-.62, 4.50, -.58]);
    A(q, box(.80, .46, .46, .05), f);
    N(q, box(.68, .34, .05, .02), ink, [0, 0, .222]);
    square(k, grp(q, [0, 0, .24]), .38, .21, .05, .08, f);
    lens(k, q, [.16, 0, .27], .12);
    lens(k, q, [-.15, .03, .26], .055, 0xf0552c, [0, 0, 0], silver);
    F(q, cyl(.035, .035, .06, 12), silver, [-.05, -.10, .26], { r: [PI / 2, 0, 0] });
    A(q, cyl(.055, .06, .56, 14), 0xb9c0c8, [.12, .56, -.05]);
    F(q, cyl(.035, .035, .10, 12), ink, [.12, .26, -.05]);
    F(q, cyl(.04, .045, .24, 12), 0xb9c0c8, [-.12, .36, -.05]);
    F(q, box(.18, .16, .20, .04), ink, [-.48, .14, .06]);
    lens(k, q, [-.49, .15, .20], .06);
    hose(k, q, V(-.52, .06, .06), V(-.78, -.16, .06), V(-.38, -.16, .06), .05, [0x2f3947, 0x59606c], 8);
  }
  {
    const d = V(.32, .02, .95).normalize(), q = frame(g, V(.74, 4.62, -.52), d, V(0, 1, 0));
    F(g, cyl(.15, .20, .30, 16), 0x59606c, [.66, 4.32, -.62], { px: k.px });
    A(q, cyl(.34, .34, .34, 28), 0x2f3542, [0, -.18, 0]);
    F(q, tor(.33, .035), 0x59606c, [0, -.02, 0], { r: [PI / 2, 0, 0] });
    A(q, box(.46, .66, .52, .08), 0x2b303c, [0, .26, -.02]);
    for (let i = 0; i < 4; i++) F(q, box(.30, .07, .10, .02), i & 1 ? 0x4a5160 : 0x74925a, [0, .06 + i * .13, .27], { px: k.fine * .7 });
    for (const x of S2) F(q, box(.05, .50, .30, .02), 0x4a5160, [x * .25, .26, .02]);
    A(q, cyl(.17, .20, .16, 22), 0x59606c, [0, .66, 0]);
    A(q, cyl(.125, .125, .24, 20), 0xaeb5bd, [0, .84, 0]);
    N(q, cyl(.075, .075, .02, 18), INK, [0, .965, 0]);
  }
};

const crewCut = (k, g, c, light, dark) => {
  k.F(g, C('sunCut', () => loft([[.20, .165, .150, -.02], [.29, .172, .165, -.02], [.345, .160, .158, -.025], [.36, .13, .13, -.03]].map(r => [...r, 0, 3.2]), 30)), c);
  for (let i = 0; i < 9; i++) for (const [y, z] of [[.262, .142], [.318, .138]]) k.N(g, ext('sunCt', [[-.013, -.035], [.013, -.035], [.009, .035], [-.009, .035]], .012, .004), (i + (y > .3)) & 1 ? light : dark, [(i - 4) * .034, y, z - .0016 * (i - 4) ** 2], { r: [-.12, 0, (i - 4) * -.05] });
};

const gauntlet = px => {
  const CLOTH = 0xa32622, b = gravis(Y, { px, tall: 5.75, top: 5.2, look: 3.62, swing: [.05, .16], face: 1.24, padR: [Y.f, CLOTH, { rim: CLOTH }], padL: [Y.f, CLOTH, { rim: CLOTH }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi, gold, white, silver, ink } = Y;
  b.pack.position.y += .22;
  backGear(k, torso);
  b.face({ skin: 0xe2b496, shade: 0xa06a54, lean: 1, scar: 1, brow: 0x6f747c });
  cut(k, b.head, 'sunGa', [0x8b9199, 0xa9afb6, 0xc9ced3, 0xe6e9ec], { line: .20 });
  crewCut(k, b.head, 0xc3c8ce, 0xe6eaee, 0x9298a0);
  F(torso, cyl(.26, .32, .30, 26), 0x23262f, [0, 3.06, .10]);
  for (const s of S2) F(b.head, cyl(.06, .07, .07, 18), silver, [s * .20, .0, -.02], { r: [0, 0, PI / 2] });
  {
    const q = grp(torso, [.42, 3.58, .44], [0, -.06, 0]);
    A(q, box(.24, .15, .22, .03), 0x7d848f, [0, .13, 0]);
    F(q, box(.36, .17, .16, .03), 0x9aa0a8, [.02, 0, .04]);
    lens(k, q, [-.06, 0, .15], .068);
    lens(k, q, [.12, -.01, .14], .045);
    for (const [x, y] of [[-.40, 3.78], [-.45, 3.50]]) { F(torso, box(.13, .15, .16, .04), ink, [x, y, .36]); lens(k, torso, [x + .01, y, .46], .052); }
  }
  for (const s of S2) for (let i = 0; i < 6; i++) F(torso, edging(`sunGaF${s}${i}`, (t, v) => B(s * (.10 + t * (1.02 - .11 * i)), 2.73 - .015 * i + t * (.17 - .088 * i) - .04 * Math.sin(t * PI) + v), t => [t, 0], .036, .05 - .004 * i, 12), i & 1 ? 0xa24a5c : 0x8a3a4a);
  N(torso, ball(.07, 14), 0xc9302c, [0, 2.73, .74]);
  k.A(torso, edging('sunGaS', (t, v) => B(mix(-.9, 1.35, t), mix(2.74, 2.36, t) + v).multiply(V(1.03, 1, 1.03)), t => [t, 0], .075, .05, 30), 0x3a3f49);
  F(torso, box(.13, .22, .10, .03), silver, [.72, 2.42, .34], { r: [0, .9, -.2] });
  for (let i = 0; i < 3; i++) N(torso, box(.035, .10, .03, .01), INK, B(.72 + i * .13, 2.58 + i * .03).multiply(V(1.02, 1, 1.02)).toArray(), { r: [0, .7, -.3] });
  {
    const q = grp(torso, [-.62, 2.84, .80], [-.06, -.22, .03], .92);
    A(q, ext('sunGaP', both([[0, -.62], [.34, -.40], [.37, -.18], [.33, .02], [.38, .40], [.28, .46], [0, .42]]), .09, .025), f);
    mark(k, q, 'sun', .58, ink, [0, .08, .075], .07);
    wreath(k, grp(q, [0, -.14, .075]), 'ga', { r: .25, ry: .27, a0: -PI / 2 - .12, a1: -PI - .35, n: 7, s: .72 }, 0xd8dce2, 0xaab0b8);
    wreath(k, grp(q, [0, -.14, .075]), 'ga', { r: .25, ry: .27, a0: -PI / 2 + .12, a1: .35, n: 7, s: .72 }, 0xd8dce2, 0xaab0b8);
    N(q, ball(.03, 10), 0xc9302c, [0, .37, .075]);
  }
  drape(k, b.pads[0], 'ga', { a0: 1.35, low: -.22, up: .06, folds: 3.5, amp: .04 }, CLOTH);
  wrap(k, cape, 'sunGa', { a0: PI - .35, a1: 2 * PI - 1.45, y0: 3.46, y1: .95, r0: [.98, .66], r1: [1.42, 1.0], dx: -.05, z0: -.18, folds: 7, amp: .09, lift: .1 }, CLOTH, 0x4a2422);
  {
    const m = grp(b.pads[1], padAt(.72, .04, .05).toArray());
    m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - .72);
    m.scale.set(.86, 1, 1);
    F(m, cyl(.31, .31, .04, 34), 0x23262f, [0, 0, 0], { r: [PI / 2, 0, 0] });
    N(m, cyl(.25, .25, .05, 32), white, [0, 0, .004], { r: [PI / 2, 0, 0] });
    mark(k, m, 'sun', .42, 0x23262f, [0, .01, .03]);
  }
  {
    const el = V(-1.36, 2.50, .0), wr = V(-1.44, 2.10, .36), h = arm(k, b.arm[0], 'sunGa0', -1, V(-.92, 2.92, 0), el, wr, V(-.84, .1, -.42), { r: .2, R: .43, fs: 3.35, f, hi, cuff: f, ho: .14 });
    A(h, box(.07, .14, .24, .025), 0x3a3f4c, [-.135, -.055, 0]);
    for (const z of [-.085, 0, .085]) { A(h, cyl(.036, .040, .07, 18), 0x7d848f, [-.135, -.145, z]); N(h, cyl(.024, .024, .01, 14), INK, [-.135, -.182, z]); }
    A(h, cyl(.045, .045, .06, 18), f, [-.13, .06, .13], { r: [PI / 2, 0, 0] });
    A(b.arm[0], box(.30, .46, .34, .05), f, [-1.68, 2.36, .06], { r: [.55, .1, .1] });
    cord(k, b.arm[0], bend(V(-1.62, 1.80, .06), V(-2.45, .20, -.25), V(-.55, 1.30, -.35), 13), .125, 0x4a505c, 0x757c88, 16);
  }
  {
    const wr = V(1.62, 2.48, .60);
    arm(k, b.arm[1], 'sunGa1', 1, V(.92, 2.92, 0), V(1.32, 2.66, .12), wr, V(.55, .7, -.1), { r: .18, R: .27, fs: 1.95, f, hi, cuff: f, ho: .12 });
    const q = grp(b.arm[1], [1.70, 2.92, .56], [-.12, .16, -.30]);
    A(q, box(.52, .36, .34, .04), f);
    N(q, box(.44, .28, .04, .02), ink, [0, 0, .165]);
    lens(k, q, [-.09, .03, .19], .095);
    lens(k, q, [.14, -.06, .185], .055);
    N(q, ball(.03, 10), 0xf0552c, [.08, .10, .19], { e: 1 });
    F(q, cyl(.06, .06, .10, 14), ink, [.28, -.14, .06], { r: [PI / 2, 0, 0] });
  }
  {
    const q = grp(torso, [0, 1.98, .50]);
    A(q, box(.66, .32, .16, .05), f);
    F(q, box(.40, .20, .10, .03), f, [0, -.01, .07]);
    F(q, cyl(.065, .065, .05, 20), hi, [0, -.01, .13], { r: [PI / 2, 0, 0] });
    studs(k, q, [[.26, .06, .08], [.26, -.02, .08]], 0xb5332c, .025);
  }
  for (let i = 0; i < 3; i++) A(apron, ext('sunGaA', [[-.27, .16], [.27, .16], [.29, -.17], [-.29, -.17]], .06, .02), f, [.0, 1.72 - i * .30, .50 + i * .035], { r: [-.10, 0, 0], px: px * .8 });
  for (const i of [1, 2]) N(apron, box(.57, .022, .02, .004), INK, [0, 1.875 - i * .30, .555 + i * .035]);
  {
    F(apron, cyl(.13, .13, .08, 24), WAX, [-.36, 1.78, .60], { r: [PI / 2, 0, 0], px });
    mark(k, apron, 'sun', .19, 0xa8446e, [-.36, 1.78, .645]);
    const P = bend(V(-.38, 1.68, .60), V(-.44, 1.3, .66), V(-.54, .78, .72), 11);
    ribbon(k, apron, 'sunGaR', P, .125, 0xf0e6cc);
    for (let i = 1; i < 11; i++) N(apron, box(i % 3 ? .16 : .11, .016, .01, .002), 0x7a6448, P[i].clone().add(V(0, 0, .03)).toArray(), { r: [-.1, 0, -.14] });
  }
  {
    const x = .42, z = .62, loop = (dx, len) => cord(k, apron, lin(0, 1, 16).map(t => V(x + dx * Math.sin(t * 2 * PI) * .5 + dx * .2, 1.66 - len * Math.sin(t * PI), z + .02 * Math.cos(t * 6))), .034, 0x59606c, 0x343944);
    F(apron, tor(.06, .02), silver, [x, 1.74, z]);
    loop(.22, .78);
    loop(-.12, .62);
    F(apron, cyl(.04, .04, .16, 12), silver, [x + .03, .84, z]);
    A(apron, ball(.105, 16), 0xb0714a, [x + .03, .70, z + .01]);
    for (let i = 0; i < 6; i++) F(apron, cyl(.0, .028, .08, 6), 0xd19a70, [x + .03 + Math.cos(i * PI / 3 + .5) * .13, .70 + Math.sin(i * PI / 3 + .5) * .13, z + .01], { r: [0, 0, i * PI / 3 + .5 - PI / 2] });
    F(apron, cyl(.065, .004, .30, 10), 0xb0714a, [x + .03, .47, z + .01], { px });
  }
  for (const s of S2) wreath(k, grp(b.knee[1], [0, .02, .20], [-.05, 0, 0]), 'gk', { r: .265, ry: .28, a0: -PI / 2 + s * .10, a1: -PI / 2 + s * 1.70, n: 7, s: .78 }, 0xdfe3e8, 0xaab0b8);
  mark(k, b.knee[0], 'sun', .27, 0xa32622, [0, -.02, .225]);
  return b.root;
};

const AU = { f: 0xb79648, hi: 0xdcbc6a, dim: 0x7f6230, white: 0xece8de, silver: 0xb9c0c8, ink: 0x2b2f3a, eye: 0x2f9fd0, red: 0xb3202a };
const gem = (k, g, p, r, c, ring = AU.hi) => {
  k.F(g, tor(r * 1.45, r * .42), ring, p, { px: k.fine * .8 });
  k.N(g, ball(r * 1.15, 14), c, [p[0], p[1], p[2] + r * .15], { s: [1, 1, .7] });
  k.N(g, ball(r * .28, 8), 0xffffff, [p[0] - r * .35, p[1] + r * .4, p[2] + r * .85], { e: 1 });
};
const greatSaw = (k, w) => {
  const { A, F, N, grp } = k, { hi, ink, silver, dim } = AU;
  F(w, cyl(.062, .062, 1.02, 14), 0x7c171d, [0, .16, 0], { px: k.px });
  for (let i = 0; i < 11; i++) F(w, cyl(.082, .082, .055, 14), 0xc4242c, [0, -.28 + i * .088, 0], { px: k.fine * .6 });
  A(w, ball(.12, 16), hi, [0, -.42, 0]);
  A(w, box(.40, .13, .26, .03), hi, [0, .68, 0]);
  A(w, ext('sunBuH', [[-.23, .72], [.24, .72], [.24, 1.18], [.17, 1.36], [-.17, 1.36], [-.25, 1.20]], .20, .03), ink);
  square(k, grp(w, [.05, 1.0, .125]), .05, .16, .03, .04, hi);
  for (const y of [.86, .96, 1.06]) F(w, box(.18, .055, .30, .015), hi, [-.24, y, 0]);
  A(w, box(.07, .30, .26, .02), hi, [-.30, .96, 0]);
  cord(k, w, bend(V(-.18, .72, .04), V(-.42, .56, .04), V(-.32, .82, .04), 7), .035, ink, 0x59606c);
  A(w, ext('sunBuB', [[-.19, 1.30], [.17, 1.30], [.17, 2.62], [.08, 2.76], [-.08, 2.76], [-.19, 2.64]], .10, .025), 0x9a2329);
  A(w, box(.08, 1.46, .16, .02), 0x59606c, [.19, 1.94, 0]);
  A(w, cyl(.14, .14, .15, 22), 0x59606c, [.07, 2.66, 0], { r: [PI / 2, 0, 0] });
  for (let i = 0; i < 12; i++) F(w, ext('sunBuT', [[-.02, -.055], [.05, -.05], [.13, .04], [.05, .035], [-.02, .055]], .07, .008), silver, [.23, 1.28 + i * .118, 0], { px: k.fine * .7 });
  for (const z of S2) {
    const q = grp(w, [0, 0, z * .085], [0, 0, 0]);
    q.scale.z = z;
    gem(k, q, [-.02, 1.62, .01], .045, AU.eye);
    const curl = (id, P, r = .016) => ribbon(k, q, 'sunBuC' + id, P.map(([x, y]) => V(x, y, .0)), r, hi);
    for (const e of S2) {
      curl('a' + e, lin(0, 1, 12).map(t => [-.02 + e * (.12 * Math.sin(t * PI * .95) + .01), 1.40 + .13 * t + .05 * Math.sin(t * PI * 2)]));
      curl('b' + e, lin(0, 1, 16).map(t => [-.02 + e * .11 * Math.sin(t * PI * (1.6 + .4 * e)) * (1 - .3 * t), mix(1.72, 2.20, t)]));
      curl('c' + e, lin(0, 1, 14).map(t => [-.02 + e * .10 * Math.sin(t * PI * 1.5 + .4), mix(2.24, 2.58, t)]));
    }
  }
  plume(k, w, 'sunBuG', 1, { p: [.28, .46, .05], n: 5, a0: PI / 2 - .10, a1: PI / 2 + .34, l0: .92, l1: .50, w: .062, bow: -.04, d: .07, step: .018, px: k.fine }, AU.f, hi);
  F(w, ext('sunBuK', [[-.10, .10], [.12, .12], [.15, -.05], [.06, -.20], [.0, -.08], [-.10, -.08]], .16, .02), hi, [.30, .48, .06]);
};

const builder = px => {
  const CLOTH = 0xc2272c, b = hero(AU, { px, size: 1.22, belt: AU.ink, collar: 0, backpack: 0, wide: 1, face: 1.0, tall: 5.3, top: 5.3, look: 3.62, pad: [1.34, 1.30, 1.26], padR: [AU.f, AU.hi, { rim: AU.hi, fan: [AU.hi, AU.f] }], padL: [AU.f, AU.hi, { rim: AU.hi, fan: [AU.hi, AU.f] }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi, dim, white, silver, ink, eye, red } = AU;
  gorget(k, torso, 'sunBu', f, hi, { studs: hi, s: 1.02 });
  {
    const q = grp(torso, [0, 3.20, .50], [.10, 0, 0]);
    F(q, cyl(.13, .13, .06, 24), hi, [0, 0, 0], { r: [PI / 2, 0, 0], s: [1, 1, .62] });
    for (let i = -2; i <= 2; i++) N(q, box(.022, .10, .03, .004), INK, [i * .038, 0, .03]);
  }
  b.face({ skin: 0xd9a888, shade: 0x935d49, lean: 1, scar: 1, brow: 0xb4b9bf, iris: 0x4f86b0 });
  cut(k, b.head, 'sunBu', [0x9aa0a7, 0xb4b9bf, 0xd3d7db, 0xf2f4f6], { line: .195 });
  sunrise(k, torso, 'sunBu', B, 2.84, hi, 6, .72, .22);
  {
    const h = grp(torso, [0, 4.16, -.34], [-.10, 0, 0]);
    for (const s of S2) {
      plume(k, h, 'sunBuW', s, { p: [s * .10, .02, 0], n: 8, a0: .40, a1: -.72, l0: .86, l1: .36, w: .070, bow: .16, d: .04, px: k.fine }, f, 0xc7a757);
      plume(k, h, 'sunBuV', s, { p: [s * .08, .02, .08], n: 5, a0: .34, a1: -.60, l0: .46, l1: .24, w: .060, bow: .12, d: .03 }, hi, f);
      F(h, ext('sunBuU', feather(.90, .036, .16), .10, .012), hi, [s * .10, .07, .06], { r: [0, 0, 0], s: [s, 1, 1] }).rotation.z = s * .44;
    }
    A(h, ext('sunBuS', [[-.12, .10], [.12, .10], [.13, -.14], [0, -.32], [-.13, -.14]], .12, .02), f, [0, 0, .06]);
    mark(k, h, 'sun', .38, hi, [0, .10, .15], .08);
    F(torso, box(.20, .40, .14, .03), f, [0, 3.82, -.40]);
  }
  A(torso, box(.92, 1.0, .42, .10), f, [0, 3.10, -.66]);
  A(torso, cyl(.25, .25, .70, 26), f, [0, 3.72, -.56], { r: [0, 0, PI / 2] });
  for (const s of S2) {
    const q = grp(torso, [s * .34, 3.74, -.54], [0, -s * .28, 0]);
    const drum = (x, r, l, c) => A(q, cyl(r, r, l, 26), c, [s * x, 0, 0], { r: [0, 0, PI / 2] });
    drum(.10, .27, .16, hi);
    drum(.28, .22, .24, f);
    drum(.42, .25, .07, hi);
    drum(.62, .20, .34, f);
    A(q, cyl(.27, .22, .30, 26), hi, [s * .90, 0, 0], { r: [0, 0, -s * PI / 2] });
    N(q, cyl(.215, .215, .02, 24), 0x1d2a3c, [s * 1.052, 0, 0], { r: [0, 0, PI / 2] });
    N(q, cyl(.10, .10, .03, 18), eye, [s * 1.054, 0, 0], { r: [0, 0, PI / 2], e: 1 });
  }
  b.pads.forEach((t, i) => {
    const a = .52, m = grp(t, padAt(a, -.06, .10).toArray());
    m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - a);
    for (const e of S2) wreath(k, m, 'bp', { r: .15, ry: .17, a0: -PI / 2 + e * .1, a1: -PI / 2 + e * 2.5, n: 5, s: .75 }, hi, 0xc7a757);
    gem(k, m, [0, -.03, .01], .055, red);
  });
  {
    const at = (y, z = 1.0) => V(.02, y, z), o = { f, hi, cuff: hi, R: .235, fs: 1.62 }, D = V(0, 1, 0);
    const hold = (i, el, y) => { const t = at(y), d = t.clone().sub(el).normalize(), s = S2[i]; return grip(k, b.arm[i], 'sunBu' + i, s, V(s * .78, 2.96, 0), el, t.clone().addScaledVector(d, -.05 - .12 * 1.62 * .9), D, o); };
    const w = hold(0, V(-1.08, 2.60, .30), 2.80);
    hold(1, V(1.12, 2.36, .30), 2.44);
    greatSaw(k, grp(w, [0, 0, 0], [0, 0, PI]));
    for (const [x, y, z, e] of [[-.62, 2.66, .80, 1], [.62, 2.36, .84, -1]]) {
      const q = grp(b.arm[0], [x, y, z], [-.05, -e * .55, e * .08]);
      ribbon(k, q, 'sunBuQ' + e, lin(0, 1, 18).map(t => V(e * (.13 * Math.sin(t * PI * 1.7)), mix(-.13, .13, t), 0)), .017, hi);
    }
    b.both();
  }
  for (let i = -3; i <= 3; i++) {
    if (!i) continue;
    const a = i * .42, q = grp(torso, [Math.sin(a) * .49, 2.01, Math.cos(a) * .405], [0, a, 0]);
    F(q, box(.17, .19, .05, .02), f);
    gem(k, q, [0, 0, .03], .042, eye);
  }
  gem(k, torso, [.24, 1.88, .43], .045, red);
  S2.forEach((s, i) => {
    const t = grp(torso, [s * .64, 1.84, .12], [-.06, s * 1.0, s * .24]);
    A(t, ext('sunBuP', [[-.25, .30], [.25, .30], [.32, -.26], [.20, -.46], [-.20, -.46], [-.32, -.26]], .06, .025), hi);
    F(t, ext('sunBuN', [[-.18, .22], [.18, .22], [.235, -.22], [.15, -.36], [-.15, -.36], [-.235, -.22]], .10, .012), f);
    mark(k, t, 'sun', .30, hi, [0, -.04, .065]);
  });
  {
    const u = rifle(k, torso, V(-1.02, 1.78, -.06), V(-.10, -1, .12), { type: 'carbine', sc: .92, c: 0x2b2f38, metal: 0x3f4654, scope: 0, up: V(-.6, 0, .5) });
    F(u, box(.14, .34, .20, .04), 0xd8cba6, [0, -.70, -.02], { px });
  }
  {
    const S = (u, v) => V((u - .5) * .66 * (1 + .42 * v), 1.98 - .86 * v, .38 + .13 * v + .035 * v * Math.sin(u * 13)), c = p => V(0, p.y, -9);
    A(apron, skin('sunBuL', S, 26, 12, .03, c), CLOTH);
    for (const e of [.03, .97]) F(apron, edging('sunBuL' + e, S, t => [e, mix(.02, .98, t)], .028, .04, 12, c), hi);
    F(apron, edging('sunBuLb', S, t => [mix(.03, .97, t), .965], .030, .04, 20, c), hi);
    F(apron, edging('sunBuLc', S, t => [mix(.10, .90, t), .86], .014, .035, 20, c), hi, [0, 0, 0], { px: 0 });
  }
  {
    const S = o => (u, v) => {
      const e = u ** 1.25, x = mix(mix(-1.02, 2.55, e), mix(-.98, 1.62, u), v), y = mix(3.12 - .10 * u - .30 * u * u, .30 + .42 * u * u, v) + .16 * Math.sin(u * PI) * v;
      return V(x, y, -.56 - .42 * Math.sin(Math.min(1, u * 1.5) * PI) * (.6 + .4 * v) - .22 * v * (1 - u) + .12 * u * Math.sin(v * 8 + u * 3) + .07 * v * (1 - u) * Math.sin(u * 22) - o);
    }, c = p => V(p.x, p.y, 9), n = p => V(p.x, p.y, -9);
    A(cape, skin('sunBuI', S(0), 44, 24, .025, n), 0xb52329).receiveShadow = false;
    A(cape, skin('sunBuO', S(.04), 44, 24, .025, c), CLOTH).receiveShadow = false;
    F(cape, edging('sunBuE', S(0), t => [mix(.05, .985, t), .95], .022, .035, 34, n), white, [0, 0, 0], { px: 0 });
    F(cape, edging('sunBuF', S(0), t => [.955, mix(.12, .93, t)], .022, .035, 22, n), white, [0, 0, 0], { px: 0 });
    for (const [u, v, z] of [[.84, .76, .44], [.875, .17, .26]]) { const p = S(0)(u, v); mark(k, cape, 'sun', z, white, [p.x, p.y, p.z + .07]); }
  }
  S2.forEach((s, i) => {
    const q = b.leg[i].shin.children[0], S = b.leg[i].skin;
    kneeRim(k, b, i, 'sunBu', hi);
    [.32, .52, .72].forEach((v, j) => {
      k.F(q, edging(`sunBuR${i}${j}`, S, t => [mix(.18, .82, t), v + .10 - .05 * Math.cos((t - .5) * PI)], .016, .05, 24), dim, [0, 0, 0], { px: 0 });
      const p = S(.5, v - .02);
      gem(k, q, [p.x, p.y, p.z + .055], .050, red);
      for (const e of S2) ribbon(k, q, `sunBuY${i}${j}${e}`, lin(0, 1, 10).map(t => { const a = t * 4.2, r = .062 - .03 * t; return V(p.x + e * (.15 + r * Math.cos(a)), p.y - .05 + r * Math.sin(a), p.z + .045 - .03); }), .012, hi);
    });
    const m = grp(b.knee[i], [0, .0, .205]);
    for (const e of S2) wreath(k, m, 'bk', { r: .165, ry: .17, a0: -PI / 2 + e * .1, a1: -PI / 2 + e * 2.3, n: 5, s: .62 }, hi, 0xc7a757);
    mark(k, m, 'sun', .22, hi, [0, .01, .01]);
  });
  return b.root;
};

const crestHelm = (k, g) => {
  const { A, F, N, grp } = k, { f, hi, silver, ink } = Y, GOLD = 0xc9a04a, ring = (id, R, c) => A(g, C('sunGu' + id, () => loft(R.map(r => [...r, 0, 2.6]), 36)), c);
  ring('h1', [[.06, .240, .270, -.01], [.12, .245, .275, -.015], [.20, .222, .250, -.02], [.29, .160, .190, -.03], [.345, .080, .100, -.04]], f);
  ring('h2', [[-.06, .236, .272, 0], [.09, .236, .268, -.005]], f);
  ring('h3', [[-.36, .150, .170, .06], [-.31, .180, .215, .055], [-.14, .232, .280, .025], [-.055, .246, .290, .0]], f);
  for (const s of S2) {
    const m = s < 0 ? mirror : e => e;
    A(g, ext('sunGuB' + s, m([[.0, .040], [.10, .075], [.225, .135], [.225, .180], [.10, .125], [.0, .090]]), .05, .012), f, [0, 0, .266], { r: [-.10, s * .42, 0], px: k.fine * .8 });
    N(g, ext('sunGuF' + s, m([[0, -.052], [.14, -.048], [.215, .02], [.225, .13], [.10, .09], [0, .06]]), .04, .004), INK, [0, .004, .277], { r: [0, s * .42, 0], e: 1 });
    N(g, ext('sunGuE' + s, m([[.035, -.034], [.115, -.022], [.185, .034], [.190, .092], [.10, .046], [.035, .008]]), .03, .004), 0x3fc0ff, [0, .004, .290], { r: [0, s * .42, 0], e: 1 });
    F(g, cyl(.075, .085, .07, 22), silver, [s * .25, .02, -.03], { r: [0, 0, PI / 2] });
    N(g, cyl(.04, .04, .09, 14), ink, [s * .255, .02, -.03], { r: [0, 0, PI / 2] });
    N(g, box(.016, .10, .03, .004), INK, [s * .115, -.17, .262], { r: [0, s * .3, 0] });
  }
  F(g, box(.026, .24, .03, .008), hi, [0, -.18, .292], { r: [.10, 0, 0], px: k.fine * .5 });
  F(g, box(.17, .06, .16, .02), f, [0, .305, .06], { r: [.45, 0, 0] });
  for (let i = -2; i <= 2; i++) N(g, box(.018, .035, .02, .003), INK, [i * .032, .275, .155], { r: [-.7, 0, 0] });
  mark(k, g, 'sun', .15, GOLD, [0, .195, .243]).rotation.x = -.35;
  const c = grp(g, [0, .125, -.03]), arc = (r0, r1, w) => [...lin(-w, w, 14).map(a => [Math.sin(a) * r0, Math.cos(a) * r0]), ...lin(w, -w, 14).map(a => [Math.sin(a) * r1, Math.cos(a) * r1])];
  A(c, ext('sunGuC', arc(.33, .70, .88), .11, .02), 0x741722);
  for (let i = 0; i < 25; i++) {
    const a = mix(-.88, .88, i / 24);
    F(c, ext('sunGuD' + i % 3, [[-.014, .32], [.014, .32], [.030, .72 + i % 3 * .018], [0, .755 + i % 3 * .018], [-.030, .72 + i % 3 * .018]], .13 + i % 3 * .025, .005), [0xa82636, 0x861a28, 0xc03446][i % 3], [0, 0, 0], { r: [0, 0, -a], px: k.fine * .45 });
  }
  A(c, ext('sunGuA', arc(.285, .355, .93), .20, .015), GOLD, [0, 0, 0], { px: k.fine });
  for (let i = -3; i <= 3; i++) if (i) N(c, ball(.018, 8), 0xf0d68c, [Math.sin(i * .27) * .32, Math.cos(i * .27) * .32, .125]);
  F(c, cyl(.085, .09, .06, 24), GOLD, [0, .34, .12], { r: [PI / 2, 0, 0] });
  mark(k, c, 'sun', .12, 0x3a2a14, [0, .34, .155]);
};
const coilGun = (k, u) => {
  const { A, F, N } = k, { f, ink, silver } = Y, IRON = 0x4a505c, HOT = 0x43d8f2;
  F(u, box(.11, .16, .34, .03), ink, [0, 0, 0]);
  A(u, box(.32, .62, .42, .05), ink, [0, .02, .30]);
  F(u, box(.36, .40, .28, .03), f, [0, .06, .30]);
  for (const s of S2) mark(k, k.grp(u, [s * .19, .06, .30], [0, s * PI / 2, 0]), 'sun', .22, ink).rotation.z = PI;
  A(u, box(.10, .52, .12, .03), ink, [0, -.30, .46], { r: [.5, 0, 0] });
  A(u, cyl(.19, .19, .20, 22), IRON, [0, .42, .30]);
  for (const y of [.37, .47]) F(u, tor(.19, .026), ink, [0, y, .30], { r: [PI / 2, 0, 0], px: 0 });
  A(u, box(.38, .90, .46, .05), f, [0, .96, .30]);
  for (const s of S2) {
    F(u, box(.04, .72, .25, .02), ink, [s * .185, .97, .34]);
    N(u, box(.04, .64, .18, .02), HOT, [s * .195, .97, .34], { e: 1 });
    for (let i = 0; i < 8; i++) N(u, box(.045, .022, .18, .004), i & 1 ? 0xd8fbff : 0x1b8fb4, [s * .197, .715 + i * .073, .34], { e: 1 });
  }
  A(u, box(.13, 1.30, .11, .02), ink, [0, .72, .585]);
  for (let i = 0; i < 9; i++) F(u, box(.17, .06, .08, .01), IRON, [0, .16 + i * .14, .66], { px: k.fine * .6 });
  A(u, box(.30, .78, .13, .02), ink, [0, .94, .03]);
  for (let i = 0; i < 5; i++) N(u, box(.32, .035, .05, .006), IRON, [0, .64 + i * .15, -.03]);
  A(u, C('sunGuM', () => loft([[1.38, .20, .24], [1.44, .23, .27], [1.60, .23, .27], [1.70, .17, .20]].map(r => [...r, .30, 0, 3]), 28)), 0x343944);
  F(u, tor(.12, .035), silver, [0, 1.70, .30], { r: [PI / 2, 0, 0] });
  N(u, cyl(.10, .10, .02, 18), HOT, [0, 1.715, .30], { e: 1 });
};

const gunner = px => {
  const IRON = 0x4a505c, GOLD = 0xc9a04a, CREST = 0xb3262f, b = hero({ ...Y, hi: 0xb98a18 }, { px, belt: 0x6a707c, cap: [Y.ink, Y.ink], collar: 0, wide: .95, swing: [.05, .30], face: 1.10, tall: 5.2, top: 4.75, look: 3.75, padR: [Y.ink, IRON, { rim: IRON }], padL: [Y.white, Y.ink, { rim: Y.ink }] });
  const { k, torso, apron, B, A, F, N, grp } = b, { f, hi, white, silver, ink } = Y;
  crestHelm(k, b.head);
  gorget(k, torso, 'sunGu', ink, IRON, { s: .84, p: [0, 3.07, -.04], lean: .32 });
  const feathers = (id, n, S, w, c, c2, px) => { for (const s of S2) for (let i = 0; i < n; i++) F(torso, edging(`sunGu${id}${s}${i}`, (t, v) => { const [a, y] = S(t, i); return B(s * a, y + v); }, t => [t, 0], w, .06 - .004 * i, 12), i & 1 ? c2 : c, [0, 0, 0], { px }); };
  feathers('W', 6, (t, i) => [.10 + t * (1.02 - .09 * i), 2.81 - .026 * i + t * (.27 - .092 * i) - .04 * Math.sin(t * PI)], .036, CREST, 0x8e1f2a, k.fine * .7);
  feathers('V', 3, (t, i) => [.07 + t * (.92 - .16 * i), 2.93 - .03 * i + t * (.17 - .02 * i)], .026, 0x6a707c, ink, k.fine * .6);
  mark(k, torso, 'sun', .34, ink, [0, 2.80, .635], .06);
  F(torso, edging('sunGuS', (t, v) => B(mix(-.72, .72, t), 2.575 + .03 * Math.sin(t * PI) + v), t => [t, 0], .062, .06, 24), BONE);
  for (let i = -4; i <= 4; i++) { const a = i * .13, p = B(a, 2.60); N(torso, box(.045, i % 3 ? .045 : .07, .01, .002), 0x4a3c30, [p.x + Math.sin(a) * .066, p.y, p.z + Math.cos(a) * .066], { r: [0, a, 0] }); }
  for (let i = 0; i < 3; i++) { const p = B(.86 + i * .13, 2.56 + i * .035); N(torso, box(.035, .11, .04, .012), INK, [p.x * 1.02, p.y, p.z * 1.02], { r: [0, .95, -.5] }); }
  A(torso, C('sunGuP', () => loft([[2.09, .30, .14], [2.12, .33, .17], [2.36, .36, .19], [2.40, .33, .16]].map(r => [...r, .22, 0, 3]), 30)), f, [0, 0, 0], { px: k.fine });
  {
    const m = grp(b.pads[0], padAt(.62, -.02, .09).toArray());
    m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - .62);
    F(m, ext('sunGuQ', [[-.20, .26], [.20, .26], [.22, -.10], [0, -.30], [-.22, -.10]], .06, .015), white, [0, 0, 0], { px });
    for (let x = 0; x < 4; x++) for (let y = 0; y < 3; y++) if ((x + y) & 1) N(m, box(.09, .09, .02, .004), 0x59606c, [(x - 1.5) * .09, .02 - y * .09 + .02, .046]);
    mark(k, m, 'sun', .20, CREST, [0, .15, .05]);
  }
  {
    const p = b.pads[1];
    p.scale.multiplyScalar(1.24);
    [[.115, .024, CREST], [.165, .018, 0xe6b422]].forEach(([y, w, c], i) => N(p, edging('sunGuL' + i, (t, v) => { const a = mix(-1.42, 1.42, t); return padAt(a, -.27 - .09 * Math.cos(a) ** 2 + y + v, .047); }, t => [t, 0], w, .014, 26), c));
    const m = grp(p, padAt(.80, .06, .06).toArray());
    m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - .80);
    m.scale.setScalar(.86);
    F(m, cyl(.185, .185, .05, 30), 0xf3f0e8, [0, .04, .0], { r: [PI / 2, 0, 0], px: 0 });
    F(m, tor(.185, .022), GOLD, [0, .04, .02]);
    mark(k, m, 'sun', .31, GOLD, [0, .05, .05], .06);
    for (const s of S2) wreath(k, m, 'gu', { r: .245, ry: .235, a0: -PI / 2 + s * .10, a1: -PI / 2 + s * 1.75, n: 8, s: .60 }, 0xc9303a, 0x9a2029);
  }
  {
    const o = { f, hi: ink, cuff: f, R: .235, fs: 1.6 }, el = V(-1.14, 2.44, -.04), wr = V(-1.16, 2.04, .24), d = V(-.24, -.84, .48).normalize();
    const h = arm(k, b.arm[0], 'sunGu0', -1, V(-.78, 2.96, 0), el, wr, V(-.2, .5, .8), { ...PD, ...o });
    coilGun(k, frame(b.arm[0], h.position.clone().add(V(-.04, -.02, .04)), d, V(-1, 0, .10)));
    const l = arm(k, b.arm[1], 'sunGu1', 1, V(.78, 2.96, 0), V(1.12, 2.42, .0), V(1.28, 1.96, .20), V(1, .2, .1), { ...PD, ...o });
    F(l, box(.02, .10, .12, .01), hi, [.115, .03, 0], { px: 0 });
    mark(k, grp(b.arm[1], [1.32, 2.23, .37], [-.35, .45, 0]), 'sun', .17, silver);
  }
  {
    const m = grp(torso, [0, 2.01, .43]);
    A(m, cyl(.185, .195, .07, 30), 0x8d939c, [0, 0, 0], { r: [PI / 2, 0, 0], px: k.fine * 1.4 });
    for (const s of S2) wreath(k, m, 'gb', { r: .135, a0: -PI / 2 + s * .12, a1: -PI / 2 + s * 2.7, n: 6, s: .50 }, 0xc9ced4, 0xa3abb4);
    mark(k, m, 'sun', .19, ink, [0, .0, .04]);
    for (const x of [-.40, -.52]) { F(torso, cyl(.065, .065, .24, 14), ink, [x, 1.99, .30 - (x < -.45 ? .10 : 0)], { px }); F(torso, cyl(.04, .04, .08, 10), silver, [x, 2.15, .30 - (x < -.45 ? .10 : 0)]); }
    const S = (u, v) => V((u - .5) * .46 * (1 + .16 * v), 1.93 - 1.22 * v, .40 + .13 * v + .03 * (.3 + v) * Math.sin(u * 14)), c = p => V(0, p.y, -9);
    A(apron, skin('sunGuT', S, 24, 14, .03, c), 0x2a2a33);
    F(apron, edging('sunGuU', S, t => [mix(.03, .97, t), .955], .028, .035, 18, c), IRON, [0, 0, 0], { px: k.fine * .6 });
    const q = grp(apron, [.36, 1.58, .56], [-.08, .10, .10]);
    links(k, q, [V(0, .36, -.04), V(.01, .29, -.02), V(0, .23, 0)], .038, silver);
    A(q, box(.28, .42, .17, .025), GOLD);
    N(q, box(.21, .35, .02, .01), INK, [0, 0, .082]);
    for (const y of [.085, -.085]) { const l = lamp(k, q, .062, 0xe4dcc4, Y.eye); l.position.set(0, y, .095); }
  }
  for (const s of S2) {
    const t = grp(torso, [s * .60, 1.82, .06], [-.04, s * 1.15, s * .22]);
    A(t, ext('sunGuH', [[-.22, .26], [.22, .26], [.25, -.34], [.17, -.46], [-.17, -.46], [-.25, -.34]], .05, .02), ink);
    F(t, box(.36, .05, .08, .01), IRON, [0, .17, 0], { px: 0 });
    mark(k, t, 'sun', .24, silver, [0, -.10, .045]);
  }
  b.knee.forEach((m, i) => {
    A(m, cyl(.285, .305, .09, 32), ink, [0, 0, .14], { r: [PI / 2, 0, 0], px: k.fine * 1.4 });
    if (!i) {
      for (const s of S2) plume(k, m, 'sunGuN', s, { p: [0, -.12, .19], n: 6, a0: 1.42, a1: -.15, l0: .36, l1: .22, w: .034, bow: .3, d: .02, step: .006, px: k.fine * .5 }, GOLD, 0xe0bd6c);
      mark(k, m, 'sun', .22, ink, [0, -.04, .275]);
    } else {
      for (let j = 0; j < 5; j++) { const a = mix(-1.05, 1.05, j / 4); F(m, cyl(.0, .036, .11, 8), silver, [Math.sin(a) * .205, Math.cos(a) * .205, .23], { r: [PI / 2 - .3, 0, 0], px: k.fine * .7 }); }
      mark(k, m, 'sun', .30, 0xc9ced4, [0, -.055, .20], .05);
    }
  });
  {
    const q = b.leg[0].shin.children[0], S = b.leg[0].skin;
    [[.44, .46], [.54, .56]].forEach(([u, v], j) => { const p = S(u, v); F(q, ext('sunGuZ', [[-.03, .22], [.05, .22], [.01, .05], [.07, .06], [-.05, -.24], [-.01, -.02], [-.07, -.03]], .03, .006), 0xc9ced4, [p.x, p.y, p.z + .055], { r: [-.10, (u - .5) * 3, j ? -.1 : .1], px: k.fine * .6 }); });
  }
  return b.root;
};

export const HEROES = { hammer, gauntlet, builder, gunner };
