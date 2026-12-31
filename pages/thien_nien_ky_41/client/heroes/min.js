import { C, box, cyl, ball, tor, ext, loft, INK } from '../kit4.js';
import { V, lin, mix, strap } from '../marine.js';
import { lamp } from '../classes.js';
import { hero, heavy } from '../body.js';
import { PI, S2, arm, bend, basis, edging, flow, halo, hose, ribbon, rope, skin, sunrise } from '../suits.js';
import { chain, grip, hexa } from '../crew.js';
import { badge, kneeRim, mark, onPad, rifle, strips } from '../gear.js';

const BRONZE = { f: 0x945837, hi: 0xc98d5e, white: 0xe6e9ee, silver: 0xb4bcc6, eye: 0xff5a2a };
const AGED = { f: 0x7b5636, hi: 0xb98d5a, silver: 0xb4bcc6, eye: 0x35d6d0 };
const RED = 0xb52a20, STEEL = 0x8b929c, RUST = 0x8c3f1a;

const flip = (s, q) => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q;
const arc = (r0, r1, a0, a1, n = 30, jag = 0) => [...lin(a0, a1, n).map((a, i) => [Math.cos(a) * (r1 - (i & 1) * jag), Math.sin(a) * (r1 - (i & 1) * jag)]), ...lin(a1, a0, n).map(a => [Math.cos(a) * r0, Math.sin(a) * r0])];

const oldHelm = (k, b, { f, hi, eye }) => {
  const { F, N } = k, h = b.head;
  b.helmet({ f, stripe: hi, metal: STEEL, eye });
  h.children.slice(-7).forEach(o => o.removeFromParent());
  for (const [i, s] of [[5, -1], [13, 1]]) {
    h.children[i].children.slice(1).forEach(o => o.removeFromParent());
    F(h, cyl(.058, .062, .17, 18), STEEL, [s * .172, -.215, .275], { r: [1.15, 0, -s * .30], px: k.px * .7 });
    N(h, cyl(.036, .036, .02, 14), INK, [s * .197, -.252, .352], { r: [1.15, 0, -s * .30] });
  }
  F(h, ext('minNose', [[-.045, .06], [.045, .06], [.075, -.06], [.105, -.25], [.07, -.285], [-.07, -.285], [-.105, -.25], [-.075, -.06]], .09, .016), f, [0, 0, .285], { r: [-.06, 0, 0], px: k.px * .8 });
  N(h, ext('minMouth', [[-.030, -.075], [.030, -.075], [.078, -.24], [.05, -.262], [-.05, -.262], [-.078, -.24]], .03, .004), INK, [0, 0, .336], { r: [-.06, 0, 0], e: 1 });
  for (const i of [-1, 0, 1]) N(h, box(.014, .15, .02, .004), hi, [i * .030, -.178, .362], { r: [-.06, 0, i * .12] });
};
const pouch = (k, g, p, r, c, stud) => {
  const q = k.grp(g, p, r);
  k.A(q, box(.24, .28, .17, .03), c);
  k.F(q, box(.26, .12, .19, .03), c, [0, .09, .005]);
  k.N(q, ball(.022, 8), stud, [0, .045, .11]);
};
const carry = (k, b, id, P, { p, d, el, at = .62, ...o }) => {
  const u = rifle(k, b.arm[0], p, d, o);
  u.updateMatrix();
  const hold = (s, e, y, z, D) => {
    const H = V(0, y, z).applyMatrix4(u.matrix), a = H.clone().sub(e).normalize();
    grip(k, b.arm[s > 0 ? 1 : 0], id + s, s, V(s * .78, 2.96, 0), e, H.addScaledVector(a, -.17), D, { f: P.f, hi: P.hi });
  };
  hold(-1, el[0], -.12, -.14, V(0, 0, 1).applyQuaternion(u.quaternion));
  hold(1, el[1], at, -.02, d.clone().normalize());
  b.both();
  return u;
};
const brush = (k, g, id, { r0, r1, a0, a1, d, c, line, n = 22 }) => {
  k.A(g, ext('minBr' + id, arc(r0, r1, a0, a1, n * 2, .035), d, .012), c);
  for (const [i, a] of lin(a0, a1, n).slice(1, -1).entries()) k.N(g, box(.014, (r1 - r0) * (i & 1 ? .92 : .8), d + .035, .003), line, [Math.cos(a) * mix(r0, r1, .5), Math.sin(a) * mix(r0, r1, .5), 0], { r: [0, 0, a - PI / 2] });
};
const hoplite = (k, h, id, { f, hi, eye, gap = .012, bone }) => {
  const { A, F, N, grp } = k;
  N(h, ball(.24, 22), INK, [0, -.06, .02], { s: [.92, 1.28, 1.12] });
  A(h, ball(.27, 30), f, [0, .13, -.03], { s: [.98, .98, 1.16] });
  F(h, strap('minHr', lin(.35, 2.7, 24).map(t => V(0, .13 + .268 * Math.sin(t), -.03 + .318 * Math.cos(t))), lin(.35, 2.7, 24).map(() => V(1, 0, 0)), lin(.35, 2.7, 24).map(t => V(0, Math.sin(t), Math.cos(t))), .040, .032), hi);
  for (const s of S2) {
    const q = grp(h, [0, 0, .335], [0, s * .50, 0]);
    A(q, ext('minCk' + id + s, flip(s, [[gap, -.33], [gap, -.035], [.085, .005], [.19, .045], [.30, .05], [.30, -.24], [.17, -.36], [gap + .05, -.38]]), .045, .014), f);
    F(q, ext('minBw' + s, flip(s, [[0, .02], [.10, .075], [.30, .14], [.30, .20], [.09, .165], [0, .135]]), .07, .012), hi, [0, .012, .005]);
    N(q, ext('minEy' + s, flip(s, [[.035, .0], [.10, .055], [.255, .115], [.25, .065], [.11, .015]]), .03, .004), eye, [0, .002, .0], { e: 1 });
    if (bone === undefined) F(q, ext('minRm' + id + s, flip(s, [[gap, -.33], [gap, -.035], [gap + .030, -.024], [gap + .030, -.33]]), .065, .006), hi, [0, 0, .005], { px: k.fine * .7 });
    A(h, ext('minSd' + s, flip(s, [[-.24, .10], [.10, .10], [.10, -.24], [-.02, -.30], [-.16, -.20]]), .035, .012), f, [s * .262, .0, .03], { r: [0, PI / 2, 0], s: [-s, 1, 1] });
    F(h, cyl(.075, .085, .05, 20), hi, [s * .295, .0, -.02], { r: [0, 0, PI / 2] });
    N(h, cyl(.04, .04, .06, 14), STEEL, [s * .30, .0, -.02], { r: [0, 0, PI / 2] });
  }
  if (bone !== undefined) {
    F(h, box(.17, .26, .05, .03), bone, [0, -.19, .30]);
    N(h, ext('minNs', [[0, .05], [.03, -.03], [0, -.015], [-.03, -.03]], .03, .003), INK, [0, -.095, .322]);
    for (const y of [-.19, -.25]) for (const i of [-1.5, -.5, .5, 1.5]) F(h, box(.029, .048, .03, .007), bone, [i * .032, y, .328], { px: k.fine * .5 });
  }
};
const rosette = (k, g, p, r, s, c, on, n = 12) => {
  const q = k.grp(g, p, r, s);
  k.F(q, cyl(.30, .32, .07, 30), c, [0, 0, 0], { r: [PI / 2, 0, 0], px: k.px * .8 });
  k.N(q, cyl(.25, .25, .08, 28), on, [0, 0, .005], { r: [PI / 2, 0, 0] });
  for (let i = 0; i < n; i++) k.N(q, box(.035, .17, .02, .006), c, [Math.sin(i / n * 2 * PI) * .15, Math.cos(i / n * 2 * PI) * .15, .045], { r: [0, 0, -i / n * 2 * PI] });
  k.F(q, ball(.07, 12), c, [0, 0, .04]);
  return q;
};
const line = (k, g, id, B, path, w, t, c, n = 22, px = k.fine * .7) => {
  const P = lin(0, 1, n).map(q => B(...path(q))), Z = P.map(p => V(p.x, 0, p.z * 1.2).normalize());
  return k.F(g, strap('minLn' + id, P, P.map((p, j) => P[Math.min(j + 1, n)].clone().sub(P[Math.max(j - 1, 0)]).cross(Z[j]).normalize()), Z, w, t), c, [0, 0, 0], { px });
};
const spiral = (u, v, ru, rv, turn, a0) => t => { const a = a0 + turn * t * 8, r = 1 - .82 * t; return [u + Math.cos(a) * ru * r, v + Math.sin(a) * rv * r]; };
const curl = (k, g, id, S, u, v, [ru, rv], turn, c, a0 = 0, w = .020) => k.F(g, edging('minCu' + id, S, spiral(u, v, ru, rv, turn, a0), w, .035, 26), c, [0, 0, 0], { px: k.fine * .6 });

