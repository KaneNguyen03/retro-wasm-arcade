import { T, C, box, cyl, ball, tor, ext, loft, ringSkin, INK } from '../kit4.js';
import { V, lin, mix, nrm, padAt } from '../marine.js';
import { heavy, hero } from '../body.js';
import { PI, S2, arm, basis, bend, edging, frame, skin } from '../suits.js';
import { grip, PD } from '../crew.js';
import { badge, beard, fur, gorget, hair, kneeRim, mantle, mark, onPad, rifle, shinBand, cut } from '../gear.js';

const flip = (s, q) => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q;
const along = (id, R) => C('laoA' + id, () => loft(R.map(([z, w, h, up = 0, e = 2.3]) => [z, w, h, -up, 0, e]), 30));
const LAID = { r: [PI / 2, 0, 0] };
const lock = (id, pts, w, { flat = .55, n = 14, face = V(0, 0, 1) } = {}) => C('laoL' + id, () => {
  const c = new T.CatmullRomCurve3(pts);
  return ringSkin(lin(0, 1, n).map(t => {
    const p = c.getPoint(t), d = c.getTangent(t), X = d.clone().cross(face).normalize(), Z = X.clone().cross(d).normalize(), r = w(t);
    return lin(0, 2 * PI, 8).slice(0, -1).map(a => p.clone().addScaledVector(X, Math.cos(a + PI / 8) * r).addScaledVector(Z, Math.sin(a + PI / 8) * r * flat).toArray());
  }));
});
const taper = (w, tip = .12) => t => w * Math.max(tip, Math.sin(PI * Math.min(1, .30 + t * .70)) ** .8);
const fang = (k, g, p, len, r, c, o = {}) => k.N(g, cyl(r, .004, len, 8), c, p, o);
const seat = (g, S, u, v, o = .05, c = p => V(0, p.y, 0)) => {
  const p = S(u, v), z = nrm(S, u, v, 1);
  if (z.dot(p.clone().sub(c(p))) < 0) z.negate();
  const x = V(0, 1, 0).cross(z).normalize();
  return basis(g, p.addScaledVector(z, o), x, z.clone().cross(x), z);
};
const onShin = (b, i, u, v, o) => seat(b.leg[i].shin.children[0], b.leg[i].skin, u, v, o);

const bar = (w, h, d) => C('laoB' + [w, h, d], () => new T.BoxGeometry(w, h, d));
const SIGNS = [
  [[0, -.5, 0, .5], [0, .5, .3, .2], [0, .15, .3, -.15]], [[-.2, -.5, -.2, .5], [-.2, .5, .2, 0], [.2, 0, .2, -.5]], [[0, .5, .28, .15], [.28, .15, -.22, -.5], [0, .5, -.28, .15], [-.28, .15, .22, -.5]],
  [[-.2, -.5, -.2, .5], [.2, -.5, .2, .5], [-.2, .15, .2, -.15]], [[0, -.5, 0, .5], [0, 0, .3, .4], [0, 0, -.3, .4]], [[-.15, .5, .2, .1], [.2, .1, -.2, -.1], [-.2, -.1, .15, -.5]],
];
const sign = (k, g, i, p, s, c, e = 0) => {
  const q = k.grp(g, p, [0, 0, 0], s);
  for (const [a, b, x, y] of SIGNS[i % SIGNS.length]) k.N(q, bar(.12, +Math.hypot(x - a, y - b).toFixed(2) + .06, .10), c, [(a + x) / 2, (b + y) / 2, 0], { r: [0, 0, -Math.atan2(x - a, y - b)], e });
  return q;
};

const bare = g => g.children[g.children.length - 1].clear();
const combed = (g, n) => { const q = g.children.slice(-n); for (const i of [1, 2, 3]) q[i].clear(); };
const pelt = (k, g, id, S, o) => { fur(k, g, id, S, { px: k.px * .55, ...o }); combed(g, 4); };
const cloak = (k, g, id, o) => { mantle(k, g, id, { px: k.px * .55, ...o }); combed(g, 4); };

const wolf = (k, g, { p = [0, 0, 0], r = [0, 0, 0], s = 1, id = '', c = 0x9a6642, face = c, dark = 0x5a3a28, snout = 0x6a5f58, nose = 0x1b1d24, eye = 0xe0b03a, tooth = 0xf0e6cc, jaw = 0, cols = 0, cheek = cols, glow = 0 } = {}) => {
  const h = k.grp(g, p, r, s), { A, F, N } = k;
  A(h, along('sk', [[-.48, .16, .14, .02], [-.40, .27, .23, .02], [-.14, .34, .28, .03], [.04, .31, .26, .03], [.15, .24, .20, .01], [.22, .15, .14, -.03]]), c, [0, 0, 0], LAID);
  A(h, along('mz', [[.02, .25, .13, -.11], [.18, .20, .125, -.10], [.40, .155, .105, -.10], [.62, .140, .100, -.095], [.72, .115, .080, -.085], [.76, .05, .035, -.075]]), face, [0, 0, 0], LAID);
  N(h, along('sn', [[.57, .148, .107, -.097], [.63, .147, .106, -.095], [.725, .120, .085, -.085], [.77, .05, .04, -.075]]), snout, [0, 0, 0], LAID);
  N(h, along('br', [[-.10, .07, .05, .275], [.10, .06, .05, .19], [.26, .05, .05, .055], [.50, .04, .04, -.015]]), dark, [0, 0, 0], LAID);
  N(h, along('lp', [[.10, .19, .035, -.215], [.46, .160, .030, -.200], [.66, .142, .028, -.185], [.74, .10, .02, -.165]]), dark, [0, 0, 0], LAID);
  F(h, ball(.076, 16), nose, [0, -.030, .745], { s: [1.15, .80, .70], px: k.px * .8 });
  for (const e of S2) {
    N(h, ball(.022, 8), INK, [e * .048, -.045, .800]);
    N(h, ext('laoEs' + e, flip(e, [[-.075, -.045], [-.05, .025], [.08, .070], [.085, .01], [.0, -.045]]), .05, .01), INK, [e * .172, .035, .205], { r: [-.30, e * .70, 0] });
    N(h, ball(.036, 12), eye, [e * .178, .044, .232], { s: [1, .60, .5], e: glow, r: [-.35, e * .70, e * .35] });
    N(h, ball(.015, 8), INK, [e * .175, .046, .254]);
    F(h, ext('laoEb' + e, flip(e, [[-.085, -.045], [-.04, .03], [.11, .115], [.15, .06], [.0, -.01]]), .05, .018), c, [e * .172, .100, .215], { r: [-.70, e * .60, 0] });
    F(h, ext('laoCk' + e, flip(e, [[-.06, .10], [.12, .04], [.24, -.10], [.13, -.09], [.17, -.22], [.05, -.14], [.02, -.27], [-.08, -.12]]), .07, .02), face, [e * .235, -.09, .08], { r: [0, e * .85, 0] });
    const ear = k.grp(h, [e * .245, .22, -.16], [-.05, e * .35, -e * .42]);
    A(ear, ext('laoEr' + e, flip(e, [[-.15, -.08], [.14, -.12], [.15, .06], [.08, .26], [.02, .29], [-.09, .14]]), .06, .025), c);
    N(ear, ext('laoEi' + e, flip(e, [[-.075, -.02], [.085, -.05], [.09, .06], [.045, .20], [-.04, .10]]), .115, .006), dark);
    fang(k, h, [e * .112, -.285, .625], .20, .036, tooth);
    for (const [i, l] of [[0, .08], [1, .08], [2, .11], [3, .10]]) fang(k, h, [e * (.142 + i * .013), -.250, .50 - i * .085], l, .027, tooth);
    for (const x of [.022, .062]) fang(k, h, [e * x, -.235, .690], .07, .020, tooth);
  }
  if (jaw) {
    const j = k.grp(h, [0, -.18, .0], [jaw, 0, 0]);
    A(j, along('jw', [[-.05, .20, .08, -.02], [.18, .165, .07, -.04], [.42, .125, .055, -.04], [.55, .10, .045, -.03], [.59, .05, .02, -.02]]), face, [0, 0, 0], LAID);
    N(j, along('tg', [[.05, .13, .03, .03], [.42, .085, .03, .015], [.50, .04, .015, .01]]), 0x7d2630, [0, 0, 0], LAID);
    N(h, along('th', [[-.10, .18, .12, -.18], [.10, .16, .10, -.21], [.16, .10, .06, -.2]]), 0x2a0f12, [0, 0, 0], LAID);
    for (const e of S2) { fang(k, j, [e * .085, .06, .50], .15, .028, tooth, { r: [PI, 0, 0] }); for (let i = 0; i < 4; i++) fang(k, j, [e * (.11 + i * .012), .035, .40 - i * .075], .08, .022, tooth, { r: [PI, 0, 0] }); }
  }
  if (cols) pelt(k, h, 'laoW' + id, (u, v) => { const a = mix(-2.5, 2.5, u), q = Math.min(1, v / .55), e = Math.sqrt(Math.max(.02, 1 - Math.max(0, (v - .55) / .45) ** 2)); return V(Math.sin(a) * mix(.19, .48, q ** .6) * e, .02 + Math.cos(a) * mix(.175, .34, q ** .5) * e, mix(.17, -.66, v) - .09 * Math.sin(a) ** 2 * (1 - v)); }, { n: 26, m: 9, len: .20, w: .048, lift: .20, cols: [c, ...cols.slice(1)], seed: 11, out: q => V(0, .02, Math.max(-.4, q.z)) });
  if (cols) for (const e of S2) { pelt(k, h, 'laoWc' + id + e, (u, v) => { const y = mix(.10, -.30, u); return V(e * (mix(.19, .50, v) - .10 * Math.max(0, -y) * (1 - v)), y - .10 * v, mix(.20, -.16, v ** .8) + .06 * Math.sin(v * PI)); }, { n: 7, m: 4, len: .24, w: .046, lift: .22, cols: cheek, seed: 3, out: () => V(0, -.1, -.3) }); h.remove(h.children[h.children.length - 1]); }
  return h;
};
const wolfSkull = (k, g, p, r, s, { c = 0xe9dcc4, eye } = {}) => {
  const q = k.grp(g, p, r, s), { A, F, N } = k;
  A(q, C('laoSk', () => loft([[-.62, .09, .06, .08], [-.56, .145, .10, .07], [-.32, .145, .13, .05], [-.10, .18, .17, .03], [.05, .27, .19, .01], [.24, .29, .21, -.02], [.42, .23, .19, -.03], [.54, .13, .12, -.04], [.59, .04, .04, -.04]].map(e => [...e, 0, 2.3]), 30)), c);
  F(q, ext('laoSr', [[-.035, .56], [.035, .56], [.05, .20], [.02, -.05], [-.02, -.05], [-.05, .20]], .06, .015), c, [0, 0, .185], { r: [.03, 0, 0], px: 0 });
  N(q, ext('laoSn', [[0, -.28], [.07, -.42], [.055, -.54], [0, -.50], [-.055, -.54], [-.07, -.42]], .05, .01), INK, [0, 0, .165], { r: [.10, 0, 0] });
  for (const e of S2) {
    N(q, ext('laoSe' + e, flip(e, [[-.09, -.04], [-.02, .10], [.09, .13], [.13, .02], [.05, -.10]]), .08, .01), INK, [e * .185, .03, .155], { r: [0, e * .55, 0] });
    F(q, lock('sz' + e, [V(e * .13, -.16, .12), V(e * .30, -.08, .13), V(e * .36, .10, .08), V(e * .27, .26, .0)], () => .045, { flat: .8, n: 10 }), c);
    if (eye !== undefined && e > 0) N(q, ball(.055, 12), eye, [e * .20, .03, .195], { e: 1 });
    fang(k, q, [e * .10, -.66, .10], .20, .035, c);
    for (const i of [0, 1, 2]) fang(k, q, [e * .145, -.44 + i * .09, .085], .08, .028, c, { r: [0, 0, e * 1.2] });
  }
  return q;
};
const stole = (k, g, id, pts, w, o) => {
  const c = new T.CatmullRomCurve3(pts);
  pelt(k, g, id, (u, v) => { const p = c.getPoint(v), d = c.getTangent(v), Z = V(p.x * .35, 0, p.z + .1).normalize(), X = d.clone().cross(Z).normalize(), q = u * 2 - 1; return p.addScaledVector(X, -q * w).addScaledVector(Z, .10 * (1 - q * q)); }, o);
};
const brush = (k, g, id, pts, w, o) => {
  const c = new T.CatmullRomCurve3(pts), L = c.getPoints(40);
  pelt(k, g, id, (u, v) => { const p = c.getPoint(v), d = c.getTangent(v), X = d.clone().cross(V(.1, .2, 1)).normalize(), Z = X.clone().cross(d), a = u * 2 * PI, r = w * (.45 + .55 * Math.sin(PI * Math.min(1, v * .75 + .12))) * (v > .9 ? mix(1, .3, (v - .9) * 10) : 1); return p.addScaledVector(X, Math.cos(a) * r).addScaledVector(Z, Math.sin(a) * r); },
    { n: 9, m: 10, len: .36, w: .075, lift: .16, ...o, out: p => L.reduce((a, q) => q.distanceToSquared(p) < a.distanceToSquared(p) ? q : a).clone() });
};
const paw = (k, g, p, r, s, c = 0x5c5a5c, claw = 0x23262f) => {
  const q = k.grp(g, p, r, s);
  k.A(q, C('laoPw', () => loft([[-.20, .16, .10, .03], [-.08, .20, .13, .02], [.12, .15, .11, 0], [.26, .12, .09, 0]].map(e => [...e, 0, 2.4]), 20)), c);
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * .105, y = -.24 + .025 * Math.abs(i - 1.5) ** 2;
    k.F(q, ball(.070, 12), c, [x, y, .06], { s: [.85, 1.35, 1], r: [0, 0, x * .8] });
    k.F(q, cyl(.032, .003, .17, 8), claw, [x * 1.15, y - .16, .08], { r: [.25, 0, x * 1.2] });
  }
  return q;
};
const cloth = (k, g, id, S, out, inn, mid, nu = 30, nv = 14) => { k.A(g, skin('lao' + id + 'i', S(0), nu, nv, .03, mid), inn); k.A(g, skin('lao' + id + 'o', S(.045), nu, nv, .03, mid), out); };
const bunch = (k, g, id, pts, w, cols, ring, at = .55) => {
  const c = new T.CatmullRomCurve3(pts), f = V(0, 0, 1);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * 2 * PI, r = t => w * (t < at ? mix(.75, .38, t / at) : .38 + .55 * Math.sin((t - at) / (1 - at) * PI * .8));
    k.F(g, lock('u' + id + i, lin(0, 1, 6).map(t => { const d = c.getTangent(t), X = d.clone().cross(f).normalize(); return c.getPoint(t * (1 - .05 * (i % 3))).addScaledVector(X, Math.cos(a) * r(t)).addScaledVector(X.clone().cross(d), Math.sin(a) * r(t)); }), t => w * .50 * Math.max(.06, 1 - t ** 5), { flat: .8, n: 12 }), cols[i % cols.length], [0, 0, 0], { px: k.fine * .8 });
  }
  if (ring !== undefined) k.F(g, cyl(w * 1.08, w * 1.08, w * .75, 14), ring, c.getPoint(at).toArray()).quaternion.setFromUnitVectors(V(0, 1, 0), c.getTangent(at));
};
const braid = (k, g, pts, w, cols, ring, id) => {
  const c = new T.CatmullRomCurve3(pts), n = Math.round(c.getLength() / (w * .85));
  lin(0, 1, n).forEach((t, i) => { const d = c.getTangent(t), X = d.clone().cross(V(0, 0, 1)).normalize(), m = k.F(g, C('laoBl', () => new T.SphereGeometry(1, 9, 6)), cols[i % 2], c.getPoint(t).addScaledVector(X, (i & 1 ? 1 : -1) * w * .38).toArray(), { s: [w * .62, w * .95, w * .62], px: k.fine * .7 }); m.quaternion.setFromUnitVectors(V(0, 1, 0), d); m.rotateZ((i & 1 ? 1 : -1) * .55); });
  const e = c.getPoint(1), d = c.getTangent(1), m = k.F(g, cyl(w * 1.05, w * 1.05, w * 1.1, 14), ring, e.toArray());
  m.quaternion.setFromUnitVectors(V(0, 1, 0), d);
  for (const j of [-1, 0, 1]) { const X = d.clone().cross(V(0, 0, 1)).normalize(); k.F(g, lock('b' + id + j, [e.clone(), e.clone().addScaledVector(d, w * 2).addScaledVector(X, j * w * .8), e.clone().addScaledVector(d, w * 5 - Math.abs(j) * w).addScaledVector(X, j * w * .9)], taper(w * .72), { n: 8 }), cols[j ? 0 : 1], [0, 0, 0], { px: k.fine * .8 }); }
};
const openHand = (k, h, s, c, joint = 0x23262f, spread = .16) => {
  h.clear();
  k.F(h, box(.10, .22, .25, .035), c, [s * .01, -.02, 0], { px: k.px });
  k.F(h, box(.05, .16, .20, .02), c, [s * .065, .0, 0]);
  for (let i = 0; i < 4; i++) {
    const f = k.grp(h, [0, -.12, .092 - i * .062], [(i - 1.5) * spread, 0, -s * .16]);
    k.F(f, box(.065, .11, .054, .018), c, [0, -.05, 0]);
    const t = k.grp(f, [0, -.10, 0], [0, 0, -s * .28]);
    k.N(t, ball(.028, 8), joint);
    k.F(t, box(.058, .11, .050, .018), c, [0, -.055, 0]);
  }
  const t = k.grp(h, [-s * .02, .0, .13], [-.75, 0, -s * .3]);
  k.F(t, box(.06, .17, .065, .02), c, [0, -.07, 0]);
  return h;
};
const fangs = (k, g, P, len, r, c, tip) => P.forEach((p, i) => { const L = len * (1 - .25 * (i & 1)), q = k.grp(g, p.toArray(), [-.15, 0, (i - (P.length - 1) / 2) * .10]); k.F(q, lock('fg' + len + '/' + r, [V(0, 0, 0), V(.02, -len * .5, .03), V(-.01, -len, 0)], t => r * (1 - t) ** .7 + .003, { flat: .9, n: 8 }), c, [0, 0, 0], { s: [1, L / len, 1], px: k.fine * .8 }); if (tip) k.F(q, cyl(r * 1.15, r * 1.15, .05, 10), tip, [0, -.01, 0], { px: k.fine * .7 }); });

