import { T, C, INK, box, cyl, ball, tor, ext } from '../kit4.js';
import { V, lin, mix, padAt, shell } from '../marine.js';
import { fist, lamp } from '../classes.js';
import { gravis, heavy, hero } from '../body.js';
import { PI, S2, arm, basis, bend, edging, holed, parchment, skin } from '../suits.js';
import { PD, chain, grip } from '../crew.js';
import { gorget, hair, mark, onPad, shinBand, skull, cut } from '../gear.js';

const IRON = { f: 0x323844, hi: 0x545e6b, gold: 0xb9713c, white: 0xe3e8ec, silver: 0xa9b6c2, eye: 0xff5a2a };
const STEEL = 0x767f8b, COAL = 0x23262f, RED = 0xa5252c, AMBER = 0xe8a91c, COPPER = 0xb9713c;

const bar = (w, h, d, b = .012) => ext(`hamBar${w},${h},${d}`, [[b - w / 2, b - h / 2], [w / 2 - b, b - h / 2], [w / 2 - b, h / 2 - b], [b - w / 2, h / 2 - b]], d - 2 * b, b);
const cogTeeth = (n, r, t, a0 = 0, a1 = 2 * PI) => lin(0, n, n).slice(0, -1).flatMap(i => [[.02, r], [.16, r + t], [.50, r + t], [.64, r]].map(([q, R]) => { const a = mix(a0, a1, (i + q) / n); return [Math.cos(a) * R, Math.sin(a) * R]; }));
const cog = (k, g, p, r, c, { n = 10, d = .05, hole = .62, r: rot = [0, 0, 0], thin } = {}) => {
  const q = k.grp(g, p, rot), o = cogTeeth(n, r * .82, r * .20);
  (thin ? k.N : k.F)(q, hole ? holed(`hamCog${n}${r}${hole}${d}`, o, r * hole, r * hole, d, .006) : ext(`hamCog${n}${r}${d}`, o, d, .006), c);
  return q;
};
const cable = (k, g, pts, r, [c, d], n = 16, fill = .58) => {
  const cv = new T.CatmullRomCurve3(pts.map(p => V(...p))), P = cv.getSpacedPoints(n), l = +(cv.getLength() / n * fill).toFixed(3);
  k.F(g, new T.TubeGeometry(cv, n * 2, r * .86, 9), d, [0, 0, 0], { px: k.px * .8 });
  for (let i = 0; i < n; i++) k.N(g, cyl(r, r, l, 12), c, P[i].clone().lerp(P[i + 1], .5).toArray()).quaternion.setFromUnitVectors(V(0, 1, 0), P[i + 1].clone().sub(P[i]).normalize());
  return P;
};
const belt = (k, g, pts, n, [w, d], c) => {
  const cv = new T.CatmullRomCurve3(pts.map(p => V(...p))), P = cv.getSpacedPoints(n), l = +(cv.getLength() / n * .86).toFixed(3);
  for (let i = 0; i < n; i++) { const m = k.F(g, bar(w, l, d, .02), c, P[i].clone().lerp(P[i + 1], .5).toArray(), { px: k.fine * 1.2 }), t = P[i + 1].clone().sub(P[i]); m.rotation.z = Math.atan2(-t.x, t.y); }
};
const beam = (k, g, a, b, w, d, c) => k.limb(g, `hamBeam${w}${d}`, V(...a), V(...b), [[0, w * .75, d * .75], [.07, w, d], [.93, w * .88, d * .88], [1, w * .66, d * .66]].map(r => [...r, 0, 0, 5]), c);
const pivot = (k, g, p, r, w, c, c2, ax = [0, 0, 1]) => {
  const q = k.grp(g, p);
  q.quaternion.setFromUnitVectors(V(0, 1, 0), V(...ax).normalize());
  k.A(q, cyl(r, r, w, 22), c);
  k.F(q, cyl(r * .66, r * .66, w * 1.2, 18), c2);
  k.N(q, cyl(r * .26, r * .26, w * 1.32, 6), INK);
};
const claw = (k, g, p, s, { f = COAL, tip = IRON.silver, hose = RED, r = [0, 0, 0], open = 0 } = {}) => {
  const q = k.grp(g, p, r, s), { A, F, N, grp } = k;
  A(q, cyl(.13, .20, .22, 16), tip, [0, .02, 0]);
  A(q, cyl(.22, .18, .14, 16), f, [0, -.14, 0]);
  for (const a of [0, PI, -PI / 2]) {
    const e = grp(grp(q, [0, 0, 0], [0, a, 0]), [.10, -.10, 0], [0, 0, open]);
    A(e, ext('hamClw', [[-.02, .02], [.24, -.04], [.36, -.20], [.30, -.44], [.18, -.80], [.10, -.80], [.13, -.46], [.16, -.26], [-.02, -.16]], .15, .02), f);
    F(e, ext('hamClt', [[.17, -.56], [.25, -.56], [.19, -.82], [.08, -.86], [.09, -.76]], .19, .012), tip);
    F(e, cyl(.085, .085, .21, 14), tip, [.23, -.20, 0], { r: [PI / 2, 0, 0] });
    F(e, tor(.10, .038, PI), hose, [.13, .02, 0]);
  }
  return q;
};
const toothed = (k, pad, c, { n = 11, from = -1.95, to = 1.95, w = .085, h = .10 } = {}) => {
  for (const t of lin(from, to, n - 1)) {
    const q = Math.abs(t), a = Math.min(PI / 2, q), p = padAt(t > 0 ? -PI / 2 : PI / 2, q < PI / 2 ? .45 * Math.cos(t) : -(q - PI / 2) * .45, .05);
    k.F(pad, bar(.10, h, w), c, [p.x + .05, p.y, p.z], { r: [-Math.sign(t) * a, 0, 0], px: k.fine * .8 });
  }
};
const holdAt = (k, g, id, s, sh, el, at, D, o) => {
  const d = at.clone().sub(el).normalize(), { ho, fs } = { ...PD, ...o };
  return grip(k, g, id, s, sh, el, at.clone().addScaledVector(d, -(ho * fs * .9 + .05)), D, o);
};
const WIDE = [[-.335, .045], [-.31, .09], [-.25, .135], [-.15, .166], [-.02, .178], [.10, .186], [.20, .172], [.28, .125], [.325, .06], [.335, .02]];
const wide = y => { for (let i = 1; i < WIDE.length; i++) if (y <= WIDE[i][0]) { const [a, b] = [WIDE[i - 1], WIDE[i]]; return mix(a[1], b[1], (y - a[0]) / (b[0] - a[0])); } return .02; };
const facePlate = (k, h, id, surf, [u0, u1, y0, y1], c, { o = .010, th = .014, px = k.fine } = {}) =>
  k.F(h, skin('hamFp' + id, (u, v) => { const y = mix(y0, y1, v); return surf(mix(u0, u1, u) * wide(y) * .97, y, o); }, 18, 18, th), c, [0, 0, 0], { px });