const soldier = px => {
  const P = BRONZE, b = hero(P, { px, belt: 0x5e3a26, padR: [RED, P.hi, { rim: P.f }], padL: [RED, P.hi, { rim: P.f }] }), { k, torso, B, F } = b;
  oldHelm(k, b, P);
  sunrise(k, torso, 'minSo', B, 2.86, P.silver, 6, .66, .20);
  lamp(k, torso, .11, P.silver, P.eye).position.set(0, 2.80, .60);
  onPad(k, b.pads[0], 'min', P.white, .52);
  onPad(k, b.pads[1], 'min', INK, .52);
  for (const [a, s] of [[-.95, 1], [-1.45, .9]]) pouch(k, torso, [Math.sin(a) * .56, 1.92, Math.cos(a) * .50], [0, a, 0], 0x4a5160, P.silver);
  pouch(k, torso, [.44, 1.95, .34], [0, .75, 0], 0x7a5a3a, P.silver);
  const u = carry(k, b, 'minSo', P, { p: V(-.10, 2.44, .70), d: V(1, .10, .24), el: [V(-1.12, 2.40, .10), V(1.16, 2.42, .14)], at: .60, c: RED, metal: P.silver, trim: P.silver, scope: 0, sc: 1.1 });
  k.A(u, box(.20, .56, .30, .03), RED, [0, .74, .13]);
  mark(k, u, 'min', .24, P.white, [.0, .62, .0]).rotation.set(0, PI / 2, 0);
  F(u, box(.24, .16, .20, .02), P.silver, [0, -.18, .14]);
  ribbon(k, b.leg[0].shin, 'minSoP', [V(-.80, .74, .30), V(-.84, .62, .33), V(-.83, .50, .33), V(-.87, .40, .34)], .07, 0xd9c79f);
  F(b.leg[0].shin, cyl(.065, .07, .05, 14), RED, [-.80, .76, .33], { r: [PI / 2, 0, 0] });
  return b.root;
};

