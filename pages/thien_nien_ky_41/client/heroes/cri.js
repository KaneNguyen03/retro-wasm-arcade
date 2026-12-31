import { C, box, cyl, ball, tor, ext, loft, mat, INK } from '../kit4.js';
import { V, lin, mix, helmet, padAt } from '../marine.js';
import { lamp } from '../classes.js';
import { hero } from '../body.js';
import { PI, S2, arm, bend, cut, edging, frame, hose, laurel, parchment, pistol, ribbon, rope, sunrise, tabard } from '../suits.js';
import { chain, grip, PD } from '../crew.js';
import { banner, book, fur, gorget, mark, onPad, shaft, shinBand, strips, tassel } from '../gear.js';

const RED = 0xb8281f, EDGE = 0xd4482f, WINE = 0x8e2420, GOLD = 0xc9a050, SILVER = 0xa9b2bb, IRON = 0x5f636b, BLACK = 0x23262e, CREAM = 0xdccfae;
const flip = (s, q) => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q;
const LEAF = [[0, -.02], [.030, .03], [.026, .08], [0, .125], [-.026, .08], [-.030, .03]];

const paint = (g, from, to) => { g.traverse(o => { if (o.isMesh && o.material === mat(from)) o.material = mat(to); }); return g; };
const hold = (k, g, id, s, sh, el, wr, D, o) => {
  const w = grip(k, g, id, s, sh, el, wr, D, o);
  paint(g.children.at(-2), o.f, RED);
  return w;
};
const stump = (k, g, ...o) => g.remove(arm(k, g, ...o));
const gem = (k, g, p, r, c = 0xc4231c, ring = SILVER) => {
  const q = k.grp(g, p);
  k.F(q, cyl(r * 1.45, r * 1.5, .04, 18), ring, [0, 0, 0], { r: [PI / 2, 0, 0], px: k.fine * .8 });
  k.N(q, ball(r, 14), c, [0, 0, .02], { s: [1, 1, .7] });
  k.N(q, ball(r * .3, 8), 0xffd8cc, [-r * .3, r * .35, .02 + r * .6], { e: 1 });
  return q;
};
const wreath = (k, g, c, r, n = 7, top = 1.15) => {
  for (const s of S2) for (let i = 0; i < n; i++) for (const e of [-1, 1]) {
    const a = mix(-1.35, top, i / (n - 1)), z = r * 1.9;
    k.F(g, ext('criLeaf', LEAF, .035, .008), c, [s * Math.cos(a) * r * (1 + e * .10), Math.sin(a) * r * (1 + e * .10), 0], { r: [0, 0, s * (a + (e > 0 ? -.55 : .55))], s: [z, z, 1], px: k.fine * .5 });
  }
};
const mitt = (k, g, p, Y, Z, s, { t = 1, point = 0, cuff = 1 } = {}) => {
  const q = frame(g, p, Y, Z), { A, F } = k, B = (w, h, d, at, r = [0, 0, 0], c = RED) => F(q, box(w, h, d, .045), c, at, { r, px: k.px * .75 });
  q.scale.setScalar(s);
  if (cuff) {
    A(q, C('criMitC', () => loft([[-.38, .27, .25], [-.32, .33, .30], [-.10, .33, .30], [.06, .29, .25]].map(r => [...r, 0, 0, 3]), 36)), RED);
    F(q, C('criMitR', () => loft([[-.44, .30, .28], [-.41, .365, .335], [-.33, .365, .335], [-.30, .32, .29]].map(r => [...r, 0, 0, 3]), 36)), EDGE);
  }
  A(q, box(.76, .48, .42, .12), RED, [0, .24, 0]);
  B(.62, .30, .10, [0, .24, -.23], [0, 0, 0], EDGE);
  for (let i = 0; i < 4; i++) {
    const x = t * (1.5 - i) * .188;
    if (point && !i) {
      B(.185, .30, .24, [x, .56, .02], [-.05, 0, 0]);
      B(.170, .30, .21, [x, .84, .02], [.10, 0, 0]);
      B(.150, .24, .17, [x, 1.09, .06], [.22, 0, 0]);
      continue;
    }
    B(.176, .24, .36, [x, .51, .06], [.22, 0, 0]);
    B(.168, .28, .20, [x, .40, .30], [-.12, 0, 0]);
    B(.156, .17, .20, [x, .18, .27], [.25, 0, 0]);
  }
  B(.21, .34, .24, [t * .41, .12, .12], [.35, 0, -t * .30]);
  B(.19, .30, .20, [t * .28, .06, .36], [.1, 0, t * .95]);
  return q;
};
const onShin = (k, b, i, u, v, o = .05) => {
  const S = b.leg[i].skin, p = S(u, v), n = V(p.x, 0, p.z).normalize(), m = k.grp(b.leg[i].shin.children[0], p.addScaledVector(n, o).toArray());
  m.quaternion.setFromUnitVectors(V(0, 0, 1), n);
  return m;
};
const colours = (k, g, id, { w, h, c, rim, sun, inner }) => {
  const { F, N, grp } = k;
  banner(k, g, id, { w, h, c, trim: rim, bar: IRON, tails: inner ? 0 : 2 });
  const m = grp(g, [0, -h * .47, .09]), z = w * .34;
  if (inner) for (const s of S2) {
    F(g, box(.075, h * .76, .05, .015), inner, [s * w * .36, -h * .46, .06], { px: k.fine * .7 });
    F(g, box(w * .72, .075, .05, .015), inner, [0, -h * .46 + s * h * .38, .06], { px: k.fine * .7 });
  }
  if (sun) {
    F(m, ext('criSun', lin(0, 2 * PI, 24).slice(0, -1).map((a, i) => [Math.sin(a) * (i & 1 ? .74 : 1.12), Math.cos(a) * (i & 1 ? .74 : 1.12)]), .05, .02), sun, [0, 0, 0], { s: [z, z * 1.12, 1] });
    N(m, cyl(.66, .66, .06, 28), c, [0, 0, .02], { r: [PI / 2, 0, 0], s: [z, 1, z * 1.12] });
  }
  mark(k, m, 'cri', w * (sun ? .50 : .62), RED, [0, 0, .06]);
  return m;
};