const smith = px => {
  const P = IRON, b = gravis(P, { px, backpack: 0, face: 1.32, tall: 6.3, top: 5.2, pad: [1.42, 1.08, 1.22], padR: [P.f, P.hi, {}], padL: [P.f, P.hi, { rim: 0xc3ccd4 }] });
  const { k, torso, apron, A, F, N, grp } = b, { f, hi, white, silver, eye } = P;
  {
    const h = b.head, { surf } = b.face({ skin: 0xe6c3b0, shade: 0x96604f, brow: 0x6e4a3e, lean: 1 });
    facePlate(k, h, 'a', surf, [-1, -.06, -.12, .31], STEEL);
    facePlate(k, h, 'b', surf, [-.10, .06, .06, .325], COAL, { o: .018, px: 0 });
    for (const [i, y] of [.13, .185, .24, .285].entries()) facePlate(k, h, 'c' + i, surf, [-.52, -.14, y, y + .026], AMBER, { o: .022, px: 0 });
    const q = grp(h, [-.083, .030, .215], [0, -.32, 0]);
    F(q, cyl(.058, .064, .06, 22), COPPER, [0, 0, 0], { r: [PI / 2, 0, 0] });
    N(q, cyl(.040, .040, .02, 18), INK, [0, 0, .028], { r: [PI / 2, 0, 0] });
    N(q, ball(.030, 14), 0xff3a1c, [0, 0, .034], { e: 1, s: [1, 1, .6] });
    N(q, ball(.010, 8), 0xffe0c0, [-.010, .012, .050], { e: 1 });
    const m = grp(h, [0, -.185, .185], [.10, 0, 0]);
    F(m, ext('hamSmMask', [[-.06, .085], [.06, .085], [.125, .02], [.11, -.10], [.055, -.155], [-.055, -.155], [-.11, -.10], [-.125, .02]], .09, .016), silver);
    for (const x of [-.045, 0, .045]) N(m, bar(.020, .12, .02, .003), INK, [x, -.03, .062]);
    for (const s of S2) cable(k, h, [[s * .10, -.24, .20], [s * .17, -.34, .20], [s * .20, -.46, .12]], .036, [silver, STEEL], 6);
  }
  {
    const w = grp(torso, [-.17, 2.80, .68], [-.02, -.16, 0]);
    A(w, cyl(.24, .26, .08, 26), f, [0, 0, 0], { r: [PI / 2, 0, 0] });
    cog(k, w, [0, 0, .06], .22, silver, { hole: .55 });
    lamp(k, w, .075, white, eye).position.set(0, 0, .05);
    cable(k, torso, [[.06, 2.86, .72], [.32, 3.0, .74], [.62, 3.20, .60]], .085, [silver, STEEL], 9);
    cable(k, torso, [[-.34, 2.98, .64], [-.40, 3.12, .62], [-.38, 3.26, .56]], .07, [silver, STEEL], 5);
    cable(k, torso, [[-.12, 3.0, .68], [-.14, 3.12, .68], [-.12, 3.24, .60]], .07, [silver, STEEL], 5);
    cable(k, torso, [[.14, 2.72, .70], [.30, 2.70, .72], [.42, 2.78, .68]], .055, [AMBER, COAL], 5);
    A(torso, cyl(.075, .085, .12, 14), STEEL, [.47, 2.83, .64], { r: [0, 0, -.9] });
  }
  A(torso, box(.40, .22, .12, .03), STEEL, [0, 2.0, .46]);
  A(apron, ext('hamSmLoin', [[-.26, .05], [.26, .05], [.24, -.74], [.13, -.90], [-.13, -.90], [-.24, -.74]], .06, .02), f, [0, 1.92, .54], { r: [-.10, 0, 0] });
  for (const [i, x, y, l, w] of [[0, -.40, 2.12, 1.16, .10], [1, -.24, 1.98, .98, .08], [2, .22, 1.66, .62, .10], [3, .38, 1.84, .86, .08]]) {
    parchment(k, apron, 'hamSmP' + i, bend(V(x, y, .60), V(x - .03, y - l * .5, .74), V(x + (i < 2 ? -.02 : .07), y - l, .70), 10), w);
    F(apron, box(w * 2.4, .09, .06, .02), COPPER, [x + (i < 2 ? -.02 : .07), y - l, .70]);
  }
  {
    const D = V(-1.42, 1.06, -.12).normalize(), at = V(-1.22, 3.18, .90), o = { r: .18, R: .26, fs: 1.7, f, hi };
    const w = holdAt(k, b.arm[0], 'hamSm0', -1, V(-.92, 2.92, 0), V(-1.42, 2.52, .30), at, D, o);
    holdAt(k, b.arm[1], 'hamSm1', 1, V(.92, 2.92, 0), V(1.12, 2.34, .34), at.clone().addScaledVector(D, -1.62), D, { ...o, f: silver, hi: STEEL });
    A(b.arm[1], ball(.27, 20), f, [1.12, 2.34, .34]);
    k.limb(b.arm[1], 'hamSmFore', V(1.12, 2.34, .34), V(.46, 2.24, .74), [[0, .28, .28], [.5, .30, .30], [.72, .31, .31], [.78, .27, .27]].map(r => [...r, 0, 0, 3]), f);
    for (const t of [.80, .90, 1]) k.limb(b.arm[1], 'hamSmCuff', V(1.12, 2.34, .34).lerp(V(.40, 2.23, .78), t - .04), V(1.12, 2.34, .34).lerp(V(.40, 2.23, .78), t + .04), [[0, .29, .29], [1, .29, .29]].map(r => [...r, 0, 0, 2.6]), t == .9 ? STEEL : silver, { px: k.fine });
    cable(k, b.arm[0], [[-1.52, 2.62, .16], [-1.86, 2.52, .30], [-1.76, 2.26, .46], [-1.42, 2.40, .50]], .06, [RED, STEEL], 11);
    F(w, cyl(.085, .085, 1.70, 16), RED, [0, -.62, 0], { px });
    for (let i = 0; i < 13; i++) for (const s of S2) N(w, tor(.086, .009), 0x5a1216, [0, -1.36 + i * .125, 0], { r: [PI / 2, s * .62, 0], s: [1, 1.22, 1] });
    for (const y of [.26, -1.50]) A(w, cyl(.115, .115, .12, 16), COPPER, [0, y, 0]);
    for (const [y, r, l] of [[.38, .10, .20], [.52, .13, .10], [.66, .095, .20], [.80, .13, .10], [.98, .10, .28]]) A(w, cyl(r, r, l, 16), y > .9 ? STEEL : silver, [0, y, 0]);
    A(w, cyl(.10, .10, .34, 16), silver, [0, 1.70, 0]);
    A(w, cyl(.125, .125, .10, 16), STEEL, [0, 1.84, 0]);
    const h = grp(w, [0, 1.34, 0], [0, 0, 0], .88);
    A(h, ext('hamSmAxe', [...cogTeeth(13, .84, .09, PI * .60, PI * 1.50).map(([x, y]) => [x - .10, y]), [-.10, -.46], [-.34, -.30], [-.34, .30], [-.28, .62]], .07, .02), STEEL);
    F(h, ext('hamSmAxi', [...lin(PI * .68, PI * 1.44, 16).map(a => [Math.cos(a) * .72 - .10, Math.sin(a) * .72]), ...lin(PI * 1.40, PI * .72, 14).map(a => [Math.cos(a) * .56 - .10, Math.sin(a) * .56])], .11, .008), COPPER);
    N(h, ext('hamSmAxj', [...lin(PI * .74, PI * 1.38, 16).map(a => [Math.cos(a) * .67 - .10, Math.sin(a) * .67]), ...lin(PI * 1.36, PI * .76, 14).map(a => [Math.cos(a) * .61 - .10, Math.sin(a) * .61])], .13, .004), silver);
    A(h, cyl(.27, .27, .26, 26), COAL, [0, 0, 0], { r: [PI / 2, 0, 0] });
    F(h, tor(.22, .025), silver, [0, 0, .13]);
    mark(k, h, 'ham', .32, white, [0, 0, .14]);
    for (const s of S2) A(h, ext('hamSmJaw' + s, [[.20, s * .04], [.50, s * .08], [.60, s * .02], [.72, s * .06], [.70, s * .22], [.44, s * .30], [.20, s * .20]], .14, .02), COAL);
    cable(k, w, [[.08, 1.02, 0], [.38, .96, .02], [.44, .70, .02], [.34, .48, 0], [.08, .46, 0]], .055, [silver, STEEL], 13);
    A(w, cyl(.12, .10, .30, 16), STEEL, [0, -1.72, 0]);
    A(w, cyl(.14, .14, .10, 16), silver, [0, -1.92, 0]);
    A(w, cyl(.12, .012, .86, 16), silver, [0, -2.40, 0]);
    pivot(k, w, [-.10, -1.72, .04], .13, .22, silver, STEEL);
    b.both();
  }
  {
    const p = b.pack = grp(torso, [0, 3.12, -.86]);
    A(p, box(1.16, 1.24, .52, .10), f);
    A(p, box(.70, .14, .40, .04), hi, [0, .66, 0]);
    for (let i = -3; i <= 3; i++) N(p, bar(.05, .10, .30), INK, [i * .09, .70, 0]);
    A(p, cyl(.33, .33, .06, 30), COAL, [0, .04, -.27], { r: [PI / 2, 0, 0] });
    cog(k, p, [0, .04, -.32], .31, white, { n: 12, hole: .60 });
    const l = grp(p, [0, .04, -.32], [0, PI, 0]);
    lamp(k, l, .12, white, eye);
    for (const s of S2) A(p, ball(.30, 22), f, [s * .74, .34, .06]);
  }
  A(torso, ball(.24, 22), silver, [-.62, 3.98, -.55]);
  A(torso, cyl(.17, .20, .22, 18), f, [-.76, 3.84, -.55], { r: [0, 0, .8] });
  beam(k, torso, [.10, 3.90, -.80], [.34, 4.98, -.70], .22, .20, f);
  pivot(k, torso, [.30, 4.62, -.62], .19, .36, f, hi);
  A(torso, ball(.25, 22), silver, [.34, 5.04, -.66]);
  F(torso, tor(.25, .03), STEEL, [.34, 5.04, -.66]);
  beam(k, torso, [.28, 5.02, -.60], [-.42, 5.38, -.40], .18, .18, f);
  cable(k, torso, [[.44, 5.18, -.60], [.12, 5.52, -.46], [-.26, 5.62, -.34]], .055, [COPPER, 0x6d4326], 9);
  pivot(k, torso, [-.40, 5.34, -.36], .20, .38, f, hi);
  beam(k, torso, [-.40, 5.34, -.38], [-.46, 5.80, -.24], .17, .17, f);
  A(torso, cyl(.13, .13, .62, 16), silver, [-.80, 5.80, -.10], { r: [0, -.25, PI / 2] });
  for (const x of [-.56, -.78]) A(torso, cyl(.17, .17, .10, 16), STEEL, [x, 5.80, -.16 - x * .06], { r: [0, -.25, PI / 2] });
  A(torso, ball(.18, 20), silver, [-1.16, 5.80, -.02]);
  cable(k, torso, [[-1.16, 5.70, -.02], [-1.16, 5.56, -.02], [-1.16, 5.42, -.02]], .06, [COPPER, 0x6d4326], 4);
  claw(k, torso, [-1.16, 5.40, -.02], .92, { r: [0, .35, 0], open: .10 });
  {
    const q = grp(torso, [.06, 4.42, -.16], [.04, -.10, .04]);
    A(q, box(.74, .54, .48, .07), f);
    F(q, box(.64, .44, .04, .03), hi, [0, 0, .24]);
    for (const [x, y, r, c] of [[-.20, .06, .105, 0xe03524], [.03, .13, .070, 0x3f8fc0], [-.02, -.10, .060, 0xd8dde2]]) {
      F(q, cyl(r * 1.25, r * 1.35, .08, 18), COAL, [x, y, .27], { r: [PI / 2, 0, 0] });
      N(q, ball(r, 14), c, [x, y, .30], { e: 1, s: [1, 1, .55] });
      N(q, ball(r * .28, 8), 0xffffff, [x - r * .3, y + r * .35, .30 + r * .5], { e: 1 });
    }
    F(q, box(.24, .28, .05, .02), COAL, [.22, -.03, .27]);
    for (const x of [-.055, .055]) for (const y of [-.08, 0, .08]) N(q, bar(.08, .058, .03, .008), 0xffc02a, [.22 + x, -.03 + y, .295], { e: 1 });
    A(q, cyl(.10, .13, .30, 14), STEEL, [0, -.36, -.06]);
  }
  {
    A(torso, cyl(.17, .20, .40, 18), silver, [1.16, 3.98, -.52], { r: [0, 0, -.55] });
    A(torso, ball(.20, 20), f, [1.02, 3.76, -.56]);
    const q = grp(torso, [1.46, 4.56, -.34], [0, .85, 0]);
    A(q, box(.40, .52, 1.06, .05), 0xcfdde6);
    A(q, box(.44, .26, .50, .04), COAL, [0, -.28, -.30]);
    A(q, box(.24, .12, .80, .03), COAL, [0, .30, -.10]);
    for (let i = 0; i < 7; i++) N(q, bar(.26, .05, .05), STEEL, [0, .36, -.42 + i * .11]);
    F(q, box(.14, .16, .16, .03), silver, [0, .36, .36]);
    A(q, cyl(.17, .19, .22, 22), silver, [0, .02, .60], { r: [PI / 2, 0, 0] });
    F(q, cyl(.135, .135, .16, 20), STEEL, [0, .02, .74], { r: [PI / 2, 0, 0] });
    N(q, cyl(.090, .090, .02, 18), INK, [0, .02, .825], { r: [PI / 2, 0, 0] });
    for (const s of S2) { F(q, box(.02, .10, .40, .01), INK, [s * .205, -.02, .06], { px: 0 }); const m = grp(q, [s * .205, .10, -.30], [0, s * PI / 2, 0]); mark(k, m, 'ham', .22, COPPER); }
    for (const [y, z] of [[.18, .44], [-.18, .44], [-.18, .10]]) for (const s of S2) N(q, ball(.028, 8), STEEL, [s * .205, y, z]);
    belt(k, torso, [[1.70, 4.44, -.30], [2.02, 4.34, -.26], [2.22, 3.86, -.26], [2.24, 3.10, -.30], [2.10, 2.42, -.36], [1.76, 2.18, -.42], [1.36, 2.52, -.50], [1.14, 2.80, -.60]], 24, [.24, .20], 0x8d96a1);
    cable(k, torso, [[1.36, 4.22, -.20], [1.40, 3.86, -.16], [1.22, 3.56, -.20], [.94, 3.48, -.40]], .06, [AMBER, COAL], 12);
    const d = grp(torso, [1.10, 2.76, -.74], [0, .35, 0]);
    A(d, cyl(.42, .42, .36, 8), f, [0, 0, 0], { r: [PI / 2, PI / 8, 0] });
    F(d, cyl(.31, .31, .40, 8), STEEL, [0, 0, 0], { r: [PI / 2, PI / 8, 0] });
  }
  A(torso, ball(.26, 20), f, [-.86, 1.98, -.34]);
  cable(k, torso, [[-.90, 1.92, -.24], [-1.18, 1.72, .02], [-1.46, 1.66, .26]], .15, [silver, STEEL], 6);
  {
    const q = grp(torso, [-1.52, 1.66, .32], [0, -.75, 0]);
    A(q, cyl(.20, .20, .16, 18), COPPER, [0, 0, 0], { r: [PI / 2, 0, 0] });
    A(q, cyl(.075, .10, .26, 12), COAL, [0, 0, .18], { r: [PI / 2, 0, 0] });
    for (const s of S2) A(q, ext('hamSmClamp' + s, [[-.09, s * .08], [.09, s * .08], [.12, s * .22], [.10, s * .34], [-.10, s * .34], [-.12, s * .22]], .16, .02), COPPER, [0, 0, .04]);
    for (const s of S2) { A(q, box(.20, .10, .42, .025), COPPER, [0, s * .28, .26]); A(q, box(.24, .16, .12, .025), silver, [0, s * .21, .46]); }
  }
  beam(k, torso, [.80, 2.30, -.42], [1.18, 1.52, -.26], .10, .06, 0x6b3a2c);
  for (const i of [0, 1]) pivot(k, b.knee[i], [S2[i] * .30, -.06, -.10], .19, .10, f, hi, [1, 0, 0]);
  toothed(k, b.pads[1], 0xc3ccd4);
  onPad(k, b.pads[1], 'ham', white, .52, .80, .0);
  cog(k, b.knee[1], [0, 0, .20], .20, white, { hole: .50 });
  mark(k, b.knee[1], 'ham', .15, white, [0, .01, .21]);
  shinBand(k, b, 1, 'hamSm', 0xd9c79f, .55, .17);
  return b.root;
};

