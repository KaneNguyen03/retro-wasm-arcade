import { box, cyl, ball, tor, ext, INK } from '../kit4.js';
import { V, lin, mix, padAt } from '../marine.js';
import { lamp } from '../classes.js';
import { hero, heavy } from '../body.js';
import { PI, S2, basis, edging, flow, ribbon, rope, skin, sunrise } from '../suits.js';
import { grip } from '../crew.js';
import { badge, gorget, kneeRim, mark, onPad, rifle, strips, cut } from '../gear.js';

const WINE = { f: 0x701b29, hi: 0xa83c38, silver: 0xb4bcc6, eye: 0x4fd65a };
const CRIMSON = { f: 0x9a2026, hi: 0xb98a4a, gold: 0xa8793c, silver: 0xb4bcc6, belt: 0x4a3426 };
const BONE = 0xdccaa0, BLACK = 0x23262f, STEEL = 0x8b929c, CLOTH = 0x7c1c22;

const flip = (s, q) => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q;

const masked = (k, b, { f, hi, eye }) => {
  const { A, F, N } = k, h = b.head, c = V(0, -.1, -2);
  b.helmet({ f, stripe: f, metal: STEEL, eye });
  const old = [...h.children];
  for (const o of [...old.slice(-7), old[5], old[13]]) o.removeFromParent();
  const S = (u, v) => { const x = (u - .5) * 2, n = Math.abs(x), y = mix(n < .2 ? mix(.060, -.042, n / .2) : mix(-.042, .020, (n - .2) / .8), -.335 + .05 * x * x, v), w = mix(.225, .125, v ** 1.6); return V(x * w, y, .322 + .022 * Math.sin(v * PI) - .150 * x * x + .016 * Math.max(0, 1 - n * 5)); };
  A(h, skin('ravMask', S, 34, 18, .03, c), BONE, [0, 0, 0], { px: k.px * .8 });
  N(h, ball(.20, 18), INK, [0, -.10, .10], { s: [1, 1.15, 1] });
  for (const s of S2) for (let i = 0; i < 3; i++) N(h, edging('ravSlot' + s + i, S, t => [.5 + s * mix(.09, .40 - i * .02, t), .40 + i * .165 + .04 * t], .013, .036, 8, c), INK, [0, 0, 0], { e: 1 });
  for (const s of S2) {
    F(h, ext('ravJaw' + s, flip(s, [[-.10, .10], [.10, .12], [.12, -.06], [.02, -.20], [-.10, -.16]]), .05, .014), f, [s * .215, -.13, .09], { r: [0, s * 1.15, 0], px: k.px * .7 });
    F(h, cyl(.055, .06, .15, 18), STEEL, [s * .185, -.235, .235], { r: [1.2, 0, -s * .35] });
    N(h, cyl(.034, .034, .02, 12), INK, [s * .210, -.262, .306], { r: [1.2, 0, -s * .35] });
    F(h, ext('ravBrow' + s, flip(s, [[0, .045], [.12, .10], [.25, .175], [.23, .21], [.10, .165], [0, .11]]), .05, .012), hi, [0, .010, .270], { r: [-.12, s * .42, 0], px: k.fine * .8 });
  }
  F(h, box(.13, .09, .16, .02), f, [0, .315, .13], { r: [.45, 0, 0], px: k.px * .7 });
};