const soldier = px => {
  const P = { f: 0x1f5488, hi: 0x3f83bd, gold: GOLD, silver: SILVER }, { f, hi } = P, GREEN = 0x3c9a5c, HOT = 0x7be03a;
  const b = hero(P, { px, belt: f, wide: .7, swing: [.05, .14], tall: 6.5, padL: [f, hi, { fan: [GOLD, CREAM] }] });
  const { k, torso, A, F, N, grp } = b, { knee, leg } = b;
  {
    const h = helmet(f, { px, trim: hi, eye: HOT, keel: null, filters: 0 });
    h.scale.set(1.12, 1.10, 1.24);
    h.children[3].material = mat(RED);
    b.head.add(h);
    F(h, cyl(.050, .075, .09, 14), f, [0, .285, .06], { r: [.2, 0, 0] });
    for (const s of S2) {
      F(h, ext('criSoC' + s, flip(s, [[-.12, .085], [.075, .115], [.085, -.03], [.02, -.17], [-.09, -.14]]), .035, .010), RED, [s * .176, -.10, .212], { r: [0, s * .82, 0] });
      for (const i of [0, 1]) N(h, box(.018, .12 - i * .03, .02, .006), INK, [s * (.155 + i * .045), -.115 + i * .012, .262 - i * .045], { r: [0, s * .82, s * .12] });
    }
  }
  {
    const col = [0x8d8a84, 0x4a4a4c];
    for (const s of S2) {
      hose(k, torso, V(s * .44, 3.13, .22), V(s * .40, 3.02, .66), V(s * .11, 2.76, .61), .080, col, 10);
      F(torso, box(.20, .16, .14, .03), f, [s * .15, 2.75, .60], { r: [0, s * .2, s * .75], px });
    }
    hose(k, torso, V(0, 3.08, .46), V(0, 2.98, .60), V(0, 2.82, .60), .065, col, 5);
    A(torso, box(.26, .20, .16, .04), f, [0, 2.70, .60]);
    F(torso, box(.13, .09, .18, .02), hi, [0, 2.70, .61]);
    hose(k, torso, V(0, 2.58, .56), V(0, 2.40, .52), V(0, 2.20, .42), .055, col, 6);
  }
  A(torso, box(.36, .28, .14, .05), f, [0, 2.02, .42]);
  F(torso, cyl(.10, .10, .06, 20), hi, [0, 2.02, .50], { r: [PI / 2, 0, 0] });
  N(torso, ball(.06, 14), f, [0, 2.02, .53]);
  {
    const q = grp(torso, [.42, 1.93, .36], [-.05, .5, .1]);
    F(q, box(.23, .23, .07, .03), GOLD);
    N(q, ball(.065, 12), 0xf2ead6, [0, 0, .04], { s: [1, 1, .6] });
  }
  for (const [x, z] of [[-.44, .34], [-.56, .16]]) {
    F(torso, cyl(.095, .095, .28, 14), 0x4d8a5e, [x, 2.02, z]);
    for (const y of [-.06, .04]) N(torso, cyl(.102, .102, .035, 14), 0x9ccfa2, [x, 2.02 + y, z]);
  }
  F(torso, ball(.15, 16), 0x8a3a30, [-.60, 2.02, -.10], { s: [.8, 1, 1] });
  parchment(k, torso, 'criSoP', bend(V(.40, 2.78, .52), V(.44, 2.60, .58), V(.34, 2.40, .50), 6), .07);
  {
    const g = b.arm[0], sh = V(-.78, 2.98, 0), el = V(-1.24, 3.22, .04), wr = V(-1.04, 3.84, .20), d = wr.clone().sub(el).normalize();
    paint(arm(k, g, 'criSo0', -1, sh, el, wr, V(-.35, 0, -1), { ...PD, fs: 2.0, R: .25, f, hi, cuff: GOLD }), f, RED);
    b.pads[0].rotation.z -= .42;
    const e = grp(g, el.clone().addScaledVector(d, .30).add(V(-.10, 0, .24)).toArray(), [0, -.4, -.1]);
    mark(k, e, 'cri', .36, GOLD);
    const q = grp(g, wr.clone().add(V(.48, .86, .06)).toArray(), [-.04, .10, -.26], 1.10);
    A(q, C('criOrc', () => loft([[-.30, .20, .22, .03], [-.12, .29, .30, .03], [.08, .31, .31, .0], [.24, .24, .25, -.03], [.33, .10, .12, -.04]].map(r => [...r, 0, 2.3]), 32)), GREEN);
    F(q, box(.44, .10, .14, .04), GREEN, [0, .11, .26], { r: [.15, 0, 0] });
    F(q, ball(.065, 12), GREEN, [0, .01, .33], { s: [1.2, .9, 1] });
    for (const s of S2) {
      N(q, ball(.042, 10), 0xffd23a, [s * .115, .04, .30], { e: 1, s: [1.2, .7, .6] });
      F(q, ext('criOrE' + s, flip(s, [[0, -.07], [.26, .09], [.05, .10]]), .05, .015), GREEN, [s * .28, .06, -.02], { r: [0, -s * .3, 0] });
      F(q, cyl(.004, .042, .22, 8), 0xf2ead6, [s * .17, -.09, .36], { r: [.1, 0, -s * .15] });
      F(q, cyl(.004, .030, .13, 8), 0xf2ead6, [s * .06, -.12, .39]);
      A(q, ext('criOrC' + s, flip(s, [[.20, -.34], [.40, -.26], [.42, .16], [.30, .04]]), .34, .02), 0x77716c, [0, 0, .02]);
    }
    A(q, C('criOrJ', () => loft([[-.42, .24, .24], [-.36, .32, .34], [-.17, .36, .38], [-.14, .33, .35]].map(r => [...r, .02, 0, 3]), 32)), 0x77716c);
    for (const a of [-.9, -.3, .3, .9]) N(q, ball(.028, 8), 0xc9c4bc, [Math.sin(a) * .36, -.26, .02 + Math.cos(a) * .38]);
  }
  {
    const g = b.arm[1], d = V(.50, .02, .86).normalize(), el = V(1.20, 2.52, .10), wr = V(1.36, 2.48, .60);
    paint(arm(k, g, 'criSo1', 1, V(.78, 2.96, 0), el, wr, V(.6, .2, -.4), { ...PD, f, hi, cuff: f }), f, RED);
    const u = frame(g, wr.clone().addScaledVector(d, .24).add(V(.02, .08, 0)), d, V(0, 1, 0));
    u.scale.setScalar(1.12);
    A(u, box(.22, .72, .26, .04), WINE, [0, .10, 0]);
    N(u, cyl(.115, .115, .56, 18), 0xb6ff6a, [0, .06, .20], { e: 1 });
    for (let i = 0; i < 5; i++) F(u, cyl(.135, .135, .05, 18), 0x58b82c, [0, -.18 + i * .12, .20], { px: k.fine * .7 });
    F(u, box(.12, .66, .07, .02), 0x58b82c, [0, .06, .33]);
    A(u, box(.30, .58, .36, .07), 0x77716c, [0, .70, .06]);
    for (const s of S2) for (const y of [.54, .70, .86]) N(u, box(.04, .08, .20, .02), INK, [s * .145, y, .06]);
    for (const y of [.54, .70, .86]) N(u, box(.16, .08, .04, .02), INK, [0, y, .235]);
    A(u, cyl(.13, .15, .14, 18), 0x77716c, [0, 1.05, .06]);
    N(u, cyl(.085, .085, .02, 16), INK, [0, 1.125, .06]);
    F(u, box(.12, .16, .28, .03), BLACK, [0, -.02, -.20]);
    hose(k, u, V(0, .80, -.14), V(0, .30, -1.05), V(0, -.42, -.10), .058, [0x8d8a84, 0x4a4a4c], 18);
  }
  {
    const w = grp(torso, [-1.42, 2.36, -1.0], [-.04, 0, .13]);
    F(torso, box(1.10, .13, .13, .03), IRON, [-.98, 2.96, -.95], { px });
    A(w, cyl(.10, .10, .30, 14), IRON, [0, .60, 0]);
    F(w, cyl(.05, .05, 2.95, 12), 0x8b8f96, [0, 1.80, 0], { px });
    const q = grp(w, [0, 3.05, .06]);
    const m = colours(k, q, 'criSo', { w: 1.22, h: 2.30, c: 0x245f9a, rim: 0xb9b48a, sun: 0xd9bf74 });
    for (const s of S2) {
      tassel(k, q, [s * .46, -.04, .12], { s: .85, len: .22, c: GOLD, c2: 0x8a6a30, r: [0, 0, s * .15] });
      F(q, ball(.07, 12), RED, [s * .52, -.05, .10]);
    }
    rope(k, q, lin(-1, 1, 22).map(t => V(t * .50, -.10 - .13 * (1 - t * t), .12)), .036, GOLD, 0x8a6a30);
    chain(k, q, lin(-1, 1, 13).map(t => V(t * .48, -1.42 - .22 * (1 - t * t), .13)), .040, SILVER);
    ribbon(k, q, 'criSoB', bend(V(-.42, -1.84, .13), V(0, -1.76, .16), V(.42, -1.84, .13), 10), .085, 0xd8c9c0);
    ribbon(k, q, 'criSoT', bend(V(-.42, -.46, .13), V(0, -.26, .16), V(.42, -.46, .13), 10), .085, 0xd8c9c0);
    const e = grp(q, [0, .36, -.02]);
    F(e, cyl(.20, .20, .07, 22), 0x8b8f96, [0, 0, 0], { r: [PI / 2, 0, 0], px });
    mark(k, e, 'cri', .28, RED, [0, 0, .05]);
    for (const s of S2) for (let i = 0; i < 4; i++) F(e, ext('criSoW' + i + s, flip(s, [[.14, -.02], [.56 - i * .08, .12], [.52 - i * .08, .02], [.14, -.08]]), .04, .01), 0x8b8f96, [0, .12 - i * .065, 0]);
    m.position.y -= .06;
  }
  for (const [i, y] of [[0, 1.50], [1, 1.40], [2, 1.31]]) F(leg[0].thigh, tor(.262, .060), i & 1 ? 0xb03a2e : WINE, [-.39 - i * .025, y, .09 + i * .01], { r: [PI / 2 + .15, .30 - i * .14, 0] });
  for (let i = 0; i < 4; i++) N(leg[1].thigh, box(.15, .030, .03, .008), INK, [.36 + i * .028, 1.62 - i * .065, .335 + i * .006], { r: [-.1, .2, -.25] });
  mark(k, onShin(k, b, 0, .5, .40), 'cri', .34, RED);
  chain(k, leg[0].shin.children[0], lin(-1, 1, 11).map(t => leg[0].skin(.5 + t * .15, .74 - .34 * t * t).multiply(V(1.12, 1, 1.12))), .036, GOLD);
  {
    const L = lamp(k, onShin(k, b, 1, .5, .33), .085, GOLD, HOT);
    L.position.z = .02;
    shinBand(k, b, 1, 'criSo', 0xd8c9c0, .60, .20);
    shinBand(k, b, 1, 'criSp', 0xc4b3aa, .72, .15);
    for (const u of [.36, .66]) F(onShin(k, b, 1, u, .50, .06), cyl(.062, .070, .06, 12), RED, [0, 0, 0], { r: [PI / 2, 0, 0] });
  }
  for (const m of knee) m.position.y -= .03;
  return b.root;
};