const servo = (k, g, p, s, { r = [0, 0, 0], side = 1, eye = 0x35d0d6, halo = 1 } = {}) => {
  const q = k.grp(g, p, r, s), { A, F, N } = k;
  skull(k, q, { c: 0xe2cfa4, shell: 0xe2cfa4, eye: INK, jaw: 0 });
  if (halo) { const h = k.grp(q, [side * .10, .16, -.18], [0, 0, -side * .5]); A(h, ext('hamHalf', [...cogTeeth(7, .42, .12, -.1, PI + .1), [-.24, 0], ...lin(PI, 0, 10).map(a => [Math.cos(a) * .26, Math.sin(a) * .26])], .07, .01), IRON.white); }
  F(q, cyl(.105, .115, .12, 18), IRON.silver, [-side * .09, .02, .25], { r: [PI / 2, 0, 0] });
  N(q, cyl(.078, .078, .02, 16), INK, [-side * .09, .02, .315], { r: [PI / 2, 0, 0] });
  N(q, ball(.055, 12), eye, [-side * .09, .02, .32], { e: 1, s: [1, 1, .6] });
  A(q, bar(.22, .26, .34, .03), COAL, [side * .27, .10, .05]);
  F(q, cyl(.05, .05, .16, 12), IRON.silver, [side * .27, .14, .28], { r: [PI / 2, 0, 0] });
  A(q, bar(.30, .14, .26, .03), COAL, [0, -.30, .0]);
  for (const e of S2) F(q, ext('hamSrvLeg', [[-.05, 0], [.05, 0], [.12, -.18], [.04, -.36], [-.04, -.34], [.03, -.18]], .06, .012), IRON.silver, [e * .16, -.30, .06], { r: [0, e < 0 ? PI : 0, 0] });
  return q;
};
const steelFace = (k, h, surf, { dome = STEEL, jaw = IRON.white, eye = 0xff3a1c, right = 1 }) => {
  const { F, N, grp } = k;
  facePlate(k, h, 'soc', surf, [-.94, .94, -.045, .092], INK, { o: .012, px: 0 });
  facePlate(k, h, 'dmR', surf, [-1, -.10, .085, .325], dome, { o: .022 });
  facePlate(k, h, 'dmL', surf, [.10, 1, .085, .325], dome, { o: .022 });
  facePlate(k, h, 'dmM', surf, [-.14, .14, .070, .33], jaw, { o: .036 });
  facePlate(k, h, 'chR', surf, [-1, -.20, -.215, -.025], jaw, { o: .020 });
  facePlate(k, h, 'chL', surf, [.20, 1, -.215, -.025], jaw, { o: .020 });
  facePlate(k, h, 'chn', surf, [-.86, .86, -.325, -.215], jaw, { o: .026 });
  F(h, ext('hamSfNose', [[-.022, .10], [.022, .10], [.040, -.04], [-.040, -.04]], .05, .010), jaw, [0, -.02, .238], { r: [-.10, 0, 0] });
  for (let i = -2; i <= 2; i++) F(h, bar(.026, .075, .03, .006), dome, [i * .034, -.142, .228 - .005 * i * i], { px: k.fine * .4 });
  for (const s of S2) {
    if (s < 0 && right) {
      const q = grp(h, [-.085, .028, .215], [0, -.32, 0]);
      F(q, cyl(.064, .070, .07, 22), jaw, [0, 0, 0], { r: [PI / 2, 0, 0] });
      N(q, cyl(.046, .046, .02, 18), INK, [0, 0, .032], { r: [PI / 2, 0, 0] });
      N(q, ball(.036, 14), eye, [0, 0, .036], { e: 1, s: [1, 1, .6] });
      N(q, ball(.011, 8), 0xffe0c0, [-.012, .014, .056], { e: 1 });
      continue;
    }
    N(h, ext('hamSfEye' + s, (s > 0 ? [[-.040, -.012], [-.030, .008], [.040, .030], [.044, .006], [.010, -.016]] : [[.040, -.012], [.010, -.016], [-.044, .006], [-.040, .030], [.030, .008]]), .02, .002), eye, [s * .080, .024, .200], { e: 1, r: [0, s * .36, 0] });
  }
};