const spear = px => {
  const P = AGED, b = heavy(P, { px, belt: 0x5a4022, backpack: 0, tall: 6.1, top: 5.2, swing: [.05, .06], padR: [P.f, P.hi, { fan: [P.hi, 0x9a7a48] }], padL: [0x8a3a1c, P.hi, { rim: P.hi }] }), { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi } = P;
  hoplite(k, b.head, 'Sp', P);
  for (const i of [-1.5, -.5, .5, 1.5]) F(torso, cyl(.036, .036, .13, 12), hi, [i * .078, 2.93, .70], { r: [.2, 0, 0] });
  {
    const g = grp(torso, [0, 3.88, -.02], [-.10, 0, 0]);
    brush(k, g, 'Sp', { r0: .40, r1: 1.0, a0: -.20, a1: PI + .20, d: .16, c: 0x4d5054, line: 0x22252b, n: 30 });
    brush(k, g, 'Sq', { r0: .40, r1: .70, a0: -.12, a1: PI + .12, d: .24, c: 0x6d6f6c, line: 0x33363c, n: 24 });
    A(g, ext('minSpB', [...lin(0, PI, 24).map(a => [Math.cos(a) * .50, Math.sin(a) * .50]), [-.50, -.12], [.50, -.12]], .32, .02), f);
    for (const a of lin(.25, PI - .25, 6)) F(g, cyl(.005, .055, .20, 8), hi, [Math.cos(a) * .56, Math.sin(a) * .56, .13], { r: [0, 0, a - PI / 2], px: k.fine * .8 });
    for (const a of lin(.12, PI - .12, 7)) N(g, ball(.028, 8), hi, [Math.cos(a) * .40, Math.sin(a) * .40, .18]);
  }
  A(b.hood, cyl(.13, .13, .10, 22), hi, [.56, .60, .16], { r: [PI / 2, 0, 0], px: px * .7 });
  sunrise(k, torso, 'minSp', B, 2.72, hi, 5, .50, .16);
  lamp(k, torso, .12, hi, P.eye).position.set(0, 2.62, .68);
  for (const s of S2) line(k, torso, 'SpC' + s, B, spiral(s * .55, 2.52, .15, .085, s, s > 0 ? PI : 0), .020, .04, hi, 26);
  rosette(k, torso, [-.86, 2.86, .62], [-.05, -.45, 0], .95, hi, 0x3a2c1c);
  F(torso, ball(.17, 18), hi, [.74, 2.92, .50], { s: [1, 1, .6], px: px * .8 });
  strips(k, apron, 'minSp', { n: 7, half: .95, y: 1.98, rx: .56, rz: .47, len: .86, w: .19, stud: hi, tip: hi }, 0x9a7040, 0x7a5630);
  F(torso, ext('minSpF', [...lin(.2, PI - .2, 10).map(a => [Math.cos(a) * -.30, -Math.sin(a) * .24 + .06]), [.30, .10], [-.30, .10]].reverse(), .07, .015), hi, [0, 2.06, .47]);
  for (const a of lin(-.9, .9, 6)) N(torso, box(.015, .17, .02, .004), 0x4a3820, [Math.sin(a) * .13, 2.10 - Math.cos(a) * .10, .515], { r: [0, 0, a] });
  flow(k, cape, 'minSp', { x0: -.80, x1: .85, y: 3.30, z: -.96, len: 2.95, dx: 1.55, wide: 1.6, lift: 1.25, out: .30, folds: 2.2, amp: .14, curl: .35 }, RUST, 0x5e2710);
  {
    const D = V(.80, .52, .30).normalize(), w = grip(k, b.arm[0], 'minSp0', -1, V(-1.02, 2.95, 0), V(-1.38, 2.40, .06), V(-1.24, 1.90, .46), D, { r: .20, R: .31, fs: 2.15, f, hi });
    F(w, cyl(.065, .065, 2.7, 14), 0x4a3828, [0, -.10, 0], { px });
    for (let i = 0; i < 5; i++) F(w, tor(.105, .045), hi, [0, .30 + i * .085, 0], { r: [PI / 2, 0, 0] });
    A(w, cyl(.17, .13, .52, 20), f, [0, 1.02, 0]);
    for (const y of [.80, 1.24]) F(w, cyl(.195, .195, .09, 20), hi, [0, y, 0]);
    for (const s of S2) A(w, ext('minSpW' + s, flip(s, [[.05, 1.26], [.20, 1.28], [.30, 1.42], [.27, 1.54], [.20, 1.44], [.13, 1.42], [.09, 1.58]]), .08, .015), hi, [0, 0, 0], { px: px * .7 });
    A(w, ext('minSpL', [[-.07, 1.28], [-.10, 1.52], [-.215, 1.86], [-.19, 2.20], [0, 2.86], [.19, 2.20], [.215, 1.86], [.10, 1.52], [.07, 1.28]], .05, .025), 0x9aa9b8);
    F(w, ext('minSpM', [[-.03, 1.40], [-.045, 1.95], [0, 2.66], [.045, 1.95], [.03, 1.40]], .125, .006), 0x4f7f90, [0, 0, 0], { px: 0 });
    A(w, cyl(.10, .15, .34, 18), f, [0, -1.42, 0]);
    for (const y of [-1.27, -1.58]) F(w, cyl(.165, .165, .07, 18), hi, [0, y, 0]);
    A(w, ball(.15, 18), f, [0, -1.66, 0]);
    hose(k, w, V(.12, .72, .08), V(.36, .95, .12), V(.16, 1.16, .10), .035, [STEEL, 0x3a3f4a], 8);
  }
  {
    const wr = V(1.80, 2.92, .46), n = V(.66, .20, .72).normalize(), g = b.arm[1];
    arm(k, g, 'minSp1', 1, V(1.02, 2.95, 0), V(1.44, 2.62, .06), wr, V(.4, .6, -.5), { r: .20, R: .31, fs: 2.1, f, hi });
    const x = V(0, 1, 0).cross(n).normalize(), q = basis(g, wr.clone().add(V(.14, .22, .12)).addScaledVector(n, .26), x, n.clone().cross(x), n);
    q.rotateZ(-.45);
    const R = 1.06, side = s => lin(-PI / 2, PI / 2, 26).map(a => [s * Math.cos(a) * R, Math.sin(a) * R]).filter(([, y]) => Math.abs(y) > .27), bite = s => lin(PI / 2, -PI / 2, 10).map(a => [s * (R + .02 - Math.cos(a) * .26), -Math.sin(a) * .25]);
    const half = s => { const e = side(s), j = e.findIndex(([, y]) => y > 0); return [...e.slice(0, j), ...bite(s), ...e.slice(j)]; }, o = [...half(1), ...half(-1).reverse()];
    A(q, ext('minSh', o, .10, .03), hi);
    F(q, ext('minSi', o.map(([x0, y]) => [x0 * .86, y * .86]), .15, .02), 0x4a3820, [0, 0, .01]);
    for (const s of S2) {
      for (let i = 0; i < 6; i++) F(q, ext('minSw' + s + i, flip(s, [[.08, -.03], [.16, .06], [.66 - i * .055, .50 - i * .17], [.70 - i * .055, .38 - i * .17], [.18, -.10]]), .05, .012), i & 1 ? f : hi, [0, .06, .10], { px: k.fine * .8 });
      F(q, ext('minSc' + s, flip(s, [[.10, -.30], [.34, -.74], [.48, -.62], [.30, -.38]]), .05, .012), RUST, [0, 0, .09], { px: k.fine * .8 });
    }
    for (let i = 0; i < 12; i++) { const a = (i + .5) / 12 * 2 * PI; N(q, ball(.045, 10), 0xc4682e, [Math.cos(a) * .97, Math.sin(a) * .97, .08]); }
    mark(k, q, 'min', .62, 0xd8b878, [0, .04, .16], .05);
    F(q, box(.12, .70, .10, .03), 0x5a3a22, [0, 0, -.16]);
  }
  for (const i of [0, 1]) {
    const S = b.leg[i].skin, sh = b.leg[i].shin.children[0];
    kneeRim(k, b, i, 'minSp', hi);
    for (const s of S2) curl(k, sh, 'spL' + i + s, S, .5 + s * .10, .30, [.055, .085], s, hi, s > 0 ? PI : 0);
    k.F(sh, edging('minSpV' + i, S, t => [.5, mix(.10, .80, t)], .035, .06, 20), hi);
    for (const s of S2) k.F(sh, edging('minSpX' + i + s, S, t => [.5 + s * .10 * Math.sin(t * 3.1), mix(.48, .84, t)], .022, .05, 18), hi, [0, 0, 0], { px: k.fine * .7 });
  }
  return b.root;
};