const soldier = px => {
  const P = WINE, b = hero(P, { px, belt: P.f, collar: 0, cap: [BLACK, P.f], padR: [BONE, BLACK, { rim: BLACK }], padL: [BONE, BLACK, { rim: BLACK }] }), { k, torso, A, F, N } = b;
  gorget(k, torso, 'ravSo', P.f, P.hi, { s: .92, p: [0, 3.01, -.02], lean: .20 });
  for (let i = 0; i < 4; i++) N(torso, tor(.33 - i * .012, .030), BLACK, [0, 3.10 + i * .055, .02], { r: [PI / 2 + .2, 0, 0] });
  masked(k, b, P);
  sunrise(k, torso, 'ravSo', b.B, 2.84, BONE, 6, .62, .18);
  for (const q of b.pads) onPad(k, q, 'rav', BLACK, .56, 1.0, .05);
  A(torso, cyl(.22, .22, 1.06, 26), P.f, [0, 3.70, -.62], { r: [0, 0, PI / 2] });
  for (const s of S2) { F(torso, cyl(.235, .235, .07, 26), P.hi, [s * .36, 3.70, -.62], { r: [0, 0, PI / 2] }); F(torso, box(.10, .10, .10, .02), P.f, [s * .36, 3.95, -.58]); }
  for (const s of S2) {
    const t = k.grp(torso, [s * .60, 1.84, .10], [0, s * 1.15, s * .16]);
    A(t, ext('ravHip', [[-.20, .20], [.20, .20], [.24, -.20], [.10, -.32], [-.16, -.28]], .06, .02), P.f);
    F(t, box(.30, .04, .09, .01), P.hi, [.01, .12, .0]);
  }
  for (const [x, z, r] of [[-.36, .40, -.35], [.36, .40, .35]]) { const q = k.grp(torso, [x, 2.02, z], [0, r, 0]); A(q, box(.24, .24, .15, .03), BLACK); F(q, box(.26, .09, .17, .02), 0x3a3f4a, [0, .08, 0]); }
  {
    const p = padAt(-.9, -.30, .06), m = b.pads[0];
    F(m, cyl(.085, .09, .05, 16), 0x8e2a5a, [p.x, p.y + .05, p.z], { r: [0, 0, PI / 2] });
    for (const i of [0, 1]) ribbon(k, m, 'ravSeal' + i, [0, 1, 2, 3].map(j => V(p.x + .03 + j * .05, p.y - j * .13, p.z - i * .10 + .03 * Math.sin(j * 2))), .065, i ? 0x9a7a4c : 0xc9a870, V(1, 0, 0));
  }
  {
    const d = V(.80, -.40, .36), u = rifle(k, b.arm[0], V(-.10, 2.55, .82), d, { c: BLACK, metal: STEEL, trim: P.silver, scope: 0, sc: 1.18 });
    A(u, box(.19, .60, .30, .03), BLACK, [0, .72, .13]);
    for (let i = 0; i < 6; i++) F(u, box(.09, .05, .05, .01), STEEL, [0, .48 + i * .095, .30], { px: k.fine * .6 });
    A(u, cyl(.075, .075, .56, 18), BLACK, [0, .20, .42]);
    for (const y of [-.06, .46]) { F(u, cyl(.10, .10, .13, 18), STEEL, [0, y, .42]); N(u, cyl(.07, .07, .02, 16), y > 0 ? 0x7fe6e2 : INK, [0, y + (y > 0 ? .07 : -.07), .42], { e: 1 }); }
    F(u, box(.13, .18, .14, .02), P.silver, [0, .20, .32]);
    F(u, box(.23, .20, .24, .02), P.silver, [0, -.44, .10]);
    F(u, box(.14, .34, .12, .03), BLACK, [0, .76, -.08]);
    for (const s of S2) {
      const q = k.grp(u, [s * .125, .66, .14], [0, s * PI / 2, 0]);
      for (const e of S2) F(q, ext('ravGw' + e, flip(e, [[.03, .02], [.10, .10], [.30, .11], [.27, .03], [.20, -.02], [.12, -.05], [.03, -.05]]), .03, .008), BONE, [0, 0, 0], { r: [0, 0, s * PI / 2], px: k.fine * .7 });
      F(q, ball(.055, 12), BONE, [0, 0, .02], { px: k.fine * .7 });
    }
    u.updateMatrix();
    const hold = (s, el, y, z, D) => { const H = V(0, y, z).applyMatrix4(u.matrix), a = H.clone().sub(el).normalize(); grip(k, b.arm[(s + 1) / 2], 'ravSo' + s, s, V(s * .78, 2.96, 0), el, H.addScaledVector(a, -.17), D, { f: P.f, hi: P.hi }); };
    hold(-1, V(-1.16, 2.42, .08), -.12, -.14, V(0, 0, 1).applyQuaternion(u.quaternion));
    hold(1, V(1.14, 2.42, .16), .66, -.06, d.clone().normalize());
    b.both();
  }
  for (const i of [0, 1]) {
    kneeRim(k, b, i, 'ravSo', P.hi);
    F(b.knee[i], box(.10, .07, .06, .015), P.f, [0, -.25, .12]);
    k.F(b.leg[i].shin.children[0], edging('ravShin' + i, b.leg[i].skin, t => [mix(.30, .70, t), .74], .030, .045, 24), P.hi, [0, 0, 0], { px: k.fine * .7 });
  }
  F(b.leg[1].thigh, cyl(.065, .065, .06, 16), P.silver, [.46, 1.45, .36], { r: [PI / 2, 0, 0] });
  N(b.leg[1].thigh, cyl(.035, .035, .07, 12), INK, [.46, 1.45, .365], { r: [PI / 2, 0, 0] });
  return b.root;
};