const warden = px => {
  const P = { ...IRON, gold: 0x454e5a }, b = heavy(P, { px, arch: 1, tall: 5.9, top: 5.0, swing: [.16, .04], padR: [P.f, P.hi, { rim: 0xc3ccd4 }], padL: [P.f, P.hi, { badge: P.silver }] });
  const { k, torso, apron, A, F, N, grp, B } = b, { f, hi, white, silver, eye } = P, BRASS = 0xb8863e;
  {
    const { surf } = b.face({ skin: 0x9aa4ae, shade: 0x59606c, brow: 0x59606c, lean: 1 });
    steelFace(k, b.head, surf, { dome: 0x98a3ae, jaw: white });
    cable(k, b.head, [[.17, .06, .10], [.30, .12, .16], [.33, .30, .12], [.26, .48, .02]], .035, [COPPER, 0x6d4326], 9);
    cable(k, b.head, [[.17, .16, .08], [.25, .22, .12], [.26, .36, .08], [.20, .50, .0]], .030, [0xd9702c, 0x6d4326], 8);
  }
  {
    const q = grp(torso, [0, 4.0, -.16]);
    A(q, box(.36, .34, .30, .04), f, [-.02, .46, 0]);
    A(q, cyl(.10, .10, .34, 16), silver, [-.02, .14, .06]);
    for (const y of [.06, .15, .24]) F(q, cyl(.135, .135, .05, 16), STEEL, [-.02, y, .06]);
    for (const [x, h] of [[-.14, .66], [.10, .92]]) { A(q, cyl(.042, .055, h, 12), silver, [x, .62 + h / 2, 0]); F(q, cyl(.075, .075, .12, 12), STEEL, [x, .70, 0]); F(q, cyl(.065, .065, .05, 12), STEEL, [x, .84, 0]); }
    A(q, box(.56, .56, .36, .04), f, [.46, .26, .04]);
    F(q, box(.40, .40, .05, .02), INK, [.44, .27, .22]);
    cog(k, q, [.40, .30, .26], .15, silver, { hole: .40, n: 9 });
    cog(k, q, [.55, .18, .26], .10, BRASS, { hole: .40, n: 8 });
    for (const y of [.12, .22, .32]) F(q, bar(.12, .07, .34, .015), silver, [.78, y, .04]);
    F(q, bar(.44, .08, .30, .02), hi, [.46, .58, .04]);
    const w = grp(torso, [-.62, 3.98, .02], [0, -.08, .10]);
    A(w, ext('hamWaBox', [[-.24, -.24], [.22, -.24], [.22, .20], [.06, .28], [-.16, .28], [-.24, .16]], .22, .02), 0xd3dce3);
    for (const [y, r] of [[.09, .10], [-.12, .075]]) { F(w, cyl(r * 1.1, r * 1.2, .06, 18), COAL, [.0, y, .13], { r: [PI / 2, 0, 0] }); N(w, ball(r * .82, 14), 0xf04a24, [0, y, .155], { e: 1, s: [1, 1, .55] }); N(w, ball(r * .22, 8), 0xffe0c0, [-.03, y + .03, .20], { e: 1 }); }
  }
  {
    const v = grp(torso, [0, 2.70, B(0, 2.70).z + .02], [.05, 0, 0]);
    A(v, cyl(.20, .22, .08, 26), silver, [0, 0, 0], { r: [PI / 2, 0, 0] });
    N(v, cyl(.155, .155, .02, 24), INK, [0, 0, .045], { r: [PI / 2, 0, 0] });
    for (const y of [-.09, -.03, .03, .09]) N(v, bar(.28 - Math.abs(y) * .8, .030, .03, .006), silver, [0, y, .055]);
    F(torso, box(.15, .22, .10, .03), silver, [0, 3.0, .64]);
    for (const s of S2) {
      cable(k, torso, [[s * .20, 2.78, .64], [s * .40, 2.88, .60], [s * .62, 3.02, .46]], .075, [silver, STEEL], 8);
      F(torso, ball(.07, 14), COAL, [s * .40, 2.62, .60]);
    }
    const q = grp(torso, [.64, 2.98, .68], [-.04, .22, .02]);
    A(q, ext('hamWaSh', [[-.25, .34], [.25, .34], [.25, -.12], [.14, -.32], [0, -.40], [-.14, -.32], [-.25, -.12]], .06, .02), silver);
    F(q, ext('hamWaSi', [[-.20, .20], [.20, .20], [.20, -.10], [.11, -.27], [0, -.33], [-.11, -.27], [-.20, -.10]], .09, .008), COAL, [0, 0, 0], { px: 0 });
    F(q, bar(.46, .10, .10, .01), white, [0, .27, 0], { px: 0 });
    cog(k, q, [0, -.02, .05], .15, 0xc62f2c, { hole: .66, n: 12 });
    mark(k, q, 'ham', .16, white, [0, .0, .055]);
  }
  A(torso, box(.52, .30, .16, .05), f, [0, 2.08, .48]);
  F(torso, box(.22, .22, .10, .03), hi, [0, 2.08, .57]);
  for (const s of S2) F(torso, cyl(.055, .055, .12, 12), silver, [s * .18, 2.08, .58], { r: [0, 0, PI / 2] });
  for (const [i, [y, w]] of [[1.92, .33], [1.60, .31], [1.28, .29], [.96, .27]].entries()) {
    const t = grp(apron, [0, y, .60 + i * .02], [-.05, 0, 0]);
    A(t, ext('hamWaLn' + i, [[-w, 0], [w, 0], [w * .96, -.26], [w * .62, -.36], [-w * .62, -.36], [-w * .96, -.26]], .06, .018), f);
    F(t, ext('hamWaLe' + i, [[-w * .95, -.255], [-w * .60, -.345], [w * .60, -.345], [w * .95, -.255], [w * .95, -.215], [w * .58, -.30], [-w * .58, -.30], [-w * .95, -.215]], .075, .006), hi, [0, 0, .01], { px: 0 });
  }
  for (const t of b.tasset) for (const x of S2) for (const y of [.18, -.20]) N(t, ball(.024, 8), silver, [x * .14, y, .05]);
  {
    const el = V(-1.42, 2.36, .04), wr = V(-1.62, 1.86, .34), d = wr.clone().sub(el).normalize();
    arm(k, b.arm[0], 'hamWa0', -1, V(-1.02, 2.98, 0), el, wr, V(-1, 0, .2), { r: .20, R: .24, fs: 1.7, f: STEEL, hi: silver, cuff: silver, ho: .14 });
    A(b.arm[0], ball(.24, 20), f, el.toArray());
    F(b.arm[0], box(.30, .26, .30, .04), silver, [-1.46, 2.10, .24], { r: [.4, 0, -.25] });
    const q = basis(b.arm[0], wr.clone().addScaledVector(d, .34), V(1, 0, 0).addScaledVector(d, -d.x).normalize(), d.clone().negate(), V(1, 0, 0).addScaledVector(d, -d.x).normalize().cross(d.clone().negate()));
    A(q, cyl(.40, .38, .62, 10), 0xd3dce3, [0, 0, .02]);
    F(q, cyl(.415, .415, .07, 10), silver, [0, .26, .02]);
    F(q, cyl(.395, .395, .07, 10), silver, [0, -.26, .02]);
    A(q, box(.26, .60, .40, .04), COAL, [.38, .0, -.04]);
    for (const y of [-.14, 0, .14]) F(q, bar(.10, .07, .42, .015), STEEL, [.50, y, -.04]);
    for (const y of [-.16, .16]) F(q, box(.12, .08, .16, .02), silver, [0, y, .44]);
    F(q, cyl(.045, .045, .40, 12), silver, [0, 0, .53]);
    for (const x of S2) { A(q, cyl(.115, .115, .36, 18), STEEL, [x * .15, -.46, .08]); F(q, cyl(.14, .14, .08, 18), silver, [x * .15, -.58, .08]); N(q, cyl(.075, .075, .02, 14), INK, [x * .15, -.645, .08]); }
  }
  {
    const D = V(.02, 1, -.015).normalize(), at = V(1.78, 3.46, .52), w = holdAt(k, b.arm[1], 'hamWa1', 1, V(1.02, 2.98, 0), V(1.52, 3.12, .0), at, D, { r: .21, R: .32, fs: 2.1, ho: .14, f, hi, cuff: silver });
    F(w, cyl(.085, .085, 1.0, 16), 0x8e2230, [0, -.28, 0], { px });
    for (let i = 0; i < 8; i++) F(w, tor(.088, .020), 0x6a1822, [0, -.70 + i * .085, 0], { r: [PI / 2, .35, 0], px: 0 });
    const q = grp(w, [0, .36, 0], [0, 0, 0], .72);
    skull(k, q, { c: 0xc7a77c, shell: 0xc7a77c, eye: INK, jaw: 0 });
    F(w, cyl(.12, .10, .10, 16), BRASS, [0, .18, 0]);
    A(w, box(.40, .16, .40, .03), COPPER, [0, -.80, 0]);
    A(w, box(.34, .16, .34, .03), silver, [0, -.94, 0]);
    cable(k, w, [[-.16, -.92, .10], [-.30, -.80, .14], [-.26, -.62, .12], [-.08, -.56, .08]], .035, [0xc23a22, 0x6d2418], 8);
    for (const i of [0, 1, 2]) {
      const y = -1.36 - i * .72;
      A(w, cyl(.29, .29, .68, 6), 0x7a7f86, [0, y, 0], { r: [0, PI / 6, 0] });
      for (const e of S2) F(w, cyl(.305, .305, .06, 6), silver, [0, y + e * .31, 0], { r: [0, PI / 6, 0], px: k.fine * .7 });
      for (let j = 0; j < 6; j++) for (const h of S2) { const a = j * PI / 3 + PI / 6 + PI / 6; F(w, ball(.072, 10), 0x7fa0a8, [Math.sin(a) * .26, y + h * .15, Math.cos(a) * .26], { px: k.fine * .8 }); }
    }
  }
  {
    const p = b.pack;
    A(p, box(1.24, .96, .34, .12), f, [0, .10, -.14]);
    for (const s of S2) {
      N(p, bar(.44, .46, .04), INK, [s * .28, .10, -.32]);
      for (let i = 0; i < 6; i++) F(p, bar(.42, .045, .05, .010), silver, [s * .28, -.08 + i * .075, -.335], { r: [0, 0, s * .16], px: 0 });
      cable(k, torso, [[s * .30, 2.72, -1.04], [s * .36, 2.30, -1.14], [s * .34, 1.84, -1.02], [s * .36, 1.50, -.86]], .11, [AMBER, COAL], 11);
      A(torso, cyl(.14, .12, .20, 16), silver, [s * .36, 1.42, -.84], { r: [-.2, 0, 0] });
    }
    A(torso, box(.42, .20, .16, .06), STEEL, [0, 2.46, -.90]);
  }
  cable(k, torso, [[-.62, 2.36, -.80], [-1.30, 2.20, -.96], [-1.90, 2.72, -.70], [-2.06, 3.40, -.44], [-2.04, 3.84, -.30]], .085, [silver, STEEL], 22);
  servo(k, torso, [-2.08, 4.20, -.20], .84, { r: [0, .20, .06], side: 1 });
  A(torso, ext('hamWaPan', [[-.28, .16], [.24, .20], [.30, -.10], [.06, -.24], [-.26, -.14]], .06, .02), 0x8d9aa6, [-2.26, 3.66, .06], { r: [-.2, .2, -.1] });
  F(torso, cyl(.05, .05, .20, 12), silver, [-2.18, 3.66, .14], { r: [PI / 2, 0, 0] });
  cable(k, torso, [[.70, 2.10, -.76], [1.34, 1.52, -.86], [1.96, 1.10, -.62], [2.22, 1.26, -.34]], .085, [silver, STEEL], 17);
  servo(k, torso, [2.26, 1.86, -.16], .84, { r: [0, -.10, 0], side: 1, eye: 0xff5a2a });
  A(torso, ext('hamWaLit', [[-.14, .24], [.14, .24], [.18, .02], [.10, -.36], [-.02, -.36], [-.02, .02]], .20, .02), 0x2aa6b4, [2.26, 1.36, .02]);
  A(torso, cyl(.28, .32, .07, 20), 0x35c0cc, [2.30, .96, .04]);
  toothed(k, b.pads[0], 0xc3ccd4, { n: 9 });
  onPad(k, b.pads[0], 'ham', white, .62, .80, .04);
  cog(k, b.knee[1], [0, -.06, .06], .27, silver, { n: 11, hole: .60 });
  mark(k, b.knee[1], 'ham', .24, white, [0, -.05, .06]);
  for (const i of [0, 1]) for (const u of [.30, .40, .60, .70]) for (const v of [.10, .86]) { const p = b.leg[i].skin(u, v), e = V(p.x, 0, p.z).normalize(); N(b.leg[i].shin.children[0], ball(.024, 8), silver, p.addScaledVector(e, .045).toArray()); }
  return b.root;
};