const fist = px => {
  const P = { f: 0x1b4676, hi: 0x3a86c4, gold: GOLD, silver: SILVER }, { f, hi } = P, ROPE = 0xb33a30;
  const b = hero(P, { px, belt: 0x9c2a22, collar: 0, wide: .95, size: 1.04, swing: [.06, .05], tall: 7.2 });
  const { k, torso, apron, B, A, F, N, grp } = b;
  gorget(k, torso, 'cri', f, hi, { p: [0, 3.02, -.04], s: .94 });
  b.head.position.y += .06;
  b.helmet({ f, stripe: f, metal: SILVER, eye: 0xff4a2a });
  {
    laurel(k, grp(b.head, [0, -.02, -.01], [-.12, 0, 0], 1.26), SILVER);
    gem(k, b.head, [0, .245, .245], .055, 0xd8351f);
    F(b.head, ext('criFiN', [[-.022, .075], [.022, .075], [.066, -.07], [-.066, -.07]], .05, .008), INK, [0, -.150, .335], { r: [-.09, 0, 0] });
    for (const s of S2) hose(k, b.head, V(s * .23, -.10, .14), V(s * .25, -.20, .34), V(s * .10, -.215, .37), .040, [SILVER, IRON], 6);
  }
  const cord = (y, dip, z) => rope(k, torso, lin(-1, 1, 32).map(t => B(t * 1.08, y - dip * (1 - t * t)).add(V(Math.sin(t) * .06, 0, z))), .060, ROPE, 0x7a1f1c);
  cord(3.12, .22, .11);
  cord(3.06, .36, .08);
  sunrise(k, torso, 'criFi', B, 2.60, SILVER, 5, .60, .12);
  N(torso, ext('criFiD', [[0, .10], [.07, 0], [0, -.12], [-.07, 0]], .06, .01), SILVER, [0, 2.56, .57]);
  {
    const q = grp(torso, [-.50, 2.94, .60], [-.05, -.45, 0]);
    A(q, box(.24, .28, .09, .03), GOLD);
    gem(k, q, [0, 0, .06], .055, 0xd8351f, 0x8a6a30);
    tassel(k, q, [-.06, -.12, .02], { len: .20, s: 1.15, c: ROPE, c2: 0x7a1f1c, r: [0, 0, -.18] });
    tassel(k, q, [.07, -.12, .04], { len: .30, s: 1.15, c: ROPE, c2: 0x7a1f1c, r: [0, 0, .05] });
  }
  {
    const g = b.arm[0], el = V(-1.16, 2.84, .16), wr = V(-1.60, 2.68, .46), d = wr.clone().sub(el).normalize();
    stump(k, g, 'criFi0', -1, V(-.78, 2.96, 0), el, wr, V(0, 1, 0), { ...PD, R: .27, f: RED, hi: f, cuff: EDGE });
    A(g, ball(.215, 22), f, el.clone().addScaledVector(d, -.05).toArray());
    const m = mitt(k, g, wr.clone().addScaledVector(d, .20), V(-.72, -.36, .58), V(-.12, -.80, -.55), 1.12, { t: -1, point: 1 });
    for (const s of S2) for (let i = 0; i < 5; i++) F(m, ext('criLeaf', LEAF, .035, .008), GOLD, [s * .045, -.30 + i * .105, -.325 + i * .012], { r: [0, 0, -s * .85], s: [1.5, 1.5, 1.4], px: k.fine * .6 });
    for (const [x, y] of [[-.10, .14], [.10, .14], [0, .26]]) F(m, ball(.075, 12), SILVER, [x, y, -.28], { px: k.fine * .7 });
  }
  {
    const g = b.arm[1], el = V(1.24, 2.76, .10), wr = V(1.42, 2.88, .58), d = V(.30, .02, .95).normalize();
    paint(arm(k, g, 'criFi1', 1, V(.78, 2.96, 0), el, wr, V(.3, 1, 0), { ...PD, R: .23, f, hi, cuff: RED }), f, RED);
    const u = frame(g, wr.clone().add(V(.02, .30, .02)), d, V(0, 1, 0));
    A(u, box(.46, .74, .32, .05), BLACK, [0, .06, 0]);
    F(u, box(.50, .16, .36, .03), IRON, [0, -.18, 0]);
    F(u, box(.16, .52, .10, .02), IRON, [0, .06, .18]);
    F(u, box(.12, .14, .12, .02), BLACK, [0, .22, .26]);
    for (const s of S2) {
      for (const y of [.10, .20, .30]) N(u, box(.02, .045, .22, .006), INK, [s * .232, y, 0]);
      A(u, cyl(.118, .118, .30, 20), SILVER, [s * .125, .54, 0]);
      F(u, tor(.105, .024), SILVER, [s * .125, .69, 0], { r: [PI / 2, 0, 0] });
      N(u, cyl(.075, .075, .02, 16), INK, [s * .125, .695, 0]);
    }
    bend(V(1.52, 2.96, .44), V(1.74, 1.18, .30), V(.52, 2.60, -.42), 21).forEach((p, i, L) => {
      const e = L[Math.min(i + 1, 21)].clone().sub(L[Math.max(i - 1, 0)]), q = frame(g, p, e, V(0, 0, 1));
      F(q, box(.24, .105, .15, .025), i & 1 ? 0x3b3f49 : BLACK, [0, 0, 0], { px: k.px * .6 });
      if (i % 2) N(q, box(.10, .05, .16, .01), SILVER);
    });
  }
  {
    for (let i = 0; i < 6; i++) F(b.pads[0], edging('criFiW' + i, (t, v) => padAt(mix(1.25 - i * .03, .10 + i * .10, t), .15 - i * .045 + t * (.17 - i * .062) + v, .03), t => [t, 0], t => .014 + .034 * Math.sin(Math.min(1, t * 1.25) * 2.2), .05, 14), i & 1 ? 0xb98a3e : GOLD, [0, 0, 0], { px: k.fine * .7 });
    for (const [a, y] of [[-.2, -.20], [.35, -.24], [1.1, -.24]]) N(b.pads[0], ball(.030, 8), SILVER, padAt(a, y, .07).toArray());
    const m = onPad(k, b.pads[1], 'cri', RED, .40, .75, .03);
    wreath(k, grp(m, [0, 0, 0], [0, 0, 0], 1 / .40), GOLD, .22, 6);
  }
  {
    const q = grp(torso, [0, 2.02, .42]);
    A(q, cyl(.21, .21, .08, 28), 0x14203a, [0, 0, 0], { r: [PI / 2, 0, 0] });
    mark(k, q, 'cri', .30, RED, [0, .01, .06]);
    wreath(k, grp(q, [0, 0, .05]), GOLD, .22, 7);
    for (const s of S2) gem(k, grp(torso, [s * .37, 2.02, .34], [0, s * .75, 0]), [0, 0, 0], .055, 0xd8351f);
  }
  strips(k, apron, 'criFi', { n: 6, half: .72, y: 1.92, rx: .40, rz: .41, len: 1.02, w: .165, stud: SILVER, tip: SILVER, end: 'disc' }, 0xa8302a, 0x86231f);
  {
    const GREY = 0xb4bdb2, q = grp(torso, [-.46, 2.02, .26]);
    F(q, ball(.12, 14), GREY, [0, 0, 0], { s: [.8, 1.1, 1] });
    for (const [i, c, e, w] of [[0, V(-.62, -.10, .10), V(-1.05, -.30, -.10), .15], [1, V(-.50, -.55, .14), V(-1.20, -.62, .02), .18]])
      ribbon(k, q, 'criFiR' + i, bend(V(0, 0, 0), c, e, 14).map((p, j) => p.add(V(0, .05 * Math.sin(j * .7), .04 * Math.sin(j * .9)))), w, i ? GREY : 0x98a398);
  }
  F(torso, box(.20, .24, .16, .03), BLACK, [.55, 1.96, .12], { r: [0, .9, 0] });
  F(b.leg[1].thigh, tor(.27, .040), IRON, [.40, 1.46, .07], { r: [PI / 2 + .1, -.35, 0] });
  for (const m of b.knee) {
    wreath(k, grp(m, [0, .04, .20]), GOLD, .155, 5);
    gem(k, m, [0, -.06, .22], .050, 0xd8351f);
  }
  {
    const w = grp(torso, [0, 3.20, -.72], [-.05, 0, -.03]);
    F(w, cyl(.10, .13, .34, 14), IRON, [0, .28, 0], { px });
    F(w, cyl(.05, .05, 3.1, 12), IRON, [0, 1.75, 0], { px });
    const q = grp(w, [0, 3.02, .07]);
    const m = colours(k, q, 'criFi', { w: 1.50, h: 1.86, c: 0x17304f, rim: 0x3a86c4, inner: 0xb8402f });
    m.position.y -= .06;
    wreath(k, grp(m, [0, -.10, .05]), 0x4f9a4a, .46, 9, .55);
    F(m, ext('criFiC', [[-.34, -.05], [-.40, .24], [-.22, .10], [-.12, .28], [0, .12], [.12, .28], [.22, .10], [.40, .24], [.34, -.05]], .05, .012), GOLD, [0, .46, .06]);
    ribbon(k, q, 'criFiL', bend(V(-.52, -.02, .12), V(0, .20, .18), V(.52, -.02, .12), 12), .115, 0xd6cdb0);
    tassel(k, q, [-.60, -.06, .12], { s: 1.1, len: .30, c: ROPE, c2: 0x7a1f1c, r: [0, 0, -.12] });
    const e = paint(paint(mitt(k, q, V(0, .40, 0), V(0, 1, 0), V(0, 0, 1), .54), RED, GOLD), EDGE, 0xe0c27a);
    e.rotation.y += .1;
  }
  return b.root;
};