const WOLFBLUE = 0x6196bb, COPPER = 0xb9794f, GOLD = 0xc9924a, BONE = 0xe9dcc4, TUSK = 0xe0bf86;
const TAN = [0x43302a, 0x5a4236, 0x8f7153, 0xcdb592];

const king = px => {
  const P = { f: WOLFBLUE, hi: 0x4f80a3, gold: GOLD, white: 0xe6e9ee, silver: 0xa9b6c2, eye: 0x8fe6ff, belt: 0x23262f };
  const b = heavy(P, { px, backpack: 0, look: 3.9, tall: 5.4, top: 5.0, swing: [.05, .12], padR: [0x23262f, COPPER, {}], padL: [P.f, P.hi, {}] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi } = P, H = { R: .32, fs: 2.15, r: .20, f, hi: 0x4a5058, cuff: f };
  b.face({ skin: 0xc79080, shade: 0x7a3d38, brow: 0xd9dde0, lean: 1, iris: 0x4a6a80 });
  b.head.children[0].clear();
  const G = [0x8f979e, 0xb9c0c5, 0xe4e8ea];
  hair(k, b.head, 'laoKing', [0xa9b0b6, ...G], { style: 'back', len: .12, line: .21, n: 18, m: 6 });
  bare(b.head);
  for (const s of S2) for (let i = 0; i < 5; i++) {
    const o = i * .034, z = .16 - i * .035;
    F(b.head, lock('kh' + s + i, [V(s * (.012 + o * .3), .330 + .004 * i, .12 - i * .02), V(s * (.105 + o * .7), .265, z + .07), V(s * (.182 + o), .04, z + .05), V(s * (.215 + o * 1.3), -.25, z + .10), V(s * (.200 + o * 1.6), -.52 + i * .05, z + .20)], taper(.036)), G[(i + (s > 0)) % 3], [0, 0, 0], { px: k.fine * .8 });
  }
  beard(k, b.head, 'laoKing', [0x8f979e, ...G], { long: .20, len: .17, n: 16, m: 6, w: .026 });
  braid(k, b.head, [V(-.21, -.12, .22), V(-.27, -.24, .34), V(-.38, -.33, .42)], .045, [G[1], G[2]], GOLD, 'ka');
  braid(k, b.head, [V(-.10, -.26, .26), V(-.18, -.42, .42), V(-.33, -.52, .50)], .050, [G[1], G[2]], GOLD, 'kb');
  braid(k, b.head, [V(.12, -.26, .26), V(.17, -.44, .42), V(.16, -.62, .50)], .050, [G[1], G[2]], GOLD, 'kc');

  wolf(k, torso, { id: 'king', p: [0, 4.30, -.02], r: [.10, 0, 0], s: 1.40, c: 0x8a6446, face: 0xbd9870, dark: 0x503426, snout: 0x5c5654, cols: [TAN[0], 0x5f3f2e, 0x86603f, 0xb8946a], cheek: [0x6b4c36, 0x8f7153, 0xbd9b72, 0xe0cba6] });
  const F0 = { cols: TAN, len: .34, w: .062 };
  cloak(k, torso, 'laoKing', { ...F0, a0: 1.02, y: 4.22, rx: [.46, 1.16], rz: [.42, .80], z: -.22, drop: .80, dip: 0, n: 30, m: 8, lift: .40 });
  for (const s of S2) {
    stole(k, torso, 'laoKing' + s, [V(s * .52, 4.16, -.10), V(s * .72, 3.98, .28), V(s * .76, 3.52, .66), V(s * .74, 2.95, .84), V(s * .74, 2.36, .82)], .20, { ...F0, n: 6, m: 13, lift: .30, seed: 5 + s });
    paw(k, torso, [s * .75, 2.12, .88], [-.12, s * .15, -s * .10], 1.05, 0x625e5c);
  }
  const back = o => (u, v) => { const a = mix(1.20, 2 * PI - 1.05, u), e = v ** 1.2, q = 1 + .09 * (.25 + v) * Math.sin(a * 5 + v * 1.3); return V(Math.sin(a) * (mix(1.02, 1.42, e) * q + o) - .55 * v * v, mix(3.60, .50, v) + .35 * v * v * Math.abs(Math.sin(a)) ** 3, -.1 + Math.cos(a) * (mix(.96, 1.0, e) * q + o) - .16 * v * v); }, mid = p => V(-.2, p.y, -.1);
  A(cape, skin('laoKback', back(0), 32, 12, .03, mid), 0x6b2a30);
  pelt(k, cape, 'laoKingC', back(.05), { cols: TAN, n: 24, m: 9, len: .46, w: .085, lift: .22, out: mid });
  brush(k, cape, 'laoKingT', [V(-1.0, 1.75, -.75), V(-1.55, 1.36, -.70), V(-2.10, 1.34, -.55), V(-2.60, 1.60, -.40)], .17, { cols: [0x6e4a33, 0x8a6844, 0xb8955f, 0xe0c793] });
  {
    const leg = o => (u, v) => V(mix(-.90, -2.05, v) , mix(2.95, 2.28, v) - (u - .5) * mix(1.1, .34, v ** .7), -.42 + .10 * v + .06 * Math.sin(u * 5) + o);
    A(cape, skin('laoKleg', leg(.03), 14, 14, .03, () => V(-1.4, 2.5, -4)), 0x6b2a30);
    pelt(k, cape, 'laoKingL', leg(-.03), { cols: TAN, n: 7, m: 8, len: .28, w: .055, lift: .2, out: () => V(-1.4, 2.5, 4) });
    paw(k, cape, [-2.20, 2.20, -.32], [0, 0, -1.15], .95, 0x4c4a4c);
  }

  {
    const L = lin(-1, 1, 22).map(t => B(t * .95, 2.88 - .34 * (1 - t * t)).add(V(0, 0, .05)));
    N(torso, lock('kcord', L.filter((_, i) => i % 2 == 0), () => .035, { flat: 1, n: 24 }), 0x3a2a22);
    fangs(k, torso, [4, 6, 8, 14, 16, 18].map(i => L[i]), .30, .045, TUSK, 0x8b929c);
    wolfSkull(k, torso, [-.10, 2.26, .84], [-.10, -.15, .16], .48);
    wolfSkull(k, torso, [.07, 2.00, .80], [-.10, .15, -.06], .36);
    F(torso, tor(.085, .018), 0xa9b6c2, [.08, 1.70, .84], { s: [1, 1.2, 1] });
  }
  for (const s of S2) for (let i = 0; i < 5; i++) F(torso, lock('kw' + s + i, [V(s * .10, 2.10 - i * .035, .66), V(s * (.34 - i * .02), 2.16 - i * .06, .66), V(s * (.58 - i * .06), 2.46 - i * .10, .62)], t => .044 - .02 * t, { flat: .6, n: 8 }), GOLD, [0, 0, 0], { px: k.fine * .8 });
  for (const y of [2.34, 1.98]) F(torso, lock('kr' + y, lin(-1.2, 1.2, 8).map(a => V(Math.sin(a) * .62, y - .12 * Math.cos(a), Math.cos(a) * .48 + .02)), () => .035, { flat: 1, n: 20 }), 0xa3282c);

  A(apron, skin('laoKtab', (u, v) => { const q = u * 2 - 1; return V(q * .40 * (1 - .15 * v), 2.0 - v * (1.42 - .55 * Math.abs(q) ** 1.5), .40 + .16 * v + .04 * Math.sin(u * 11)); }, 30, 16, .04, () => V(0, 1, -3)), 0x6b2630);
  for (const s of S2) stole(k, apron, 'laoKtab' + s, [V(s * .40, 1.95, .44), V(s * .39, 1.45, .50), V(s * .33, .98, .56), V(s * .02, .62, .60)], .055, { cols: TAN, n: 3, m: 11, len: .17, w: .042, lift: .3 });

  onPad(k, b.pads[0], 'lao', 0xe6e9ee, .52, .62);
  F(b.pads[0], ext('laoStar', lin(0, 2 * PI, 16).slice(0, -1).map((a, i) => { const r = i & 1 ? .035 : i % 4 ? .07 : .14; return [Math.sin(a) * r, Math.cos(a) * r]; }), .02, .006), 0xf0c22e, padAt(1.02, .15, .05).toArray(), { r: [-.2, PI / 2 - 1.02, 0], px: k.fine * .7 });
  for (let i = 0; i < 6; i++) { const a = .25 + i * .17, q = grp(b.pads[0], padAt(a, -.22 - .09 * Math.cos(a) ** 2, .055).toArray(), [0, PI / 2 - a, 0]); sign(k, q, i, [0, 0, 0], .085, 0x3a2018); }
  onPad(k, b.pads[1], 'lao', 0x8b94a6, .55, .70);
  fangs(k, torso, [V(-1.16, 2.76, .80)], .32, .055, TUSK, 0x8b929c);

  {
    const D = V(.60, -.74, .30).normalize(), w = grip(k, b.arm[0], 'laoK0', -1, V(-1.02, 2.98, 0), V(-1.40, 2.68, .20), V(-1.60, 2.50, .62), D, H);
    F(w, cyl(.075, .075, 1.35, 14), 0x4a2f45, [0, -.78, 0], { px });
    for (let i = 0; i < 9; i++) F(w, cyl(.088, .088, .05, 14), 0x5d3d56, [0, -1.36 + i * .14, 0], { px: 0 });
    F(w, cyl(.070, .070, 1.2, 14), 0x4a4e57, [0, .52, 0], { px });
    for (const y of [-1.46, -.16, .20, .62]) F(w, cyl(.115, .115, .10, 14), COPPER, [0, y, 0]);
    for (let i = 0; i < 9; i++) N(w, cyl(.002, .025, .08, 6), 0x8b929c, [Math.cos(i * 2.1) * .09, .30 + (i % 3) * .10, Math.sin(i * 2.1) * .09], { r: [Math.sin(i * 2.1) * 1.5, 0, -Math.cos(i * 2.1) * 1.5] });
    A(w, box(.20, .42, .20, .03), 0x59606c, [0, .90, 0]);
    sign(k, w, 2, [0, .90, .10], .22, 0xc3ccd6);
    F(w, tor(.15, .035), 0x2b2f38, [0, -1.80, 0], { s: [1, 2, 1], px });
    const h = grp(w, [0, 1.42, 0]), polar = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
    for (const s of S2) {
      A(h, ext('laoKax' + s, flip(s, [[.08, .18], [.08, -.16], ...lin(2.6, -1.6, 10).map(a => [.31 + .19 * Math.cos(a), -.37 + .19 * Math.sin(a)]), [.38, -.78], [.68, -.68], [.90, -.42], [1.02, -.06], [1.02, .32], [.78, .54], [.71, .42], [.58, .46], [.48, .32], [.28, .30]]), .09, .03), 0x7d2a33);
      for (const [r0, r1, n, o] of [[.60, .78, 6, 0], [.80, .98, 7, .1]]) for (let i = 0; i < n; i++) {
        const a0 = mix(-.92, .36, i / n) + .015 + o * .4, a1 = mix(-.92, .36, (i + 1) / n) - .015 + o * .4;
        N(h, ext(`laoKbr${s}${r0}${i}`, flip(s, [polar(r0, a0), polar(r1, a0 + .02), polar(r1, a1 - .02), polar(r0, a1)]), .15, .008), [0xa8434a, 0x96363f, 0xb9544f][(i * 2 + n) % 3]);
      }
      F(h, ext('laoKag' + s, flip(s, [[.0, .16], [.14, .18], [.28, .08], [.52, .10], [.60, .0], [.48, -.04], [.54, -.12], [.28, -.16], [.12, -.18], [0, -.20]]), .20, .015), 0xc79a6a);
      N(h, ball(.03, 8), INK, [s * .30, .0, .12]);
      for (let i = 0; i < 3; i++) N(h, cyl(.018, .002, .08, 6), BONE, [s * (.36 + i * .07), -.07, .115]);
    }
    F(h, box(.20, .20, .28, .02), 0x59606c);
    N(h, box(.13, .13, .31, .02), 0x1fa3ad, [0, 0, 0]);
    A(h, cyl(.12, .10, .16, 16), 0x59606c, [0, .28, 0]);
  }
  {
    const el = V(1.42, 2.68, .16), wr = V(1.80, 2.44, .52), d = wr.clone().sub(el).normalize(), h = arm(k, b.arm[1], 'laoK1', 1, V(1.02, 2.98, 0), el, wr, V(.35, .9, .1), H);
    openHand(k, h, 1, f);
    const u = frame(b.arm[1], wr.clone().add(V(.12, .40, -.28)), d, V(0, 1, 0));
    A(u, box(.40, .90, .42, .04), 0x2b2f38);
    F(u, box(.44, .16, .46, .03), 0x59606c, [0, -.38, 0]);
    for (const x of [-.10, .10]) { A(u, cyl(.080, .080, .24, 16), 0x8b929c, [x, .55, 0]); N(u, cyl(.045, .045, .02, 12), INK, [x, .675, 0]); }
    A(u, box(.32, .42, .24, .03), 0x23262f, [.0, -.05, -.56]);
    mark(k, grp(u, [0, .05, .22]), 'lao', .34, 0xc79a6a);
  }
  mark(k, onShin(b, 1, .5, .34), 'lao', .62, 0xc79a6a);
  mark(k, onShin(b, 0, .46, .34), 'lao', .46, 0xc79a6a);
  for (const i of [0, 1]) {
    shinBand(k, b, i, 'laoK', COPPER, .74, .17);
    for (let j = 0; j < 5; j++) sign(k, onShin(b, i, .5 + (j - 2) * .062, .74, .055), j + i * 2, [0, 0, 0], .11, 0x3a2018);
  }
  return b.root;
};

const GREYFUR = [0x43484f, 0x5b6169, 0x9da3a8, 0xe3e6e6];

const runner = px => {
  const P = { f: 0x7199c4, hi: 0x4f7299, gold: GOLD, white: 0xe6e9ee, silver: 0xa9b6c2, eye: 0xff5a2a }, RED = 0x8e2a2a, GEM = 0xc4302b, BLACK = [0x15181c, 0x1b2126, 0x262f35, 0x43606a];
  const b = hero(P, { px, belt: 0x23262f, collar: 0, swing: [.05, .22], tall: 6.0, top: 4.6, face: 1.12 });
  const { k, torso, cape, B, A, F, N, grp } = b, { f, hi } = P;
  gorget(k, torso, 'laoRun', f, f, { s: .98 });
  b.head.rotation.set(-.06, .42, -.04);
  b.face({ skin: 0xe2b69c, shade: 0x8f5546, brow: 0x1b1d22, shout: 1, lean: 1, iris: 0x4a7a8a });
  cut(k, b.head, 'laoRun', BLACK, { line: .205 });
  {
    const h = grp(torso, [0, 3.62, .06], [0, 0, 0], 1.12);
    F(h, cyl(.050, .075, .20, 14), RED, [-.02, .42, -.12], { r: [-.25, 0, .10] });
    for (const y of [.36, .42, .48]) F(h, cyl(.074, .078, .035, 14), 0xb33a34, [-.02 + (.42 - y) * -.1, y, -.12 - (y - .42) * .25], { r: [-.25, 0, .10], px: k.fine * .6 });
    for (let i = 0; i < 9; i++) {
      const q = (i - 4) / 4, z = -.16 + .05 * Math.cos(i * 2.1);
      F(h, lock('rt' + i, [V(-.02, .50, -.14), V(-.16, .76 + q * .06, z), V(-.55, .84 + q * .10, z), V(-.95, .64 + q * .13, z + .05), V(-1.32, .66 + q * .16, z + .08), V(-1.62 + Math.abs(q) * .22, .84 + q * .20, z + .10)], taper(.070, .05), { flat: .7, n: 18 }), BLACK[[1, 2, 1, 3, 1, 2, 1, 3, 2][i]], [0, 0, 0], { px: k.fine * .8 });
    }
    braid(k, h, [V(-.17, .10, -.02), V(-.36, .02, -.06), V(-.62, .10, -.12)], .062, [BLACK[2], BLACK[1]], GOLD, 'ra');
  }
  for (const s of S2) {
    wolf(k, torso, { p: [s * 1.02, 3.62, -.42], r: [-.04, s * 1.02, 0], s: .66, c: GOLD, dark: 0x8a5a2a, snout: 0xb98046, nose: 0x6b4420, eye: 0xff5a2a, glow: 1, jaw: .55 });
    F(torso, cyl(.26, .28, .16, 20), 0x4a505e, [s * .82, 3.56, -.54], { r: [0, s * 1.02, PI / 2] });
  }
  const G0 = { cols: GREYFUR, len: .32, w: .060 };
  pelt(k, torso, 'laoRunS', (u, v) => { const a = mix(3.70, 2 * PI - .50, u), q = v * PI / 2, r = Math.sin(q); return V(Math.sin(a) * mix(.46, 1.46, r), 3.50 - .74 * (1 - Math.cos(q)) + .10 * r, -.04 + Math.cos(a) * mix(.36, .82, r)); }, { ...G0, n: 17, m: 8, lift: .36 });
  stole(k, torso, 'laoRunP', [V(-1.12, 3.02, -.50), V(-1.42, 2.72, -.42), V(-1.80, 2.52, -.28), V(-2.18, 2.46, -.16)], .17, { ...G0, cols: [0xa0a6aa, 0xb9bec2, 0xd3d8da, 0xf2f4f4], n: 6, m: 9 });
  paw(k, torso, [-2.40, 2.42, -.08], [0, 0, -1.30], .85, 0xd3d8da, 0x59606c);
  {
    const L = lin(-1, 1, 16).map(t => V(Math.sin(t * 1.15) * .66, 3.12 - .20 * Math.cos(t * 1.15), .02 + Math.cos(t * 1.15) * .60));
    N(torso, lock('rcord', L.filter((_, i) => i % 2 == 0), () => .034, { flat: 1, n: 24 }), 0x59606c);
    fangs(k, torso, L.slice(1, -1), .26, .040, 0xd9d2bf, 0x8b929c);
    const m = grp(torso, [.46, 3.00, .62], [-.10, .45, 0], 1);
    F(m, ext('laoRbr', lin(0, 2 * PI, 14).slice(0, -1).map((a, i) => { const r = i & 1 ? .13 : .25; return [Math.sin(a) * r * 1.1, Math.cos(a) * r]; }), .06, .02), GOLD);
    F(m, ext('laoRgm', [[0, .14], [.10, 0], [0, -.14], [-.10, 0]], .10, .02), GEM, [0, 0, .04]);
    const t = grp(torso, [.56, 2.68, .60], [-.05, .45, -.08]);
    F(t, ext('laoRtg', [[-.05, .13], [.05, .13], [.10, .06], [.10, -.08], [0, -.15], [-.10, -.08], [-.10, .06]], .04, .012), 0xb9c3cc);
    sign(k, t, 2, [0, -.01, .02], .13, 0x23262f);
  }
  for (const s of S2) for (let i = 0; i < 3; i++) { const p = B(s * (.62 + i * .13), 2.62); N(torso, bar(.035, .13, .04), INK, p.toArray(), { r: [0, s * (.62 + i * .13), s * .25] }); }
  for (const y of [2.10, 1.92]) F(torso, lock('rb' + y, lin(-1.5, 1.5, 8).map(a => V(Math.sin(a) * .49, y, Math.cos(a) * .405)), () => .030, { flat: 1, n: 20 }), 0xa3282c);
  {
    const m = grp(torso, [0, 2.0, .43], [-.05, 0, 0]);
    F(m, ext('laoRbk', [[0, .17], [.12, .13], [.30, .16], [.24, .04], [.27, -.06], [.12, -.10], [0, -.17], [-.12, -.10], [-.27, -.06], [-.24, .04], [-.30, .16], [-.12, .13]], .07, .02), GOLD);
    F(m, ext('laoRgm', [[0, .14], [.10, 0], [0, -.14], [-.10, 0]], .10, .02), GEM, [0, 0, .04], { s: [.95, .95, 1] });
    A(torso, box(.32, .30, .20, .04), 0x6b4128, [.54, 1.90, .28], { r: [0, .75, 0] });
    F(torso, box(.34, .13, .22, .03), 0x7d4f33, [.54, 1.99, .28], { r: [0, .75, 0] });
    A(torso, box(.20, .56, .26, .04), 0x5a3422, [.78, 1.66, .02], { r: [.10, .9, .16] });
    F(torso, box(.06, .60, .28, .02), 0x8a5a38, [.80, 1.68, .05], { r: [.10, .9, .16] });
  }
  stole(k, torso, 'laoRunH', [V(-.36, 2.04, .40), V(-.58, 1.94, .36), V(-.78, 1.78, .22), V(-.86, 1.60, .02)], .17, { cols: [0x43382e, 0x5d4c3c, 0x8f7a60, 0xc3ad8c], n: 5, m: 6, len: .24, w: .050 });

  cloth(k, cape, 'RunC', o => (u, v) => { const a = mix(1.30, 2 * PI - 1.30, u), e = v ** 1.2, q = 1 + .10 * (.2 + v) * Math.sin(a * 6 + v * 1.4); return V(Math.sin(a) * (mix(.80, 1.42, e) * q + o) + .18 * v * v, mix(3.10, .62, v) + .30 * v * v * Math.abs(Math.sin(a)) ** 3, -.10 + Math.cos(a) * (mix(.74, .95, e) * q + o) - .28 * v * v); }, 0x9a2e2c, 0x6b2022, p => V(0, p.y, -.1));

  {
    const D = V(.50, .86, -.08).normalize(), w = grip(k, b.arm[0], 'laoR0', -1, V(-.78, 2.96, 0), V(-1.30, 3.02, -.06), V(-1.52, 3.36, .26), D, { f, hi, cuff: f }), YEL = 0xe0a426;
    F(w, cyl(.060, .060, .70, 14), 0x2b2f38, [0, -.06, 0], { px });
    for (let i = 0; i < 4; i++) F(w, cyl(.070, .070, .04, 14), 0x43484f, [0, -.32 + i * .13, 0], { px: 0 });
    A(w, ball(.105, 14), GOLD, [0, -.46, 0]);
    F(w, cyl(.085, .085, .08, 14), GOLD, [0, .29, 0]);
    A(w, ext('laoRhs', [[-.24, .36], [.24, .36], [.27, .58], [.21, .78], [-.21, .78], [-.27, .58]], .17, .025), 0x3a3f4a);
    A(w, ext('laoRbl', [[-.155, .74], [.155, .74], [.155, 3.02], [.06, 3.20], [-.06, 3.20], [-.155, 3.02]], .10, .02), YEL);
    for (const s of S2) {
      F(w, ext('laoRed', [[-.03, .78], [.03, .78], [.03, 3.00], [-.03, 3.04]], .07, .008), 0x59606c, [s * .185, 0, 0], { px: k.fine * .7 });
      for (let i = 0; i < 15; i++) F(w, ext('laoRth' + s, flip(s, [[-.01, -.055], [.05, -.045], [.13, .055], [.05, .045], [-.01, .055]]), .05, .006), 0xb9c3cc, [s * .215, .86 + i * .150, 0], { px: k.fine * .6 });
    }
    F(w, ext('laoRgm', [[0, .14], [.10, 0], [0, -.14], [-.10, 0]], .10, .02), GEM, [0, .98, .03]);
    for (let i = 0; i < 7; i++) sign(k, w, i * 5 + 1, [0, 1.30 + i * .24, .065], .19, 0x33240f);
    N(w, cyl(.045, .045, .16, 14), 0xa9b6c2, [0, 3.04, 0], { r: [PI / 2, 0, 0] });
    wolfSkull(k, w, [.02, .60, .16], [-.1, 0, 0], .34);
    for (let i = 0; i < 7; i++) F(w, lock('rg' + i, [V(-.16 + i * .05, .50, .02), V(-.26 + i * .085, .30, .06), V(-.32 + i * .10, .10 + .03 * (i % 2), .02)], taper(.045), { n: 8 }), BLACK[1 + i % 3], [0, 0, 0], { px: k.fine * .7 });
  }
  {
    const h = arm(k, b.arm[1], 'laoR1', 1, V(.78, 2.96, 0), V(1.26, 2.92, .24), V(1.64, 3.06, .56), V(.1, 1, -.3), { ...PD, fs: 1.55, f, hi, cuff: f });
    openHand(k, h, 1, f, 0x23262f, .30);
  }
  mark(k, onShin(b, 1, .5, .26), 'lao', .46, 0x23303a);
  for (const i of [0, 1]) {
    shinBand(k, b, i, 'laoR', COPPER, .66, .30);
    for (let j = 0; j < 9; j++) N(onShin(b, i, .5 + (j - 4) * .055, .66, .055), ext('laoRkn', [[-.035, 0], [0, .035], [.035, 0], [0, -.035]], .012, .003), 0x5a3018, [0, 0, 0], { r: [0, 0, j & 1 ? .4 : -.4] });
    const s = S2[i], t = grp(b.leg[i].foot, [s * .668, 0, 0], [0, s * .304, 0]);
    for (let j = -1.5; j < 2; j++) F(t, lock('rcl', [V(0, .20, .46), V(0, .20, .60), V(0, .04, .68)], x => .036 * (1 - x) ** .6 + .004, { flat: 1, n: 7, face: V(1, 0, 0) }), COPPER, [j * .115, 0, -.02 * j * j], { px: k.fine * .8 });
  }
  {
    const g = b.leg[0].shin.children[0], S = b.leg[0].skin, L = lin(.24, .76, 8).map(u => S(u, .10).multiply(V(1.14, 1, 1.14)));
    N(g, lock('rkc', L, () => .030, { flat: 1, n: 18 }), 0x8b929c);
    fangs(k, g, L.slice(1, -1), .20, .034, 0xd9d2bf, 0x8b929c);
  }
  return b.root;
};

const onArm = (g, el, wr, along, R) => { const d = wr.clone().sub(el), q = frame(g, el.clone().addScaledVector(d, along), d, V(0, 0, 1)); return q.translateZ(R); };
const cranium = (k, g, p, r, s, { c = BONE, lens } = {}) => {
  const q = k.grp(g, p, r, s), { A, F, N } = k;
  A(q, C('laoCr', () => loft([[-.22, .15, .12, .14], [-.12, .22, .20, .08], [.02, .26, .28, .0], [.20, .30, .35, -.04], [.36, .25, .29, -.05], [.46, .12, .15, -.05]].map(e => [...e, 0, 2.3]), 26)), c);
  A(q, C('laoCj', () => loft([[-.42, .10, .07, .20], [-.36, .14, .12, .16], [-.24, .15, .13, .13]].map(e => [...e, 0, 2.6]), 20)), c);
  for (const e of S2) {
    if (lens && e < 0) { F(q, cyl(.105, .115, .16, 18), 0x59606c, [-.12, .04, .30], { r: [PI / 2, 0, 0] }); N(q, ball(.080, 14), lens, [-.12, .04, .37], { s: [1, 1, .5], e: 1 }); }
    else N(q, ball(.085, 14), INK, [e * .12, .04, .245], { s: [1.05, .95, .55] });
    F(q, bar(.17, .05, .08), c, [e * .12, .14, .285], { r: [0, e * .25, e * .18], px: k.fine * .6 });
  }
  N(q, ext('laoCn', [[0, .06], [.045, -.05], [-.045, -.05]], .04, .004), INK, [0, -.08, .285]);
  for (let i = -2; i <= 2; i++) { F(q, bar(.05, .075, .04), 0xf0e6cc, [i * .055, -.215, .265 - .010 * i * i], { px: k.fine * .5 }); N(q, bar(.045, .06, .04), 0xf0e6cc, [i * .050, -.295, .265 - .010 * i * i]); }
  return q;
};
const raven = (k, g, p, r, s) => {
  const q = k.grp(g, p, r, s), { A, F, N } = k, D = 0x272d38, SHEEN = 0x3f6272;
  A(q, C('laoRvB', () => loft([[-.52, .10, .08, -.22], [-.30, .21, .19, -.10], [0, .27, .25, 0], [.26, .21, .20, .05], [.38, .16, .17, .09], [.54, .165, .19, .13], [.66, .11, .13, .13], [.71, .03, .04, .12]].map(e => [...e, 0, 2.2]), 24)), D);
  A(q, lock('rvb', [V(0, .56, .26), V(0, .57, .42), V(0, .50, .56), V(0, .42, .62)], t => .075 * (1 - t) + .012, { flat: 1, n: 8, face: V(1, 0, 0) }), 0x4a4e57);
  for (const e of S2) N(q, ball(.036, 10), e < 0 ? 0xff4a2a : 0xe9dcc4, [e * .125, .59, .245], { e: 1 });
  for (let i = -3; i <= 3; i++) F(q, ext('laoRvT', [[-.06, 0], [-.10, -.62], [0, -.72], [.10, -.62], [.06, 0]], .03, .01), i & 1 ? SHEEN : D, [i * .035, -.40, -.18 - .012 * Math.abs(i)], { r: [.30, 0, i * .17] });
  for (let i = 0; i < 9; i++) F(q, ext('laoRvF', [[-.05, .06], [-.06, -.10], [0, -.18], [.06, -.10], [.05, .06]], .03, .008), i % 3 ? D : SHEEN, [((i % 3) - 1) * .13, .20 - (i / 3 | 0) * .15, .225 - (i / 3 | 0) * .02], { r: [-.1, ((i % 3) - 1) * .5, 0], px: k.fine * .7 });
  for (const e of S2) {
    const w = k.grp(q, [e * .17, .22, -.02], [0, -e * .16, e * (e < 0 ? .62 : .34)]), c = new T.CatmullRomCurve3([V(0, 0, 0), V(e * .42, .34, 0), V(e * .92, .58, 0), V(e * 1.42, 1.08, 0)]);
    for (const [n, len, wide, z, a0, a1] of [[11, 1.02, 1, 0, -1.45, .95], [8, .52, .9, .05, -1.40, .60]]) for (let i = 0; i < n; i++) {
      const t = i / (n - 1), at = c.getPoint(t * .98 + .02), a = mix(a0, a1, t ** 1.15), f = k.grp(w, [at.x, at.y, z - i * .004], [0, 0, e * (a - PI / 2)]);
      f.scale.set(wide, len * mix(.72, 1.12, Math.sin(t * 2.2)), 1);
      F(f, ext('laoRvW', [[-.05, 0], [-.095, .30], [-.10, .70], [-.05, .95], [.02, 1], [.085, .82], [.10, .35], [.05, 0]], .03, .008), z ? 0x343b48 : D, [0, 0, 0], { px: k.fine * .9 });
      N(f, bar(.022, .84, .05), SHEEN, [0, .46, 0]);
    }
    A(w, lock('rvw' + e, [c.getPoint(0), c.getPoint(.35), c.getPoint(.7), c.getPoint(1)].map(v => v.setZ(.07)), t => .10 - .055 * t, { flat: .8, n: 12 }), 0x4a3a52);
    for (const t of [.30, .60, .86]) { F(w, cyl(.075, .075, .10, 14), 0xb9c3cc, c.getPoint(t).setZ(.13).toArray(), { r: [PI / 2, 0, 0], px: k.fine * .7 }); N(w, cyl(.032, .032, .12, 10), 0x59606c, c.getPoint(t).setZ(.13).toArray(), { r: [PI / 2, 0, 0] }); }
    F(q, lock('rvc' + e, [V(e * .10, -.34, .10), V(e * .14, -.52, .22), V(e * .12, -.66, .20)], () => .040, { flat: 1, n: 7 }), 0x8b929c);
  }
  return q;
};
const OLDFUR = [0x3f3630, 0x574a40, 0x8a7966, 0xc4b5a0];

const storm = px => {
  const P = { f: 0x6ba0c4, hi: 0x4d7f9f, gold: 0x6ba0c4, white: 0xe6e9ee, silver: 0xa9b6c2, eye: 0x4fe0d4, belt: 0x23262f };
  const b = heavy(P, { px, arch: 1, look: 3.75, tall: 7.0, top: 5.2, swing: [.04, .04] });
  const { k, torso, apron, cape, A, F, N, grp } = b, { f, hi } = P, H = { R: .32, fs: 2.0, r: .22, f, hi, cuff: f }, RUNE = 0x26394a, TEAL = 0x3fe6d6, VIOLET = 0xc06be0;
  const HAIR = [0x8a3e14, 0xb4581c, 0xd27a2c];
  b.head.position.set(0, 3.36, .32);
  b.face({ skin: 0xe0ac90, shade: 0x7a3f3a, brow: 0x8a3e14, shout: 1, lean: 1, iris: 0x4a8a9a });
  b.head.children[0].clear();
  b.head.rotation.set(0, -.12, .04);
  hair(k, b.head, 'laoStorm', [0x6b2e10, ...HAIR], { style: 'back', len: .13, line: .20, n: 18, m: 6 });
  bare(b.head);
  for (const s of S2) for (let i = 0; i < 4; i++) F(b.head, lock('sh' + s + i, [V(-.03 + s * .01, .325, .12 - i * .02), V(s * (.12 + i * .02), .27, .20 - i * .03), V(s * (.185 + i * .025), .08, .17 - i * .03), V(s * (.205 + i * .035), -.14, .17 - i * .02), V(s * (.27 + i * .045), -.26 + i * .06, .20)], taper(.044)), HAIR[(i + (s > 0)) % 3], [0, 0, 0], { px: k.fine * .8 });
  for (const s of S2) F(b.head, lock('sm' + s, [V(s * .012, -.095, .235), V(s * .075, -.10, .235), V(s * .13, -.18, .215), V(s * .19, -.24, .24)], taper(.036, .1), { n: 9 }), HAIR[1], [0, 0, 0], { px: k.fine * .8 });
  beard(k, b.head, 'laoStorm', [0x6b2e10, ...HAIR], { long: .12, len: .17, n: 16, m: 5, w: .028, moustache: 0 });
  bare(b.head);
  bunch(k, b.head, 's0', [V(-.11, -.25, .19), V(-.20, -.37, .38), V(-.38, -.46, .56), V(-.70, -.50, .60)], .100, HAIR, 0xe0b45a, .52);
  bunch(k, b.head, 's1', [V(.08, -.27, .19), V(.12, -.42, .40), V(.05, -.62, .58), V(-.12, -.82, .62)], .100, HAIR, 0xe0b45a, .50);

  wolf(k, torso, { id: 'storm', p: [0, 4.26, -.02], r: [.02, 0, 0], s: 1.28, c: 0x75685a, face: 0x94836f, dark: 0x453b35, snout: 0x5b5552, cols: [OLDFUR[0], 0x51463e, 0x7d6d5c, 0xa8977f], cheek: OLDFUR });
  const G0 = { cols: OLDFUR, len: .36, w: .066 };
  cloak(k, torso, 'laoStorm', { ...G0, a0: .98, y: 4.12, rx: [.48, 1.30], rz: [.42, .92], z: -.22, drop: .92, dip: 0, n: 30, m: 9, lift: .42 });
  pelt(k, cape, 'laoStormB', (u, v) => { const a = mix(1.75, 2 * PI - 1.75, u); return V(Math.sin(a) * mix(1.12, .98, v), mix(3.35, 1.70, v), -.16 + Math.cos(a) * mix(.90, .84, v)); }, { ...G0, n: 16, m: 6, len: .42, w: .08, lift: .25 });
  {
    const p = b.pack;
    p.position.set(0, 3.22, -1.18);
    for (const s of S2) { A(p, ball(.27, 20), f, [s * .82, .34, .10]); F(p, cyl(.19, .22, .20, 18), 0x8b929c, [s * .78, .12, -.10], { r: [.35, 0, 0] }); N(p, cyl(.15, .15, .22, 16), INK, [s * .78, .11, -.10], { r: [.35, 0, 0] }); }
    A(p, cyl(.34, .36, .10, 28), f, [0, -.10, -.25], { r: [PI / 2, 0, 0] });
    mark(k, grp(p, [0, -.10, -.32], [0, PI, 0]), 'lao', .46, 0xc98a5e);
    for (let i = -3; i <= 3; i++) N(p, bar(.05, .22, .03), INK, [i * .095, .38, -.235]);
  }
  const PURPLE = 0x6f4672, DEEP = 0x553459;
  cloth(k, cape, 'StormC', o => (u, v) => V(mix(-.30, -2.30, v) - .22 * v * Math.sin(u * 7 + 1), mix(3.10 - .30 * v, 1.25 - .55 * v, u) + .10 * v * Math.sin(u * 5), -.66 - .25 * v + .20 * (.25 + v) * Math.sin(u * 16 + v * 2) - o), DEEP, PURPLE, p => V(p.x, p.y, 5), 34, 14);
  cloth(k, cape, 'StormD', o => (u, v) => { const a = mix(1.75, 2 * PI - 1.75, u), q = 1 + .08 * (.3 + v) * Math.sin(a * 6); return V(Math.sin(a) * (mix(.86, 1.20, v) * q + o), mix(2.2, .55, v), -.14 + Math.cos(a) * (mix(.74, .92, v) * q + o)); }, PURPLE, DEEP, p => V(0, p.y, -.1), 26, 10);
  for (let i = 0; i < 5; i++) N(cape, ball(.045, 10), 0x1f1424, [-2.12 - .16 * Math.sin((.1 + i * .2) * 7 + 1), 2.55 - i * .42, -.88 + .23 * Math.sin((.1 + i * .2) * 16 + 1.9)], { s: [1, 1, .6] });

  {
    const e0 = V(-1.05, 2.44, .62), w0 = V(.12, 2.58, 1.04), e1 = V(1.46, 3.00, .46), w1 = V(.86, 3.42, .98), D = V(0, 1, 0);
    const w = grip(k, b.arm[0], 'laoS0', -1, V(-1.02, 2.98, 0), e0, w0, D, H);
    arm(k, b.arm[1], 'laoS1', 1, V(1.02, 2.98, 0), e1, w1, V(.4, .2, 1), H);
    for (const [a, i, t, y] of [[0, 0, .24, .10], [0, 4, .24, -.12], [1, 3, .30, .10], [1, 2, .30, -.12]]) sign(k, onArm(b.arm[a], [e0, e1][a], [w0, w1][a], t, .335), i, [y, 0, 0], .20, RUNE).rotation.z = -PI / 2;
    for (const a of [0, 1]) wolfSkull(k, onArm(b.arm[a], [e0, e1][a], [w0, w1][a], .60, .33), [0, 0, 0], [0, 0, a ? 2.6 : .4], .22, { c: 0xd39a74 });
    A(w, cyl(.080, .080, 4.72, 16), 0x23232c, [0, -.06, 0]);
    for (let i = 0; i < 13; i++) { const y = -1.96 + i * .30, c = y > .1 ? TEAL : VIOLET; if (Math.abs(y) > .2 && Math.abs(y - .93) > .22) sign(k, w, i * 5 + 2, [0, y, .075], .21, c, 1); }
    A(w, cyl(.125, .125, .16, 16), 0xc98a5e, [0, -2.36, 0]);
    A(w, cyl(.10, .125, .10, 16), 0xe6d3c0, [0, -2.24, 0]);
    A(w, box(.26, .34, .24, .03), 0xc98a5e, [0, 2.24, 0]);
    F(w, box(.30, .08, .28, .02), 0xe6d3c0, [0, 2.10, 0]);
    F(w, box(.14, .20, .20, .02), 0xe6d3c0, [-.16, 2.34, .02]);
    F(w, cyl(.075, .075, .40, 14), 0x59606c, [0, 2.52, 0]);
    wolfSkull(k, w, [0, 3.20, .02], [-.10, -.12, 0], .92, { eye: 0x2fd0d6 });
    F(w, lock('sred', [V(.06, 2.50, -.06), V(.42, 2.62, -.08), V(.46, 2.96, -.10), V(.20, 3.22, -.08)], () => .036, { flat: 1, n: 14 }), 0xb03a2c);
    brush(k, w, 'laoStormT', [V(-.12, 3.02, -.10), V(-.42, 3.10, -.10), V(-.66, 3.04, -.08), V(-.84, 3.12, -.06)], .12, { cols: [0x7d6447, 0x9c8058, 0xc4a878, 0xe6d3a8], n: 7, m: 7, len: .24, w: .055 });
  }
  raven(k, torso, [1.90, 4.46, -.25], [.08, -.35, .06], .86);
  F(torso, lock('scab', [V(.62, 3.62, -1.0), V(1.10, 3.98, -.80), V(1.62, 4.02, -.55), V(1.98, 4.38, -.38)], () => .042, { flat: 1, n: 16 }), 0xb03a2c);
  for (let i = 0; i < 9; i++) F(torso, ball(.075, 10), i & 1 ? 0x59606c : 0x343844, bend(V(.85, 3.42, -.9), V(1.55, 3.45, -.60), V(2.00, 4.30, -.42), 8)[i].toArray(), { px: k.fine * .7 });

  pelt(k, apron, 'laoStormA', (u, v) => { const q = u * 2 - 1; return V(q * .40 * (1 - .10 * v), 1.96 - v * (1.40 - .30 * Math.abs(q) ** 1.5), .47 + .16 * v - .05 * q * q); }, { cols: [0x7d6a50, 0x9c8562, 0xc4ab80, 0xe8d8b2], n: 8, m: 9, len: .24, w: .058, lift: .30, out: () => V(0, 1.4, -3) });
  {
    const m = grp(torso, [.02, 2.04, .70]);
    F(m, ext('laoSst', lin(0, 2 * PI, 16).slice(0, -1).map((a, i) => { const r = i & 1 ? .13 : .27; return [Math.sin(a) * r, Math.cos(a) * r]; }), .06, .015), 0xd39a74);
    wolfSkull(k, m, [0, .02, .06], [0, 0, 0], .22, { c: 0xd9a27c });
    const t = grp(apron, [.12, 1.60, .66], [-.1, 0, -.05]);
    F(t, ext('laoStg', [[-.06, .16], [.06, .16], [.11, .06], [.08, -.14], [0, -.18], [-.08, -.14], [-.11, .06]], .04, .012), 0x8b929c);
    sign(k, t, 4, [0, 0, .02], .17, RUNE);
    const q = grp(torso, [-.50, 1.80, .76], [-.12, -.24, .14]);
    A(q, box(.42, .74, .14, .03), 0x4a4540);
    F(q, box(.44, .24, .17, .03), 0x5b554e, [0, .27, 0]);
    F(q, ext('laoSgm', [[0, .09], [.06, 0], [0, -.09], [-.06, 0]], .06, .01), 0xc4402c, [0, .24, .08]);
    A(q, ext('laoSco', [[-.25, .10], [.25, .10], [.25, -.04], [0, -.15], [-.25, -.04]], .16, .02), 0xd39a74, [0, -.36, .01]);
    N(q, ball(.045, 10), 0xe0561e, [0, -.35, .11]);
    F(torso, box(.30, .12, .12, .03), 0x8b929c, [-.78, 2.12, .58], { r: [0, -.3, .12] });
    for (const i of [0, 1, 2]) N(torso, bar(.03, .06, .13), 0x3a3f4a, [-.86 + i * .07, 2.05, .60]);
    A(apron, C('laoSbag', () => loft([[-.24, .10, .08], [-.16, .17, .13], [.02, .15, .12], [.12, .08, .06], [.20, .12, .09]].map(e => [...e, 0, 0, 2.2]), 20)), 0x5b2f3a, [-.10, 1.12, .74]);
    fangs(k, apron, [V(.20, 1.30, .72)], .34, .045, TUSK, 0x8b929c);
  }
  for (const i of [0, 1]) {
    wolfSkull(k, grp(b.knee[i], [0, .10, .06]), [0, 0, 0], [-.05, 0, 0], .34, { c: 0xd9a27c });
    [[.42, .44, 3], [.50, .52, 2], [.58, .42, 5], [.40, .64, 1], [.57, .64, 0], [.50, .74, 4]].forEach(([u, v, n], j) => sign(k, onShin(b, i, u, v, .045), n + i, [0, 0, 0], j == 1 ? .26 : .18, RUNE));
  }
  onPad(k, b.pads[0], 'lao', 0xd39a74, .50, .80);
  sign(k, seat(b.pads[1], (u, v) => padAt(mix(0, 1.5, u), mix(.3, -.3, v)), .5, .45, .05), 2, [0, 0, 0], .24, RUNE);
  {
    const g = b.leg[0].shin.children[0], p = b.leg[0].skin(.27, .20);
    F(g, ball(.13, 14), 0xc98a5e, [p.x * 1.18, p.y, p.z * 1.1]);
    brush(k, g, 'laoStormK', [V(p.x * 1.2, p.y, p.z), V(p.x * 1.6, p.y - .10, p.z - .02), V(p.x * 2.1, p.y - .12, p.z - .05)], .15, { cols: [0x7d6447, 0x9c8058, 0xc4a878, 0xe6d3a8], n: 7, m: 6, len: .24, w: .055 });
  }
  return b.root;
};

const SNOW = [0xb4bcc2, 0xc6cdd1, 0xe2e6e8, 0xffffff];

const vanguard = px => {
  const P = { f: 0x5a83a2, hi: 0x3a4855, gold: 0xb9924a, white: 0xe6e9ee, silver: 0xa9b6c2, eye: 0xff3a2a }, G = P.gold, STEEL = 0x7c8590, LEATHER = 0x7a5236, GEM = 0xe0561e, YEL = 0xe0b02a;
  const b = hero(P, { px, belt: LEATHER, collar: 0, swing: [.06, .30], tall: 5.9, top: 5.2, look: 3.7, pad: [1.32, 1.08, 1.16], padR: [0x2b2f38, 0x2b2f38, {}], padL: [0x6d737c, G, {}] });
  const { k, torso, apron, B, A, F, N, grp } = b, { f, hi } = P;
  gorget(k, torso, 'laoVan', f, hi, { s: .98 });
  {
    const h = wolf(k, torso, { p: [0, 3.80, .04], r: [.10, .20, 0], s: 1.0, c: STEEL, face: 0x8c949e, dark: 0x4a515b, snout: 0x5b626c, nose: 0x2b2f38, eye: 0xff3a2a, glow: 1, tooth: 0xdfe3e6, jaw: .50 });
    for (const e of S2) {
      N(h, ext('laoVey' + e, flip(e, [[-.075, -.045], [-.05, .025], [.09, .075], [.10, .015], [.0, -.045]]), .05, .006), 0xff2a1e, [e * .180, .038, .228], { r: [-.30, e * .70, 0], e: 1 });
      N(h, ext('laoVew' + e, flip(e, [[-.03, -.018], [-.02, .015], [.05, .045], [.05, .015]]), .05, .004), 0xffc4a0, [e * .184, .040, .236], { r: [-.30, e * .70, 0], e: 1 });
      F(h, lock('vh' + e, [V(e * .36, -.18, -.20), V(e * .42, -.34, .02), V(e * .32, -.42, .24)], () => .060, { flat: 1, n: 10 }), 0x59606c);
      for (const i of [-1, 0, 1]) N(h, bar(.022, .16, .05), 0xc9b27a, [e * (.262 + i * .035), .30, -.095], { r: [-.05, e * .35, -e * .42] });
    }
    A(h, along('vc', [[-.30, .15, .05, .27], [-.10, .17, .06, .30], [.02, .13, .05, .285], [.08, .08, .03, .25]]), 0xb4cbd8, [0, 0, 0], LAID);
    N(torso, cyl(.24, .28, .36, 20), 0x23262f, [0, 3.36, -.02]);
  }
  wolf(k, torso, { id: 'van', p: [-1.14, 3.58, -.04], r: [.18, -1.10, 0], s: .86, c: 0xdde1e3, face: 0xe9ebec, dark: 0xa3abb1, snout: 0x8b9299, eye: 0xd2452c, cols: SNOW, cheek: SNOW });
  pelt(k, torso, 'laoVanS', (u, v) => { const a = mix(3.70, 2 * PI - .92, u), q = v * PI / 2, r = Math.sin(q); return V(Math.sin(a) * mix(.46, 1.40, r), 3.58 - .50 * (1 - Math.cos(q)) + .16 * r, -.08 + Math.cos(a) * mix(.34, .84, r)); }, { cols: SNOW, n: 17, m: 7, len: .32, w: .058, lift: .30 });
  for (const a of [.30, .72, 1.14]) F(b.pads[0], ext('laoVst', [[-.07, .10], [.03, .10], [.07, -.10], [-.03, -.10]], .02, .006), YEL, padAt(a, -.10, .045).toArray(), { r: [0, PI / 2 - a, 0], px: k.fine * .6 });
  fangs(k, b.pads[0], [.4, .6, .8].map(a => padAt(a, -.36, .06)), .24, .035, G, 0x8b929c);

  F(b.pads[1], ext('laoVwg', [[-.26, .10], [-.10, .20], [.12, .17], [.34, -.02], [.10, .02], [.08, -.06], [.0, .0], [-.03, -.12], [-.14, -.16], [-.12, -.02], [-.22, .0]], .04, .014), G, padAt(.62, .16, .035).toArray(), { r: [-.30, PI / 2 - .62, 0] });
  for (let i = 0; i < 7; i++) { const a = .10 + i * .19; sign(k, grp(b.pads[1], padAt(a, -.22 - .09 * Math.cos(a) ** 2, .055).toArray(), [0, PI / 2 - a, 0]), i * 2 + 1, [0, 0, 0], .085, 0x33260f); }
  sign(k, seat(b.pads[1], (u, v) => padAt(mix(0, 1.5, u), mix(.3, -.3, v)), .74, .56, .045), 1, [0, 0, 0], .16, 0x33383f);
  badge(k, torso, 'lao', [.70, 3.02, .66], .42, { c: G, on: 0x9fb4c2, in: G, r: [-.10, .45, 0] });

  const low = (t, v) => { const a = mix(-1.30, 1.30, t); return B(a, 2.36 + .13 * Math.cos(a * 1.2) + v); };
  F(torso, edging('laoVab', low, t => [t, 0], .060, .045, 36), G);
  for (let i = 0; i < 13; i++) { const t = .10 + i * .0667, a = mix(-1.30, 1.30, t), p = low(t, 0); sign(k, grp(torso, [p.x + Math.sin(a) * .045, p.y, p.z + Math.cos(a) * .045], [0, a, 0]), i * 7 + 3, [0, 0, 0], .075, 0x33260f); }
  {
    const cord = lin(-1, 1, 14).map(t => V(Math.sin(t * 1.05) * .66, 3.05 - .16 * Math.cos(t * 1.3), .03 + Math.cos(t * 1.05) * .58));
    N(torso, lock('vcord', cord.filter((_, i) => i % 2 == 0), () => .034, { flat: 1, n: 24 }), 0x8e3a2e);
    fangs(k, torso, [2, 3, 4, 10, 12].map(i => cord[i]), .20, .034, TUSK, 0x8b929c);
    const m = grp(torso, [-.22, 2.78, .60], [-.05, -.32, 0], 1.12);
    for (const s of S2) F(m, ext('laoVsw', [[-.03, -.22], [.03, -.22], [.03, .16], [0, .22], [-.03, .16]], .04, .01), G, [0, -.05, -.01], { r: [0, 0, s * 1.05] });
    cranium(k, m, [0, .03, -.02], [0, 0, 0], .30, { c: 0xcda55a });
    const q = grp(torso, [.26, 2.76, .60], [-.05, .36, 0], 1.12);
    for (const [x, y, r, a] of [[-.06, .03, .085, 0], [.07, .04, .085, .4], [0, -.06, .085, .8], [.0, .02, .15, 0]]) F(q, tor(r, .016), G, [x, y, .02], { r: [0, 0, a], s: [1, .9, 1], px: k.fine * .5 });
  }
  for (const s of S2) for (let i = 0; i < 3; i++) { const a = s * (.80 + i * .13), p = B(a, 2.68); N(torso, bar(.035, .15, .06), INK, p.toArray(), { r: [0, a, s * .25] }); }

  {
    A(torso, ext('laoVbk', [[-.26, .17], [.26, .17], [.26, -.06], [.16, -.20], [-.16, -.20], [-.26, -.06]], .09, .02), 0x7f93a1, [0, 2.02, .42]);
    F(torso, cyl(.125, .125, .05, 20), 0xb4c0c9, [0, 2.02, .49], { r: [PI / 2, 0, 0] });
    F(torso, ext('laoVgm', [[0, .11], [.075, 0], [0, -.11], [-.075, 0]], .07, .015), GEM, [0, 2.02, .51]);
    F(torso, lock('vbelt', [V(.10, 2.00, .43), V(.38, 1.94, .36), V(.56, 1.86, .10), V(.52, 1.84, -.20)], () => .060, { flat: .5, n: 12 }), 0x8f6446);
    F(torso, lock('vbelt2', [V(-.10, 2.00, .43), V(-.38, 1.94, .36), V(-.56, 1.86, .10), V(-.52, 1.84, -.20)], () => .060, { flat: .5, n: 12 }), 0x8f6446);
    for (const [x, z, a] of [[-.60, .12, -1.1], [-.52, -.20, -1.8], [.60, .02, 1.3]]) A(torso, box(.24, .34, .20, .04), 0x5a3f2e, [x, 1.80, z], { r: [0, a, 0] });
    A(apron, ext('laoVt1', [[-.20, .02], [.32, .02], [.36, -.62], [.30, -1.04], [.22, -.86], [.17, -1.22], [.05, -.82], [-.02, -.98], [-.08, -.70], [-.16, -1.06], [-.24, -.60]], .035, .014), LEATHER, [.05, 1.92, .42], { r: [-.10, 0, 0] });
    F(apron, ext('laoVt2', [[-.10, .02], [.16, .02], [.20, -.50], [.10, -.78], [.04, -.56], [-.05, -.70], [-.12, -.40]], .03, .012), 0x8f6446, [.10, 1.92, .47], { r: [-.10, 0, 0] });
    fangs(k, apron, [V(.18, 1.80, .55), V(.27, 1.81, .54), V(-.14, 1.80, .55)], .22, .034, TUSK, 0x8b929c);
  }
  {
    const q = grp(apron, [-.33, 1.80, .56], [0, -.18, 0]);
    cranium(k, q, [0, .02, -.02], [.10, 0, .05], .52);
    A(q, C('laoVbl', () => loft([[-.13, .13, .13], [-.10, .125, .125], [.02, .10, .10], [.09, .05, .05]].map(e => [...e, 0, 0, 2]), 20)), 0xd0a445, [.03, -.36, .04]);
    brush(k, q, 'laoVanT', [V(.03, -.42, .04), V(.03, -.70, .05), V(.0, -.96, .05), V(-.02, -1.16, .02)], .15, { cols: SNOW, n: 8, m: 7, len: .28, w: .060 });
    F(q, cyl(.085, .085, .04, 18), 0xb9924a, [-.22, -.24, .10], { r: [PI / 2, 0, .2] });
    F(q, cyl(.07, .075, .10, 14), 0xd0a445, [-.24, -.40, .08]);
    F(q, lock('vhorn', [V(-.24, -.42, .08), V(-.25, -.54, .10), V(-.29, -.70, .08)], t => .070 * (1 - t) ** .8 + .006, { flat: 1, n: 9 }), 0xd9b98a);
  }

  {
    const el = V(-1.16, 2.46, .02), wr = V(-1.34, 2.06, .36), h = arm(k, b.arm[0], 'laoV0', -1, V(-.78, 2.96, 0), el, wr, V(-.9, .3, .3), { ...PD, f, hi: 0x4a5058, cuff: 0x3a4149 });
    const d = V(-.38, -.74, .42).normalize(), at = h.position.clone().add(V(-.10, -.02, .10)), u = rifle(k, b.arm[0], at, d, { sc: 1.28, type: 'carbine', c: 0x2f3a3c, metal: 0x59646a, trim: 0x8a4a2a, up: V(-.80, .50, .10), scope: 0 });
    for (let i = 0; i < 9; i++) N(u, bar(.10, .05, .06), 0xa3adb3, [0, -.26 + i * .10, .30]);
    const m = basis(u, V(-.11, .54, .12), V(-1, 0, 0), V(0, 0, 1), V(0, 1, 0));
    wolf(k, m, { s: .50, c: 0xa8643c, dark: 0x6b3a22, snout: 0x95552f, nose: 0x5a2a16, eye: 0xffb060, glow: 1, tooth: 0xe8b088, jaw: .40 });
    F(u, ext('laoVgg', [[0, .06], [.05, 0], [0, -.06], [-.05, 0]], .22, .01), GEM, [0, -.06, .10], { r: [0, PI / 2, 0] });
  }
  {
    const el = V(1.20, 2.54, .08), wr = V(1.46, 2.18, .44), h = arm(k, b.arm[1], 'laoV1', 1, V(.78, 2.96, 0), el, wr, V(.55, .45, .75), { ...PD, fs: 1.75, f, hi: 0x4a5058, cuff: G });
    openHand(k, h, 1, 0x9fb4c2, 0x23262f, .14);
    const q = onArm(b.arm[1], el, wr, .42, .20);
    F(q, box(.30, .26, .10, .03), 0xb4cbd8);
    N(q, bar(.09, .16, .04), 0x4fd060, [-.06, 0, .05], { e: 1 });
    for (const y of [-.05, .05]) N(q, bar(.07, .06, .04), 0xd2452c, [.07, y, .05], { e: 1 });
    F(b.arm[1], cyl(.235, .235, .07, 24), G, el.clone().lerp(wr, .14).toArray()).quaternion.setFromUnitVectors(V(0, 1, 0), wr.clone().sub(el).normalize());
  }
  {
    const p = grp(torso, [.50, 3.50, -.48]);
    A(p, cyl(.14, .16, .16, 18), 0x4a505e);
    F(p, cyl(.075, .075, .60, 14), 0x59606c, [0, .30, 0], { px });
    F(p, cyl(.045, .045, .70, 12), 0x4a505e, [0, .70, 0], { px });
    for (const s of S2) F(p, lock('vpo' + s, [V(s * .05, .62, .02), V(s * .20, .66, .06), V(s * .22, .86, .08), V(s * .12, .98, .06)], () => .035, { flat: 1, n: 10 }), 0x59606c);
    const q = cranium(k, p, [0, 1.26, .04], [.05, -.10, 0], .78, { lens: 0xff3a2a });
    A(q, box(.12, .30, .28, .03), 0x59606c, [.27, .10, -.10]);
    F(q, cyl(.10, .10, .10, 16), 0x4a505e, [.33, -.06, -.06], { r: [0, 0, PI / 2] });
    F(q, cyl(.025, .025, .95, 10), 0x4a505e, [.36, .42, -.06], { px });
  }
  mark(k, badgeOn(k, b.knee[0], YEL), 'lao', .30, 0x23262f);
  { const m = grp(b.knee[1], [0, .02, .215]); mark(k, m, 'lao', .36, 0x23262f); F(m, ext('laoVbo', [[.12, .16], [.24, .16], [.18, .04], [.25, .04], [.10, -.16], [.14, -.02], [.06, -.02]], .03, .006), YEL, [.0, 0, .0], { px: k.fine * .6 }); }
  kneeRim(k, b, 0, 'laoV', 0x8fa3b0);
  kneeRim(k, b, 1, 'laoV', 0x8fa3b0);
  shinBand(k, b, 0, 'laoV', G, .50, .30);
  F(frame(b.leg[1].thigh, V(.39, 1.46, .08), V(.34, -.69, .13), V(0, 0, 1)), tor(.275, .040), 0x5a3f2e, [0, 0, 0], { r: [PI / 2, 0, 0], s: [1, 1.05, 1.6] });
  shinFangs(k, b, 1, 'v', .28, 0x8e3a2e, TUSK);
  return b.root;
};
const badgeOn = (k, g, c) => { const m = k.grp(g, [0, .02, .19]); k.F(m, ext('laoDia', [[0, .20], [.17, 0], [0, -.20], [-.17, 0]], .03, .010), c, [0, 0, 0], { px: k.fine * .7 }); return k.grp(m, [0, 0, .02]); };
const shinFangs = (k, b, i, id, v, c, tooth) => {
  const g = b.leg[i].shin.children[0], S = b.leg[i].skin, L = lin(.24, .76, 8).map(u => S(u, v).multiply(V(1.13, 1, 1.13)));
  k.N(g, lock('sf' + id, L, () => .030, { flat: 1, n: 18 }), c);
  fangs(k, g, [2, 3, 5, 6].map(j => L[j]), .24, .036, tooth, 0x8b929c);
};

const BROWN = [0x40342c, 0x5a4a3f, 0x87735f, 0xbba88f];

const bulwark = px => {
  const P = { f: 0x84929e, hi: 0x515c67, gold: 0xb98a4a, white: 0xe6e9ee, silver: 0xb4bec6, eye: 0xff3a2a }, DARKC = 0x2b2f38, IRON = 0x453a36, RUST = 0xb0703c, RED = 0xa3282c;
  const b = hero(P, { px, belt: DARKC, collar: 0, wide: 1, swing: [.05, .05], tall: 5.4, top: 5.0, look: 3.7 });
  const { k, torso, apron, B, A, F, N, grp } = b, { f, hi } = P;
  gorget(k, torso, 'laoBul', f, 0xa3afb8, { s: .98, p: [0, 3.07, -.04] });
  b.head.position.y = 3.70;
  b.helmet({ f: 0x8f9aa3, stripe: 0xa3afb8, metal: 0x3f454d, eye: 0xff3a2a });
  {
    const h = b.head;
    A(h, cyl(.075, .085, .14, 18), 0x3f454d, [.135, .015, .27], { r: [PI / 2 - .05, 0, -.30] });
    N(h, ball(.055, 14), 0xff3a2a, [.150, .015, .335], { s: [1, 1, .5], e: 1 });
    F(h, box(.10, .10, .22, .02), 0x3f454d, [.245, .03, .14]);
    F(h, ext('laoBgm', [[0, .055], [.035, 0], [0, -.055], [-.035, 0]], .04, .008), RED, [0, .205, .235], { r: [-.45, 0, 0], px: k.fine * .7 });
    sign(k, grp(h, [-.09, .24, .19], [-.65, -.25, 0]), 4, [0, 0, 0], .10, 0x23262f);
    pelt(k, h, 'laoBulH', (u, v) => { const a = u * 2 * PI, q = mix(.15, 1.75, v); return V(Math.sin(a) * Math.sin(q) * .105, .375 + Math.cos(q) * .10, -.06 + Math.cos(a) * Math.sin(q) * .13); }, { cols: BROWN, n: 10, m: 3, len: .12, w: .032, lift: .25, out: () => V(0, .36, -.06) });
  }
  const F0 = { cols: BROWN, len: .36, w: .064 };
  cloak(k, torso, 'laoBul', { ...F0, a0: .98, y: 3.60, rx: [.50, 1.50], rz: [.36, .92], drop: .84, dip: .10, n: 36, m: 9, lift: .42 });
  stole(k, torso, 'laoBulR', [V(-.70, 3.44, .34), V(-.98, 3.14, .62), V(-1.08, 2.76, .66), V(-1.04, 2.40, .60)], .17, { ...F0, n: 6, m: 7, seed: 9 });
  stole(k, torso, 'laoBulL', [V(.66, 3.44, .36), V(.92, 3.12, .68), V(.98, 2.68, .78), V(.92, 2.16, .74)], .23, { ...F0, n: 8, m: 9, seed: 4 });
  for (const s of S2) badge(k, torso, 'lao', [s * .82, 3.08, .98], .28, { c: IRON, on: DARKC, in: RUST, r: [-.10, s * .5, 0] });
  {
    const row = (y, dip, w) => lin(-1, 1, 14).map(t => V(Math.sin(t * 1.1) * w, y - dip * Math.cos(t * 1.3), .02 + Math.cos(t * 1.1) * .60)), U = row(2.98, .12, .68), L = row(2.94, .22, .68);
    N(torso, lock('bc1', U.filter((_, i) => i % 2 == 0), () => .032, { flat: 1, n: 22 }), 0x5a3a2a);
    N(torso, lock('bc2', L.filter((_, i) => i % 2 == 0), () => .034, { flat: 1, n: 22 }), 0x33383f);
    fangs(k, torso, U.slice(2, 13), .17, .034, 0xe6cf9a, 0x8b929c);
    fangs(k, torso, [L[6], L[7]], .34, .046, 0xe0bf86, 0x8b929c);
    F(torso, ext('laoBtg', [[0, .09], [.06, 0], [0, -.11], [-.06, 0]], .03, .010), 0x4a5058, [.24, 2.62, .66], { r: [-.05, .3, 0] });
  }
  const arc = (y, w) => (t, v) => { const a = mix(-1.25, 1.25, t); return B(a, y + w * Math.cos(a * 1.35) + v); };
  F(torso, edging('laoBa1', arc(2.44, .24), t => [t, 0], .045, .045, 34), hi);
  sign(k, seat(torso, (u, v) => B(mix(-1.3, 1.3, u), mix(3, 2.35, v)), .5, .78, .03), 2, [0, 0, 0], .20, 0xc3ccd4);
  for (const u of [.33, .67]) sign(k, seat(torso, (q, v) => B(mix(-1.3, 1.3, q), mix(3, 2.35, v)), u, .80, .03), u < .5 ? 4 : 3, [0, 0, 0], .13, 0xc3ccd4);

  {
    const S = o => (u, v) => { const a = mix(-1.45, 1.45, u); return V(Math.sin(a) * (.52 + o), 2.04 + mix(1, -1, v) * (.09 + .15 * Math.cos(a) ** 2), Math.cos(a) * (.44 + o)); };
    A(torso, skin('laoBbt', S(0), 30, 6, .05), 0x2b2723);
    for (const v of [.04, .96]) F(torso, edging('laoBbe' + v, S(.02), t => [mix(.01, .99, t), v], .022, .045, 30), RUST);
    for (const u of [.24, .76]) F(torso, ext('laoBst', [[0, .06], [.05, 0], [0, -.06], [-.05, 0]], .03, .008), 0x8b929c, S(.07)(u, .5).toArray(), { r: [0, mix(-1.45, 1.45, u), 0], px: k.fine * .6 });
    wolf(k, torso, { p: [0, 2.06, .46], r: [.55, 0, 0], s: .42, c: RUST, dark: 0x6b3a1c, snout: 0xa0622f, nose: 0x5a2f16, eye: 0xffd9a0, tooth: 0xe0b080 });
    pelt(k, torso, 'laoBulF', (u, v) => { const a = mix(-1.1, 1.1, u); return V(Math.sin(a) * .50, 2.36 - .10 * v + .06 * Math.cos(a), Math.cos(a) * (.42 + .08 * v)); }, { cols: BROWN, n: 12, m: 2, len: .16, w: .046, lift: .35 });
  }
  pelt(k, apron, 'laoBulA', (u, v) => { const q = u * 2 - 1; return V(q * mix(.36, .46, v), 1.90 - v * (1.46 - .20 * Math.abs(q) + .10 * Math.sin(u * 14)), .44 + .20 * v - .06 * q * q); }, { ...F0, cols: [0x40342c, 0x514237, 0x786451, 0xa5917a], n: 10, m: 11, len: .28, w: .060, lift: .26, out: () => V(0, 1.2, -3) });
  for (const s of S2) A(torso, ext('laoBhp', [[-.17, .24], [.17, .24], [.21, -.30], [-.21, -.30]], .06, .02), hi, [s * .58, 1.82, .02], { r: [-.04, s * 1.15, s * .22] });

  {
    const w = grip(k, b.arm[0], 'laoB0', -1, V(-.78, 2.96, 0), V(-1.24, 2.60, .06), V(-1.58, 2.62, .46), V(-.03, 1, .06).normalize(), { f, hi: 0x4a5058, cuff: 0x3f454d });
    F(w, cyl(.070, .070, 1.55, 14), 0x33302f, [0, -.05, 0], { px });
    for (let i = 0; i < 6; i++) F(w, cyl(.080, .080, .04, 14), 0x4a4543, [0, -.62 + i * .09, 0], { px: 0 });
    for (const y of [-.80, .34]) F(w, cyl(.115, .115, .12, 16), RUST, [0, y, 0]);
    F(w, tor(.075, .024), 0x3f454d, [0, -1.02, 0], { s: [1, 2, 1], px });
    A(w, cyl(.10, .095, .42, 16), 0x59606c, [0, .62, 0]);
    for (let i = 0; i < 8; i++) N(w, cyl(.002, .024, .08, 6), 0x8b929c, [Math.cos(i * .785) * .12, .56 + (i & 1) * .14, Math.sin(i * .785) * .12], { r: [Math.sin(i * .785) * 1.5, 0, -Math.cos(i * .785) * 1.5] });
    const h = grp(w, [0, 1.40, 0]);
    A(h, box(.26, .86, .34, .04), 0x4a505a, [0, -.06, 0]);
    F(h, cyl(.10, .10, .10, 16), 0x59606c, [0, .40, 0], { px });
    F(h, box(.12, .30, .38, .02), RUST, [0, .10, 0]);
    A(h, box(.18, .40, .24, .03), 0x59606c, [.16, -.34, 0]);
    A(h, box(.52, .56, .56, .06), 0x7d848c, [-.42, .08, 0]);
    A(h, box(.14, .66, .66, .06), 0x59606c, [-.70, .08, 0]);
    F(h, box(.05, .60, .60, .02), 0x3a3f47, [-.24, .08, 0]);
    mark(k, grp(h, [-.42, .08, .285]), 'lao', .42, 0x33383f);
    wolf(k, h, { p: [.42, .10, 0], r: [0, PI / 2, 0], s: .66, c: 0xc08a42, dark: 0x7a4a20, snout: 0xa8702f, nose: 0x5a3416, eye: 0xffb060, glow: 1, tooth: 0xf0dcae, jaw: .45 });
    F(h, lock('bhos', [V(.24, -.46, .06), V(.44, -.42, .08), V(.50, -.20, .06)], () => .050, { flat: 1, n: 10 }), 0x33383f);
    const el = V(-1.24, 2.60, .06), wr = V(-1.58, 2.62, .46);
    for (const t of [.42, .62, .80]) F(b.arm[0], tor(.232, .030), 0x33383f, el.clone().lerp(wr, t).toArray()).quaternion.setFromUnitVectors(V(0, 0, 1), wr.clone().sub(el).normalize());
  }
  {
    arm(k, b.arm[1], 'laoB1', 1, V(.78, 2.96, 0), V(1.22, 2.46, .10), V(1.36, 2.12, .44), V(.9, .2, .4), { ...PD, f, hi: 0x4a5058, cuff: 0x3f454d });
    const q = basis(b.arm[1], V(1.66, 2.04, .74), ...(z => { const x = V(0, 1, .06).cross(z).normalize(); return [x, z.clone().cross(x), z]; })(V(.55, .08, .83).normalize()));
    const disc = (R, r) => lin(0, 2 * PI, 72).slice(0, -1).flatMap(a => { const c = Math.round((a - PI / 4) / (PI / 2)) * PI / 2 + PI / 4, d = Math.abs(a - c), w = Math.asin(r / R); if (d >= w) return [[Math.cos(a) * R, Math.sin(a) * R]]; const t = (a - c) / w * PI / 2; const x = Math.cos(c) * R * .97 - Math.cos(c) * Math.cos(t) * r * 1.35 - Math.sin(c) * Math.sin(t) * r, y = Math.sin(c) * R * .97 - Math.sin(c) * Math.cos(t) * r * 1.35 + Math.cos(c) * Math.sin(t) * r; return [[x, y]]; });
    A(q, ext('laoBs0', disc(1.10, .17), .09, .025), 0xcf9c40);
    A(q, ext('laoBs1', disc(.99, .27), .13, .025), 0x78848f, [0, 0, .02]);
    F(q, tor(.70, .022), 0x515c67, [0, 0, .10]);
    for (let i = 0; i < 12; i++) N(q, ball(.028, 8), 0xc3ccd4, [Math.cos(i * PI / 6 + .26) * .84, Math.sin(i * PI / 6 + .26) * .84, .10]);
    for (const s of S2) for (const t of S2) F(q, ext('laoBcr' + s, flip(s, [[.36, .0], [.60, .08], [.66, .30], [.52, .52], [.52, .30], [.44, .14]]), .06, .012), 0x3f454d, [0, t < 0 ? -.06 : .06, .09], { r: [t < 0 ? PI : 0, 0, 0] });
    for (const s of S2) { F(q, cyl(.050, .050, 1.02, 12), BONE, [0, -.04, .13], { r: [0, 0, s * .85] }); for (const e of S2) for (const x of [-.045, .045]) F(q, ball(.075, 12), BONE, [-Math.sin(s * .85) * e * .53 + x, -.04 + Math.cos(s * .85) * e * .53, .13], { px: k.fine * .8 }); }
    wolfSkull(k, q, [0, .04, .22], [0, 0, 0], .66, { eye: undefined });
  }
  {
    const h = grp(torso, [.16, 4.66, -.46], [-.04, 0, 0], .98);
    F(torso, cyl(.10, .16, .30, 16), 0x3f454d, [.16, 3.80, -.56], { px });
    F(torso, cyl(.055, .070, .52, 14), IRON, [.16, 4.12, -.50], { px });
    for (let i = 0; i < 4; i++) {
      const q = grp(h, [0, 0, 0], [0, 0, i * PI / 2]);
      A(q, ext('laoBh', [[-.055, .04], [-.045, .24], [-.09, .31], [-.20, .26], [-.225, .34], [-.13, .42], [0, .45], [.13, .42], [.225, .34], [.20, .26], [.09, .31], [.045, .24], [.055, .04]], .07, .014), IRON);
      F(q, ext('laoBhr', [[-.20, .325], [-.11, .390], [0, .415], [.11, .390], [.20, .325], [.11, .355], [0, .375], [-.11, .355]], .115, .006), RUST, [0, 0, 0], { px: 0 });
      F(q, cyl(.002, .035, i == 2 ? .10 : .28, 8), 0x8b7a6a, [0, .46 + (i == 2 ? .05 : .14), 0], { px });
      for (const s of S2) F(q, cyl(.002, .022, .10, 6), 0x8b7a6a, [s * .20, .44, 0], { r: [0, 0, -s * .5], px: k.fine * .7 });
    }
    F(h, cyl(.13, .13, .10, 20), 0x59483e, [0, 0, 0], { r: [PI / 2, 0, 0] });
    F(h, ext('laoBhg', [[0, .15], [.09, 0], [0, -.15], [-.09, 0]], .13, .012), 0xc4302b);
  }
  kneeRim(k, b, 0, 'laoB', 0xa3afb8);
  kneeRim(k, b, 1, 'laoB', 0xa3afb8);
  mark(k, onShin(b, 1, .53, .46), 'lao', .60, 0xc4302b);
  shinFangs(k, b, 0, 'b', .42, 0x7a3a2a, TUSK);
  [[.46, .20, 2], [.57, .56, 4], [.42, .66, 0], [.52, .72, 5]].forEach(([u, v, n]) => sign(k, onShin(b, 0, u, v, .045), n, [0, 0, 0], .17, 0x23262f));
  return b.root;
};

export const HEROES = { king, runner, storm, vanguard, bulwark };