const braid = (k, pad, c1, c2) => {
  const low = lin(-1.42, 1.42, 17).map(a => padAt(a, -.13 - .09 * Math.cos(a) ** 2, .035)), side = t => padAt(Math.sign(-t) * 1.35, Math.abs(t) < PI / 2 ? .45 * Math.cos(t) : (PI / 2 - Math.abs(t)) * .45, .035);
  const rim = lin(-1.9, 1.9, 21).map(t => side(t).add(V(Math.abs(t) < 1 ? .05 : .02, 0, 0)));
  for (const P of [low, rim]) P.slice(0, -1).forEach((p, i) => {
    const Y = P[i + 1].clone().sub(p).normalize(), O = V(P == low ? p.x : 0, P == low ? 0 : p.y, p.z), Z = O.addScaledVector(Y, -O.dot(Y)).normalize(), q = basis(pad, p, Y.clone().cross(Z), Y, Z);
    for (const e of S2) k.F(q, cyl(.014, .040, .125, 7), e > 0 ? c1 : c2, [e * .026, .02, .012], { r: [0, 0, e * .55], px: k.fine * .5 });
  });
};

const hammer = px => {
  const P = CRIMSON, b = heavy(P, { px, arch: 1, backpack: 0, tassets: 0, look: 3.40, tall: 5.5, top: 4.9, padR: [BONE, P.hi, { rim: 0xc9b894 }], padL: [BONE, P.hi, { rim: 0xc9b894 }] }), { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi } = P;
  b.head.position.y += .02;
  b.face({ skin: 0xe2b6a2, shade: 0x9a5a50, brow: 0x9a9ba0, scar: 1, lean: 1, iris: 0x8fb4c8 });
  cut(k, b.head, 'ravHa', [0x6f747c, 0x9aa1a9, 0xc3c9cf, 0xe4e8eb], { line: .20 });
  A(torso, cyl(.012, .105, .52, 14), hi, [0, 4.32, .14]);
  F(torso, cyl(.13, .15, .10, 16), hi, [0, 4.07, .14], { px });
  for (const s of S2) for (const a of [.62, 1.12]) F(b.hood, cyl(.008, .05, .20, 8), hi, [s * Math.cos(a) * .82, .08 + Math.sin(a) * .88, .0], { r: [0, 0, s * (a - PI / 2)] });
  for (const a of lin(.12, PI - .12, 9)) F(b.hood, ball(.038, 10), P.silver, [Math.cos(a) * .655, .05 + Math.sin(a) * .69, .09], { px: k.fine * .5 });
  for (const s of S2) for (const y of [-.40, -.20]) N(b.hood, ball(.034, 8), P.silver, [s * .655, y, .09]);
  {
    const S = (u, v) => { const a = mix(-1.0, 1.0, u); return V(Math.sin(a) * mix(.62, .50, v), mix(3.04 + .12 * Math.abs(a), 2.78 + .10 * Math.abs(a), v), .28 + Math.cos(a) * mix(.52, .46, v)); }, c = p => V(0, p.y, .1);
    A(torso, skin('ravGor', S, 34, 10, .05, c), f);
    F(torso, edging('ravGorE', S, t => [mix(.02, .98, t), .06], .040, .06, 34, c), hi);
  }
  rope(k, torso, lin(-1, 1, 24).map(t => B(t * .98, 2.88 - .20 * (1 - t * t)).add(V(Math.sin(t) * .05, 0, .09))), .050, 0x5b5560, 0x3a3640);
  sunrise(k, torso, 'ravHa', B, 2.60, 0xd2a652, 7, .84, .34);
  for (const s of S2) F(torso, ext('ravCrest' + s, flip(s, [[0, .16], [.10, .08], [.30, -.16], [.24, -.20], [.08, -.06], [0, .0]]), .07, .012), 0xd2a652, [0, 2.50, .66], { px: k.fine });
  lamp(k, torso, .115, P.silver, 0xffb84a).position.set(0, 2.40, .64);
  for (const s of S2) {
    const q = grp(torso, [s * .78, 2.86, .62], [-.04, s * .42, 0]);
    A(q, cyl(.20, .21, .08, 28), s < 0 ? 0xc0312a : 0x5c636d, [0, 0, 0], { r: [PI / 2, 0, 0], px: px * .7 });
    F(q, tor(.185, .028), s < 0 ? hi : P.silver, [0, 0, .045]);
    if (s < 0) mark(k, q, 'rav', .28, hi, [.02, 0, .05]);
    else for (let i = 0; i < 4; i++) N(q, box(.030, .34, .03, .006), P.silver, [0, 0, .05], { r: [0, 0, i * PI / 4] });
  }
  b.pads.forEach((p, i) => {
    braid(k, p, 0xc58c2e, 0x7f5218);
    if (!i) onPad(k, p, 'rav', BLACK, .46, 1.0, .12);
    else { const m = grp(p, padAt(.95, .10, .06).toArray()); m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - .95); badge(k, m, 'rav', [0, 0, 0], .44, { shape: 'star', c: 0xa32a2a, in: BONE }); }
  });
  A(torso, ext('ravPlate', [[-.24, .20], [.24, .20], [.30, .02], [.20, -.22], [0, -.32], [-.20, -.22], [-.30, .02]], .08, .02), 0xc79a45, [0, 2.12, .47], { r: [-.05, 0, 0] });
  for (const s of S2) { A(torso, box(.22, .24, .18, .03), 0x4a3426, [s * .46, 2.02, .40], { r: [0, s * .6, 0], px: px * .7 }); N(torso, ball(.035, 8), hi, [s * .51, 2.03, .49]); }
  strips(k, apron, 'ravHa', { n: 5, half: .62, y: 1.94, rx: .44, rz: .46, len: 1.05, w: .20, stud: hi, tip: hi }, 0x4a2a20, 0x5c1a1e);
  {
    const q = grp(torso, [-.16, 1.92, .66], [-.04, 0, .06]);
    F(q, box(.20, .10, .13, .03), hi, [0, .02, 0], { px });
    A(q, ext('ravSheath', [[-.095, 0], [.095, 0], [.115, -.95], [.02, -1.22], [-.10, -1.0]], .08, .02), 0x2f3a4c);
    F(q, cyl(.05, .05, .24, 12), 0x6b1c22, [0, .18, 0]);
    F(q, ball(.065, 12), hi, [0, .32, 0]);
  }
  flow(k, cape, 'ravHa', { x0: -.95, x1: .86, y: 3.42, z: -.94, len: 3.10, dx: -.95, wide: 1.62, lift: -.75, out: .34, folds: 2.4, amp: .13, curl: .32 }, CLOTH, 0x4a1218);
  {
    const D = V(.92, .29, .22).normalize(), o = { r: .20, R: .30, fs: 2.05, f, hi: 0xb8332f, cuff: hi }, H0 = V(-.80, 1.92, .86), H1 = H0.clone().addScaledVector(D, 1.58);
    const hold = (s, el, H) => { const d = H.clone().sub(el).normalize(); return grip(k, b.arm[(s + 1) / 2], 'ravHa' + s, s, V(s * 1.02, 2.95, 0), el, H.clone().addScaledVector(d, -.23), D, o); };
    const w = hold(-1, V(-1.40, 2.42, .16), H0);
    hold(1, V(1.50, 2.44, .22), H1);
    F(w, cyl(.075, .075, 2.3, 16), 0x3d4655, [0, .75, 0], { px });
    for (let i = 0; i < 10; i++) F(w, cyl(.098, .098, .075, 16), i & 1 ? 0x59657a : 0x465064, [0, .30 + i * .10, 0], { px: k.fine * .6 });
    for (const y of [-.36, -.52, 1.88]) A(w, ball(.135, 14), 0x6e5140, [0, y, 0], { s: [1, .75, 1], px: px * .7 });
    A(w, cyl(.16, .18, .40, 20), 0x3d4655, [0, -.80, 0]);
    for (const y of [-.62, -1.0]) F(w, cyl(.20, .20, .07, 20), hi, [0, y, 0], { px });
    A(w, cyl(.10, .008, .34, 10), 0xd2a652, [0, -1.20, 0]);
    A(w, box(.24, .26, .24, .04), 0x3a3f4a, [0, 2.10, 0]);
    for (let i = 0; i < 22; i++) { const a = i / 22 * 2 * PI; F(w, cyl(.052, .052, .088, 10), i & 1 ? 0x3a3f4a : 0x59606c, [Math.cos(a) * .33, 2.10 + Math.sin(a) * .28, 0], { r: [0, 0, a], px: k.fine * .7 }); }
    F(w, cyl(.15, .12, .14, 16), hi, [0, 2.32, 0], { px });
    const q = grp(w, [0, 2.70, 0], [0, 0, 0], .92), TEAL = 0x2fb3b5, OLD = 0x8a6232;
    A(q, box(1.00, .60, .56, .05), OLD);
    for (const e of S2) {
      A(q, box(.32, .84, .76, .05), 0xb07f3e, [e * .56, 0, 0]);
      for (const y of [-.33, -.11, .11, .33]) N(q, box(.34, .045, .78, .01), TEAL, [e * .56, y, 0], { e: 1 });
      N(q, box(.05, .86, .775, .01), TEAL, [e * .57, 0, 0], { e: 1 });
      F(q, box(.06, .90, .82, .02), 0x3d4655, [e * .38, 0, 0]);
      for (let i = 0; i < 4; i++) F(q, ext(`ravHw${e}${i}`, flip(e, [[.06, -.02], [.14, .05], [.34 - i * .03, .22 - i * .12], [.33 - i * .03, .12 - i * .12], [.12, -.08]]), .05, .010), P.silver, [0, .06, .30], { px: k.fine * .7 });
      A(q, cyl(.006, .085, .30, 10), 0xd2a652, [e * .56, .56, 0], { px: px * .7 });
    }
    lamp(k, q, .15, P.silver, TEAL).position.set(0, -.04, .31);
    A(q, cyl(.008, .17, .66, 12), 0xd2a652, [0, .62, 0]);
    F(q, cyl(.20, .22, .10, 16), OLD, [0, .33, 0], { px });
    for (const z of [-.22, 0, .22]) A(q, cyl(.10, .006, .22, 10), 0xd2a652, [-.82, z * 1.2, z * .4], { r: [0, 0, -PI / 2], px: px * .7 });
    b.both();
  }
  for (const i of [0, 1]) kneeRim(k, b, i, 'ravHa', hi);
  {
    const S = b.leg[1].skin, sh = b.leg[1].shin.children[0];
    for (const [u, v] of [[.41, .26], [.5, .26], [.59, .26], [.455, .42], [.545, .42], [.41, .58], [.5, .58], [.59, .58], [.455, .72], [.545, .72]]) { const p = S(u, v); F(sh, ball(.045, 12), P.silver, [p.x, p.y, p.z + .04], { px: k.fine * .7 }); }
    k.F(sh, edging('ravHaM', S, t => [.5, mix(.10, .80, t)], .012, .045, 20), hi, [0, 0, 0], { px: 0 });
  }
  {
    const S = b.leg[0].skin, sh = b.leg[0].shin.children[0], c = p => V(0, p.y, 0);
    A(sh, skin('ravGreave', (u, v) => { const p = S(mix(.24, .76, u), mix(.16, .80, v)); return p.add(V(p.x * .10, 0, .035)); }, 34, 14, .045, c), 0x2b3140);
    const m = grp(sh, [0, S(.5, .45).y, S(.5, .45).z + .10], [-.04, 0, 0]);
    for (const e of S2) for (let j = 0; j < 4; j++) F(m, ext(`ravLw${e}${j}`, flip(e, [[.03, -.03], [.08, .04], [.26 - j * .025, .22 - j * .10], [.25 - j * .025, .13 - j * .10], [.09, -.08]]), .04, .008), 0x6fb0c4, [0, .02, 0], { r: [0, e * .35, 0], px: k.fine * .7 });
    F(m, ball(.06, 12), hi, [0, 0, .05]);
  }
  return b.root;
};

export const HEROES = { soldier, hammer };
