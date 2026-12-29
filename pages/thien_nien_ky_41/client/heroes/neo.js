import { T, C, box, cyl, ball, tor, ext, loft, INK } from '../kit4.js';
import { V, lin, mix, padAt, strap, tube } from '../marine.js';
import { beacon, lamp } from '../classes.js';
import { hero } from '../body.js';
import { PI, S2, arm, bend, edging, flow, frame, ribbon, pistol, skin, sword, tabard } from '../suits.js';
import { chain, grip, PD, square } from '../crew.js';
import { badge, book, gorget, kneeRim, mark, onPad, shinBand, skull, wrap } from '../gear.js';

const JET = { f: 0x232732, hi: 0x56707e, gold: 0xb98746, white: 0xe4e6e2, silver: 0xa3b0bc, bone: 0xd8c8a0, eye: 0xff5a2a };
const BRONZE = { f: 0xb9733a, hi: 0xd8a45c, white: 0xe9e6de, silver: 0xb4bcc6, eye: 0xffa03a };
const IRON = { f: 0x2a2c36, hi: 0x565b68, gold: 0xb0893f, white: 0xe6e2d6, silver: 0xa9b1bb, eye: 0xff2a1a };
const PLUM = 0x4a2a36, SCROLL = 0xd9c79f, WAX = 0xe8dcbc;

const lean = (b, r) => {
  const [right, left, , , , , ...top] = b.torso.children, q = b.grp(b.grp(b.torso, [0, 1.92, 0], r), [0, -1.92, 0]);
  q.add(right, left, ...top);
  return q;
};
const links = (k, g, P, r, c) => {
  const path = new T.CatmullRomCurve3(P), n = Math.max(2, Math.round(path.getLength() / (r * 2.1)));
  for (let i = 0; i <= n; i++) {
    const m = k.F(g, C('neoLink', () => new T.TorusGeometry(1, .30, 5, 11)), c, path.getPointAt(i / n).toArray(), { s: [r, r * 1.42, r], px: k.fine * .8 });
    m.quaternion.setFromUnitVectors(V(0, 1, 0), path.getTangentAt(i / n));
    m.rotateY(i & 1 ? PI / 2 : .2);
  }
};
const COAT = tube([[1.98, .47, .40, 0, 0], [2.12, .50, .44, 0, .02], [2.34, .54, .48, 0, .03], [2.60, .65, .555, 0, .05], [2.80, .69, .575, 0, .045], [2.98, .67, .50, 0, 0], [3.14, .52, .36, 0, -.06]], .84);
const surcoat = (k, g, id, c, { half = 1.1, y0 = 3.08, y1 = 2.02 } = {}) => {
  const S = (u, v) => { const a = mix(-half, half, u), p = COAT(a, mix(y0, y1, v)), f = 1 + .022 * v * Math.sin(a * 12 + v * 2); return V(p.x * f, p.y, p.z * f); };
  k.A(g, skin('neoSur' + id, S, 36, 13, .03), c);
  return S;
};
const panel = (k, g, id, c, { w = .7, x = 0, y = 2.0, len = 1.5, z = .38, flare = .4, sway = 0, folds = 14, amp = .05, out = .12 } = {}) => {
  const S = (u, v) => V(x + (u - .5) * w * (1 + flare * v) + sway * v * v, y - len * v, z + out * v - .10 * (2 * u - 1) ** 2 + amp * (.3 + v) * Math.sin(u * folds));
  k.A(g, skin('neoPan' + id, S, 32, 12, .03, V(0, 1, -3)), c);
  return S;
};
const stripe = (k, g, id, S, path, w, c, n = 24, o = {}) => k.F(g, edging('neoStr' + id, S, path, w, .045, n, V(0, 1.6, -3)), c, [0, 0, 0], { px: k.fine * .8, ...o });
const stud = (k, g, r, c, p) => k.N(g, C('neoStud', () => new T.SphereGeometry(1, 9, 6)), c, p, { s: r });
const bar = (k, g, w, h, c, p, rot) => k.N(g, C('neoBar', () => new T.BoxGeometry(1, 1, .012)), c, p, { r: rot, s: [w, h, 1] });
const scroll = (k, g, id, P, w) => {
  ribbon(k, g, id, P, w, SCROLL);
  for (let i = 1; i < P.length - 1; i++) bar(k, g, w * (i % 3 ? 1.35 : .8), .020, 0x6a5236, [P[i].x, P[i].y, P[i].z + .028], [0, 0, (P[i + 1].x - P[i - 1].x) * 1.2]);
};
const writing = (k, g, S, u, w, v0, v1, n) => lin(v0, v1, n - 1).forEach((v, i) => {
  const p = S(u, v), q = S(u + .02, v).sub(S(u - .02, v));
  bar(k, g, w * (i % 3 == 2 ? .6 : 1), .018, 0x6a5236, [p.x, p.y, p.z + .062], [0, -Math.atan2(q.z, q.x), 0]);
});
const cage = (k, g, id, p, s, c, glow, { r = [0, 0, 0], core = 0xfff0b8 } = {}) => {
  const { A, F, N } = k, q = k.grp(g, p, r, s);
  F(q, tor(.09, .03), c, [0, -.07, 0]);
  A(q, C('neoCap', () => loft([[-.36, .27, .27], [-.30, .29, .29], [-.24, .20, .20], [-.16, .10, .10]].map(e => [...e, 0, 0, 2]), 20)), c);
  N(q, cyl(.20, .20, .66, 18), glow, [0, -.68, 0], { e: 1 });
  N(q, cyl(.10, .10, .60, 12), core, [0, -.68, .115], { e: 1 });
  for (let i = 0; i < 6; i++) for (const e of S2) {
    const a = i / 6 * 2 * PI, t = k.grp(q, [Math.sin(a) * .212, -.68, Math.cos(a) * .212], [0, a, 0]);
    F(t, cyl(.017, .017, .72, 5), c, [0, 0, 0], { r: [0, 0, e * .33], px: k.fine * .5 });
  }
  A(q, cyl(.29, .29, .08, 20), c, [0, -1.02, 0]);
  F(q, cyl(.17, .06, .14, 16), c, [0, -1.13, 0]);
  return q;
};
const candle = (k, g, p, h, { c = WAX, r = .075, flame = 0, t = [0, 0, 0] } = {}) => {
  const q = k.grp(g, p, t);
  k.F(q, cyl(r * .92, r * 1.05, h, 14), c, [0, h / 2, 0], { px: k.px * .8 });
  k.N(q, ball(r * .5, 8), c, [r * .75, h * .72, r * .6], { s: [.8, 1.9, .8] });
  k.N(q, cyl(.012, .012, .07, 6), INK, [0, h + .03, 0]);
  if (!flame) return;
  const drop = m => C('neoFlame' + m, () => new T.LatheGeometry([[0, 0], [.07, .05], [.085, .12], [.055, .22], [0, .36]].map(([x, y]) => new T.Vector2(x * m, y * m)), 12));
  k.F(q, drop(1), 0xff8a1e, [0, h + .02, 0], { e: 1, px: k.px * .7 });
  k.N(q, drop(.6), 0xffe08a, [0, h + .04, .045], { e: 1 });
};
const greatsword = (k, w, id, { len, wide, edge, steel, guard, handle, ring = guard, up = .60, half = .44, point = .36, at = .22 }) => {
  const { A, F } = k, o = m => [[-wide * m, at + .10], [wide * m, at + .10], [wide * m * .95, len - point - (1 - m) * .3], [0, len - (1 - m) * .5], [-wide * m * .95, len - point - (1 - m) * .3]];
  A(w, ext('neoBld' + id, o(1), .05, .03), edge);
  F(w, ext('neoBlc' + id, o(.62), .125, .004), steel, [0, 0, 0], { px: 0 });
  A(w, box(half * 1.9, .13, .17, .03), guard, [0, at, 0]);
  for (const s of S2) A(w, ext('neoQul' + id + s, [[0, .07], [.12, .16], [.12, -.16], [0, -.07]].map(([x, y]) => [s * x, y]), .13, .02), guard, [s * half * .92, at, 0]);
  F(w, cyl(.06, .06, up + .22, 14), handle, [0, .11 - up / 2, 0], { px: k.px });
  for (let i = 0; i < 5; i++) F(w, cyl(.075, .075, .035, 14), ring, [0, -.14 - i * (up - .16) / 4, 0], { px: 0 });
};

