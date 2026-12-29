import { T, C, box, cyl, ball, tor, ext, loft, ringSkin, INK } from '../kit4.js';
import { V, lin, mix, strap, tube, padAt } from '../marine.js';
import { lamp } from '../classes.js';
import { hero, heavy } from '../body.js';
import { PI, S2, arm, bend, edging, skin, sunrise } from '../suits.js';
import { PD, chain } from '../crew.js';
import { cut, kneeRim, mark, onPad, skull } from '../gear.js';

const GREY = { f: 0x7d93a8, hi: 0x39444f, dark: 0x262c34, steel: 0xb4c0ca, copper: 0xb0683c, gold: 0xcf9a3c, bone: 0xe2d8bf, red: 0xa3241f, leather: 0x6a4a34, white: 0xe6e9ee };

const thorn = (k, g, id, P, r, c, o = {}, m = 10) => k.A(g, C('carTh' + id, () => {
  const n = P.length - 1;
  let X = V(.31, .2, .93);
  return ringSkin(P.map((p, i) => {
    const t = P[Math.min(n, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize(), R = r * (1 - i / n) ** .8 + .004;
    X = X.clone().addScaledVector(t, -X.dot(t)).normalize();
    const Y = t.clone().cross(X);
    return lin(0, 2 * PI, m).slice(1).map(a => p.clone().addScaledVector(X, Math.cos(a) * R).addScaledVector(Y, Math.sin(a) * R).toArray());
  }));
}), c, [0, 0, 0], { px: k.fine, ...o });
const tooth = (k, g, p, s, c, r = [0, 0, 0]) => k.F(g, ext('carTooth', [[-.05, .04], [.05, .04], [.045, -.05], [.012, -.17], [-.02, -.09]], .022, .010), c, p, { s, r, px: k.fine * .8 });
const onSkin = (b, i, u, v, o = .02) => { const p = b.leg[i].skin(u, v), e = V(p.x, 0, p.z).normalize(); return p.addScaledVector(e, o); };
const padEdge = (k, pad, id, c, w = .05, t = .06) => {
  const ts = lin(-2.1, 2.1, 40), y = a => Math.abs(a) < PI / 2 ? .45 * Math.cos(a) : -(Math.abs(a) - PI / 2) * .45;
  k.F(pad, strap('carPe' + id, ts.map(a => padAt(Math.sign(-a) * PI / 2, y(a)).add(V(.03, 0, 0))), ts.map(() => V(1, 0, 0)), ts.map(a => { const q = Math.min(PI / 2, Math.abs(a)); return V(0, Math.cos(q), -Math.sign(a) * Math.sin(q)); }), w, t), c, [0, 0, 0], { px: k.px * .8 });
};

const soldier = px => {
  const { f, hi, dark, steel, copper, bone, red, leather, white } = GREY;
  const b = hero(GREY, { px, belt: leather, swing: [.34, .34], face: 1.08, cap: [dark, f], padR: [dark, 0x4a5561, {}], padL: [dark, 0x4a5561, {}] });
  const { k, torso: g, apron, head, B, A, F, N, grp } = b;
  b.face({ skin: 0xc9a288, shade: 0x7a5244, brow: 0x3a3230, scar: 1 });
  cut(k, head, 'carSo', [0x2a2422, 0x2e2826, 0x413936, 0x574d48], { line: .195, len: .10, peak: .04 });
  for (const [x, y, r] of [[.075, .135, .5], [.105, .110, -.4], [.110, .150, .2]]) N(head, box(.012, .042, .012, .003), 0x8a3a34, [x, y, .196 - (x - .07) * .75], { r: [-.15, .45, r] });
  sunrise(k, g, 'carSo', B, 2.86, copper, 7, .74, .20);
  lamp(k, g, .10, copper, 0xffb060).position.set(0, 2.78, .585);
  F(g, edging('carSoArch', (t, v) => B(mix(-1.2, 1.2, t), 2.44 + .15 * Math.cos(mix(-1.2, 1.2, t) * 1.5) + v), t => [t, 0], .035, .045, 40), hi);
  for (const s of S2) for (let i = 0; i < 3; i++) { const a = s * (.86 + i * .10), p = B(a, 2.60 - i * .015); N(g, box(.022, .10, .02, .004), INK, [p.x * 1.015, p.y, p.z * 1.02], { r: [0, a, s * .35] }); }
  {
    const L = tube([[2.46, .44, .36, 0, .05], [2.24, .43, .36, 0, .05], [2.04, .40, .33, 0, .05]], .82);
    A(g, skin('carSoBelly', (u, v) => L(mix(-.62, .62, u), mix(2.46, 2.25, v)), 24, 8, .045), f);
    A(g, skin('carSoBelly2', (u, v) => L(mix(-.48, .48, u), mix(2.23, 2.06, v)), 20, 6, .04), f);
  }
  A(g, box(.36, .27, .10, .035), f, [0, 2.0, .43]);
  F(g, cyl(.085, .085, .05, 22), f, [0, 2.0, .49], { r: [PI / 2, 0, 0] });
  for (const s of S2) N(g, box(.02, .13, .02, .004), INK, [s * .135, 2.0, .482]);
  A(g, C('carSoCod', () => loft([[1.92, .19, .16, .24], [1.80, .18, .18, .24], [1.62, .12, .15, .20], [1.54, .06, .09, .17]].map(r => [...r, 0, 2.7]), 28)), f);
  for (const s of S2) {
    const p = grp(g, [s * .345, 2.0, .335], [0, s * .62, 0]);
    if (s < 0) { A(p, box(.25, .25, .15, .04), 0x86603f); F(p, box(.26, .11, .165, .03), 0xa07850, [0, .075, .004]); N(p, ball(.022, 8), steel, [0, .02, .09]); }
    const t = grp(g, [s * .56, 1.80, .06], [-.05, s * 1.15, s * .20]);
    A(t, ext('carSoHip', [[-.20, .24], [.20, .24], [.25, .08], [.25, -.24], [.17, -.32], [-.17, -.32], [-.25, -.24], [-.25, .08]], .055, .022), f);
    F(t, ext('carSoHipIn', [[-.13, .15], [.13, .15], [.17, .04], [.17, -.18], [.11, -.24], [-.11, -.24], [-.17, -.18], [-.17, .04]], .075, .010), 0x90a5b8);
    for (const y of [.17, -.25]) N(t, ball(.020, 8), steel, [0, y, .05]);
  }
  {
    const at = (t, o = .05) => { const a = t * .98, p = B(a, 3.04 - .15 * Math.cos(t * PI / 2)); return p.add(V(Math.sin(a) * o, 0, Math.cos(a) * o)); };
    F(g, edging('carSoThong', (t, v) => { const p = at(t * 2 - 1, .03); p.y += v; return p; }, t => [t, 0], .038, .03, 34), 0x4a2f22);
    for (let i = -4; i <= 4; i++) { const p = at(i / 4.4, .08), n = 1 - .06 * Math.abs(i); tooth(k, g, [p.x, p.y - .04, p.z], [1.15 * n, 1.15 * n, 1.2], bone, [-.12, i / 4.4 * .98, 0]); if (i < 4) { const q = at((i + .5) / 4.4, .06); N(g, ball(.018, 8), steel, q.toArray()); } }
  }
  chain(k, g, lin(0, 1, 18).map(t => { const a = mix(-1.05, .95, t), p = B(a, mix(2.52, 3.02, t) - .06 * Math.sin(t * PI)); return p.add(V(Math.sin(a) * .055, 0, Math.cos(a) * .055)); }), .030, 0x59606c);
  {
    const L = b.pads[1], low = a => padAt(a, -.13 - .10 * Math.cos(a * 1.1), .055);
    chain(k, L, lin(-1.45, 1.45, 18).map(low), .036, 0x59606c);
    for (const a of [-.9, -.3, .35, .95]) { const p = low(a); tooth(k, L, [p.x + .01, p.y - .06, p.z], [1.9, 1.7, 1.9], bone, [0, PI / 2 - a, 0]); }
    for (const [a, y] of [[1.15, .16], [.62, .22], [.10, .22], [-.5, .20], [.35, .36], [1.2, .34]]) F(L, ball(.038, 10), 0x8d99a4, padAt(a, y, .02).toArray(), { px: k.fine * .8 });
    onPad(k, L, 'car', white, .40, .72, .06);
  }
  {
    const R = b.pads[0];
    [[.52, .43, .26], [.60, .33, .30], [.66, .18, .32], [.70, .02, .30], [.74, -.14, .26]].forEach(([a, y, l], i) => {
      const p = padAt(a, y, -.01), o = V(Math.cos(a), .35 + y * 1.3, Math.sin(a) * .8).normalize(), q = p.clone().addScaledVector(o, l * .62), e = p.clone().addScaledVector(o, l * .95).add(V(0, l * .42, 0));
      thorn(k, R, 'orn' + i, bend(p, q, e, 7), .052, 0x9a7a58);
      F(R, tor(.055, .020), dark, p.clone().addScaledVector(o, .03).toArray(), { px: 0 }).quaternion.setFromUnitVectors(V(0, 0, 1), o);
    });
  }
  chain(k, apron, bend(V(.25, 1.95, .46), V(.25, 1.80, .56), V(.24, 1.70, .56), 6), .030, steel);
  {
    const q = grp(apron, [.24, 1.46, .56], [.08, -.25, .10], .72);
    skull(k, q, { c: bone, shell: bone, eye: 0x1a1210 });
    chain(k, q, lin(-1.5, 1.7, 13).map(a => V(.16 - .10 * Math.cos(a), .10 + .30 * Math.sin(a), .05 + .30 * Math.cos(a))), .024, 0x59606c);
  }
  F(b.knee[0], C('carSoKnee', () => new T.SphereGeometry(.242, 28, 6, 0, 2 * PI, 1.42, .62)), red, [0, 0, .05], { s: [1, 1.08, .67] });
  S2.forEach((s, i) => {
    arm(k, b.arm[i], 'carSo' + i, s, V(s * .78, 2.96, 0), V(s * 1.10, 2.46, -.03), V(s * 1.17, 1.98, .12), V(s, .05, .12), { ...PD, R: .225, fs: 1.55, f, hi, cuff: steel });
    A(b.arm[i], box(.10, .34, .26, .04), f, [s * 1.33, 2.26, .04], { r: [-.28, 0, s * .12] });
  });
  return b.root;
};

const maw = (k, g, { f, pale, dark, copper, steel, eye }) => {
  const { A, F, N } = k;
  A(g, C('carMawTop', () => loft([[-.24, .21, .21, -.05], [.0, .245, .255, -.04], [.14, .245, .26, -.035], [.26, .20, .225, -.04], [.345, .12, .14, -.05], [.375, .05, .06, -.05]].map(r => [...r, 0, 2.5]), 36)), f);
  F(g, C('carMawRidge', () => loft([[.30, .15, .17, -.05], [.40, .145, .165, -.05], [.43, .11, .13, -.05]].map(r => [...r, 0, 2.3]), 30)), dark);
  A(g, C('carMaw', () => loft([[-.37, .16, .10, .14], [-.34, .235, .15, .13], [-.25, .25, .175, .125], [-.17, .205, .165, .125], [-.06, .225, .175, .085], [.03, .245, .175, .065], [.065, .225, .16, .06]].map(r => [...r, 0, 2.7]), 40)), pale);
  for (const s of S2) {
    const m = q => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q, e = k.grp(g, [s * .125, .095, .225], [-.10, s * .42, 0]);
    N(e, ext('carEyeIn' + s, m([[-.095, -.045], [-.06, .02], [.09, .085], [.115, .03], [.05, -.04]]), .05, .006), INK);
    N(e, ext('carEye' + s, m([[-.070, -.030], [-.045, .008], [.080, .064], [.092, .030], [.040, -.024]]), .065, .004), eye, [0, 0, .006], { e: 1 });
    A(g, ext('carBrow' + s, m([[.0, .055], [.03, .02], [.20, .12], [.215, .17], [.06, .15], [.0, .13]]), .07, .014), f, [0, .062, .232], { r: [-.30, s * .22, 0], px: k.fine });
    F(g, cyl(.062, .066, .06, 20), steel, [s * .155, -.265, .275], { r: [PI / 2, 0, -s * .3] });
    N(g, cyl(.040, .040, .02, 16), 0x7f8b96, [s * .163, -.265, .308], { r: [PI / 2, 0, -s * .3] });
    for (const i of [0, 1, 2]) N(g, box(.012, .085, .03, .003), INK, [s * (.150 + i * .032), -.085, .238 - i * .028], { r: [.1, s * .7, s * -.5] });
    F(g, cyl(.085, .095, .08, 20), dark, [s * .25, .0, -.03], { r: [0, 0, PI / 2] });
    F(g, ball(.032, 10), copper, [s * .115, .255, .165], { px: k.fine * .8 });
  }
  F(g, ball(.036, 10), copper, [0, .165, .235], { px: k.fine * .8 });
  N(g, ext('carGrille', [[-.055, -.14], [.055, -.14], [.05, .03], [.028, .065], [-.028, .065], [-.05, .03]], .05, .006), INK, [0, -.17, .288]);
  for (const x of [-.026, 0, .026]) N(g, box(.010, .15, .02, .003), 0x6b7681, [x, -.185, .312]);
};
const blades = (k, h, s, { edge, steel, dark, gold }) => {
  const { A, F, N } = k, back = s * .155;
  A(h, box(.10, .20, .34, .03), dark, [back, .02, 0]);
  [-.115, 0, .115].forEach((z, i) => {
    const q = k.grp(h, [back, -.02, z], [z * .55, -PI / 2, 0]), L = i == 1 ? .64 : .58;
    A(q, ext('carBlade' + i, [[-.042, .06], [.042, .06], [.044, -L * .70], [.085, -L * .60], [.052, -L * .84], [0, -L], [-.050, -L * .80], [-.044, -L * .5]], .020, .008), steel);
    F(q, ext('carBladeE' + i, [[.016, .0], [.036, .0], [.038, -L * .74], [.0, -L * .93], [.014, -L * .7]], .040, .002), edge, [0, 0, 0], { px: 0 });
    for (let j = 0; j < 5; j++) F(q, ext('carBarb', [[0, .020], [-.032, -.022], [0, -.026]], .018, .003), edge, [-.044, -.06 - j * .058, 0], { px: k.fine * .5 });
    F(h, box(.085, .10, .085, .02), dark, [back, -.02, z]);
    N(h, ball(.018, 8), gold, [back + s * .045, -.02, z]);
  });
  const c = k.grp(h, [-s * .145, .16, .0]);
  A(c, box(.055, .30, .14, .02), dark);
  F(c, box(.075, .26, .05, .01), gold, [0, 0, 0], { px: 0 });
  for (const e of S2) for (let i = 0; i < 5; i++) F(c, ext('carFang' + e, e < 0 ? [[-.0, -.026], [-.0, .026], [-.055, .006]] : [[0, -.026], [.055, .006], [0, .026]], .030, .006), edge, [-s * .015, -.12 + i * .058, e * .065], { r: [0, -PI / 2, 0], px: k.fine * .6 });
};

const claws = px => {
  const P = { ...GREY, f: 0x6b7c8b, hi: 0x3b4650 }, { f, hi, dark, steel, copper, bone, red, gold, white } = P, pale = 0x9fb0be;
  const b = heavy(P, { px, size: 1.12, face: 1.22, swing: [.05, .10], belt: hi, padR: [f, hi, {}], padL: [f, hi, {}] });
  const { k, torso: g, apron, hood, B, A, F, N, grp } = b;
  maw(k, b.head, { f, pale: 0xd3e0ec, dark, copper, steel, eye: 0xffc21e });
  A(hood, box(1.32, .13, .24, .03), gold, [0, .79, .0]);
  for (const s of S2) { F(hood, ball(.055, 12), gold, [s * .60, .80, .12]); F(hood, box(.13, .80, .10, .02), hi, [s * .60, .28, .08]); }
  {
    const ts = lin(PI + .12, 2 * PI - .12, 30), at = (a, r) => V(Math.cos(a) * r, -.02 + Math.sin(a) * r * 1.17, .17);
    F(hood, strap('carClCollar', ts.map(a => at(a, .585)), ts.map(a => V(Math.cos(a), Math.sin(a), 0)), ts.map(() => V(0, 0, 1)), .085, .07), pale, [0, 0, 0], { px });
    for (const a of lin(PI + .3, 2 * PI - .3, 5)) F(hood, ball(.034, 10), steel, at(a, .60).setZ(.25).toArray(), { px: k.fine * .8 });
  }
  for (const s of S2) {
    const p = B(s * .70, 2.66), q = grp(g, [p.x * 1.03, p.y, p.z * 1.05], [.04, s * .66, 0], 1.15), m = o => s < 0 ? o.map(([x, y]) => [-x, y]).reverse() : o;
    F(q, ext('carBolt' + s, m([[.30, .15], [-.03, .11], [-.06, .02], [-.25, .03], [-.17, -.11], [.07, -.10], [.08, -.01]]), .03, .008), 0xf2c81e);
    F(g, edging('carClTrim' + s, (t, v) => B(s * mix(.52, 1.25, t), 2.47 + .10 * t + v), t => [t, 0], .045, .05, 16), gold);
  }
  {
    const q = grp(g, [0, 2.64, .655], [.05, 0, 0]);
    F(q, ext('carSplash', [[-.30, .16], [-.12, .12], [0, .17], [.12, .12], [.30, .17], [.17, .02], [.30, -.12], [.12, -.10], [0, -.17], [-.12, -.11], [-.30, -.13], [-.17, .02]], .05, .012), red);
    mark(k, q, 'car', .28, white, [0, .01, .04]);
  }
  A(g, box(.52, .32, .12, .06), pale, [0, 2.10, .455]);
  F(g, cyl(.125, .125, .06, 26), dark, [0, 2.10, .52], { r: [PI / 2, 0, 0] });
  N(g, cyl(.085, .085, .07, 24), f, [0, 2.10, .525], { r: [PI / 2, 0, 0] });
  {
    const q = grp(apron, [0, 1.74, .50], [-.05, 0, 0]);
    A(q, ext('carLoin', [[-.27, .20], [.27, .20], [.30, -.26], [.18, -.56], [-.18, -.56], [-.30, -.26]], .06, .02), f);
    F(q, box(.40, .09, .09, .02), gold, [0, -.52, .02]);
    F(q, ball(.05, 12), gold, [0, -.44, .06]);
    lamp(k, q, .085, gold, 0xffb03a).position.set(0, -.08, .05);
    for (const s of S2) for (let i = 0; i < 4; i++) F(q, box(.17 - i * .018, .028, .03, .008), gold, [s * (.135 - i * .012), .03 - i * .055, .05], { r: [0, 0, s * (.45 - i * .22)], px: k.fine * .6 });
    for (const s of S2) N(q, ball(.026, 8), steel, [s * .20, .13, .045]);
  }
  chain(k, apron, bend(V(-.28, 2.04, .54), V(-.34, 1.92, .74), V(-.34, 1.80, .80), 7), .042, steel);
  chain(k, apron, bend(V(-.40, 1.66, .74), V(-.60, 1.60, .84), V(-.56, 1.36, .84), 6), .038, steel);
  skull(k, grp(apron, [-.33, 1.53, .82], [.05, -.10, .06], .78), { c: 0xf0e8d2, shell: 0xf0e8d2, eye: 0x1a1210 });
  skull(k, grp(apron, [-.56, 1.10, .84], [.05, -.30, -.10], .72), { c: 0xe6dcc2, shell: 0xe6dcc2, eye: 0x1a1210 });
  S2.forEach((s, i) => {
    N(b.tasset[i], ball(.032, 8), steel, [0, .16, .05]);
    F(b.tasset[i], ball(.045, 10), copper, [0, -.20, .05]);
    const R = b.pads[i];
    padEdge(k, R, 'cl', gold, .055, .075);
    F(R, ball(.075, 12), gold, padAt(1.30, .06, .06).toArray());
    F(R, ext('carClPad', [[-.02, .20], [.10, .05], [.10, -.05], [-.02, -.20]], .05, .012), gold, padAt(1.42, .06, .03).toArray(), { r: [0, .15, 0], px: k.fine * .8 });
    for (const [a, y] of [[.95, .24], [.95, -.10], [.45, .33], [.45, .06], [.45, -.22], [-.05, .20], [-.05, -.10], [-.55, .30], [-.55, .02], [-1.0, .18], [-1.0, -.16]]) F(R, ball(.052, 10), copper, padAt(a, y, .025).toArray(), { px: k.fine });
    const q = b.leg[i].shin.children[0];
    kneeRim(k, b, i, 'carCl', gold);
    F(q, ball(.07, 12), gold, onSkin(b, i, .5, .07, .05).toArray());
    for (const s2 of S2) F(q, ext('carClKnee' + s2, s2 < 0 ? [[-.17, .06], [0, .06], [0, -.09]] : [[.17, .06], [0, -.09], [0, .06]], .05, .01), gold, onSkin(b, i, .5, .07, .015).toArray(), { px: k.fine * .7 });
    [[.36, .22], [.64, .22], [.5, .34], [.30, .44], [.70, .44], [.42, .52], [.58, .52], [.34, .68], [.66, .68], [.24, .28], [.76, .28], [.22, .60], [.78, .60]].forEach(([u, v]) => F(q, ball(.050, 10), copper, onSkin(b, i, u, v).toArray(), { px: k.fine }));
  });
  const o = { r: .22, R: .40, fs: 2.75, f, hi, cuff: hi, ho: .14 }, tools = { edge: 0xe9eef0, steel: 0xb9b9ac, dark, gold };
  [[V(-1.02, 2.98, 0), V(-1.62, 2.66, .24), V(-1.88, 3.10, .46), V(-.25, .10, -1)], [V(1.02, 2.95, 0), V(1.46, 2.52, .12), V(1.78, 2.10, .42), V(.45, .45, .80)]].forEach(([sh, el, wr, back], i) => {
    const s = S2[i], q = b.arm[i], h = arm(k, q, 'carCl' + i, s, sh, el, wr, back, o);
    blades(k, h, s, tools);
    for (let j = 0; j < 3; j++) F(h, box(.03, .035, .30, .008), steel, [s * .10, .16 + j * .055, 0], { px: k.fine * .6 });
  });
  return b.root;
};

export const HEROES = { soldier, claws };