const priest = px => {
  const P = { f: 0x6a5a42, hi: 0xa88c5c, silver: 0xb4bcc6, eye: 0x35d6d0 }, BONE = 0xcabd9d, b = hero(P, { px, belt: 0x4a3a28, collar: 0, top: 4.6, tall: 5.4, padR: [P.f, P.hi, { rim: P.hi }], padL: [P.f, P.hi, { rim: P.hi }] }), { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi } = P;
  hoplite(k, b.head, 'Pr', { ...P, gap: .072, bone: BONE });
  {
    const g = grp(b.head, [0, .16, -.06], [0, -PI / 2, 0]);
    brush(k, g, 'Pr', { r0: .24, r1: .68, a0: .75, a1: 3.35, d: .10, c: 0x2b2e34, line: 0x0d0f14, n: 20 });
    A(g, ext('minPrB', arc(.22, .33, .60, 3.3, 22), .14, .012), f, [0, 0, 0], { px: k.px * .7 });
  }
  F(torso, tor(.36, .055), 0x3a3f4a, [0, 3.24, .03], { r: [PI / 2 + .2, 0, 0], s: [1.05, 1, 1] });
  F(torso, box(.13, .62, .10, .04), BONE, [0, 2.72, .57], { r: [-.06, 0, 0] });
  for (const s of S2) for (let i = 0; i < 5; i++) {
    const y = 2.98 - i * .135, w = .040 - .003 * i;
    line(k, torso, 'PrR' + s + i, B, t => [s * mix(.06, 1.12 - i * .06, t), y + .05 * Math.sin(t * 3.1) - .10 * t], w, .07, BONE, 20, k.fine);
  }
  badge(k, torso, 'min', [0, 2.0, .45], .46, { c: hi, on: 0x3a3428, in: BONE });
  A(apron, ext('minPrC', [[-.22, .05], [.22, .05], [.26, -.34], [0, -.56], [-.26, -.34]], .06, .015), f, [0, 1.78, .43], { r: [-.10, 0, 0] });
  F(apron, ext('minPrD', [[-.15, .0], [.15, .0], [.18, -.30], [0, -.45], [-.18, -.30]], .08, .010), hi, [0, 1.78, .43], { r: [-.10, 0, 0], px: 0 });
  F(apron, ext('minPrE', [[-.12, -.02], [.12, -.02], [.15, -.28], [0, -.41], [-.15, -.28]], .10, .008), f, [0, 1.78, .43], { r: [-.10, 0, 0], px: 0 });
  flow(k, cape, 'minPr', { x0: -.95, x1: .62, y: 3.26, z: -.50, len: 2.85, dx: -.62, wide: 1.35, lift: -.35, out: .75, folds: 2.4, amp: .13, curl: .30 }, RUST, 0x54230f);
  {
    const D = V(.74, .62, .16).normalize(), H0 = V(-.55, 2.12, .72), q0 = V(-1.14, 2.38, .06), a0 = H0.clone().sub(q0).normalize();
    const w = grip(k, b.arm[0], 'minPr0', -1, V(-.78, 2.96, 0), q0, H0.clone().addScaledVector(a0, -.17), D, { f, hi });
    const H1 = H0.clone().addScaledVector(D, 1.98).add(V(0, -.10, -.06)), q1 = V(1.22, 2.50, .30), a1 = H1.clone().sub(q1).normalize();
    grip(k, b.arm[1], 'minPr1', 1, V(.78, 2.96, 0), q1, H1.clone().addScaledVector(a1, -.17), D, { f: 0x4a4438, hi });
    F(w, cyl(.085, .085, 1.7, 16), BONE, [0, .70, 0], { px });
    for (let i = 0; i < 7; i++) F(w, cyl(.125, .105, .12, 16), i & 1 ? 0xb8a988 : BONE, [0, .32 + i * .20, 0]);
    F(w, cyl(.07, .07, .5, 14), 0x4a3828, [0, -.25, 0], { px });
    for (const y of [-.36, -.62]) A(w, cyl(.15, .15, .09, 18), hi, [0, y, 0], { px: px * .7 });
    A(w, cyl(.12, .12, .22, 18), f, [0, -.49, 0]);
    A(w, cyl(.12, .01, .36, 12), P.silver, [0, -.84, 0]);
    A(w, box(.34, .62, .30, .04), 0x4a4438, [0, 1.98, .04]);
    for (let i = 0; i < 4; i++) A(w, box(.42, .105, .36, .02), hi, [0, 1.76 + i * .15, .05], { px: px * .7 });
    F(w, cyl(.10, .10, .30, 16), f, [0, 2.38, 0], { px });
    const q = grp(w, [0, 2.86, .02]);
    halo(k, q, [0, .20, 0], .33, hi, 9, .24, { a0: -.35, a1: PI + .35, w: .045, spike: P.silver });
    for (const s of S2) {
      A(q, ext('minPrW' + s, flip(s, [[.05, .20], [.30, .30], [.58, .24], [.60, -.40], [.50, -.46], [.49, -.40], [.40, -.44], [.38, -.36], [.29, -.38], [.27, -.28], [.10, -.26]]), .12, .015), f);
      for (let i = 0; i < 4; i++) F(q, box(.075, .52 - i * .05, .05, .015), i & 1 ? BONE : hi, [s * (.52 - i * .105), -.12 + i * .03, .085], { px: k.fine * .8 });
      F(q, ext('minPrT' + s, flip(s, [[.05, .10], [.30, .20], [.58, .16], [.58, .26], [.30, .32], [.05, .24]]), .08, .012), hi, [0, 0, .07]);
    }
    const l = lamp(k, q, .24, hi, P.eye);
    l.position.set(0, .02, .10);
    chain(k, b.arm[1], bend(H0.clone().addScaledVector(D, 1.45).add(V(.06, -.10, .16)), V(.86, 2.10, 1.20), V(1.34, 2.44, .52), 12), .045, STEEL);
  }
  mark(k, b.knee[0], 'min', .42, BONE, [0, -.02, .20], .05);
  kneeRim(k, b, 0, 'minPr', hi);
  A(b.knee[1], ext('minPrK', [[-.21, -.20], [.21, -.20], [.24, .10], [0, .40], [-.24, .10]], .07, .02), hi, [0, .02, .16], { r: [-.10, 0, 0], px: px * .8 });
  for (const i of [0, 1]) for (const v of [.36, .56, .74]) F(b.leg[i].shin.children[0], edging('minPrS' + i + v, b.leg[i].skin, t => [mix(.27, .73, t), v + (i ? -.10 : .10) * (t - .5) * 2], .022, .045, 22), hi, [0, 0, 0], { px: k.fine * .7 });
  ribbon(k, b.leg[0].shin, 'minPrP', bend(V(-.72, 1.02, .28), V(-.86, .80, .36), V(-.84, .48, .34), 8), .10, 0xc88a4a);
  F(b.leg[0].shin, cyl(.07, .075, .04, 14), RED, [-.72, 1.02, .32], { r: [PI / 2, 0, 0] });
  return b.root;
};