const hands = px => {
  const P = { f: 0x35495f, hi: 0xb87040, gold: 0xb87040, white: 0xe3e8ec, silver: 0xa9b6c2, eye: 0xff5a2a };
  const b = hero(P, { px, size: 1.22, face: 1.10, belt: P.hi, collar: 0, tall: 5.6, top: 4.7, pad: [1.34, 1.06, 1.16], padR: [P.hi, P.silver, { rim: P.silver }], padL: [P.hi, P.silver, { rim: P.silver }] });
  const { k, torso, apron, cape, A, F, N, grp, B } = b, { f, hi, white, silver } = P, SKIN = 0xc98d62, CHROME = 0xc9d3dc;
  gorget(k, torso, 'hamHa', f, hi, { s: .98, studs: hi });
  b.face({ skin: SKIN, shade: 0x7a4530, brow: 0x1c1816, lean: 1 });
  cut(k, b.head, 'hamHa', [0x14110f, 0x1a1614, 0x241f1c, 0x332c28], { line: .205 });
  const seam = (id, y, dip, w, c, a = 1.2) => F(torso, edging('hamHa' + id, (t, v) => { const q = mix(-a, a, t); return B(q, y + dip * Math.cos(q * 1.3) + v); }, t => [t, 0], w, .04, 34), c, [0, 0, 0], { px: k.fine * .8 });
  seam('s1', 2.90, -.06, .030, hi);
  seam('s2', 2.52, -.04, .034, silver);
  for (let i = -6; i <= 6; i++) { const q = i * .19, p = B(q, 2.575 - .04 * Math.cos(q * 1.3)); F(torso, bar(.055, .075, .05, .008), silver, [p.x * 1.05, p.y, p.z + .035 * Math.cos(q)], { r: [0, q, 0], px: k.fine * .6 }); }
  for (const s of S2) for (let i = 0; i < 4; i++) { const p = B(s * (.32 + i * .20), 2.76 + i * .02); N(torso, ball(.026, 8), silver, p.toArray()); }
  {
    const l = grp(torso, [0, 2.74, B(0, 2.74).z + .02]);
    F(l, cyl(.15, .16, .06, 22), hi, [0, 0, 0], { r: [PI / 2, 0, 0] });
    lamp(k, l, .085, silver, P.eye).position.z = .04;
  }
  {
    const D = V(-1, -.03, -.06).normalize(), at = V(-.74, 2.56, .98), o = 1.62;
    const hold = (g, id, s, sh, el, p) => {
      const d = p.clone().sub(el).normalize(), wr = p.clone().addScaledVector(d, -.22), mid = sh.clone().lerp(el, .72), L = (n, a, c, R, col) => k.limb(g, 'hamHa' + n + id, a, c, R.map(r => [...r, 0, 0, 2.1]), col);
      A(g, ball(.20, 20), SKIN, sh.toArray());
      L('up', sh, mid, [[0, .19, .19], [.45, .215, .215], [1, .165, .165]], SKIN);
      L('uq', mid, el, [[0, .175, .175], [1, .165, .165]], CHROME);
      A(g, ball(.168, 20), CHROME, el.toArray());
      L('fo', el, wr, [[0, .155, .155], [.32, .195, .195], [.75, .145, .145], [1, .115, .115]], CHROME);
      const Y = d.clone().negate(), X = d.clone().cross(D).multiplyScalar(-1);
      X.addScaledVector(Y, -Y.dot(X)).normalize();
      const q = basis(g, wr.clone().addScaledVector(d, .17), X, Y, X.clone().cross(Y));
      q.scale.setScalar(o);
      fist(k, q, [0, 0, 0], [0, 0, 0], 1, s, CHROME, 0x8f9ba7);
      return q.position;
    };
    const c = hold(b.arm[0], '0', -1, V(-.80, 2.92, .02), V(-1.24, 2.40, .26), at);
    hold(b.arm[1], '1', 1, V(.80, 2.92, .02), V(1.16, 2.48, .48), at.clone().addScaledVector(D, -.80));
    const w = grp(b.arm[0], [0, 0, 0]);
    w.position.copy(c).add(V(0, .0, .05));
    w.quaternion.setFromUnitVectors(V(0, 1, 0), D);
    F(w, cyl(.075, .075, 2.4, 16), hi, [0, .10, 0], { px });
    for (const [y, r, l, col] of [[.24, .11, .12, silver], [.40, .10, .10, 0x7a4526], [.94, .115, .10, silver], [-.26, .10, .12, 0x7a4526], [-.56, .10, .12, 0x7a4526], [-1.10, .12, .16, hi], [-1.26, .15, .10, silver]]) F(w, cyl(r, r, l, 16), col, [0, y, 0]);
    F(w, cyl(.085, .085, .44, 16), silver, [0, .68, 0]);
    for (const y of [.56, .68, .80]) F(w, tor(.088, .018), hi, [0, y, 0], { r: [PI / 2, .4, 0], px: 0 });
    A(w, ball(.17, 20), silver, [0, 1.10, 0]);
    A(w, cyl(.17, .02, .52, 8), silver, [0, -1.58, 0]);
    for (const s of S2) F(w, ext('hamHaFin' + s, [[0, .12], [s * .22, .16], [s * .10, -.10], [0, -.24]].sort(() => 0), .05, .01), hi, [0, -1.34, 0]);
    const h = grp(w, [0, 1.62, 0]);
    A(h, box(.92, .84, .80, .06), 0x929eaa);
    for (const s of S2) {
      for (const e of S2) F(h, box(.98, .13, .13, .02), hi, [0, s * .38, e * .36]);
      for (const e of S2) F(h, box(.13, .88, .13, .02), hi, [s * .42, 0, e * .36]);
    }
    for (const x of S2) for (const y of S2) N(h, ball(.030, 8), white, [x * .42, y * .38, .435]);
    const m = grp(h, [0, 0, .40], [0, 0, -PI / 2]);
    mark(k, m, 'ham', .56, white, [0, .03, .02]);
    A(h, cyl(.16, .10, .20, 16), hi, [0, .52, 0]);
    b.both();
  }
  F(torso, box(.40, .24, .12, .03), hi, [0, 2.0, .44], { px });
  F(torso, box(.20, .14, .10, .02), silver, [0, 2.0, .50]);
  for (const s of S2) for (const [j, a] of [.55, 1.15].entries()) {
    const t = grp(torso, [s * Math.sin(a) * .50, 1.86, Math.cos(a) * .42], [-.12, s * a, s * .10]);
    A(t, ext('hamHaHip', [[-.20, .16], [.20, .16], [.23, -.34], [-.23, -.34]], .05, .016), f);
    F(t, bar(.46, .05, .09, .01), hi, [0, -.32, 0]);
    for (const x of [-.15, -.05, .05, .15]) F(t, bar(.055, .07, .07, .008), silver, [x, -.25, .01], { px: 0 });
    for (const x of S2) N(t, ball(.024, 8), silver, [x * .15, .08, .04]);
  }
  A(apron, ext('hamHaCod', [[-.20, .10], [.20, .10], [.17, -.34], [.08, -.46], [-.08, -.46], [-.17, -.34]], .07, .02), f, [0, 1.88, .42], { r: [-.08, 0, 0] });
  F(apron, bar(.30, .05, .10, .01), hi, [0, 1.62, .43]);
  const braid = (g, pts) => {
    const cv = new T.CatmullRomCurve3(pts.map(p => V(...p))), L = cv.getSpacedPoints(8);
    L.slice(0, -1).forEach((p, i) => { const d = L[i + 1].clone().sub(p).normalize(); F(g, cyl(.030, .085, .15, 6), i & 1 ? 0x2b2f38 : 0x3c424d, p.toArray(), { px: k.fine * .8 }).quaternion.setFromUnitVectors(V(0, -1, 0), d); });
    const d = L[8].clone().sub(L[7]).normalize(), q = grp(g, L[8].toArray());
    q.quaternion.setFromUnitVectors(V(0, -1, 0), d);
    A(q, cyl(.11, .004, .24, 4), hi, [0, -.10, 0]);
    F(q, cyl(.05, .09, .08, 8), silver, [0, .04, 0]);
  };
  for (const s of S2) {
    braid(cape, [[s * .62, 2.40, -.50], [s * .98, 2.14, -.44], [s * 1.22, 1.72, -.30], [s * 1.40, 1.48, -.18]]);
    braid(cape, [[s * .52, 2.20, -.56], [s * .84, 1.80, -.56], [s * 1.04, 1.36, -.46], [s * 1.26, 1.12, -.34]]);
  }
  {
    const p = b.pack;
    F(p, box(.60, .60, .10, .04), hi, [0, -.02, -.20]);
    cog(k, p, [0, -.02, -.28], .25, silver, { n: 12, hole: .56 });
    lamp(k, grp(p, [0, -.02, -.28], [0, PI, 0]), .10, silver, P.eye);
    const a = grp(torso, [0, 3.86, -.34], [-.10, 0, 0]);
    A(a, ext('hamHaArc', [...lin(-.25, PI + .25, 24).map(t => [Math.cos(t) * .52, Math.sin(t) * .52]), ...lin(PI + .25, -.25, 24).map(t => [Math.cos(t) * .38, Math.sin(t) * .38])], .10, .016), hi);
    for (const t of lin(0, PI, 8)) F(a, cyl(.035, .045, .10, 10), silver, [Math.cos(t) * .56, Math.sin(t) * .56, 0], { r: [0, 0, t - PI / 2] });
    for (const [x, h] of [[-.30, .52], [-.10, .76], [.10, .62]]) {
      cable(k, torso, [[x, 4.10, -.62], [x * 1.1, 4.10 + h * .6, -.66], [x * 1.3 - .04, 4.14 + h, -.56]], .075, [silver, COAL], 7);
      F(torso, ball(.10, 14), STEEL, [x * 1.3 - .04, 4.18 + h, -.56]);
    }
    cog(k, torso, [-.34, 4.70, -.46], .19, silver, { hole: .50, r: [0, .3, 0] });
    beam(k, torso, [.42, 3.70, -.76], [.66, 4.34, -.70], .13, .12, 0x3a414d);
    pivot(k, torso, [.66, 4.36, -.66], .15, .26, silver, hi);
    A(torso, bar(.17, .42, .14, .02), COAL, [.66, 4.66, -.62]);
    F(torso, bar(.09, .74, .06, .01), STEEL, [.66, 5.06, -.60]);
    for (let i = 0; i < 7; i++) N(torso, bar(.05, .06, .05, .006), silver, [.72, 4.78 + i * .095, -.60]);
    beam(k, torso, [.66, 4.36, -.66], [.98, 4.52, -.56], .09, .09, 0x3a414d);
    cog(k, torso, [1.02, 4.54, -.48], .17, silver, { hole: .45 });
    A(torso, box(.26, .30, .92, .04), COAL, [1.30, 3.94, -.52], { r: [.10, .35, -.20] });
    A(torso, cyl(.075, .075, .44, 14), STEEL, [1.52, 3.90, .10], { r: [PI / 2 + .1, 0, -.35] });
    F(torso, box(.30, .10, .50, .03), silver, [1.28, 4.12, -.56], { r: [.10, .35, -.20] });
    beam(k, torso, [.72, 3.42, -.84], [1.30, 3.80, -.74], .13, .12, 0x3a414d);
    beam(k, torso, [.70, 3.10, -.86], [1.46, 2.96, -.80], .13, .12, 0x3a414d);
    pivot(k, torso, [1.48, 2.96, -.74], .18, .26, 0x3a414d, hi);
    beam(k, torso, [1.48, 2.96, -.78], [1.52, 2.30, -.52], .11, .11, silver);
    claw(k, torso, [1.52, 2.24, -.48], .52, { hose: 0xb5302a, f: 0x3a414d, r: [0, .4, 0] });
    for (const [i, dz] of [[0, 0], [1, .10]]) cable(k, torso, [[1.02, 3.30, -.80 + dz], [1.60 + i * .12, 3.40, -.70 + dz], [1.70 + i * .10, 2.90, -.62 + dz], [1.40, 2.52, -.62 + dz]], .045, [0xb5302a, 0x6b1a18], 13);
    beam(k, torso, [-.66, 3.40, -.84], [-1.24, 3.84, -.76], .13, .12, 0x3a414d);
    pivot(k, torso, [-1.26, 3.86, -.70], .17, .26, silver, hi);
    beam(k, torso, [-1.26, 3.86, -.74], [-1.52, 3.30, -.58], .11, .11, 0x3a414d);
    claw(k, torso, [-1.54, 3.24, -.56], .50, { hose: 0xb5302a, f: 0x3a414d });
    cable(k, torso, [[.56, 2.70, -.70], [1.02, 2.44, -.40], [.86, 2.02, .0], [.52, 2.06, .24]], .085, [0x3f4652, INK], 13);
    cable(k, torso, [[.60, 2.50, -.72], [1.12, 2.18, -.44], [.94, 1.82, -.06], [.54, 1.94, .16]], .075, [0x3f4652, INK], 13);
  }
  for (const t of b.pads) {
    for (const y of [.26, .02, -.16]) {
      const as = lin(-1.45, 1.45, 30), Q = as.map(a => padAt(a, y - .05 * Math.cos(a) ** 2, .02));
      F(t, shell('hamHaBand' + y, (u, v) => padAt(mix(-1.45, 1.45, u), y - .05 * Math.cos(mix(-1.45, 1.45, u)) ** 2 + (v - .5) * .07, .02), 28, 4, .045), y > .1 ? 0x7a4526 : silver, [0, 0, 0], { px: k.fine * .7 });
      for (let i = 3; i < 30; i += 4) N(t, ball(.022, 8), white, Q[i].multiplyScalar(1.04).setY(Q[i].y + .10).toArray());
    }
  }
  for (const i of [0, 1]) {
    const q = b.leg[i].shin.children[0], S = b.leg[i].skin;
    F(q, edging('hamHaK' + i, S, t => [mix(.16, .84, t), .035], .045, .05, 30), hi);
    F(q, edging('hamHaL' + i, S, t => [mix(.05, .95, t), .93], .045, .05, 40), hi);
    for (let j = 0; j < 9; j++) { const u = .18 + j * .08, p = S(u, .84), e = V(p.x, 0, p.z).normalize(); F(q, bar(.075, .085, .05, .008), silver, p.addScaledVector(e, .05).toArray(), { r: [0, Math.atan2(e.x, e.z), 0], px: k.fine * .5 }); }
    for (const v of [.30, .46, .62]) for (let j = 0; j < 5; j++) { const p = S(.29 + j * .105 + (v == .46 ? .05 : 0), v), e = V(p.x, 0, p.z).normalize(); N(q, ball(.030, 8), silver, p.addScaledVector(e, .045).toArray()); }
    F(b.knee[i], ext('hamHaKn', [[-.20, .24], [.20, .24], [.22, -.06], [0, -.32], [-.22, -.06]], .05, .014), silver, [0, -.02, .20], { px });
    F(b.knee[i], ext('hamHaKi', [[-.15, .19], [.15, .19], [.165, -.05], [0, -.25], [-.165, -.05]], .075, .006), f, [0, -.02, .20], { px: 0 });
    mark(k, b.knee[i], 'ham', .30, white, [0, .0, .245]);
    pivot(k, b.knee[i], [S2[i] * .25, -.02, -.06], .12, .08, hi, silver, [1, 0, 0]);
  }
  return b.root;
};