const duellist = px => {
  const { f, hi, gold, white, silver, bone, eye } = JET, b = hero(JET, { px, belt: 0x6a4026, wide: 1, swing: [.05, .30], tall: 7.7, top: 4.4, padR: [white, hi, { rim: f }], padL: [white, hi, { rim: f }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, g = lean(b, [.09, .14, -.06]);
  F(g, edging('neoDueBand', (t, v) => B(mix(-1.3, 1.3, t), 2.50 + .16 * Math.cos(mix(-1.3, 1.3, t) * 1.6) + v), t => [t, 0], .035, .04, 40), hi);
  A(g, C('neoDueBelly', () => loft([[1.98, .36, .31, .05], [2.14, .40, .36, .05], [2.34, .43, .38, .05], [2.50, .40, .36, .05]].map(r => [...r, 0, 2.5]), 36)), bone);
  {
    const h = b.head;
    h.position.z = .11;
    h.rotation.set(-.02, .10, 0);
    b.helmet({ f, stripe: 0x3a3f4e, metal: 0x59606c, eye });
    for (const s of S2) for (let i = 0; i < 7; i++) {
      const a = mix(.05, 1.75, i / 6), q = grp(h, [s * (.06 + .30 * Math.sin(a)), .30 + .02 * i + .34 * (1 - Math.cos(a)), .12 - .05 * i], [0, 0, s * (-1.35 + .92 * a)]);
      F(q, ext('neoDueLeaf', [[0, -.05], [.05, .03], [.045, .10], [0, .17], [-.045, .10], [-.05, .03]], .03, .012), gold, [0, 0, 0], { r: [-.2, 0, 0], px: k.fine * .9 });
    }
    F(h, box(.13, .10, .06, .02), gold, [0, .30, .20], { r: [-.6, 0, 0] });
  }
  {
    const t = grp(g, [.60, 2.76, .60], [-.05, .30, -.05]);
    A(t, ext('neoDueShield', [[-.21, .28], [.21, .28], [.21, -.08], [.13, -.26], [0, -.34], [-.13, -.26], [-.21, -.08]], .05, .016), 0xb0221f);
    F(t, ext('neoDueChief', [[-.17, .24], [.17, .24], [.17, .12], [-.17, .12]], .085, .006), white, [0, 0, 0], { px: 0 });
    lamp(k, t, .095, white, 0xb0221f).position.set(0, -.06, .05);
  }
  {
    const m = grp(b.pads[1], padAt(.45, .02, .045).toArray());
    m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - .45);
    F(m, ext('neoDueStar', lin(0, 2 * PI, 16).slice(0, -1).map((a, i) => { const r = i & 1 ? .07 : i % 4 ? .13 : .20; return [Math.sin(a) * r, Math.cos(a) * r]; }), .03, .008), f);
  }
  {
    const D = V(-.13, .99, .02).normalize(), w = grip(k, b.arm[0], 'neoDue0', -1, V(-.80, 2.98, 0), V(-1.26, 3.14, .12), V(-1.24, 3.62, .34), D, { f, hi, R: .20 });
    w.scale.setScalar(1.12);
    sword(k, w, 'neoDue', { len: 3.05, w0: .20, blade: 0x23262f, edge: 0xa9b6c2, guard: gold, grip: 0x7c1a1f });
    const runes = [[[0, 0, .012, .11], [0, .055, .07, .012]], [[-.03, 0, .012, .11], [.03, 0, .012, .11], [0, 0, .06, .012]], [[0, 0, .012, .11], [.02, -.05, .05, .012], [.02, 0, .05, .012]]];
    for (let i = 0; i < 11; i++) for (const [x, y, a, c] of runes[i % 3]) N(w, box(a, c, .01, .002), 0xaebac6, [x, .62 + i * .17 + y, .070]);
    chain(k, b.arm[0], bend(V(-1.20, 3.30, .52), V(-1.62, 2.92, .60), V(-1.28, 2.92, .40), 13), .045, 0x9aa3ad);
  }
  [[V(-1.05, 2.75, -.10), V(-1.75, 2.35, .05), V(-2.05, 3.10, .1)], [V(-1.02, 2.62, -.10), V(-1.65, 2.10, .05), V(-2.10, 2.62, .15)]].forEach((e, i) =>
    ribbon(k, b.arm[0], 'neoDueRib' + i, bend(...e, 16).map((p, j) => p.add(V(0, .05 * Math.sin(j * 1.1), 0))), .085, i ? 0x96241f : 0xb5302a));
  arm(k, b.arm[1], 'neoDue1', 1, V(.80, 2.92, 0), V(1.22, 2.62, .14), V(1.62, 2.36, .46), V(.4, .8, -.2), { ...PD, fs: 1.55, f, hi: 0x3a3f4e, cuff: hi });
  F(b.arm[1], ext('neoDueFan', lin(-.9, .9, 8).map(a => [Math.sin(a) * .17, -.10 - Math.cos(a) * .13]).concat([[.03, .02], [-.03, .02]]), .03, .01), gold, [1.70, 2.02, .62]);
  tabard(k, apron, 'neoDue', { w: .50, y: 1.98, len: 1.50, z: .36, flare: .45, sway: .10 }, bone);
  {
    const m = grp(torso, [.02, 2.0, .40]);
    square(k, m, .16, .13, .05, .06, silver);
    F(m, box(.14, .03, .07, .01), silver);
  }
  for (const s of [-1, 0]) F(torso, box(.24, .26, .20, .04), 0x6b4027, [.44, 1.92, .22 + s * .26], { r: [0, s ? .9 : .5, 0] });
  beacon(k, apron, [-.50, 1.28, .66], .40, gold, 0xffb02e);
  F(apron, tor(.05, .014), gold, [-.50, 1.74, .66]);
  F(apron, box(.05, .40, .04, .01), 0x6b4027, [-.49, 1.90, .54], { r: [-.5, 0, 0] });
  for (const s of S2) A(grp(torso, [s * .50, 1.80, .10], [-.06, s, s * .20]), ext('neoDueHip', [[-.20, .20], [.20, .20], [.24, -.22], [.10, -.32], [-.10, -.32], [-.24, -.22]], .05, .02), f);
  for (const m of b.knee) lamp(k, m, .085, gold, eye).position.set(0, 0, .19);
  flow(k, cape, 'neoDue', { x0: -.44, x1: .30, y: 1.95, z: -.34, len: 1.55, dx: -.45, wide: 1.5, out: .4, folds: 2.4, amp: .09, curl: .3 }, 0xb7a67e, bone);
  return b.root;
};

const marshal = px => {
  const { f, hi, white, silver, eye } = BRONZE, black = 0x262932, red = 0xb02a28;
  const b = hero(BRONZE, { px, belt: PLUM, collar: 0, swing: [.04, .10], tall: 6.5, top: 5.6, padR: [white, hi, { rim: hi }], padL: [f, hi, { rim: hi }], pad: [1.26, 1.04, 1.12] });
  const { k, torso, apron, cape, A, F, N, grp } = b, g = lean(b, [.02, .06, 0]);
  const S = surcoat(k, g, 'Mar', black);
  gorget(k, g, 'neoMar', f, hi, { studs: silver, s: 1.14, p: [0, 3.15, -.02], lean: .30 });
  {
    const h = b.head;
    h.scale.setScalar(1.12);
    h.position.set(0, 3.66, .10);
    b.face({ skin: 0xdba98a, shade: 0x8f5846, brow: 0x5a4034, lean: 1, iris: 0x6a7f94 });
    A(h, C('neoMarBand', () => loft([[.122, .194, .232, -.012], [.130, .200, .238, -.012], [.186, .195, .230, -.016], [.194, .187, .222, -.016]].map(r => [...r, 0, 2.1]), 40)), white, [0, 0, 0], { px: k.fine });
    mark(k, h, 'neo', .16, red, [0, .168, .220], .025);
    N(h, box(.085, .030, .02, .006), 0x35100f, [0, -.145, .232]);
    for (const y of [-.138, -.153]) for (let i = -2; i <= 2; i++) N(h, box(.014, .011, .012, .002), 0xf0eadd, [i * .0165, y, .240]);
    N(h, ball(.018, 10), silver, [0, .245, .165]);
    for (const s of S2) { F(h, box(.06, .20, .13, .02), hi, [s * .205, -.02, -.03]); F(h, box(.05, .09, .12, .02), f, [s * .182, -.15, .05], { r: [.2, s * .4, 0] }); }
  }
  mark(k, g, 'neo', .56, red, [.02, 2.68, .635], .04).rotation.set(.04, 0, .06);
  badge(k, g, 0, [-.34, 2.90, .56], .24, { shape: 'shield', c: white, on: red, r: [-.05, -.35, .1] });
  N(grp(g, [-.34, 2.90, .58], [-.05, -.35, .1]), box(.05, .20, .02, .004), white, [0, 0, 0], { r: [0, 0, -.7] });
  links(k, g, [[-.66, 3.06, .34], [-.44, 2.96, .56], [0, 2.94, .66], [.40, 3.02, .56]].map(p => V(...p)), .042, silver);
  links(k, g, [[-.70, 3.0, .32], [-.46, 2.84, .58], [0, 2.86, .68], [.42, 2.94, .60]].map(p => V(...p)), .042, silver);
  {
    const h = grp(g, [0, 4.92, -.52], [-.04, 0, 0]), ring = (id, r, w) => { const ts = lin(-.42, PI + .42, 36); A(h, strap('neoMarHalo' + id, ts.map(a => V(Math.cos(a) * r, Math.sin(a) * r, 0)), ts.map(() => V(0, 0, 1)), ts.map(a => V(Math.cos(a), Math.sin(a), 0)), w, .06), hi); };
    ring('a', .50, .07);
    ring('b', .33, .06);
    for (let i = 0; i < 9; i++) { const a = mix(-.30, PI + .30, i / 8); N(h, ball(.045, 10), silver, [Math.cos(a) * .445, Math.sin(a) * .445, 0]); }
    [.24, .30, .44, .68, .44, .30, .24].forEach((l, i) => { const a = mix(-.18, PI + .18, i / 6), q = grp(h, [Math.cos(a) * .56, Math.sin(a) * .56, 0], [0, 0, a - PI / 2]); A(q, cyl(.004, .055, l, 10), 0xeed9b0, [0, l / 2, 0], { px: k.px * .7 }); F(q, cyl(.05, .065, .10, 10), f, [0, .03, 0]); });
    lamp(k, h, .24, 0xe6dfcc, eye).position.set(0, -.04, .02);
    A(g, box(.30, .16, .28, .03), 0x3a3f4a, [0, 3.86, -.56]);
    A(g, cyl(.08, .13, .50, 8), 0x59606c, [0, 4.14, -.55]);
    A(g, box(.20, .20, .20, .03), 0x59606c, [0, 4.38, -.54]);
    F(g, box(.86, .08, .09, .02), 0x59606c, [0, 4.38, -.54]);
    for (const s of S2) { candle(k, g, [s * .50, 4.18, -.52], .42, { c: 0xb8262c, r: .095 }); for (const y of [4.26, 4.44]) F(g, tor(.115, .022), silver, [s * .50, y, -.52], { r: [PI / 2, 0, 0] }); }
  }
  [[V(-.45, 4.32, -.55), V(-1.05, 4.75, -.50), V(-1.25, 4.25, -.50), V(-1.55, 4.62, -.45)], [V(-.30, 4.14, -.55), V(-.85, 4.25, -.50), V(-1.15, 3.82, -.45), V(-1.62, 4.10, -.40)], [V(-1.0, 2.70, -.45), V(-1.75, 2.45, -.35), V(-2.0, 2.78, -.30), V(-2.45, 2.55, -.25)]].forEach((P, i) =>
    ribbon(k, g, 'neoMarRib' + i, new T.CatmullRomCurve3(P).getPoints(20), .085, i ? 0xa3282a : 0xc43a30));
  A(torso, box(.44, .38, .08, .03), 0xd9c7a0, [.02, 2.02, .42], { px: k.px * .9 });
  N(torso, box(.29, .24, .10, .02), PLUM, [.02, 2.02, .43]);
  for (const y of [-.045, .045]) N(torso, box(.24, .03, .12, .008), 0xd9c7a0, [.02, 2.02 + y, .435]);
  for (let i = -4; i <= 4; i++) if (Math.abs(i) > 1) N(torso, ball(.024, 8), silver, [Math.sin(i * .26) * .48, 2.02, Math.cos(i * .26) * .40]);
  for (const s of S2) {
    const t = grp(torso, [s * .56, 1.84, .10], [-.06, s * 1.05, s * .30]), o = m => [[-.22, .22], [.22, .22], [.27, -.26], [.12, -.36], [-.12, -.36], [-.27, -.26]].map(([x, y]) => [x * m, y * m]);
    A(t, ext('neoMarHip', o(1), .05, .02), hi);
    F(t, ext('neoMarHiq', o(.82), .07, .01), f, [0, 0, 0], { px: 0 });
  }
  panel(k, grp(apron, [.30, 0, -.03]), 'MarR', 0xc0322c, { w: .46, len: 1.55, flare: .5, sway: .06 });
  panel(k, apron, 'MarB', black, { w: .60, x: -.14, len: 1.50, flare: .35, sway: -.16, z: .40 });
  links(k, apron, [[-.40, 1.90, .44], [-.24, 1.56, .58], [-.02, 1.42, .62], [.24, 1.58, .58], [.44, 1.86, .42]].map(p => V(...p)), .042, silver);
  {
    const q = grp(apron, [-.02, 1.14, .66], [-.06, 0, .12]);
    A(q, cyl(.055, .02, .52, 12), silver);
    for (const y of [.16, 0, -.15]) F(q, box(.19, .085, .15, .02), 0xc43a30, [0, y, 0], { r: [0, 0, .25] });
    N(q, ball(.05, 10), hi, [0, .08, .08]);
    const c = grp(apron, [-.38, 1.72, .50], [-.1, -.3, .05]);
    A(c, box(.20, .28, .10, .02), silver);
    F(c, box(.27, .08, .12, .02), silver, [0, .07, 0]);
    N(c, ball(.05, 10), 0x6f7a86, [0, -.02, .06]);
  }
  wrap(k, cape, 'neoMar', { a0: 1.20, a1: 2 * PI - 1.42, y0: 3.05, y1: .22, r0: [1.0, .66], r1: [1.62, 1.05], dx: .16, dz: -.10, folds: 7, amp: .09 }, black, red, 0xd9b45a);
  {
    const D = V(-.02, -1, -.03).normalize(), o = b.arm[0], w = grip(k, o, 'neoMar0', -1, V(-.80, 2.96, 0), V(-1.27, 2.98, .06), V(-1.42, 3.14, .54), D, { f: 0x737a88, hi: 0x4a4f5c, cuff: hi, R: .20 });
    greatsword(k, w, 'neoMar', { len: 3.12, wide: .19, edge: 0xdfe8ee, steel: 0x8b9aa8, guard: hi, handle: PLUM, up: .74, half: .42, at: .26 });
    A(w, box(.34, .34, .15, .02), f, [0, .50, 0]);
    F(w, box(.10, .24, .19, .01), silver, [-.05, .52, 0]);
    N(w, cyl(.022, .022, .62, 8), f, [0, .96, .075]);
    const m = grp(w, [0, .26, .11], [0, 0, PI]);
    lamp(k, m, .15, 0xe0a24a, eye);
    for (const s of S2) F(w, ext('neoMarPom' + s, [[0, .02], [.16, -.03], [.14, -.14], [.05, -.10], [0, -.10]].map(([x, y]) => [s * x, y]), .10, .015), 0xd9d2c0, [0, -.74, 0], { px: k.px * .8 });
    F(w, cyl(.09, .07, .10, 14), hi, [0, -.70, 0]);
    links(k, o, [[-1.76, 2.98, .84], [-1.92, 2.70, .86], [-1.72, 2.46, .94], [-1.44, 2.52, .98], [-1.24, 2.74, .88]].map(p => V(...p)), .055, silver);
  }
  {
    const o = b.arm[1], wr = V(1.26, 2.04, .46);
    arm(k, o, 'neoMar1', 1, V(.80, 2.94, 0), V(1.20, 2.46, .12), wr, V(1, .1, .1), { ...PD, f, hi, cuff: hi });
    links(k, o, [[1.05, 2.12, .44], [1.16, 2.02, .72], [1.42, 2.02, .62], [1.50, 2.14, .40]].map(p => V(...p)), .05, silver);
    links(k, o, [[1.30, 1.98, .66], [1.31, 1.62, .70]].map(p => V(...p)), .055, silver);
    cage(k, o, 'Mar', [1.31, 1.62, .70], .78, 0xb9b8a0, 0xe0662a, { core: 0xffc26a });
  }
  {
    const X = (u, v) => { const a = mix(-.62, PI + .25, u), n = 1 + .035 * Math.sin(v * 11 + a * 2.2) * Math.sin(v * PI); return V(.80 + Math.sin(a) * mix(.73, .86, v) * n, mix(3.30, 2.12, v) + .34 * v * Math.max(0, Math.cos(a)) - .10 * Math.cos(a), -.01 + Math.cos(a) * mix(.66, .74, v) * n); };
    const c = p => V(.80, p.y, 0);
    A(g, skin('neoMarSho', X, 36, 16, .04, c), black);
    F(g, edging('neoMarShe', X, t => [mix(.02, .98, t), .97], .045, .06, 36, c), 0xd2402f);
    F(g, edging('neoMarShf', X, t => [mix(.02, .98, t), .02], .035, .06, 36, c), 0xd2402f);
    F(g, edging('neoMarShg', X, t => [.03, mix(.03, .97, t)], .045, .06, 16, c), 0xd2402f);
  }
  {
    const q = grp(g, [.58, 3.04, .74], [-.08, .24, .06]);
    badge(k, q, 0, [0, 0, 0], .60, { shape: 'star', c: 0xd2402f });
    badge(k, q, 'neo', [0, 0, .05], .50, { shape: 'star', c: white, in: 0x2a2d36 });
    scroll(k, g, 'neoMarP0', bend(V(.56, 2.84, .72), V(.58, 2.56, .76), V(.74, 2.30, .70), 8), .11);
    scroll(k, torso, 'neoMarP1', bend(V(.92, 2.22, .30), V(.88, 1.7, .52), V(1.02, 1.12, .42), 12), .10);
  }
  {
    for (const i of [0, 1]) for (const v of [.42, .66]) shinBand(k, b, i, 'neoMar' + v, hi, v, .30);
    const m = b.knee[1], o = lin(0, 2 * PI, 48).slice(0, -1).map((a, i) => { const r = [.34, .27, .27, .34][i % 4]; return [Math.sin(a) * r, Math.cos(a) * r]; });
    A(m, ext('neoMarGear', o, .05, .015), 0xd3d8dc, [0, 0, .17]);
    F(m, tor(.17, .02), silver, [0, 0, .215]);
    lamp(k, m, .115, hi, eye).position.set(0, 0, .21);
  }
  return b.root;
};

const priest = px => {
  const { f, hi, silver, bone } = JET, red = 0xa8282c, brass = 0xc9a878, iron = 0x59606c, chainC = 0x8f98a4;
  const b = hero(JET, { px, belt: f, collar: 0, swing: [.05, .05], reach: .62, tall: 6.9, top: 5.2, padL: [f, hi, { rim: brass }] });
  const { k, torso, apron, cape, A, F, N, grp } = b, g = lean(b, [.05, .05, -.02]);
  surcoat(k, g, 'Pri', red, { half: 1.0, y0: 3.06 });
  gorget(k, g, 'neoPri', f, hi, { studs: silver, s: 1.10, p: [0, 3.14, -.02], lean: .30 });
  {
    const h = b.head;
    h.scale.setScalar(1.14);
    h.position.set(0, 3.64, .12);
    b.helmet({ f, stripe: silver, metal: iron, eye: 0xff5a1a });
    A(h, ext('neoPriMouth', [...lin(PI + .30, -.30, 14).map(a => [Math.cos(a) * .118, .02 + Math.sin(a) * .118]), [.10, -.13], [-.10, -.13]], .15, .014), f, [0, -.215, .335], { px: k.fine });
    N(h, ext('neoPriMouti', [...lin(PI + .25, -.25, 12).map(a => [Math.cos(a) * .090, .02 + Math.sin(a) * .086]), [.078, -.105], [-.078, -.105]], .17, .004), INK, [0, -.215, .335]);
    for (const y of [-.182, -.262]) for (let i = -2; i <= 2; i++) N(h, box(.027, .070 - .009 * Math.abs(i), .03, .007), 0xd5dbe2, [i * .032, y, .420 - .004 * i * i]);
    for (const s of S2) for (const [x, y, z] of [[.13, .235, .165], [.165, .17, .185]]) stud(k, h, .018, silver, [s * x, y, z]);
  }
  {
    const q = grp(g, [0, 2.88, .60], [-.12, 0, 0]);
    A(q, ext('neoPriVent', [...lin(0, PI, 14).map(a => [Math.cos(a) * .27, Math.sin(a) * .19]), [-.23, -.07], [.23, -.07]], .06, .015), iron);
    N(q, ext('neoPriVenu', [...lin(0, PI, 14).map(a => [Math.cos(a) * .20, .01 + Math.sin(a) * .125]), [-.18, -.04], [.18, -.04]], .10, .004), INK);
    for (let i = -3; i <= 3; i++) F(q, box(.026, .17 - .012 * i * i, .05, .008), silver, [i * .056, .035 - .005 * i * i, .055], { px: k.fine * .5 });
  }
  for (const s of S2) {
    scroll(k, g, 'neoPriS' + s, bend(V(s * .42, 2.90, .56), V(s * .44, 2.50, .69), V(s * .34, 2.10, .54), 11), .115);
    badge(k, g, 'neo', [s * .43, 2.93, .56], .40, { c: 0xb99b6c, on: 0x4a3a2c, in: 0xe6d6b0, r: [-.10, s * .42, 0] });
  }
  {
    const q = grp(torso, [0, 2.05, .49], [.02, 0, 0], 1.18);
    A(q, ext('neoPriBelt', [[-.48, .03], [-.30, .16], [0, .23], [.30, .16], [.48, .03], [.40, -.08], [.20, -.22], [0, -.29], [-.20, -.22], [-.40, -.08]], .06, .02), f);
    mark(k, q, 'neo', .46, 0xe4eaf0, [0, -.02, .05]);
    lamp(k, q, .075, 0xd0905a, JET.eye).position.set(0, -.01, .09);
    for (const s of S2) for (const [x, y] of [[.36, .02], [.24, .10], [.24, -.13]]) stud(k, q, .028, silver, [s * x, y, .055]);
  }
  panel(k, apron, 'Pri', red, { w: .80, x: -.20, len: 1.62, flare: .45, sway: -.34, z: .36, folds: 17, amp: .07 });
  wrap(k, cape, 'neoPri', { a0: 1.05, a1: 2 * PI - .85, y0: 2.06, y1: .30, r0: [.52, .42], r1: [1.02, .92], z0: -.02, dx: -.26, dz: -.10, folds: 8, amp: .10, lift: .16 }, red, 0x7c1d22);
  for (const [s, P, Q] of [[-1, [[-.40, 1.94, .50], [-.52, 1.70, .60], [-.62, 1.42, .66]], [[-.80, 1.06, .70], [-1.0, .92, .72], [-1.16, .90, .70]]], [1, [[.42, 1.98, .46], [.62, 1.76, .52], [.86, 1.54, .54]], [[1.06, 1.20, .54], [1.18, 1.0, .56], [1.42, .84, .54]]]]) {
    scroll(k, apron, 'neoPriA' + s, bend(...P.map(p => V(...p)), 7), .095);
    scroll(k, apron, 'neoPriB' + s, bend(...Q.map(p => V(...p)), 6), .095);
    links(k, apron, [P[2], [(P[2][0] + Q[0][0]) / 2 - s * .06, 1.28, P[2][2] + .04], Q[0]].map(p => V(...p)), .05, silver);
    const m = grp(apron, [(P[2][0] + Q[0][0]) / 2, (P[2][1] + Q[0][1]) / 2, P[2][2] + .08], [0, 0, s * .5]);
    if (s > 0) { A(m, ball(.15, 20), 0xa4a9b2, [0, .02, 0], { s: [.95, 1, .7] }); lamp(k, m, .10, silver, 0x3a3f4a).position.set(0, 0, .09); }
    else { A(m, ext('neoPriTag', [[-.14, .10], [0, .15], [.14, .10], [.12, -.08], [0, -.17], [-.12, -.08]], .06, .015), 0xd0d5da); F(m, box(.26, .045, .09, .01), 0xc9a24a, [0, .01, 0]); }
  }
  book(k, torso, 'neoPri', [-.70, 1.78, .14], { r: [.02, -.95, -.04], s: 1.05, c: 0x1f5a50, trim: 0x7fae9c });
  {
    const D = V(-.04, 1, .02).normalize(), w = grip(k, b.arm[0], 'neoPri0', -1, V(-.80, 2.98, 0), V(-1.28, 3.08, .08), V(-1.30, 3.54, .36), D, { f, hi, cuff: chainC, R: .20 });
    F(w, cyl(.068, .068, 1.06, 16), 0xa5303a, [0, .48, 0], { px });
    for (let i = 0; i < 7; i++) F(w, cyl(.082, .082, .035, 16), 0x7c1f28, [0, .24 + i * .115, 0], { px: 0 });
    A(w, cyl(.12, .10, .34, 16), 0xc98d3a, [0, -.36, 0]);
    for (const y of [-.20, -.36, -.52]) F(w, cyl(.135, .135, .05, 16), 0xe0b060, [0, y, 0]);
    for (const [y, r] of [[1.04, .13], [1.14, .10], [1.24, .14]]) A(w, cyl(r, r, .08, 18), silver, [0, y, 0], { px: k.px * .8 });
    links(k, w, [[0, -.56, 0], [.03, -.80, .02], [0, -1.02, .04]].map(p => V(...p)), .06, chainC);
    const q = grp(w, [0, 1.78, 0]), gold = 0xd29a3c;
    A(q, ext('neoPriMace', [[-.50, .40], [-.42, .47], [-.24, .47], [-.17, .36], [.17, .36], [.24, .47], [.42, .47], [.50, .40], [.50, -.40], [.12, -.30], [-.12, -.30], [-.50, -.40]], .18, .02), 0x7c5220);
    for (const s of S2) {
      F(q, box(.075, .92, .27, .02), 0xe0b060, [s * .465, 0, 0]);
      for (const [i, [x, y, l]] of [[.375, .16, .74], [.265, .12, .58], [.16, .08, .40]].entries()) F(q, ext(`neoPriFth${i}${s}`, [[-.05, .12], [.055, .12], [.065, -l * .7], [.02, -l], [-.055, -l * .75]].map(([a, c]) => [s * a, c]), .25 + .02 * i, .012), i & 1 ? 0xe6b65c : gold, [s * x, y, 0], { r: [0, 0, s * .06] });
      for (const y of [.28, 0, -.28]) F(q, cyl(.003, .035, .13, 8), 0xe0b060, [s * .56, y, 0], { r: [0, 0, -s * PI / 2] });
    }
    F(q, box(.86, .09, .28, .02), 0xe0b060, [0, .32, 0]);
    for (const z of S2) mark(k, grp(q, [0, .12, z * .16], [0, z < 0 ? PI : 0, 0]), 'neo', .76, 0xd3d8dc, [0, 0, 0], .06);
    F(q, box(.12, .34, .16, .03), silver, [0, .56, 0], { px: k.px * .8 });
    lamp(k, q, .09, 0xe6dfcc, JET.eye).position.set(0, .14, .21);
  }
  {
    const o = b.arm[1], d = V(.74, -.06, .67).normalize(), wr = V(1.40, 2.32, .40);
    arm(k, o, 'neoPri1', 1, V(.80, 2.92, 0), V(1.12, 2.48, .06), wr, V(.3, .9, -.2), { ...PD, f, hi, cuff: chainC });
    const u = frame(o, wr.clone().addScaledVector(d, .46).add(V(0, .12, 0)), d, V(0, 1, 0)), body = 0xb0302c;
    A(u, box(.24, .74, .30, .05), body);
    for (const y of [-.24, .30]) F(u, box(.28, .09, .34, .03), 0x7c1f22, [0, y, 0]);
    for (let i = 0; i < 4; i++) N(u, box(.27, .05, .17, .015), 0x3fc4f0, [0, -.10 + i * .085, .07], { e: 1 });
    F(u, box(.10, .30, .08, .02), silver, [0, .02, .17]);
    A(u, cyl(.115, .13, .22, 18), 0x9aa0a8, [0, .48, 0]);
    N(u, cyl(.07, .07, .02, 14), INK, [0, .595, 0]);
    F(u, box(.10, .16, .14, .02), iron, [0, -.40, .05]);
    links(k, o, [[1.26, 2.28, .42], [1.20, 1.92, .56], [1.38, 1.72, .66], [1.54, 1.96, .62], [1.52, 2.24, .52]].map(p => V(...p)), .055, silver);
  }
  onPad(k, b.pads[1], 'neo', 0xe4eaf0, .62, .55);
  for (const [s, L] of [[-1, [[.62, 3.62, -.60, .34], [.80, 3.56, -.52, .20]]], [1, [[.62, 3.62, -.58, .28], [.78, 3.56, -.50, .15]]]]) L.forEach(([x, y, z, l], i) => candle(k, g, [s * x, y, z], l, { flame: s < 0 || !i, r: .085 }));
  {
    const q = grp(g, [.02, 3.62, -.62], [-.04, 0, -.07], 1.08), steel = 0xb4bcc6;
    A(q, cyl(.11, .15, .56, 12), iron, [0, .24, 0]);
    A(q, box(.22, .34, .24, .05), silver, [0, 1.02, 0]);
    for (let i = 0; i < 4; i++) F(q, box(.27, .065, .29, .03), 0xc9d0d8, [0, .90 + i * .08, 0], { r: [0, 0, .22], px: k.fine * .8 });
    for (const y of [.56, .68, .80]) links(k, q, lin(0, 2 * PI, 8).map(a => V(Math.sin(a) * .19, y + .05 * Math.sin(a + y * 9), Math.cos(a) * .19)), .055, chainC);
    A(q, box(.70, .13, .17, .03), brass, [0, 1.32, 0]);
    A(q, box(.24, .24, .21, .03), brass, [0, 1.32, 0]);
    for (const s of S2) A(q, ext('neoPriQul' + s, [[0, .06], [.10, .16], [.15, .15], [.12, 0], [.15, -.15], [.10, -.16], [0, -.06]].map(([x, y]) => [s * x, y]), .14, .02), brass, [s * .32, 1.32, 0]);
    A(q, ext('neoPriBlade', [[-.17, 1.40], [.17, 1.40], [.18, 2.46], [.10, 2.34], [.05, 2.42], [-.04, 2.22], [-.10, 2.27], [-.17, 2.12]], .06, .03), 0xd5dce2);
    F(q, ext('neoPriBlae', [[-.09, 1.40], [.09, 1.40], [.10, 2.26], [.04, 2.24], [-.09, 2.08]], .125, .004), steel, [0, 0, 0], { px: 0 });
    F(q, cyl(.022, .022, .40, 8), 0xb9824a, [0, 1.62, .075]);
    candle(k, q, [.26, 1.38, .02], .32, { r: .06 });
  }
  {
    const h = grp(b.knee[1], [0, .02, .02], [.10, 0, 0], 1.12);
    skull(k, h, { c: 0x4a5262, shell: f, eye: 0x0d0f18 });
    const S = b.leg[1].skin, shin = b.leg[1].shin.children[0];
    for (const [u, v] of [[.43, .50], [.57, .50], [.5, .60], [.42, .68], [.58, .68]]) { const p = S(u, v); stud(k, shin, .045, silver, [p.x * 1.12, p.y, p.z * 1.12]); }
  }
  return b.root;
};

const champion = px => {
  const { f, hi, gold, white, silver, eye } = IRON, red = 0xa12a2a, bone = 0xe4d9ba, leather = 0x5e3d28, bronze = 0x6b5d3a, blue = 0x4aa8ff;
  const b = hero(IRON, { px, belt: leather, collar: 0, swing: [.04, .06], tall: 5.5, top: 5.0, wide: .95, padR: [white, gold, { rim: gold }], padL: [white, gold, { rim: gold }], pad: [1.36, 1.10, 1.20] });
  const { k, torso, apron, A, F, N, grp } = b, g = lean(b, [.07, 0, .02]);
  const S = surcoat(k, g, 'Cha', red, { half: 1.15 });
  for (const u of [.10, .90]) { stripe(k, g, 'ChaS' + u, S, t => [u, mix(.02, .97, t)], .095, SCROLL, 20); writing(k, g, S, u, .12, .16, .90, 9); }
  gorget(k, g, 'neoCha', f, gold, { studs: silver, s: 1.10, p: [0, 3.14, -.02], lean: .28 });
  {
    const h = b.head, H = tube([[-.38, .215, .245, 0, -.02], [-.10, .240, .275, 0, -.02], [.06, .250, .285, 0, -.02], [.13, .258, .292, 0, -.022], [.24, .236, .266, 0, -.03], [.34, .165, .19, 0, -.04], [.40, .05, .06, 0, -.045]], .92);
    h.scale.setScalar(1.16);
    h.position.set(0, 3.64, .11);
    h.rotation.x = .04;
    const part = (id, y0, y1, n) => C('neoHelm' + id, () => loft(lin(y0, y1, n).map(y => { const p = H(PI / 2, y), q = H(0, y), m = H(PI, y); return [y, p.x, (q.z - m.z) / 2, (q.z + m.z) / 2, 0, 2.17]; }), 40));
    A(h, part('a', -.38, .06, 5), 0x3a3d48);
    A(h, part('b', .06, .398, 9), 0x7a7b80);
    const band = (id, path, w, c, n = 28, o = {}) => F(h, edging('neoHelm' + id, H, path, w, .030, n, V(0, 0, 0)), c, [0, 0, 0], { px: k.fine * .7, ...o });
    band('s', t => [mix(-1.15, 1.15, t), .060], .042, 0xff2a1a, 28, { e: 1, px: 0 });
    band('t', t => [mix(-.95, .95, t), .064], .012, 0xff9a80, 28, { e: 1, px: 0 }).scale.setScalar(1.012);
    band('u', t => [mix(-1.75, 1.75, t), .125 - .02 * Math.exp(-(((t - .5) * 9) ** 2))], .022, gold);
    band('v', t => [mix(-1.75, 1.75, t), .002], .022, gold);
    band('w', t => [.0001, mix(.13, .345, t)], t => .028 + .030 * Math.abs(2 * t - 1) ** 1.5, gold, 14);
    for (const y of [.155, .21, .265, .315]) stud(k, h, .012, 0x5a4420, [0, y, H(0, y).z + .035]);
    for (const s of S2) for (let i = 0; i < 6; i++) { const a = s * (.14 + i * .14), p = H(a, -.17); N(h, box(.020, .19, .03, .006), INK, [p.x, p.y, p.z], { r: [0, a, 0] }); }
    for (let i = -5; i <= 5; i++) { const p = H(i * .22, -.325); stud(k, h, .015, silver, [p.x, p.y, p.z + .004]); }
  }
  mark(k, g, 'neo', .80, white, [.02, 2.50, .625], .04);
  links(k, g, [[-.62, 3.08, .36], [-.36, 2.93, .58], [.02, 2.86, .68], [.36, 2.93, .58], [.62, 3.08, .36]].map(p => V(...p)), .046, 0x4a4e5a);
  for (const [x, y, z, ry] of [[-.42, 2.82, .57, -.5], [-.20, 2.76, .66, -.2]]) {
    const q = grp(g, [x, y, z], [-.05, ry, .08], .27);
    badge(k, q, 0, [0, 0, 0], 1, { shape: 'shield', c: gold, on: white });
    bar(k, q, .20, .78, 0xb0302c, [0, .02, .10], [0, 0, -.75]);
  }
  badge(k, g, 'neo', [.16, 2.76, .68], .34, { shape: 'star', c: 0x3a3d47, in: gold, r: [-.05, .1, 0] });
  for (let i = -4; i <= 4; i++) if (Math.abs(i) > 1) stud(k, torso, .040, bone, [Math.sin(i * .27) * .485, 2.02, Math.cos(i * .27) * .40]);
  {
    const L = tube([[1.60, .56, .47], [2.10, .52, .43]], .84), X = (t, v) => L(mix(-1.25, 1.05, t), mix(2.0, 1.74, t) - .10 * Math.sin(t * PI) + v);
    F(torso, edging('neoChaBelt', X, t => [t, 0], .065, .05, 30, V(0, 1.9, 0)), leather, [0, 0, 0], { px: k.px * .8 });
    for (const t of [.12, .22, .66, .76, .86]) { const p = X(t, 0); stud(k, torso, .036, bone, [p.x * 1.10, p.y, p.z * 1.10]); }
    const p = X(.97, 0);
    A(torso, ext('neoChaTag', [[-.10, .16], [.10, .16], [.11, -.10], [0, -.20], [-.11, -.10]], .06, .015), silver, [p.x * 1.08, p.y - .10, p.z * 1.12], { r: [0, .9, .5], px: k.px * .7 });
    const m = grp(torso, [.02, 2.0, .46]);
    A(m, ext('neoChaBuckle', [[-.24, .06], [-.15, .17], [0, .13], [.15, .17], [.24, .06], [.20, -.10], [.10, -.12], [0, -.20], [-.10, -.12], [-.20, -.10]], .06, .015), gold);
    N(m, box(.17, .10, .10, .02), 0x3a2a1c, [0, .01, 0]);
    lamp(k, m, .055, 0xe0bf70, JET.eye).position.set(0, .01, .06);
  }
  {
    const Q = panel(k, apron, 'Cha', red, { w: .86, len: 1.66, flare: .34, z: .37, folds: 12, amp: .035 });
    for (const u of [.19, .81]) { stripe(k, apron, 'ChaP' + u, Q, t => [u, mix(.02, .985, t)], .085, SCROLL); writing(k, apron, Q, u, .11, .10, .94, 15); }
    for (const u of [.055, .945]) for (let i = 0; i < 6; i++) { const p = Q(u, .20 + i * .145); N(apron, ext('neoChaBit', [[0, .06], [.02, .02], [.055, 0], [.02, -.02], [0, -.06], [-.02, -.02], [-.055, 0], [-.02, .02]], .02, .003), white, [p.x, p.y, p.z + .035]); }
  }
  links(k, apron, [[-.17, 1.98, .54], [-.17, 1.86, .60]].map(p => V(...p)), .045, gold);
  cage(k, apron, 'Cha', [-.17, 1.84, .60], .66, gold, 0xffb91a, { r: [-.06, 0, -.05], core: 0xfff2a0 });
  for (const s of S2) {
    const t = grp(torso, [s * .57, 1.80, .06], [-.06, s * 1.1, s * .26]), o = m => [[-.24, .24], [.24, .24], [.28, -.30], [.12, -.42], [-.12, -.42], [-.28, -.30]].map(([x, y]) => [x * m, y * m]);
    A(t, ext('neoChaHip', o(1), .05, .02), f);
    F(t, ext('neoChaHiq', o(.80), .07, .008), hi, [0, 0, 0], { px: 0 });
    kneeRim(k, b, s < 0 ? 0 : 1, 'neoCha', gold);
  }
  {
    const o = b.arm[0], w = grip(k, o, 'neoCha0', -1, V(-.82, 2.94, 0), V(-1.36, 2.80, .12), V(-1.66, 2.66, .52), V(-.03, -1, .02).normalize(), { f, hi, cuff: gold, R: .225, fs: 1.6 });
    greatsword(k, w, 'neoCha', { len: 2.58, wide: .215, edge: 0xeaf4fc, steel: 0x9dbdd8, guard: 0x3a3d47, handle: 0x2b2118, ring: gold, up: .24, half: .40, at: .30, point: .30 });
    A(w, ball(.10, 16), gold, [0, -.30, 0]);
    A(w, ext('neoChaRic', [[-.15, .30], [.15, .30], [.19, .52], [0, .66], [-.19, .52]], .16, .02), gold, [0, .02, 0], { px: k.px * .7 });
    for (const s of S2) F(w, box(.05, .36, .18, .015), gold, [s * .47, .30, 0]);
    lamp(k, grp(w, [0, .30, .11], [0, 0, PI]), .10, white, eye);
    const line = { px: 0 }, dark = 0x23262f;
    for (const z of S2) {
      const q = grp(w, [0, 0, z * .068], [0, z < 0 ? PI : 0, PI]);
      for (const y of [-.92, -1.92]) mark(k, q, 'neo', .17, dark, [0, y, 0], .01);
      for (let i = 0; i < 6; i++) { bar(k, q, .022, .10, dark, [i & 1 ? .03 : -.03, -1.10 - i * .13, .004]); bar(k, q, .09, .020, dark, [0, -1.10 - i * .13 + (i % 3 - 1) * .035, .004], [0, 0, i % 3 ? .4 : -.4]); }
      for (const [i, P] of [[[-.17, -.74], [-.10, -.90], [-.17, -1.06], [-.09, -1.22], [-.15, -1.40]], [[.16, -1.30], [.10, -1.46], [.17, -1.62], [.09, -1.80], [.14, -2.0], [.05, -2.2]]].entries())
        N(q, strap(`neoChaArc${i}`, P.map(p => V(...p, .008)), P.map(() => V(1, .3, 0).normalize()), P.map(() => V(0, 0, 1)), .014, .012), blue, [0, 0, 0], { ...line, e: 1 });
    }
  }
  {
    const o = b.arm[1], wr = V(1.22, 2.10, .54), d = V(.12, -.66, .74).normalize();
    arm(k, o, 'neoCha1', 1, V(.82, 2.94, 0), V(1.18, 2.52, .12), wr, V(.9, .3, .2), { ...PD, R: .225, fs: 1.6, f, hi, cuff: gold });
    pistol(k, o, wr.clone().addScaledVector(d, .52).add(V(.0, -.02, .04)), d, 1.35);
    links(k, o, lin(-.3, 2 * PI - .6, 9).map(a => V(1.20 + .27 * Math.sin(a), 2.26 + .05 * Math.cos(a), .40 + .27 * Math.cos(a))), .05, 0x59606c);
    const q = grp(o, [1.80, 2.02, .10], [-.04, .80, -.05]);
    const O = m => [[-.62, 1.24], [-.32, 1.12], [0, 1.30], [.32, 1.12], [.62, 1.24], [.71, 1.06], [.69, .10], [.52, -.62], [0, -1.38], [-.52, -.62], [-.69, .10], [-.71, 1.06]].map(([x, y]) => [x * m, y * (1 - (1 - m) * .62)]);
    A(q, ext('neoChaSh0', O(1), .11, .03), bronze);
    F(q, ext('neoChaSh1', O(.93), .14, .012), gold, [0, 0, .01], { px: k.fine * .6 });
    F(q, ext('neoChaSh2', O(.88), .16, .012), 0x4c4a3c, [0, 0, .01], { px: 0 });
    F(q, ext('neoChaSh3', O(.75), .19, .010), 0xb0302c, [0, 0, .01], { px: k.fine * .7 });
    F(q, ext('neoChaSh4', O(.72), .205, .006), 0xe8e4d8, [0, 0, .01], { px: 0 });
    const E = O(.815);
    E.forEach(([x, y], i) => { const [u, v] = E[(i + 1) % E.length], n = Math.max(1, Math.round(Math.hypot(u - x, v - y) / .20)); for (let j = 0; j < n; j++) stud(k, q, .026, 0xc9b27a, [mix(x, u, j / n), mix(y, v, j / n), .11]); });
    const rose = (a, c, m) => lin(0, 2 * PI, 16).slice(0, -1).map((t, i) => { const r = m * (i & 1 ? .15 : i % 4 ? c : a); return [Math.sin(t) * r, Math.cos(t) * r * 1.12]; });
    const z = grp(q, [0, -.18, .12]);
    F(z, ext('neoChaRose', rose(.62, .36, 1), .05, .015), 0xa58a4a);
    F(z, ext('neoChaRosf', rose(.62, .36, .80), .09, .006), 0x33353e, [0, 0, 0], { px: 0 });
    A(z, ball(.13, 18), 0xd9d6cc, [0, 0, .05], { s: [1, 1.1, .7], px: k.px * .8 });
    lamp(k, z, .085, 0xe8e4d8, 0x3a3d47).position.set(0, 0, .13);
    for (let i = -3; i <= 3; i++) F(q, ext('neoChaFan', [[-.018, .04], [.018, .04], [.052, .34], [0, .40], [-.052, .34]], .06, .010), i & 1 ? 0x8a7440 : 0xa58a4a, [0, .52, .12], { r: [0, 0, -i * .36], px: k.fine * .6 });
    F(q, ball(.08, 14), 0xa58a4a, [0, .54, .15]);
    links(k, q, [[.76, .74, -.02], [.60, .62, .20], [.10, .34, .24], [-.45, .02, .24], [-.74, -.14, .04]].map(p => V(...p)), .062, 0x4a4e5a);
    links(k, q, [[.76, .52, -.02], [.58, .40, .20], [.10, .12, .26], [-.42, -.22, .24], [-.68, -.38, .04]].map(p => V(...p)), .062, 0x4a4e5a);
    for (const y of [.42, -.30]) A(q, box(.60, .14, .08, .02), leather, [-.05, y, -.10]);
  }
  b.pads.forEach((p, i) => {
    onPad(k, p, 'neo', 0x2b2d37, .56, .72);
    const at = (a, y) => g.worldToLocal(p.localToWorld(padAt(a, y, .07)));
    links(k, g, lin(0, 1, 6).map(t => at(mix(1.45, -.2, t), mix(.30, .24, t) - .20 * Math.sin(t * PI) ** 2)), .048, 0x4a4e5a);
    if (!i) ribbon(k, g, 'neoChaRib', new T.CatmullRomCurve3([V(-1.35, 3.10, .30), V(-1.62, 3.18, .32), V(-1.80, 3.02, .30), V(-2.05, 3.10, .30)]).getPoints(12), .08, 0xb0302c);
  });
  {
    const q = grp(g, [0, 4.18, -.60]), iron = 0x3a3d47;
    F(q, box(2.0, .07, .08, .015), iron, [0, 0, 0], { px: k.px * .8 });
    F(q, box(1.5, .05, .06, .015), iron, [0, -.28, -.02]);
    for (const s of S2) {
      F(q, cyl(.035, .035, .86, 8), iron, [s * .62, -.32, -.02], { r: [0, 0, -s * .55] });
      A(q, tor(.15, .030), iron, [s * 1.02, .06, 0], { px: k.px * .7 });
      links(k, q, [[s * 1.02, -.12, 0], [s * 1.02, -.52, .04]].map(p => V(...p)), .05, bone);
      for (const [x, y] of [[.38, .34], [.50, .48], [.62, .26]]) candle(k, q, [s * x, .02, 0], y, { c: 0xd9c28a, r: .055 });
    }
    beacon(k, q, [0, -.30, .14], .92, 0xe6e0cf, 0x2b2d37);
  }
  A(torso, box(.20, .44, .26, .04), 0x23252d, [-.60, 1.66, -.10], { r: [.1, .2, -.12] });
  return b.root;
};

export const HEROES = { marshal, priest, champion, duellist };