const seer = px => {
  const P = { f: 0x2c6cae, hi: 0x62a6dc, gold: GOLD, silver: SILVER }, { f, hi } = P, COAL = 0x2b2f38, GREEN = 0x2f6a3a;
  const b = hero(P, { px, belt: f, wide: .7, swing: [.05, .05], reach: .62, tall: 6.5, padR: [COAL, SILVER, { rim: SILVER }], padL: [COAL, SILVER, { rim: SILVER }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, h = b.head;
  b.face({ skin: 0xb98058, shade: 0x6a3f2c, brow: 0x2a1d18, lean: 1, iris: 0x6fd0d0 });
  {
    A(h, cut('criSe', [0, .05, -.04], [.262, .345, .285], [.165, -.03, .185], 56, 36), f);
    const ts = lin(.42, 2.9, 20);
    for (const [w, o, c] of [[.115, .030, f], [.050, .070, hi]]) F(h, edging('criSeR' + w, (t, v) => { const a = mix(.42, 2.9, t); return V(v, .05 + (.350 + o) * Math.sin(a), -.04 + (.295 + o) * Math.cos(a)); }, t => [t, 0], w, .05, ts.length, () => V(0, .05, -.04)), c, [0, 0, 0], { px: k.px * .7 });
    F(h, ext('criSeB', [[-.17, .06], [-.10, .10], [.10, .10], [.17, .06], [.06, -.02], [0, -.09], [-.06, -.02]], .07, .015), f, [0, .165, .215], { r: [-.28, 0, 0], px });
    N(h, ball(.036, 10), 0xe6dcc0, [0, .165, .275]);
    for (const s of S2) {
      A(h, ext('criSeG' + s, flip(s, [[-.05, -.20], [.05, -.23], [.10, -.02], [.08, .12], [.02, .18], [-.05, .10]]), .20, .02), f, [s * .265, .04, -.02], { r: [0, 0, -s * .06] });
      F(h, cyl(.085, .095, .08, 18), IRON, [s * .335, .0, .0], { r: [0, 0, PI / 2] });
      N(h, cyl(.045, .045, .09, 14), hi, [s * .345, .0, .0], { r: [0, 0, PI / 2] });
      hose(k, torso, V(s * .34, 3.50, .20), V(s * .50, 3.24, .56), V(s * .36, 2.90, .52), .065, [0x7d8a88, 0x434a4c], 11);
    }
  }
  sunrise(k, torso, 'criSe', B, 2.90, GOLD, 6, .74, .30);
  for (const [x, y, r] of [[-.13, 2.86, .060], [0, 2.89, .085], [.13, 2.86, .060]]) F(torso, ball(r, 14), 0xe0d3b0, [x, y, .56], { px: k.fine * .7 });
  for (const [i, y, c] of [[0, 2.60, WINE], [1, 2.47, 0xa8322b], [2, 2.36, WINE]])
    F(torso, edging('criSeS' + i, (u, v) => { const a = mix(-1.35, 1.35, u); return B(a, y - .10 * Math.cos(a) + .07 * u + v).multiply(V(1.03, 1, 1.05)); }, t => [t, 0], t => .085 - .03 * t, .07, 30), c, [0, 0, 0], { px: k.px * .6 });
  tabard(k, apron, 'criSe', { w: .54, y: 2.06, len: 1.62, z: .42, flare: .30, sway: .06 }, 0xa02a24);
  tabard(k, apron, 'criSf', { w: .30, y: 2.04, len: 1.72, z: .50, flare: .55, sway: .20 }, 0x86211d);
  {
    const q = grp(torso, [0, 2.10, .52]);
    A(q, ext('criSeP', [[-.27, .15], [.27, .15], [.25, -.05], [.12, -.17], [0, -.22], [-.12, -.17], [-.25, -.05]], .07, .02), SILVER);
    for (const s of S2) for (let i = 0; i < 4; i++) N(q, box(.17 - i * .025, .022, .02, .006), 0x5c6670, [s * (.12 - i * .008), .08 - i * .050, .06], { r: [0, 0, s * .35] });
    N(q, ball(.045, 12), 0x66c48a, [0, .02, .07]);
    for (const s of S2) gem(k, grp(torso, [s * .36, 2.12, .40], [0, s * .6, 0]), [0, 0, 0], .045, 0x66c48a);
  }
  {
    for (const [x, y, z, r] of [[-.56, 1.86, .24, .18], [-.42, 1.80, .40, -.06]]) {
      const q = grp(torso, [x, y, z], [-.05, 0, -r]);
      F(q, cyl(.075, .075, .50, 14), CREAM, [0, 0, 0], { px: k.px * .7 });
      for (const s of S2) F(q, cyl(.092, .092, .09, 14), s > 0 ? 0x7a4a2c : GOLD, [0, s * .24, 0]);
    }
    F(torso, cyl(.075, .08, .06, 14), RED, [-.28, 1.76, .60], { r: [PI / 2, 0, 0] });
    for (const [i, x] of [-.16, -.06, .04].entries()) {
      const q = grp(apron, [x, 1.78 - i * .03, .66], [-.1, 0, -.25 + i * .22]);
      F(q, tor(.045, .014), GOLD, [0, 0, 0], { px: k.fine * .6 });
      F(q, box(.028, .28, .03, .008), GOLD, [0, -.18, 0], { px: k.fine * .6 });
      F(q, box(.09, .05, .03, .008), GOLD, [.035, -.30, 0], { px: k.fine * .6 });
    }
    F(torso, box(.24, .24, .18, .04), 0x6b4a34, [-.62, 1.98, -.06], { r: [0, -1.2, 0] });
  }
  {
    const D = V(-.300, .950, .02).normalize(), g = b.arm[0], w = hold(k, g, 'criSe0', -1, V(-.78, 2.96, 0), V(-1.24, 2.72, .08), V(-1.58, 2.80, .38), D, { f, hi, cuff: f });
    shaft(k, w, -2.35, 1.55, 0x5a3626, IRON, { r: .075, n: 0 });
    for (let i = 0; i < 23; i++) F(w, cyl(.092, .088, .085, 12), i % 3 ? 0x6e4630 : 0x8a5f40, [0, -2.22 + i * .165, 0], { r: [.28 * (i & 1 ? 1 : -1), 0, .25], px: k.fine * .5 });
    F(w, cyl(.13, .11, .20, 16), IRON, [0, 1.53, 0], { px });
    F(w, cyl(.10, .12, .16, 16), 0x3b3f49, [0, 1.73, 0], { px });
    hose(k, w, V(-.08, 1.73, .02), V(-.56, 1.59, .04), V(-.10, 1.31, .02), .052, [0x7f9a8c, 0x47564f], 13);
    ribbon(k, w, 'criSeV', bend(V(.10, 1.61, .10), V(.30, 1.55, .14), V(.24, 1.27, .12), 7), .06, RED);
    const q = grp(w, [0, 2.17, .03], [.05, 0, .10], .94);
    for (const s of S2) {
      const m = grp(q, [s * .03, 0, 0], [0, s * -.42, 0]);
      A(m, ext('criSeK' + s, flip(s, [[0, -.36], [.50, -.45], [.46, .46], [0, .36]]), .13, .02), 0xb98a3a);
      for (let i = 0; i < 4; i++) F(m, ext('criSeL' + s, flip(s, [[-.022, -.40], [.022, -.40], [.018, .36], [-.018, .36]]), .04, .008), 0xe2bd62, [s * (.10 + i * .095), 0, .085], { r: [0, 0, s * (i * .012)], px: k.fine * .5 });
      F(m, ext('criSeM' + s, flip(s, [[.47, -.47], [.55, -.48], [.51, .50], [.43, .48]]), .17, .015), SILVER);
      F(m, ext('criSeN' + s, flip(s, [[0, .34], [.46, .43], [.47, .51], [0, .42]]), .17, .015), SILVER);
      F(q, ball(.105, 14), 0xe2bd62, [s * .13, .28, .12], { px: k.fine * .8 });
    }
    A(q, box(.15, .74, .16, .04), 0xe2bd62, [0, -.04, .04]);
    F(q, ball(.105, 16), 0x63c79a, [0, .02, .14]);
    N(q, ball(.03, 8), 0xe8fff4, [-.03, .06, .23], { e: 1 });
    for (let i = -1; i <= 1; i++) F(q, cyl(.03, .045, .26, 10), 0xe2bd62, [i * .07, -.26, .13], { px: k.fine * .5 });
    hose(k, g, V(-.52, 2.66, -.86), V(-1.60, 1.92, -.66), V(-1.52, 2.76, .16), .075, [0x5f8a6c, 0x3a4a44], 18);
  }
  {
    const g = b.arm[1], wr = V(1.30, 2.02, .52);
    paint(arm(k, g, 'criSe1', 1, V(.78, 2.96, 0), V(1.18, 2.40, .06), wr, V(.3, -1, .2), { ...PD, f, hi, cuff: f }), f, RED);
    const q = grp(g, [1.16, 2.46, .84], [-.22, -.06, .30], 1.0);
    for (const s of S2) {
      const m = grp(q, [0, 0, 0], [0, -s * .16, 0]);
      A(m, box(.76, 1.04, .08, .03), GREEN, [s * .38, 0, -.05]);
      F(m, box(.68, .92, .13, .03), 0xe6dcbc, [s * .345, 0, .02], { px: k.fine });
      for (let i = 0; i < 9; i++) N(m, box(i < 3 ? .34 : .50, .026, .012, .003), 0x5a4a3a, [s * .36 + (i < 3 ? .08 : 0), .32 - i * .082, .088]);
      N(m, box(.12, .17, .012, .003), 0xc4392c, [s * .36 - .19, .255, .088]);
      for (const y of S2) F(m, ext('criSeC' + s + y, [[-.05, -.05], [.13, -.05], [.13, .02], [.02, .02], [.02, .13], [-.05, .13]].map(([x, z]) => [x * -s, z * -y]), .16, .012), GOLD, [s * .74, y * .50, -.02], { px: k.fine * .8 });
    }
    ribbon(k, q, 'criSeY', bend(V(-.02, .54, .10), V(.02, .10, .22), V(-.22, -.36, .13), 10), .055, RED, V(0, 0, 1));
    F(q, ext('criSeZ', [[0, .10], [.12, .06], [.05, -.02], [.05, -.12], [-.05, -.12], [-.05, -.02], [-.12, .06]], .04, .01), GOLD, [-.24, -.38, .13]);
  }
  {
    const m = grp(b.pads[0], padAt(.70, .02, .06).toArray(), [0, PI / 2 - .70, 0]);
    F(m, ext('criSeT', [[.02, .20], [-.15, -.02], [-.04, .0], [-.10, -.22], [.13, .05], [.03, .04], [.13, .20]], .04, .008), 0x86e03c, [0, 0, 0], { px: k.fine * .7 });
    book(k, torso, 'criSe', [-.98, 3.50, -.04], { r: [-1.0, .25, .45], s: .82, c: 0x8a3a30, trim: 0xb9a57e });
    F(torso, cyl(.10, .11, .07, 14), RED, [.80, 3.34, .42], { r: [1.0, .2, 0] });
    parchment(k, torso, 'criSeQ', bend(V(1.02, 3.30, .40), V(1.10, 3.14, .52), V(1.12, 2.92, .50), 6), .10);
  }
  {
    const p = b.pack;
    p.position.y += .16;
    p.scale.setScalar(1.10);
    for (const x of [-1, 0, 1]) for (const y of [.24, .10]) N(p, box(.12, .07, .02, .02), INK, [x * .17, y, -.205]);
    const L = lamp(k, p, .13, 0xe0d3b0, 0x86e03c);
    L.position.set(0, -.14, -.20);
    L.rotation.y = PI;
    const c = grp(cape, [0, 2.04, -.40], [-.06, PI, 0]);
    tabard(k, c, 'criSg', { w: .82, y: 0, len: 1.30, z: 0, flare: .15, sway: -.10 }, 0xa7a593);
    tabard(k, c, 'criSh', { w: .44, y: .02, len: 1.05, z: .06, flare: .6, sway: -.34 }, 0xbdbba8);
  }
  chain(k, b.leg[1].thigh, lin(0, 2 * PI, 15).slice(0, -1).map(a => V(.40 + Math.sin(a) * .30, 1.42 + .07 * Math.sin(a), .08 + Math.cos(a) * .31)), .040, GOLD);
  book(k, b.leg[1].shin, 'criSe', [.66, .74, .42], { r: [-.05, .25, 0], s: .60, c: 0xd8c9a4, trim: GOLD });
  F(b.leg[1].shin, ball(.085, 12), GOLD, [.65, .95, .42]);
  for (const m of b.knee) N(m, ball(.10, 12), 0xb9d6ea, [-.05, .06, .115], { s: [1.1, .8, .8] });
  for (const l of b.leg) { paint(l.foot, f, 0x59656f); paint(l.foot, hi, 0x3a4249); }
  return b.root;
};

const captain = px => {
  const P = { f: 0x2a62a6, hi: 0x4f8fcf, gold: GOLD, silver: SILVER }, { f, hi } = P, BRONZE = 0xa8745a, PLUM = 0x9a2f5a;
  const b = hero(P, { px, belt: f, collar: 0, wide: 1, swing: [.28, .06], tall: 5.4, pad: [1.28, 1.08, 1.16] });
  const { k, torso, apron, B, A, F, N, grp } = b, h = b.head;
  gorget(k, torso, 'cri', f, hi, { s: 1.06 });
  b.face({ skin: 0xe0a987, shade: 0x8f5443, brow: 0x3a2a24, scar: 1, lean: 1, iris: 0x5a7f9c });
  fur(k, h, 'criCa', (u, v) => { const t = mix(.80, 2.30, v), x = mix(-.105, .105, u) * Math.sin(PI * mix(.16, .85, v)) ** .7; return V(x, .055 + .240 * Math.sin(t) - x * x * 3, -.018 + .182 * Math.cos(t)); }, { n: 9, m: 9, len: .060, w: .017, lift: .16, cols: [0x15110f, 0x1c1714, 0x2a221e, 0x3b302a], px: k.fine * .8, out: () => V(0, .05, 0) });
  for (const [x, y, r] of [[-.075, .235, .5], [.09, .20, -.4], [.02, .195, .2]]) N(h, box(.010, .085, .012, .003), 0xa55a4c, [x, y, .180 - Math.abs(x) * .3], { r: [-.45, 0, r] });
  {
    const q = grp(h, [.185, .0, -.03]);
    F(q, box(.05, .22, .15, .02), SILVER);
    F(q, cyl(.055, .06, .06, 14), IRON, [.03, .03, 0], { r: [0, 0, PI / 2] });
    F(q, box(.04, .08, .10, .015), IRON, [.01, -.12, .03]);
    F(h, box(.03, .035, .12, .01), SILVER, [.172, .07, .07], { r: [0, -.2, 0] });
  }
  b.pack.position.y += .20;
  b.pack.scale.setScalar(1.14);
  for (const s of S2) F(b.pack, box(.09, .16, .46, .03), f, [s * .25, .50, 0]);
  sunrise(k, torso, 'criCa', B, 2.84, SILVER, 6, .66, .24);
  { const L = lamp(k, torso, .080, 0xd5dade, 0x4a5058); L.position.set(.21, 2.84, .57); }
  A(torso, ext('criCaA', [[-.34, .15], [.34, .15], [.28, -.12], [-.28, -.12]], .12, .04), f, [0, 2.28, .36]);
  {
    const q = grp(torso, [-.29, 2.94, .70], [-.10, -.22, .04], .90), o = [[-.33, .46], [.19, .46], [.20, .34], [.33, .31], [.33, -.20], [0, -.50], [-.33, -.20]];
    A(q, ext('criCaS', o, .07, .02), 0xf2f4f6);
    N(q, ext('criCaT', [[0, .29], [.20, .0], [0, -.31], [-.20, .0]], .06, .004), BLACK, [0, -.02, .045]);
    mark(k, q, 'cri', .25, 0xf6f7f8, [0, -.01, .085]);
    for (const [x, y] of [[-.26, .39], [.12, .39], [-.26, -.14], [.26, -.14]]) N(q, ball(.022, 8), 0xaab2ba, [x, y, .06]);
  }
  {
    const q = grp(torso, [0, 2.02, .43]);
    A(q, box(.44, .27, .13, .03), 0x868c94);
    for (const s of S2) F(q, box(.09, .30, .16, .02), IRON, [s * .19, 0, 0]);
    F(q, tor(.095, .024), 0xc9ced4, [0, 0, .07]);
    N(q, cyl(.075, .075, .04, 18), 0x4a5058, [0, 0, .06], { r: [PI / 2, 0, 0] });
  }
  for (const [x, y, z, r, s] of [[.44, 2.10, .36, .55, 1], [.62, 2.08, .10, 1.2, 1.12], [.62, 2.10, -.16, 1.7, 1]]) {
    const q = grp(torso, [x, y, z], [0, r, -.08], s);
    A(q, box(.25, .28, .18, .04), 0x6b3f36);
    F(q, box(.27, .13, .20, .03), 0x84524a, [0, .08, .005]);
    N(q, ball(.022, 8), GOLD, [0, .03, .11]);
  }
  {
    tabard(k, apron, 'criCa', { w: .52, y: 1.92, len: 1.26, z: .38, flare: .28, sway: .07 }, 0x4e312d);
    F(apron, ext('criCaX', [[-.055, .60], [.055, .60], [.10, -.55], [-.10, -.55]], .04, .012), 0x3a2422, [.04, 1.25, .54], { r: [-.08, 0, .04] });
    const q = grp(apron, [0, 1.70, .52], [-.12, 0, 0]);
    A(q, ext('criCaB', [[-.36, .20], [-.14, .13], [0, .17], [.14, .13], [.36, .20], [.30, -.10], [.15, -.26], [0, -.40], [-.15, -.26], [-.30, -.10]], .07, .02), BRONZE);
    for (const s of S2) for (let i = 0; i < 4; i++) F(q, ext('criCaW' + i + s, flip(s, [[.05, -.02], [.25 - i * .035, .13], [.24 - i * .035, .06], [.05, -.09]]), .05, .008), 0xd9b8a0, [0, -.01 - i * .055, .03], { px: k.fine * .6 });
    F(q, ext('criCaV', [[-.045, .10], [.045, .10], [.035, -.22], [0, -.30], [-.035, -.22]], .08, .01), 0xd9b8a0, [0, 0, .02], { px: k.fine * .7 });
    const cord = (a, m, e) => rope(k, apron, bend(V(...a), V(...m), V(...e), 17), .036, 0xe0d3b4, 0xb09c78);
    cord([-.22, 1.60, .56], [-.20, 1.30, .66], [-.06, .98, .64]);
    cord([-.12, 1.50, .58], [-.02, 1.30, .68], [-.02, 1.00, .66]);
    cord([.16, 1.52, .58], [.14, 1.24, .68], [.24, .96, .64]);
    cord([.24, 1.60, .56], [.30, 1.26, .66], [.30, .98, .64]);
    for (const [x, y, s] of [[.27, .97, 1.35], [-.16, .90, 1.0]]) tassel(k, apron, [x, y + .10, .65], { s, len: .08, c: PLUM, c2: 0x5e1838, r: [0, 0, x * .3] });
    for (const [x, y] of [[-.05, 1.12], [-.10, .62], [.12, .60], [.36, .72], [.02, .50]]) {
      F(apron, cyl(.012, .012, .10, 8), SILVER, [x, y + .10, .66]);
      gem(k, apron, [x, y, .66], .048, 0xd8351f);
    }
  }
  {
    const g = b.arm[0], wr = V(-1.20, 2.00, .32), d = V(.12, -1, .16).normalize();
    arm(k, g, 'criCa0', -1, V(-.78, 2.96, 0), V(-1.18, 2.46, .02), wr, V(-1, 0, .1), { ...PD, R: .235, f, hi, cuff: f });
    const u = pistol(k, g, wr.clone().add(V(.06, -.46, .16)), d, 1.62);
    F(u, box(.22, .30, .14, .02), IRON, [0, .08, .12]);
    A(u, box(.21, .30, .23, .03), BLACK, [0, .40, .03]);
    for (let i = 0; i < 6; i++) N(u, box(.23, .03, .10, .006), INK, [0, i * .085, .15]);
    ribbon(k, g, 'criCaP', bend(V(-1.16, 1.38, .72), V(-1.34, 1.46, .74), V(-1.60, 1.38, .66), 7), .075, 0xe6dcc0, V(0, 0, 1));
    ribbon(k, g, 'criCaQ', bend(V(-1.16, 1.34, .74), V(-1.30, 1.28, .76), V(-1.50, 1.24, .70), 7), .055, 0xcdbf9a, V(0, 0, 1));
    F(g, cyl(.085, .095, .07, 14), PLUM, [-1.14, 1.36, .78], { r: [PI / 2, 0, 0] });
    N(g, cyl(.05, .05, .02, 12), 0xc05a86, [-1.14, 1.36, .82], { r: [PI / 2, 0, 0] });
  }
  {
    const g = b.arm[1], el = V(1.28, 2.80, .06), wr = V(1.60, 3.12, .28);
    stump(k, g, 'criCa1', 1, V(.78, 2.96, 0), el, wr, V(1, 0, 0), { ...PD, R: .24, f, hi, cuff: f });
    b.pads[1].rotation.z += .22;
    mitt(k, g, V(1.78, 3.48, .40), V(.36, .92, .06), V(-.18, .05, 1), 1.14, { t: 1 });
  }
  {
    const m = grp(b.pads[0], padAt(.72, .02, .05).toArray(), [0, PI / 2 - .72, 0]);
    F(m, ext('criCaR', lin(0, 2 * PI, 20).slice(0, -1).map((a, i) => [.05 + Math.sin(a) * (i & 1 ? .15 : .25), Math.cos(a) * (i & 1 ? .15 : .25)]), .03, .006), 0xd8322a, [0, 0, 0], { px: k.fine * .6 });
    N(m, cyl(.175, .175, .05, 22), 0x1b2536, [-.02, 0, .005], { r: [PI / 2, 0, 0] });
    mark(k, m, 'cri', .27, 0x9fc4e6, [-.02, 0, .035]);
  }
  {
    const g = b.leg[1].shin;
    ribbon(k, g, 'criCaN', bend(V(.86, .92, .34), V(1.00, .84, .36), V(1.12, .62, .32), 7), .085, 0xe6dcc0, V(0, 0, 1));
    F(g, cyl(.09, .10, .07, 14), PLUM, [.86, .95, .36], { r: [PI / 2, .4, 0] });
  }
  for (const l of b.leg) { paint(l.foot, f, 0x2c3442); paint(l.foot, hi, 0x1b1f29); }
  return b.root;
};

export const HEROES = { soldier, fist, seer, captain };