const walker = px => {
  const P = { f: 0x8f5039, hi: 0xc8954c, silver: 0xb4bcc6, eye: 0x3fd07a }, WINE = 0x96242c, GREY = 0x474d55, SOOT = 0x23272d, HIDE = 0xdccbb0;
  const HIP = [.50, 1.92, 0], KNEE = [.62, 1.36, .14], FOOT = [.72, .34, .0];
  const b = hero(P, { px, HIP, KNEE, FOOT, ARM: [1.10, 3.15, 0], hip: 2.1, look: 3.36, size: 1.28, tall: 5.0, top: 4.6, reach: .52, swing: [.05, .10] }), { k, torso, apron, A, F, N, grp } = b, { f, hi } = P;
  torso.clear();
  torso.add(...b.arm, apron, b.cape, b.head);
  for (const l of b.leg) for (const g of [l.thigh, l.shin, l.foot]) g.clear();
  const egg = y => Math.max(.02, 1 - Math.abs((y - 3.02) / .96) ** 2.5) ** .45, B = (a, y, o = 0) => { const p = .90, S = Math.sin(a), K = Math.cos(a), r = egg(y); return V((1.08 * r + o) * Math.sign(S) * Math.abs(S) ** p, y, (.90 * r + o) * Math.sign(K) * Math.abs(K) ** p); };
  const rivets = (g, L, r = .026) => { for (const p of L) N(g, ball(r, 8), hi, p); };
  A(torso, C('minHull', () => loft(lin(-1, 1, 22).map(t => { const y = 3.02 + .955 * Math.sin(t * PI / 2); return [y, 1.08 * egg(y), .90 * egg(y), 0, 0, 2 / .90]; }), 52)), f);
  line(k, torso, 'WaB', B, t => [mix(-PI, PI, t), 2.66], .035, .035, hi, 60);
  for (const s of S2) {
    line(k, torso, 'WaC' + s, B, spiral(s * .62, 2.98, .17, .15, s, s > 0 ? PI : 0), .020, .035, hi, 26);
    line(k, torso, 'WaD' + s, B, spiral(s * .92, 3.24, .13, .12, -s, s > 0 ? 0 : PI), .020, .035, hi, 26);
    line(k, torso, 'WaE' + s, B, t => [s * mix(.46, 1.02, t), 3.02 - .20 * Math.sin(t * PI) + .12 * t], .018, .03, hi);
  }
  for (const y of [2.32, 2.41, 2.50]) N(torso, box(.40, .05, .10, .012), INK, B(0, y, -.02).toArray(), { e: 1 });
  rivets(torso, lin(-1.2, 1.2, 10).map(a => B(a, 2.58, .02).toArray()));
  {
    const g = grp(torso, [0, 3.36, .80]);
    N(g, ball(.42, 26), 0x0d0f18, [0, 0, -.06], { s: [1, 1, .55] });
    A(g, ext('minCowl', arc(.40, .53, -.35, PI + .35, 30), .44, .03), f, [0, 0, .06]);
    F(g, tor(.45, .035, PI), hi, [0, 0, .30]);
    for (const a of lin(.15, PI - .15, 6)) N(g, ball(.030, 8), P.silver, [Math.cos(a) * .47, Math.sin(a) * .47, .31]);
    A(g, box(.44, .16, .34, .03), GREY, [0, .56, .02]);
    for (const x of [-.13, 0, .13]) F(g, cyl(.045, .045, .30, 12), x ? hi : P.silver, [x, .65, .06], { r: [PI / 2, 0, 0] });
    for (const s of S2) A(g, box(.15, .22, .30, .03), GREY, [s * .47, .34, .06], { r: [0, 0, -s * .75], px: px * .7 });
    b.head.position.set(0, 3.34, .86);
    b.head.scale.setScalar(1.02);
    b.helmet({ f: 0xa05c42, stripe: hi, metal: P.silver, eye: P.eye });
    const S = (u, v) => { const a = mix(-1.15, 1.15, u); return V(Math.sin(a) * mix(.46, .40, v), mix(3.12 + .06 * Math.abs(a), 2.84, v), .80 + Math.cos(a) * mix(.42, .26, v)); }, c = p => V(0, p.y, .7);
    A(torso, skin('minBib', S, 34, 10, .05, c), 0xa05c42);
    F(torso, edging('minBibE', S, t => [mix(.02, .98, t), .06], .035, .06, 34, c), hi);
  }
  {
    const r = ribbon(k, torso, 'minWaR', [V(.16, 2.96, 1.16), V(.17, 2.80, 1.10), V(.18, 2.60, 1.04), V(.16, 2.42, .98)], .12, WINE);
    r.position.z = .02;
    lamp(k, grp(torso, [.16, 2.82, 1.15]), .10, hi, P.eye);
    chain(k, torso, bend(V(-.42, 3.06, 1.02), V(-.10, 2.62, 1.34), V(.46, 3.02, 1.00), 14), .036, hi);
    ribbon(k, torso, 'minWaP', bend(V(-.50, 3.02, .92), V(-.58, 2.80, .98), V(-.50, 2.58, .88), 8), .09, HIDE);
    F(torso, cyl(.06, .065, .05, 14), WINE, [-.50, 3.04, .97], { r: [PI / 2, 0, 0] });
  }
  for (const s of S2) {
    const m = q => s < 0 ? [q[1], q[0], q[3], q[2]].map(([x, y, z]) => [-x, y, z]) : q;
    hexa(k, torso, 'minWaS' + s, m([[.84, 3.86, .46], [1.26, 3.66, .34], [1.40, 2.90, .42], [1.00, 2.76, .66]]), m([[.84, 3.88, -.55], [1.26, 3.68, -.50], [1.40, 2.90, -.50], [1.00, 2.80, -.62]]), WINE, hi, .035);
    rivets(torso, [[s * .92, 3.74, .50], [s * 1.20, 3.60, .40], [s * 1.30, 3.02, .47], [s * 1.06, 2.92, .65]]);
    A(torso, cyl(.17, .19, .20, 20), GREY, [s * .44, 3.86, -.55]);
    A(torso, cyl(.135, .135, .46, 20), SOOT, [s * .44, 4.10, -.55]);
    F(torso, cyl(.155, .155, .08, 20), GREY, [s * .44, 4.31, -.55]);
    N(torso, cyl(.10, .10, .02, 16), INK, [s * .44, 4.355, -.55]);
    for (let i = 0; i < 8; i++) for (const y of [4.02, 4.14]) N(torso, ball(.026, 8), 0x7d848c, [s * .44 + Math.sin(i * PI / 4 + y) * .128, y, -.55 + Math.cos(i * PI / 4 + y) * .128]);
    A(torso, box(.42, .80, .26, .06), f, [s * .48, 3.36, -.80], { r: [.06, 0, 0] });
    for (const y of [3.18, 3.34, 3.50]) N(torso, box(.24, .05, .04, .012), INK, [s * .48, y, -.94]);
  }
  A(torso, box(.42, .70, .22, .03), GREY, [0, 3.42, -.88]);
  for (let i = -3; i <= 3; i++) for (const e of S2) N(torso, box(.012, .50, .02, .003), P.silver, [i * .05, 3.42, -1.0], { r: [0, 0, e * .5] });
  A(torso, box(.64, .30, .20, .04), f, [0, 2.78, -.88]);
  for (let i = -3; i <= 3; i++) N(torso, box(.035, .18, .03, .008), INK, [i * .08, 2.78, -.985]);
  A(torso, cyl(.44, .40, .30, 28), SOOT, [0, 2.10, 0]);
  for (const y of [2.02, 2.14]) F(torso, tor(.42, .035), GREY, [0, y, 0], { r: [PI / 2, 0, 0] });
  A(torso, box(.62, .40, .58, .08), GREY, [0, 1.86, 0]);
  A(torso, box(.50, .30, .16, .03), f, [0, 1.92, -.36]);
  for (let i = -2; i <= 2; i++) N(torso, box(.035, .18, .03, .008), INK, [i * .08, 1.92, -.445]);
  A(apron, box(.62, .24, .12, .03), f, [0, 2.00, .44]);
  for (const s of S2) {
    for (let i = 0; i < 4; i++) F(apron, box(.24 - i * .04, .032, .04, .01), hi, [s * (.15 - i * .015), 2.05 - i * .042, .515], { r: [0, 0, s * (.30 - i * .12)], px: k.fine * .6 });
    A(apron, ball(.085, 14), WINE, [s * .30, 1.93, .50], { px: px * .7 });
  }
  strips(k, apron, 'minWa', { n: 6, half: .62, y: 1.90, rx: .46, rz: .44, len: .88, w: .15, bend: .12, tip: hi }, 0x67694f, 0x565a4a);
  for (const s of S2) chain(k, apron, bend(V(s * .30, 1.84, .56), V(s * .16, 1.44, .72), V(0, 1.62, .66), 9), .034, hi);
  chain(k, apron, lin(0, 1, 3).map(t => V(-.30, 1.82 - .26 * t, .58)), .030, hi);
  lamp(k, grp(apron, [-.30, 1.42, .60]), .11, WINE, 0xffb84a);
  {
    const n = V(-.62, .10, .78).normalize(), x = V(0, 1, 0).cross(n).normalize(), q = basis(torso, V(-1.36, 3.46, .60), x, n.clone().cross(x), n), g = b.arm[0];
    A(q, cyl(.66, .66, .10, 44), GREY, [0, 0, 0], { r: [PI / 2, 0, 0] });
    for (let i = 0; i < 28; i++) N(q, ball(.026, 8), SOOT, [Math.sin(i / 28 * 2 * PI) * .61, Math.cos(i / 28 * 2 * PI) * .61, .055]);
    F(q, cyl(.55, .55, .12, 40), WINE, [0, 0, .01], { r: [PI / 2, 0, 0] });
    for (const [r, a0, a1] of [[.52, 0, 2 * PI], [.40, .5, PI - .5], [.40, PI + .5, 2 * PI - .5], [.29, -.9, .9], [.29, PI - .9, PI + .9]]) N(q, ext(`minWaM${r}${a0}`, arc(r - .038, r, a0, a1 - .001, 30), .03, .006), hi, [0, 0, .08]);
    mark(k, q, 'min', .40, hi, [0, .02, .085]);
    const H = (u, v) => { const a = mix(-2.75, -.75, u), r = .60 + .10 * Math.sin(v * 3), e = v ** 1.3; return V(Math.cos(a) * r * (1 - .15 * e) - .30 * e, Math.sin(a) * r * .75 + .12 - (.62 + .10 * Math.sin(u * 17)) * e, .12 + .10 * Math.sin(v * PI) + .05 * Math.sin(u * 13 + v * 3) * (.3 + v)); };
    A(q, skin('minHide', H, 44, 16, .04, V(0, 0, -4)), HIDE);
    rope(k, q, lin(-2.5, -.9, 20).map(a => V(Math.cos(a) * .60, Math.sin(a) * .50 + .10, .24)), .035, hi, 0x8a5f2c);
    k.ribs(g, 'minWa0', V(-1.10, 3.10, 0), V(-1.42, 2.66, .06), .20, 5);
    A(g, box(.40, .40, .44, .05), f, [-1.44, 2.62, .10], { r: [.2, 0, 0] });
    F(g, box(.42, .10, .46, .02), hi, [-1.44, 2.70, .10], { r: [.2, 0, 0] });
    const u = basis(g, V(-1.44, 2.36, .42), ...(d => { const X = V(0, 1, 0).cross(d).normalize(); return [X, d.clone().cross(X), d]; })(V(-.10, -.30, .95).normalize())), o = [...lin(0, PI, 12).map(a => [Math.cos(a) * .21, Math.sin(a) * .21 + .15]), ...lin(PI, 2 * PI, 12).map(a => [Math.cos(a) * .21, Math.sin(a) * .21 - .15])];
    A(u, ext('minGun', o, .86, .03), GREY);
    A(u, ext('minGunF', o.map(([x0, y]) => [x0 * 1.10, y * 1.07]), .16, .02), hi, [0, 0, .40]);
    N(u, ext('minGunI', o.map(([x0, y]) => [x0 * .78, y * .86]), .10, .01), SOOT, [0, 0, .46]);
    for (const y of [-.15, .15]) { F(u, cyl(.115, .115, .22, 20), P.silver, [0, y, .48], { r: [PI / 2, 0, 0] }); N(u, cyl(.080, .080, .02, 18), INK, [0, y, .595], { r: [PI / 2, 0, 0], e: 1 }); }
    hose(k, g, V(-1.55, 2.46, -.02), V(-1.75, 2.90, -.10), V(-1.24, 3.10, -.05), .05, [GREY, SOOT], 12);
  }
  {
    const g = b.arm[1], S0 = V(1.18, 3.16, 0), E = V(1.62, 2.86, .06), W = V(1.92, 2.54, .42), d = W.clone().sub(E).normalize();
    k.ribs(g, 'minWa1', S0, E, .24, 6);
    k.limb(g, 'minWa1s', S0.clone().lerp(E, .30), E.clone().addScaledVector(E.clone().sub(S0).normalize(), .06), [[0, .25, .25], [.3, .32, .33], [.8, .33, .34], [1, .27, .27]].map(r => [...r, 0, 0, 2.6]), f);
    A(g, ball(.27, 22), GREY, E.toArray());
    k.limb(g, 'minWa1f', E.clone().addScaledVector(d, .06), W, [[0, .24, .25], [.2, .33, .34], [.85, .37, .38], [1, .34, .35]].map(r => [...r, 0, 0, 3]), f);
    k.limb(g, 'minWa1c', W.clone().addScaledVector(d, -.12), W.clone().addScaledVector(d, .04), [[0, .39, .40], [.2, .42, .43], [.8, .42, .43], [1, .39, .40]].map(r => [...r, 0, 0, 3]), hi, { px: k.fine });
    const X = V(0, 1, 0).cross(d).normalize(), h = basis(g, W.clone().addScaledVector(d, .16), X, d.clone().cross(X), d);
    A(h, box(.62, .46, .30, .06), GREY);
    for (let i = 0; i < 4; i++) {
      const c = grp(h, [-.27 + i * .18, .10, .10], [.34, (i - 1.5) * .17, 0]);
      A(c, box(.165, .22, .30, .03), WINE, [0, .04, .04], { px: px * .7 });
      F(c, box(.18, .06, .32, .015), hi, [0, .15, .04]);
      A(c, ext('minClaw', [[0, .10], [.30, .15], [.62, .10], [.92, -.14], [.56, -.06], [.28, -.07], [0, -.10]], .06, .02), SOOT, [0, .0, .14], { r: [0, -PI / 2, 0], px: px * .8 });
      N(c, ext('minClawE', [[.10, -.05], [.56, -.035], [.90, -.13], [.56, -.06], [.28, -.075], [.10, -.09]], .11, .004), P.silver, [0, .0, .14], { r: [0, -PI / 2, 0] });
    }
    const t = grp(h, [.0, -.18, .06], [.75, 0, 0]);
    A(t, ext('minClaw', [[0, .10], [.30, .15], [.62, .10], [.92, -.14], [.56, -.06], [.28, -.07], [0, -.10]], .06, .02), SOOT, [0, 0, .06], { r: [0, -PI / 2, PI], s: .72, px: px * .8 });
    ribbon(k, g, 'minWaQ', bend(W.clone().add(V(-.06, -.36, .10)), W.clone().add(V(-.10, -.66, .16)), W.clone().add(V(.02, -.86, .10)), 7), .09, HIDE);
  }
  for (const [i, s] of S2.entries()) {
    const { thigh, shin, foot } = b.leg[i], H = V(s * HIP[0], HIP[1], HIP[2]), K = V(s * KNEE[0], KNEE[1], KNEE[2]), T0 = V(s * FOOT[0], FOOT[1], FOOT[2]);
    A(thigh, box(.42, .46, .60, .08), f, [H.x + s * .10, H.y + .02, H.z]);
    F(thigh, box(.44, .08, .62, .02), hi, [H.x + s * .10, H.y - .15, H.z]);
    A(thigh, cyl(.20, .20, .10, 24), GREY, [H.x + s * .34, H.y, H.z], { r: [0, 0, PI / 2], px: px * .7 });
    F(thigh, cyl(.09, .09, .14, 16), hi, [H.x + s * .36, H.y, H.z], { r: [0, 0, PI / 2] });
    k.limb(thigh, 'minWaT' + s, H.clone().add(V(0, -.10, 0)), K, [[0, .22, .24], [.5, .24, .25], [1, .20, .22]].map(r => [...r, 0, 0, 3]), GREY);
    for (const e of S2) k.limb(thigh, `minWaP${s}${e}`, H.clone().add(V(e * .15, -.12, .20)), K.clone().add(V(e * .15, .02, .16)), [[0, .045, .045], [.5, .045, .045], [.52, .065, .065], [1, .065, .065]].map(r => [...r, 0, 0, 2]), P.silver, { px: k.fine });
    A(thigh, cyl(.23, .23, .56, 26), GREY, K.toArray(), { r: [0, 0, PI / 2] });
    for (const e of S2) F(thigh, cyl(.13, .13, .62, 18), hi, K.toArray(), { r: [0, 0, PI / 2] });
    const q = grp(shin, T0.toArray(), [0, s * .20, 0]);
    A(q, C('minShin', () => loft([[-.16, .43, .46, .0], [-.10, .46, .49, .0], [.25, .44, .46, .02], [.62, .38, .40, .05], [.88, .32, .34, .10], [.96, .28, .29, .10]].map(r => [...r, 0, 3.4]), 44)), f);
    F(q, C('minShinB', () => loft([[-.17, .455, .485], [-.15, .485, .515], [-.05, .485, .515], [-.03, .46, .49]].map(r => [...r, 0, 0, 3.4]), 44)), hi);
    F(q, ext('minShinR', [[-.20, .78], [.20, .78], [.27, .06], [-.27, .06]], .05, .015), WINE, [0, 0, .455], { r: [-.13, 0, 0] });
    for (const e of S2) F(q, ext('minShinE' + e, flip(e, [[.19, .80], [.24, .80], [.315, .03], [.26, .03]]), .08, .012), hi, [0, 0, .455], { r: [-.13, 0, 0], px: k.fine * .7 });
    const m = grp(q, [0, 1.02, .30], [-.22, 0, 0]);
    if (i) {
      A(m, cyl(.34, .36, .12, 32), f, [0, -.02, .06], { r: [PI / 2, 0, 0] });
      F(m, tor(.31, .035), hi, [0, -.02, .12]);
      F(m, cyl(.25, .25, .14, 28), WINE, [0, -.02, .07], { r: [PI / 2, 0, 0] });
      mark(k, m, 'min', .36, hi, [0, -.02, .15]);
    } else {
      A(m, ext('minWaK', [[-.22, .26], [.22, .26], [.30, .04], [.22, -.30], [-.22, -.30], [-.30, .04]], .16, .04), WINE, [0, 0, .06]);
      A(m, ext('minWaL', [[-.12, .10], [0, .34], [.12, .10], [.09, -.06], [-.09, -.06]], .10, .02), SOOT, [0, .04, .17], { px: px * .7 });
      ribbon(k, m, 'minWaO', [V(-.32, -.10, .20), V(-.12, -.15, .24), V(.12, -.14, .24), V(.32, -.08, .20)], .07, HIDE);
    }
    const g = grp(foot, [T0.x, 0, T0.z], [0, s * .20, 0]);
    A(g, box(.84, .16, 1.10, .04), SOOT, [0, .09, .08]);
    A(g, hexaBox(), f, [0, .16, .10]);
    for (const [w, y, z] of [[.56, .26, .52], [.50, .36, .44], [.44, .45, .36]]) F(g, box(w, .10, .22, .02), hi, [0, y, z], { r: [.35, 0, 0], px: px * .7 });
    rivets(g, [[-.33, .20, .60], [.33, .20, .60]]);
  }
  return b.root;
};
const hexaBox = () => C('minToe', () => loft([[0, .42, .56], [.06, .42, .56], [.20, .38, .50], [.36, .28, .34], [.42, .22, .26]].map(r => [...r, 0, 0, 5]), 40));

export const HEROES = { soldier, spear, priest, walker };