const champion = px => {
  const P = { ...IRON, f: 0x3a3f49, hi: 0x5b6570 }, b = hero(P, { px, collar: 0, belt: 0x4a525e, tall: 5.6, top: 4.9, swing: [.04, .22], pad: [1.34, 1.06, 1.16], padR: [0x8e3028, P.silver, { rim: 0x59616c }], padL: [P.f, 0x8a5a3c, { rim: 0x8a5a3c }] });
  const { k, torso, cape, apron, A, F, N, grp, B } = b, { f, hi, white, silver, eye } = P, BLUE = 0x3fb4ff, RUST = 0x8a5a3c, BRONZE = 0xa07c5e;
  gorget(k, torso, 'hamCh', f, hi, { s: 1.12, p: [0, 3.10, -.04] });
  {
    const h = b.head, { surf } = b.face({ skin: 0x8f8a86, shade: 0x4a4440, brow: 0x4a4440, lean: 1 });
    steelFace(k, h, surf, { dome: BRONZE, jaw: 0x9a948f, right: 0 });
    for (const [y, r] of [[.17, .052], [.07, .060], [-.04, .045]]) {
      const q = grp(h, [-.205, y, .13], [0, -.55, 0]);
      F(q, cyl(r, r * 1.1, .12, 16), COAL, [0, 0, 0], { r: [PI / 2, 0, 0] });
      N(q, ball(r * .74, 12), 0xff3a1c, [0, 0, .058], { e: 1, s: [1, 1, .6] });
    }
    cable(k, h, [[.10, .27, .16], [.22, .40, .12], [.30, .26, .02], [.24, .06, -.04]], .028, [silver, STEEL], 12);
    for (const s of S2) cable(k, h, [[s * .07, -.25, .24], [s * .15, -.34, .24], [s * .20, -.46, .14]], .034, [silver, STEEL], 6);
  }
  {
    const w = grp(torso, [-.32, 2.74, .56], [-.02, -.42, 0]);
    A(w, cyl(.20, .22, .08, 24), COAL, [0, 0, 0], { r: [PI / 2, 0, 0] });
    cog(k, w, [0, 0, .055], .18, white, { hole: .56, n: 12 });
    lamp(k, w, .06, silver, eye).position.z = .05;
    const H = [0x4d5560, 0x20232a];
    cable(k, torso, [[-.16, 2.84, .64], [.14, 2.98, .66], [.46, 3.14, .46], [.62, 3.24, .26]], .070, H, 13);
    cable(k, torso, [[-.38, 2.94, .54], [-.38, 3.08, .50], [-.32, 3.22, .42]], .060, H, 5);
    cable(k, torso, [[-.22, 2.94, .60], [-.18, 3.08, .56], [-.14, 3.20, .48]], .060, H, 5);
    cable(k, torso, [[-.30, 2.54, .56], [.02, 2.40, .60], [.40, 2.42, .52], [.70, 2.62, .26]], .070, H, 14);
    cable(k, torso, [[-.10, 2.70, .66], [.08, 2.68, .68], [.20, 2.76, .66]], .045, [AMBER, COAL], 5);
    A(torso, cyl(.055, .065, .13, 14), STEEL, [.22, 2.83, .64], { r: [0, 0, -.25] });
  }
  {
    const q = grp(torso, [-.20, 1.98, .44], [-.05, -.12, 0]);
    A(q, box(.46, .34, .10, .03), hi);
    mark(k, q, 'ham', .26, white, [0, .02, .055]);
    const u = grp(torso, [.24, 1.94, .50], [-.05, .18, 0]);
    A(u, box(.30, .38, .12, .05), 0x7b6a5c);
    F(u, cyl(.10, .10, .04, 20), white, [0, .08, .06], { r: [PI / 2, 0, 0] });
    N(u, bar(.015, .09, .02, .003), 0xc62f2c, [.02, .10, .085], { r: [0, 0, -.6] });
    for (const x of [-.07, 0, .07]) for (const y of [-.06, -.12]) N(u, bar(.045, .035, .03, .005), y > -.1 ? 0x35d0d6 : COAL, [x, y, .06]);
    cable(k, torso, [[.12, 1.76, .50], [.14, 1.62, .56], [.28, 1.58, .56], [.34, 1.74, .52]], .035, [AMBER, COAL], 8);
    for (const [x, z, a] of [[-.52, .18, -1.0], [.54, .16, 1.0], [-.34, -.40, 2.6], [.30, -.42, -2.7]]) { const p = grp(torso, [x, 1.94, z], [0, a, 0]); A(p, box(.26, .32, .16, .04), 0x5a4234); F(p, box(.28, .14, .18, .03), 0x745846, [0, .10, 0]); N(p, ball(.026, 8), silver, [0, .03, .10]); }
  }
  A(apron, ext('hamChLoin', [[-.26, .06], [.26, .06], [.30, -.44], [.16, -.62], [-.16, -.62], [-.30, -.44]], .06, .02), f, [0, 1.74, .46], { r: [-.10, 0, 0] });
  F(apron, ext('hamChLoe', [[-.29, -.43], [-.155, -.605], [.155, -.605], [.29, -.43], [.27, -.36], [.14, -.53], [-.14, -.53], [-.27, -.36]], .075, .008), hi, [0, 1.74, .47], { r: [-.10, 0, 0], px: 0 });
  for (const s of S2) for (const i of [0, 1]) A(torso, ext('hamChHip', [[-.22, .14], [.22, .14], [.26, -.20], [.20, -.28], [-.20, -.28], [-.26, -.20]], .05, .018), i ? f : 0x454c57, [s * (.55 + i * .06), 1.80 - i * .22, .08], { r: [-.06, s * 1.1, s * (.14 + i * .08)] });
  {
    const g = b.arm[0], D = V(-.02, 1, .02).normalize(), at = V(-1.50, 2.34, .62), el = V(-1.06, 2.42, .08), d = at.clone().sub(el).normalize();
    k.ribs(g, 'hamCh0', V(-.78, 2.96, 0), el, .15, 6);
    k.limb(g, 'hamChUp', V(-.84, 2.84, .02), V(-1.04, 2.50, .07), [[0, .20, .20], [.5, .22, .22], [1, .18, .18]].map(r => [...r, 0, 0, 2.6]), f);
    A(g, ball(.19, 20), silver, el.toArray());
    for (const a of lin(0, 2 * PI, 4).slice(1)) {
      const o = V(0, 1, 0).cross(d).normalize().multiplyScalar(Math.cos(a) * .085).add(V(0, Math.sin(a) * .085, 0)), p = el.clone().add(o), q = at.clone().addScaledVector(d, -.20).add(o.clone().multiplyScalar(.7));
      k.limb(g, 'hamChRod', p, q, [[0, .045, .045], [.55, .045, .045], [.57, .030, .030], [1, .030, .030]].map(r => [...r, 0, 0, 2]), silver, { px: k.fine });
    }
    const w = grip(k, g, 'hamCh0', -1, el.clone().addScaledVector(d, .26), el.clone().addScaledVector(d, .28), at.clone().addScaledVector(d, -.21), D, { r: .06, R: .13, fs: 1.32, ho: .11, f: silver, hi: STEEL, cuff: silver });
    F(w, cyl(.062, .062, 3.0, 14), 0x4a4340, [0, -.62, 0], { px });
    for (let i = 0; i < 12; i++) N(w, tor(.064, .010), 0x2a2523, [0, -.30 - i * .12, 0], { r: [PI / 2, (i & 1 ? 1 : -1) * .6, 0], s: [1, 1.2, 1] });
    for (const [y, r, l, c] of [[.34, .085, .16, RUST], [.52, .075, .30, STEEL], [.72, .105, .10, silver], [.86, .085, .20, STEEL], [1.02, .11, .12, RUST], [1.22, .085, .30, STEEL], [-2.06, .09, .16, STEEL]]) F(w, cyl(r, r, l, 16), c, [0, y, 0], { px: k.px * .8 });
    cable(k, w, [[.08, .98, 0], [.32, .94, .02], [.36, .70, .02], [.28, .48, 0], [.07, .44, 0]], .048, [STEEL, COAL], 12);
    const h = grp(w, [0, 1.62, 0]);
    const half = (r, x, y) => lin(PI / 2, PI * 1.5, 18).map(a => [Math.cos(a) * r * .74 + x, Math.sin(a) * r * y]);
    const teeth = cogTeeth(11, 1, .13, PI * .53, PI * 1.47).map(([x, y]) => [x * .56 - .16, y * .74]);
    A(h, ext('hamChAx', [...teeth, [-.12, -.72], [-.12, .72]], .07, .02), 0x5aa8e8);
    N(h, ext('hamChAw', [...half(.70, -.18, .92), [-.14, -.62], [-.14, .62]], .13, .004), 0x9fe2ff, [0, 0, 0], { e: 1 });
    F(h, ext('hamChAi', [...half(.60, -.16, .88), [-.10, -.52], [-.10, .52]], .16, .006), 0x4f5763);
    N(h, ext('hamChAj', [...half(.50, -.16, .82), ...half(.40, -.16, .80).reverse()], .18, .004), RUST);
    A(h, cyl(.24, .24, .24, 24), STEEL, [0, 0, 0], { r: [PI / 2, 0, 0] });
    cog(k, h, [0, 0, .13], .22, 0x3a3f49, { hole: 0, n: 12, d: .04 });
    mark(k, h, 'ham', .26, white, [0, .01, .17]);
    for (const s of S2) A(h, ext('hamChJaw' + s, [[.18, s * .05], [.42, s * .07], [.54, s * .02], [.60, s * .06], [.56, s * .17], [.36, s * .22], [.18, s * .17]], .12, .018), 0x6e4a3c);
    A(w, cyl(.095, .095, .44, 16), STEEL, [0, 2.06, 0]);
    A(w, ext('hamChFork', [[-.10, 0], [.10, 0], [.17, .12], [.16, .34], [.08, .34], [.07, .18], [-.07, .18], [-.08, .34], [-.16, .34], [-.17, .12]], .11, .018), 0x6e4a3c, [0, 2.28, 0]);
    cable(k, w, [[-.06, .40, .04], [-.20, .20, .10], [-.12, -.10, .14], [.10, -.60, .10], [.02, -1.2, .10], [.06, -1.8, .06]], .026, [RUST, 0x4b3022], 22, .72);
  }
  {
    const g = b.arm[1], el = V(1.14, 2.42, .02), wr = V(1.24, 1.92, .20);
    arm(k, g, 'hamCh1', 1, V(.78, 2.96, 0), el, wr, V(1, 0, .1), { ...PD, r: .17, R: .235, fs: 1.75, f, hi, cuff: STEEL });
    const q = grp(g, [1.22, 2.18, .28], [-.35, .28, -.18]);
    A(q, box(.40, .46, .16, .03), 0xc9d0d4);
    F(q, box(.14, .18, .04, .015), COAL, [-.08, .02, .085], { px: 0 });
    F(q, box(.10, .12, .05, .01), silver, [-.08, .02, .09], { px: 0 });
    N(q, bar(.09, .16, .03, .005), 0xe8602c, [.11, .10, .08], { e: 1 });
    for (const x of [.08, .14]) for (const y of [-.04, -.10, -.16]) N(q, bar(.04, .035, .03, .005), COAL, [x, y, .08]);
  }
  {
    const s = grp(torso, [.02, 4.42, -.30], [0, .12, 0]);
    A(torso, cyl(.075, .10, .42, 14), silver, [.08, 4.02, -.46], { r: [.35, 0, 0] });
    A(s, box(.98, .30, .32, .05), 0x4c4a4c);
    A(s, cyl(.13, .13, .60, 20), RUST, [-.56, .08, 0], { r: [0, 0, PI / 2] });
    F(s, cyl(.17, .17, .16, 20), STEEL, [-.82, .08, 0], { r: [0, 0, PI / 2] });
    N(s, cyl(.10, .10, .02, 18), INK, [-.905, .08, 0], { r: [0, 0, PI / 2] });
    F(s, cyl(.085, .085, .52, 16), STEEL, [-.62, -.12, .06], { r: [0, 0, PI / 2] });
    N(s, box(.36, .15, .34, .03), 0x9fe2ff, [-.14, .13, .02], { e: 1 });
    for (let i = 0; i < 5; i++) N(s, bar(.030, .17, .36, .006), BLUE, [-.28 + i * .07, .13, .02], { e: 1 });
    F(s, box(.34, .24, .38, .04), RUST, [.30, .14, 0]);
    for (const x of [.20, .28, .36]) N(s, bar(.03, .16, .02, .004), INK, [x, .15, .195]);
    const l = grp(torso, [.84, 4.34, -.20], [0, -.35, 0]);
    A(torso, cyl(.06, .08, .50, 14), silver, [.82, 3.98, -.42], { r: [.25, 0, 0] });
    A(l, cyl(.18, .20, .42, 20), RUST, [0, 0, 0], { r: [PI / 2, 0, 0] });
    F(l, tor(.185, .03), silver, [0, 0, .21]);
    N(l, cyl(.155, .155, .03, 20), 0xffd79a, [0, 0, .20], { r: [PI / 2, 0, 0], e: 1 });
    for (const x of [-.06, .06]) N(l, bar(.02, .30, .03, .004), COAL, [x, 0, .22]);
    N(l, bar(.30, .02, .03, .004), COAL, [0, 0, .22]);
  }
  A(torso, ball(.27, 22), f, [.76, 3.52, -.70]);
  k.limb(torso, 'hamChArmA', V(.82, 3.54, -.66), V(1.50, 3.36, -.36), [[0, .20, .20], [.5, .20, .20], [.52, .24, .24], [.84, .24, .24], [.86, .18, .18], [1, .18, .18]].map(r => [...r, 0, 0, 2]), 0x3a3f49);
  A(torso, cyl(.22, .22, .44, 22), silver, [1.62, 3.30, -.28], { r: [PI / 2, 0, .3] });
  F(torso, cyl(.15, .15, .50, 18), STEEL, [1.62, 3.30, -.28], { r: [PI / 2, 0, .3] });
  beam(k, torso, [1.62, 3.34, -.30], [1.66, 3.92, -.28], .15, .15, silver);
  A(torso, C('hamChDrum', () => new T.LatheGeometry([[0, -.22], [.20, -.20], [.32, -.08], [.32, .10], [.24, .18], [0, .20]].map(p => new T.Vector2(...p)), 24)), STEEL, [1.68, 3.86, -.26]);
  for (let i = 0; i < 9; i++) { const a = i / 9 * 2 * PI; N(torso, bar(.05, .12, .03, .006), INK, [1.68 + Math.sin(a) * .318, 3.87, -.26 + Math.cos(a) * .318], { r: [0, a, 0] }); }
  beam(k, torso, [1.68, 4.0, -.26], [1.72, 4.56, -.26], .15, .15, 0x4a525e);
  pivot(k, torso, [1.72, 4.52, -.22], .20, .34, silver, COAL);
  beam(k, torso, [1.72, 4.46, -.26], [2.08, 3.86, -.18], .14, .14, 0x4a525e);
  pivot(k, torso, [2.06, 3.86, -.14], .17, .32, silver, RUST);
  claw(k, torso, [2.12, 3.62, -.14], .86, { f: 0x59616c, hose: RUST, r: [0, .3, 0], open: .22 });
  cable(k, torso, [[1.70, 4.70, -.28], [1.82, 5.02, -.30], [2.16, 5.06, -.32], [2.36, 4.66, -.32], [2.30, 4.20, -.28], [2.16, 3.94, -.24]], .058, [0xc3ccd4, STEEL], 22);
  N(torso, ext('hamChWarn', [[-.07, -.06], [.07, -.06], [0, .08]], .03, .006), AMBER, [2.08, 3.60, .09]);
  cable(k, torso, [[-.56, 3.00, -.80], [-1.02, 2.98, -.90], [-1.12, 3.36, -.74], [-.94, 3.74, -.52]], .055, [0x59616c, COAL], 15);
  servo(k, torso, [-.92, 4.02, -.40], .66, { side: 1, halo: 0, eye: 0xff3a1c, r: [0, -.15, 0] });
  {
    const p = b.pack;
    A(p, box(.94, .92, .20, .08), f, [0, .02, -.18]);
    A(p, cyl(.34, .34, .08, 30), COAL, [0, .06, -.28], { r: [PI / 2, 0, 0] });
    F(p, tor(.32, .03), white, [0, .06, -.32]);
    cog(k, p, [0, .06, -.34], .24, white, { n: 12, hole: .58 });
    lamp(k, grp(p, [0, .06, -.34], [0, PI, 0]), .09, white, eye);
    const S = (u, v) => { const x = u * 2 - 1; return V(x * (.46 + .08 * v), 2.70 + .10 * x * x - v * (.86 + .10 * Math.sin(u * 23) + .14 * Math.sin(u * 9 + 1)), -.98 - .10 * v - .05 * Math.sin(u * 14) * (.3 + v)); };
    A(cape, shell('hamChRag', S, 46, 10, .03), 0xe6e2d8);
    mark(k, grp(cape, [0, 2.36, -1.09], [.10, PI, 0]), 'ham', .34, COAL);
    parchment(k, cape, 'hamChP', bend(V(.40, 1.78, -.52), V(.46, 1.50, -.60), V(.42, 1.20, -.62), 7).map(p => p), .06);
  }
  toothed(k, b.pads[1], 0x8b96a2, { n: 10, h: .13, w: .11 });
  toothed(k, b.pads[0], 0x8b96a2, { n: 10, h: .10 });
  onPad(k, b.pads[1], 'ham', white, .58, .66, .04);
  for (const i of [0, 1, 2]) {
    const y = -.10 - i * .075, Q = lin(1.36, .92, 6).map(a => padAt(a, y, .04).toArray());
    const cv = new T.CatmullRomCurve3(Q.map(p => V(...p)));
    F(b.pads[1], new T.TubeGeometry(cv, 10, .030, 7), i & 1 ? 0x59616c : COAL, [0, 0, 0], { px: k.fine * .6 });
  }
  chain(k, torso, bend(V(.52, 2.78, .60), V(.96, 2.44, .78), V(1.34, 2.84, .42), 15), .038, 0x59616c);
  onPad(k, b.pads[0], 'ham', white, .50, .80, .02);
  for (const i of [0, 1]) {
    F(b.leg[i].shin.children[0], edging('hamChK' + i, b.leg[i].skin, t => [mix(.20, .80, t), .03], .045, .05, 28), hi);
    pivot(k, b.knee[i], [S2[i] * .24, -.02, -.06], .13, .08, STEEL, COAL, [1, 0, 0]);
    for (const j of [0, 1, 2]) F(b.leg[i].shin.children[0], bar(.16, .035, .04, .008), hi, b.leg[i].skin(i ? .64 : .36, .52 + j * .09).multiplyScalar(1).add(V(0, 0, .045)).toArray(), { r: [0, (i ? 1 : -1) * .75, 0], px: 0 });
  }
  return b.root;
};

export const HEROES = { smith, warden, hands, champion };
