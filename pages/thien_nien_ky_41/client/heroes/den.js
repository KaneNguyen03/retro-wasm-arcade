import { T, C, INK, mat, box, cyl, ball, tor, ext, lathe, loft, ringSkin } from '../kit4.js';
import { V, lin, mix, padAt, shell, strap } from '../marine.js';
import { beacon, lamp } from '../classes.js';
import { hero, heavy } from '../body.js';
import { PI, S2, arm, basis, bend, edging, flow, frame, halo, hose, plate, ribbon, rope, skin, sunrise, sword, tb } from '../suits.js';
import { grip, PD, square } from '../crew.js';
import { badge, book, gorget, hair, kneeRim, mark, onPad, rifle, skull, cut } from '../gear.js';

const flip = (s, q) => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q;
const CHEST = [[2.0, .49, .41, .0], [2.14, .49, .41, .01], [2.34, .54, .45, .03], [2.52, .62, .52, .05], [2.72, .70, .59, .05], [2.92, .72, .57, .02], [3.08, .66, .48, -.03], [3.18, .52, .37, -.06]];

const tunic = (k, g, id, c, { open = .3, low = 2.6, bend: e = 2, half = 1.8, y0 = 3.14, y1 = 2.02, rows = CHEST } = {}) => {
  const B = tb(rows, .84), S = (u, v) => {
    const a = mix(-half, half, u), q = Math.abs(a), y = mix(q < open ? mix(low, y0, (q / open) ** e) : y0, y1, v), o = .022 * Math.sin(a * 11 + y * 4) * (3.0 - y);
    return B(a, y).add(V(Math.sin(a) * o, 0, Math.cos(a) * o));
  };
  k.A(g, skin(id, S, 40, 10, .035), c);
  return S;
};
const robe = (k, g, id, { a0, a1, y0 = 2.08, y1 = .24, r0 = [.53, .46], r1 = [1.28, 1.14], z0 = 0, dx = 0, dz = 0, folds = 7, amp = .08, bow = 1, lift = 0, sag = 0 }, out, inn = out) => {
  const nu = Math.round(8 + (a1 - a0) * 9), S = o => (u, v) => {
    const a = mix(a0, a1, u), e = v ** bow, f = 1 + amp * (.25 + v) * Math.sin(a * folds + v * 1.3), R = i => mix(r0[i], r1[i], e) * f + o;
    return V(Math.sin(a) * R(0) + dx * v * v, mix(y0 - sag * Math.max(0, -Math.cos(a)) ** 2, y1, v) + lift * v * v * Math.abs(Math.sin(a)) ** 3, z0 + Math.cos(a) * R(1) + dz * v * v);
  };
  if (inn != out) k.A(g, shell(id + 'i', S(0), nu, 9, .02), inn).receiveShadow = false;
  k.A(g, shell(id + 'o', S(.04), nu, 9, .025), out).receiveShadow = false;
  return S;
};
const LINE = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]], line = (k, g, w, c, p, r = [0, 0, 0]) => k.N(g, ext('denLine' + w, LINE.map(([x, y]) => [x * w, y * .014]), .008, .002), c, p, { r });
const sewn = (k, g, id, S, path, n, shape, c, turn = 0) => lin(0, 1, n - 1).forEach(t => {
  const [u, v] = path(t), X = S(u + .004, v).sub(S(u - .004, v)).normalize(), Y = S(u, v - .004).sub(S(u, v + .004)).normalize(), Z = X.clone().cross(Y).normalize();
  const q = basis(g, S(u, v).addScaledVector(Z, .012), Y.clone().cross(Z), Y, Z);
  k.N(q, ext('den' + id, shape, .02, .004), c, [0, 0, 0], { r: [0, 0, turn] });
});
const seal = (k, g, p, r, { s = 1, len = .5, n = 2, wax = 0x93305c, paper = 0xe2dfd2 } = {}) => {
  const q = k.grp(g, p, r, s);
  for (let i = 0; i < n; i++) {
    const l = len * (i ? .8 : 1), t = k.grp(q, [0, 0, -.015 * i], [0, 0, n > 1 ? (i - .5) * .55 : 0]);
    k.F(t, ext('denSeal' + l, [[-.055, 0], [-.07, -l], [0, -l + .05], [.07, -l], [.055, 0]], .02, .006), paper);
    for (let j = 1; j < 6; j++) line(k, t, .075, 0x8a8474, [0, -l * (j * .14 + .14), .018]);
  }
  k.F(q, cyl(.095, .10, .05, 14), wax, [0, 0, .03], { r: [PI / 2, 0, 0] });
  k.F(q, tor(.055, .014), wax, [0, 0, .06], { px: 0 });
  return q;
};
const greatsword = (k, w, id, { len = 3, wide = .2, light = 0xc3d2da, dark = 0x7f95a3, core = 0x4c606d, gold = 0xb87a45, hilt = 0x5a2a4c, eye = 0xff8a2a, span = 1 }) => {
  const { A, F, N } = k, tip = len - wide * 1.9;
  A(w, ext('denB' + id, [[-wide, .30], [wide, .30], [wide * .94, tip], [0, len], [-wide * .94, tip]], .05, .025), dark);
  F(w, ext('denBl' + id, [[-wide, .32], [-.012, .32], [-.012, len - .03], [-wide * .94, tip]], .085, .008), light, [0, 0, 0], { px: 0 });
  N(w, ext('denBc' + id, [[-wide * .20, .32], [wide * .20, .32], [wide * .15, tip - .5], [0, tip - .3], [-wide * .15, tip - .5]], .125, .006), core);
  const g = k.grp(w, [0, .22, 0], [0, 0, 0], span);
  A(g, box(.30, .20, .22, .04), gold);
  for (const e of S2) for (let i = 0; i < 3; i++) F(g, ext(`denBg${e}${i}`, flip(e, [[.06, .07 - i * .05], [.40 - i * .06, .15 - i * .10], [.58 - i * .10, .22 - i * .11], [.52 - i * .10, .07 - i * .10], [.06, -.02 - i * .05]]), .08 - i * .015, .014), gold);
  lamp(k, g, .10, gold, eye).position.set(0, 0, .11);
  F(w, cyl(.062, .062, .66, 14), hilt, [0, -.20, 0], { px: k.px * .8 });
  for (let i = 0; i < 4; i++) F(w, cyl(.075, .075, .035, 14), gold, [0, .02 - i * .14, 0], { px: 0 });
  A(w, ball(.12, 14), gold, [0, -.58, 0]);
};

const LION = { f: 0x1c7038, hi: 0x4aa850, gold: 0xb87a45, white: 0xe8ecee, silver: 0xa9b6c2, eye: 0xff8a2a, cream: 0xead7ab, fold: 0xc9ad7c, plum: 0x6a2f58, red: 0xb5322c, dark: 0x33343a };

const master = px => {
  const P = LION, { f, hi, gold, white, silver, eye, cream, fold, plum, red, dark } = P;
  const b = hero(P, { px, belt: 0x3a2c28, collar: 0, swing: [.05, .10], reach: .5, tall: 6.8, top: 5.2, padR: [f, hi, { rim: hi }], padL: [f, hi, { rim: hi }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  sunrise(k, torso, 'denM', B, 2.86, white, 6, .62, .16);
  lamp(k, torso, .13, hi, red).position.set(0, 2.80, .60);
  tunic(k, torso, 'denMt', cream, { open: .80, low: 2.36, bend: 2.6 });
  gorget(k, torso, 'denM', f, hi, { s: .98 });
  F(torso, C('denMcowl', () => loft([[3.12, .50, .40, -.16], [3.30, .47, .38, -.20], [3.62, .43, .34, -.26], [3.68, .38, .28, -.27], [3.40, .30, .20, -.24]].map(r => [...r, 0, 2.2]), 40)), cream, [0, 0, 0], { px });
  hose(k, torso, V(-.46, 3.22, .22), V(0, 2.86, .92), V(.46, 3.22, .22), .055, [0x23262f, 0x4a505e], 14);
  b.head.position.set(0, 3.64, .12);
  b.face({ skin: 0xdcb096, shade: 0x86503f, brow: 0x241d1c, lean: 1, scar: 1 });
  cut(k, b.head, 'denM', [0x17161a, 0x1f1e23, 0x2c2b31, 0x3c3b42], { line: .19 });
  F(b.head, cyl(.05, .06, .05, 14), 0x7a4a72, [.195, .02, .0], { r: [0, 0, PI / 2] });
  F(b.head, box(.03, .05, .16, .01), 0x4a505e, [.19, -.03, .09], { r: [.3, .2, 0] });

  const hem = robe(k, apron, 'denMp', { a0: -1.0, a1: .95, y1: .50, r0: [.50, .43], r1: [1.02, .96] }, plum, 0x3f1b38);
  sewn(k, apron, 'Mhem', hem(.07), t => [mix(.03, .97, t), .95], 13, [[-.075, 0], [.075, 0], [.075, .035], [.03, .04], [0, .11], [-.03, .04], [-.075, .035]], white);
  robe(k, apron, 'denM0', { a0: -1.95, a1: -.30, dx: -.45, lift: .14 }, cream, fold);
  robe(k, apron, 'denM1', { a0: .40, a1: 1.95, dx: .08 }, cream, fold);
  robe(k, cape, 'denMb', { a0: 1.75, a1: 2 * PI - 1.75, dx: -.14, dz: -.12 }, cream, fold);
  A(torso, C('denMbelt', () => loft([[1.98, .53, .45], [2.0, .56, .48], [2.12, .56, .48], [2.14, .53, .45]].map(r => [...r, 0, 0, 2.3]), 40)), 0x3a2c28);
  for (const s of S2) {
    const t = grp(grp(torso, [0, 1.98, .02], [0, s * 1.12, 0]), [0, -.06, .66], [-.66, 0, s * .12], 1.1);
    A(t, ext('denMhip', [[-.24, .16], [.24, .16], [.31, -.26], [.14, -.38], [-.14, -.38], [-.31, -.26]], .06, .02), f);
    F(t, ext('denMhipr', [[-.30, -.21], [.30, -.21], [.31, -.28], [.14, -.40], [-.14, -.40], [-.31, -.28]], .08, .012), hi, [0, 0, 0], { px: 0 });
    if (s < 0) seal(k, t, [.10, .20, .05], [0, 0, -.35], { len: .46 });
  }
  square(k, grp(torso, [0, 2.05, .49]), .17, .13, .05, .07, silver);
  beacon(k, torso, [.10, 1.40, .72], .46, silver, eye);
  F(torso, tor(.06, .018), silver, [.10, 1.95, .70], { r: [-.4, 0, 0] });
  for (const x of [0, .10, .20]) F(torso, cyl(.055, .055, .42, 12), gold, [.28 + x * .8, 1.40 - x * .3, .74 - x * .2], { r: [0, 0, .08] });
  F(torso, box(.27, .06, .15, .02), 0x6b3f26, [.36, 1.46, .73], { r: [0, .2, .1] });
  F(torso, tor(.10, .02), gold, [.35, 1.70, .70], { r: [-.3, 0, 0] });
  seal(k, torso, [-.25, 2.05, .54], [-.46, -.3, -.25], { len: .58 });
  lamp(k, torso, .12, gold, eye).position.set(-.56, 2.32, .46);

  {
    const D = V(-.33, .93, -.14).normalize();
    const w = grip(k, b.arm[0], 'denM0', -1, V(-.78, 2.96, 0), V(-1.27, 3.02, .02), V(-1.42, 3.46, .38), D, { f, hi, R: .235, fs: 1.6 });
    greatsword(k, w, 'M', { len: 2.8, wide: .19, span: 1.1 });
  }
  {
    const wr = V(1.24, 2.10, .34), d = V(.30, -.66, .62).normalize();
    arm(k, b.arm[1], 'denM1', 1, V(.78, 2.96, 0), V(1.14, 2.46, .04), wr, V(1, .1, .1), { ...PD, f, hi });
    const u = rifle(k, b.arm[1], wr.clone().add(V(.12, -.20, .22)), d, { type: 'carbine', sc: 1.35, c: red, metal: 0x8d97a5, trim: dark, scope: 0, up: V(.7, .5, .5) });
    A(u, box(.13, .34, .26, .03), 0x8d97a5, [0, -.02, .36]);
    for (let i = 0; i < 3; i++) N(u, box(.14, .05, .12, .01), 0x7a4a2e, [0, -.12 + i * .10, .37]);
    for (let i = 0; i < 6; i++) N(u, box(.225, .03, .10, .006), dark, [0, -.14 + i * .09, .235]);
    for (const e of S2) for (let i = 0; i < 4; i++) N(u, ext('denMgw' + i, [[0, 0], [.30 - i * .06, .03], [.26 - i * .06, -.025], [0, -.03]], .012, .004), white, [e * .115, .02 + i * .02, .16 - i * .045], { r: [0, e * PI / 2, PI / 2] });
    for (let i = 0; i < 4; i++) F(u, cyl(.075, .075, .05, 14), i & 1 ? 0x2a6f80 : 0x5fd0dc, [0, .52 + i * .07, -.06], { px: k.fine * .6 });
  }
  {
    const q = badge(k, torso, 'den', [.64, 2.98, .56], .66, { shape: 'shield', c: silver, on: dark, in: red, r: [-.05, .45, -.06] });
    for (let i = 0; i < 3; i++) N(q, ball(.03, 8), silver, [(i - 1) * .32, i == 1 ? -.44 : .38, .08]);
    seal(k, torso, [.72, 2.66, .56], [-.05, .4, .10], { len: .50, n: 2 });
    F(torso, ext('denMquill', [[0, 0], [.06, -.12], [.07, -.40], [0, -.52], [-.07, -.38], [-.05, -.10]], .02, .008), 0xb9a58c, [.52, 2.68, .60], { r: [0, .3, -.12] });
  }
  onPad(k, b.pads[1], 'den', white, .56, .55);
  onPad(k, b.pads[0], 'den', white, .50, .75);

  {
    const g = grp(torso, [.02, 6.0, -.74], [-.03, 0, -.05]), w = 1.52, h = 1.86;
    F(torso, cyl(.055, .065, 2.7, 14), gold, [0, 4.55, -.80], { px });
    A(g, cyl(.055, .055, w * 1.14, 12), gold, [0, 0, 0], { r: [0, 0, PI / 2] });
    for (const e of S2) A(g, cyl(.09, .06, .12, 14), gold, [e * w * .60, 0, 0], { r: [0, 0, -e * PI / 2] });
    F(g, box(.40, .20, .18, .04), gold, [0, .02, .02], { px });
    const S = o => (u, v) => { const x = u * 2 - 1; return V(x * w * (.5 - .05 * v) - .26 * v * v, -.05 - h * v + .05 * v * x + .06 * v * Math.sin(x * 4), o + .06 * Math.sin(x * 5 + v * 2) * (.3 + v)); };
    A(g, shell('denMflag', S(0), 40, 18, .03), dark);
    const E = (id, path) => F(g, edging('denMfl' + id, S(.022), path, .022, .03, 24, () => V(0, 0, -9)), red, [0, 0, 0], { px: 0 });
    for (const e of [.10, .90]) E('s' + e, t => [e, mix(.05, .93, t)]);
    E('t', t => [mix(.10, .90, t), .15]);
    for (const e of [.10, .90]) for (const v of [.04, .94]) N(g, ext('denMfa', [[-.055, -.04], [.055, -.04], [0, .10]], .03, .004), red, S(.04)(e, v).toArray(), { r: [0, 0, v > .5 ? PI : 0] });
    F(g, tor(.15, .035), red, [0, -.34, .08], { px: 0 });
    N(g, ball(.10, 16), 0xf3d9a0, [0, -.34, .07], { s: [1, 1, .5] });
    for (const s of S2) for (let i = 0; i < 5; i++) F(g, ext(`denMfw${s}${i}`, flip(s, [[.14, -.03], [.50 - i * .05, .20 - i * .07], [.56 - i * .06, .11 - i * .08], [.14, -.10]]), .03, .008), white, [-.08, -.86 - i * .055, .10], { px: k.fine * .6 });
    mark(k, g, 'den', 1.15, hi, [-.08, -.98, .13], .05);
    for (let i = -3; i <= 3; i++) F(g, ext('denMfi' + (i & 1), [[-.09, 0], [.09, 0], [.05, .16], [0, .30 - .10 * (i & 1)], [-.03, .14]], .02, .008), i & 1 ? 0xf0b03a : 0xe2662a, [-.20 + i * .16, -1.62, .10], { px: 0 });
    F(g, box(.86, .17, .03, .01), 0xb9bcc0, [-.20, -1.66, .13], { r: [0, 0, .04], px: k.fine * .8 });
    for (const y of [-.035, .035]) line(k, g, .64, 0x55585e, [-.20, -1.66 + y, .155], [0, 0, .04]);
    seal(k, g, [-.70, -1.18, .10], [0, 0, -.9], { len: .50 });
    const t = grp(g, [0, .12, 0]);
    for (const s of S2) for (let i = 0; i < 3; i++) F(t, ext(`denMtw${s}${i}`, flip(s, [[.05, .10], [.24 - i * .04, .62 - i * .14], [.30 - i * .04, .44 - i * .16], [.20, .10 - i * .04], [.05, .02]]), .06 - i * .012, .012), white);
    lamp(k, t, .17, white, red).position.set(0, .36, .04);
  }
  return b.root;
};

const cowl = (k, g, id, c, { w = .30, h = .42, front = .24, back = -.40, peak = .08, half = 2.45, droop = .10, tight = .7, rim, rimW = .03, y = 0 } = {}) => {
  const r = (t, q) => Math.sqrt(Math.max(.02, 1 - Math.max(0, (t - q) / (1.02 - q)) ** 2));
  const S = (u, v) => {
    const a = mix(-half, half, u), up = Math.max(0, Math.cos(a)), f = mix(tight, 1, Math.sin(Math.min(1, v / .4) * PI / 2));
    return V(Math.sin(a) * w * f * r(v, .45), y + Math.cos(a) * h * f * r(v, .42) + peak * up ** 6 * (1 - v), mix(front, back, v) - droop * (1 - up) * (1 - v));
  }, c0 = () => V(0, y, back / 2);
  k.A(g, skin(id, S, 36, 12, .03, c0), c);
  if (rim) k.F(g, edging(id + 'r', S, t => [mix(.01, .99, t), .05], rimW, .02, 44, c0), rim, [0, 0, 0], { px: k.fine * .6 });
  return S;
};
const shawl = (k, g, id, c, { a0, a1, y = 3.72, rx = [.50, 1.72], rz = [.40, 1.02], z = -.10, drop = 1.2, sag = .2 }) => {
  const S = (u, v) => { const a = mix(a0, a1, u), q = v * PI / 2, s = Math.sin(q), f = 1 + .05 * v * Math.sin(a * 9); return V(Math.sin(a) * mix(rx[0], rx[1], s) * f, y - drop * (1 - Math.cos(q)) - sag * Math.max(0, Math.cos(a)) * v, z + Math.cos(a) * mix(rz[0], rz[1], s) * f); };
  k.A(g, skin(id, S, Math.round(10 + (a1 - a0) * 9), 12, .035, p => V(0, p.y - .6, z)), c);
  return S;
};
const DIAMOND = [[-.05, 0], [0, -.05], [.05, 0], [0, .05]];
const BONE = { f: 0xe9d3a2, hi: 0xa66f49, gold: 0xb8804a, brass: 0xcf9d4e, silver: 0xaab4bc, white: 0xe8ecee, eye: 0xff8a2a, green: 0x1f7038, cloak: 0x1f4a40, plum: 0x64204c, red: 0xa52c28, dark: 0x3a3f4a, belt: 0x4a3932 };

const hunter = px => {
  const P = BONE, { f, hi, gold, brass, silver, white, eye, green, cloak, plum, red, dark } = P;
  const b = heavy(P, { px, arch: 1, swing: [.05, .06], tall: 5.8, top: 4.7, padR: [f, hi, { rim: hi }], padL: 0 });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, HEAVY = [[2.05, .60, .48], [2.16, .60, .48], [2.36, .65, .54, .04], [2.6, .77, .65, .05], [2.86, .80, .64, .02], [3.02, .76, .56, -.03], [3.10, .65, .34, -.12]];
  b.hood.children[2].material = mat(f);
  for (const a of lin(.2, PI - .2, 8)) N(b.hood, ball(.026, 8), brass, [Math.cos(a) * .715, .06 + Math.sin(a) * .755, .06]);
  b.face({ skin: 0xd3aa8c, shade: 0x7e4a3a, brow: 0x2c2220, lean: 1 });
  b.head.position.z += .06;
  const hood = cowl(k, b.head, 'denHc', green, { w: .30, h: .39, front: .275, back: -.18, peak: .045, tight: .62, droop: .05, half: 2.2, rim: 0xdfe8dc, rimW: .010, y: .02 });
  F(b.head, edging('denHcl', hood, t => [mix(.06, .94, t), .30], .010, .035, 40, () => V(0, 0, 0)), 0xdfe8dc, [0, 0, 0], { px: 0 });
  A(torso, C('denHbelt', () => loft([[2.03, .60, .49], [2.05, .63, .52], [2.17, .63, .52], [2.19, .60, .49]].map(r => [...r, 0, 0, 2.6]), 40)), P.belt);
  tunic(k, torso, 'denHt', green, { rows: HEAVY, open: .62, low: 2.80, y0: 3.06, y1: 2.12, half: 1.6 });
  const cord = (dy, dip) => rope(k, torso, lin(-.42, .78, 20).map(t => B(t, 2.86 + dy + .06 * t - dip * Math.sin((t + .42) / 1.2 * PI)).add(V(Math.sin(t) * .10, 0, .12))), .042, 0x7c2c5c, 0x55193e);
  cord(.02, .10);
  cord(-.05, .13);
  {
    const q = grp(torso, [-.40, 2.88, .72], [-.05, -.4, 0]);
    F(q, ext('denHsun', lin(0, 2 * PI, 20).slice(0, -1).map((t, i) => [Math.sin(t) * (i & 1 ? .10 : .17), Math.cos(t) * (i & 1 ? .10 : .17)]), .05, .012), brass);
    N(q, ball(.055, 12), 0xffb040, [0, 0, .05], { s: [1, 1, .5], e: 1 });
  }
  for (const [x, l] of [[.60, .34], [.74, .42]]) {
    const q = grp(torso, [x, 2.70, .78]);
    rope(k, q, lin(0, 1, 7).map(t => V(.02 * Math.sin(t * 5), -t * l, 0)), .036, 0x7c2c5c, 0x55193e);
    F(q, ball(.07, 12), 0x7c2c5c, [0, -l, 0]);
    F(q, cyl(.05, .10, .22, 12), 0x7c2c5c, [0, -l - .14, 0]);
  }
  {
    const h = halo(k, torso, [0, 3.74, -.06], .72, hi, 7, .19, { a0: .42, a1: PI - .42, w: .05 });
    for (const s of S2) F(grp(h, [s * .66, .30, 0], [0, 0, -s * 1.25]), cyl(.004, .075, .30, 8), hi, [0, .12, 0]);
    F(h, ball(.085, 14), hi, [0, .70, .08]);
    N(h, ball(.055, 12), 0xff8a2a, [0, .70, .14], { e: 1 });
    const t = grp(h, [0, .92, 0]);
    for (const s of S2) {
      for (let i = 0; i < 4; i++) F(t, ext(`denHfw${s}${i}`, flip(s, [[.03, .02 - i * .02], [.30 - i * .05, .08 - i * .06], [.40 - i * .07, -.06 - i * .055], [.32 - i * .06, -.06 - i * .06], [.03, -.08 - i * .02]]), .05 - i * .008, .01), white, [0, .10, 0], { px: k.fine * .7 });
      F(t, ext('denHfg' + s, flip(s, [[.02, .20], [.20, .27], [.42, .14], [.38, .06], [.18, .15], [.02, .08]]), .08, .012), brass, [0, .10, 0]);
    }
    lamp(k, t, .15, brass, 0xe23a2a).position.set(0, .16, .05);
  }

  shawl(k, torso, 'denHs1', cloak, { a0: .78, a1: PI + .3, y: 3.92, rx: [.56, 1.66], rz: [.40, .92], drop: 1.35 });
  shawl(k, torso, 'denHs0', cloak, { a0: -PI, a1: -.62, y: 3.46, rx: [.50, 1.26], rz: [.44, .92], drop: .82, sag: .1 });
  const back = robe(k, cape, 'denHb', { a0: 1.80, a1: 2 * PI - 1.30, y0: 3.05, y1: .50, r0: [1.30, 1.02], r1: [2.05, 1.45], z0: -.1, dx: -.50, dz: -.1, folds: 9, amp: .13, lift: .35, sag: .5 }, cloak, plum);
  F(cape, edging('denHbe', back(.03), t => [mix(.01, .99, t), .97], .025, .05, 40, p => V(0, p.y, -.1)), 0xcfd8d2, [0, 0, 0], { px: k.fine * .5 });
  {
    const q = grp(torso, [.90, 3.02, .92], [-.10, .35, -.08], .92), o = [[-.30, .42], [-.12, .36], [0, .42], [.12, .36], [.30, .42], [.36, .05], [.27, -.34], [0, -.52], [-.27, -.34], [-.36, .05]];
    A(q, ext('denHcr', o, .08, .025), hi);
    F(q, ext('denHcr2', o.map(([x, y]) => [x * .85, y * .87]), .12, .01), f, [0, 0, 0], { px: 0 });
    for (const s of S2) for (let i = 0; i < 4; i++) N(q, ext(`denHcw${s}${i}`, flip(s, [[.04, .10 - i * .05], [.22 - i * .02, .22 - i * .08], [.25 - i * .03, .08 - i * .10], [.04, .03 - i * .05]]), .02, .006), red, [0, 0, .075]);
    mark(k, q, 'den', .52, red, [0, -.02, .085], .03);
  }

  square(k, grp(torso, [-.02, 2.11, .54]), .20, .11, .05, .06, silver);
  for (const x of [-.10, -.02, .06]) N(torso, box(.045, .16, .05, .01), silver, [x, 2.11, .54]);
  lamp(k, torso, .13, brass, eye).position.set(.36, 2.10, .52);
  k.A(apron, skin('denHcl', (u, v) => V((u - .5) * (.80 + .16 * v) - .06 - .22 * v * v, 2.05 - 1.61 * v, .48 + .34 * v + .06 * Math.sin(u * 13 + v) * (.3 + v)), 26, 10, .03, V(0, 1, -3)), green);
  {
    const t = grp(apron, [-.30, 2.04, .62], [-.20, -.18, -.24]);
    A(t, ext('denHst', [[-.13, 0], [.13, 0], [.17, -1.36], [-.17, -1.36]], .05, .015), 0x7a2a24);
    for (let i = 0; i < 4; i++) N(t, ext('denHd', DIAMOND, .02, .01), silver, [0, -.62 - i * .20, .05]);
    A(t, ext('denHsg', [[-.20, .06], [0, .12], [.20, .06], [.22, -.30], [.12, -.46], [0, -.40], [-.12, -.46], [-.22, -.30]], .10, .02), brass, [0, -.03, .02]);
    lamp(k, t, .12, f, eye).position.set(0, -.20, .10);
    A(t, ext('denHsb', [[-.20, .06], [.20, .06], [.17, -.18], [0, -.30], [-.17, -.18]], .09, .02), hi, [0, -1.36, .01]);
  }

  {
    const wr = V(-1.56, 2.78, .62), d = V(-.34, .02, .94).normalize();
    arm(k, b.arm[0], 'denH0', -1, V(-1.02, 2.98, 0), V(-1.38, 2.58, .16), wr, V(-.6, .7, 0), { R: .31, fs: 1.9, r: .21, f, hi });
    const u = frame(b.arm[0], V(-1.62, 3.12, .92), d, V(0, 1, 0));
    A(u, box(.44, .98, .30, .04), red, [0, 0, .06]);
    F(u, box(.30, 1.0, .10, .03), red, [0, 0, .24], { px: 0 });
    A(u, box(.38, 1.06, .24, .03), 0x59606c, [0, .02, -.18]);
    F(u, box(.48, .10, .34, .03), 0x7c1f1e, [0, .46, .06]);
    for (const x of [-.135, .135]) {
      A(u, cyl(.135, .135, .36, 18), silver, [x, .66, .06]);
      F(u, tor(.125, .025), silver, [x, .84, .06], { r: [PI / 2, 0, 0], px: 0 });
      N(u, cyl(.07, .07, .02, 14), INK, [x, .845, .06]);
    }
    F(u, box(.12, .34, .12, .03), silver, [0, .20, .32]);
    for (const s of S2) {
      const w = grp(u, [s * .235, .02, .08], [0, s * PI / 2, s * PI / 2]);
      for (const e of S2) for (let i = 0; i < 3; i++) N(w, ext(`denHgw${e}${i}`, flip(e, [[.04, .06 - i * .05], [.26 - i * .04, .11 - i * .07], [.22 - i * .04, .02 - i * .07], [.04, .0 - i * .05]]), .02, .006), brass);
      lamp(k, w, .085, brass, eye).position.z = .02;
    }
    for (let i = 0; i < 5; i++) A(u, box(.30, .24, .16, .03), i & 1 ? 0x6d747f : dark, [0, .10 - i * .035 - i * i * .012, -.36 - i * .13], { r: [i * .12, 0, 0], px: k.px * .8 });
    k.F(u, box(.20, .16, .10, .02), brass, [0, .44, -.34]);
    ribbon(k, b.arm[0], 'denHsl', bend(V(-1.72, 2.72, 1.32), V(-1.70, 1.50, 1.30), V(-1.32, 2.44, .42), 14), .075, 0x6a4430);
  }
  {
    const w = grp(grip(k, b.arm[1], 'denH1', 1, V(1.02, 2.98, 0), V(1.42, 2.46, .14), V(1.52, 2.32, .62), V(.40, .91, -.02).normalize(), { R: .30, fs: 1.8, r: .21, f, hi }), [0, .13, 0]);
    greatsword(k, w, 'H', { len: 2.45, wide: .19, light: 0xbfd0d8, dark: 0x4f7f8f, core: 0x2b7f94, gold: brass, hilt: 0x2b2f38, eye: 0xe23a2a, span: 1.1 });
    for (const x of S2) N(w, ball(.05, 10), 0x5fe0ec, [x * .02, .62 + .14 * x, .08], { e: 1, s: [1, 1.4, .5] });
  }
  b.knee.forEach((m, i) => {
    const s = S2[i];
    for (const e of S2) {
      F(m, cyl(.16, .17, .12, 20), f, [e * .40, .02, -.26], { r: [0, 0, -e * PI / 2], px });
      F(m, cyl(.06, .06, .14, 12), hi, [e * .41, .02, -.26], { r: [0, 0, PI / 2] });
    }
    kneeRim(k, b, i, 'denH', hi);
    if (i) {
      F(m, ext('denHkn', [[-.22, .24], [0, .32], [.22, .24], [.26, -.06], [.12, -.34], [0, -.42], [-.12, -.34], [-.26, -.06]], .06, .02), hi, [0, 0, .02], { px: k.px * .7 });
      for (const e of S2) N(m, ext('denHkb', [[-.36, -.05], [.36, -.05], [.40, 0], [.36, .05], [-.36, .05]], .03, .008), red, [0, -.06, .06], { r: [0, 0, e * .7] });
      lamp(k, m, .19, silver, eye).position.set(0, -.02, .10);
    } else N(m, ext('denHd', DIAMOND, .02, .01), silver, [0, 0, .02], { s: 1.4 });
    const S = b.leg[i].skin, q = b.leg[i].shin.children[0];
    for (const [u, v] of [[.36, .62], [.64, .62], [.36, .84], [.64, .84]]) { const p = S(u, v), n = V(p.x, 0, p.z).normalize(), h = grp(q, p.clone().addScaledVector(n, .04).toArray(), [0, Math.atan2(n.x, n.z), 0]); N(h, ext('denHd', DIAMOND, .02, .01), silver); }
  });
  onPad(k, b.pads[0], 'den', white, .5, .12);
  for (const s of S2) {
    const q = grp(torso, [s * .26, 3.46, -1.04]);
    F(q, box(.36, .30, .04, .02), dark);
    for (const x of [-.09, 0, .09]) N(q, box(.03, .28, .06, .005), hi, [x, 0, -.01]);
    for (const y of [-.07, .07]) N(q, box(.34, .03, .06, .005), hi, [0, y, -.01]);
  }
  return b.root;
};

const cordage = (k, g, id, P, w, c) => k.F(g, C('denCord' + id, () => {
  const n = P.length - 1;
  let X = V(.13, .31, .94);
  return ringSkin(P.map((p, i) => {
    const t = P[Math.min(n, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize();
    X = X.clone().addScaledVector(t, -X.dot(t)).normalize();
    const Y = t.clone().cross(X);
    return lin(0, 2 * PI, 12).slice(0, -1).map(a => { const q = a + i * .55, o = w * (1 + .30 * Math.cos(a * 3)); return p.clone().addScaledVector(X, Math.cos(q) * o).addScaledVector(Y, Math.sin(q) * o).toArray(); });
  }));
}), c);
const links = (k, g, P, w, c) => P.forEach((p, i) => {
  const d = P[Math.min(i + 1, P.length - 1)].clone().sub(P[Math.max(0, i - 1)]).normalize(), m = k.F(g, C('denLink' + w, () => new T.TorusGeometry(w, w * .34, 6, 10)), c, p.toArray(), { s: [1, 1.35, 1], px: k.fine * .8 });
  m.quaternion.setFromUnitVectors(V(0, 1, 0), d);
  m.rotateY(i & 1 ? PI / 2 : .2);
});
const smoke = (k, g, id, pts, w, c) => {
  const P = new T.CatmullRomCurve3(pts.map(p => V(...p))).getPoints(22);
  let X = V(.2, .1, .95);
  k.A(g, C('denSmoke' + id, () => ringSkin(P.map((p, i) => {
    const t = P[Math.min(22, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize(), R = w(i / 22);
    X = X.clone().addScaledVector(t, -X.dot(t)).normalize();
    const Y = t.clone().cross(X);
    return lin(0, 2 * PI, 10).slice(0, -1).map(a => p.clone().addScaledVector(X, Math.cos(a) * R).addScaledVector(Y, Math.sin(a) * R * .8).toArray());
  }))), c);
};
const GRIM = { f: 0x2d313a, hi: 0x59606c, gold: 0xbd8048, silver: 0xa3a9b2, white: 0xe6e9ee, eye: 0xff4a20, green: 0x1f6640, cream: 0xead5aa, fold: 0xc4a87a, wax: 0x8a2a44, dark: 0x23262f, grip: 0x55242e };

const priest = px => {
  const P = GRIM, { f, hi, gold, silver, white, eye, green, cream, fold, wax, dark, grip: hilt } = P;
  const b = hero(P, { px, belt: dark, collar: 0, swing: [.05, .05], reach: .45, tall: 5.3, padR: 0, padL: 0 });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  tunic(k, torso, 'denPt', cream, { open: .5, low: 3.0, bend: 2 });
  gorget(k, torso, 'denP', dark, hi, { s: .92, studs: silver });
  skull(k, b.head, { c: 0x6d737f, shell: dark, eye });
  const HOOD = { w: .39, h: .47, front: .36, back: -.42, peak: .06, tight: .74, half: 2.3, droop: .16, y: .02 }, hood = cowl(k, b.head, 'denPc', green, HOOD);
  F(b.head, edging('denPcl', hood, t => [mix(.05, .95, t), .10], .012, .035, 44, () => V(0, 0, 0)), white, [0, 0, 0], { px: 0 });
  halo(k, torso, [0, 4.02, -.20], .56, silver, 12, .15, { rx: -.42, w: .045, spike: hi });

  const caplet = shawl(k, torso, 'denPs', green, { a0: .62, a1: 2 * PI - .62, y: 3.46, rx: [.40, 1.32], rz: [.36, .84], drop: .78, sag: .15 });
  F(torso, edging('denPse', caplet, t => [mix(.01, .99, t), .93], .022, .05, 60, p => V(0, p.y - .6, -.1)), white, [0, 0, 0], { px: 0 });
  sewn(k, torso, 'Parrow', (u, v) => caplet(u, v).add(V(0, .02, .02)), t => [mix(.03, .97, t), .84], 18, [[-.06, 0], [0, .10], [.06, 0], [.018, .015], [.018, -.07], [-.018, -.07], [-.018, .015]], white);

  links(k, torso, bend(V(-.36, 3.20, .46), V(-.26, 3.0, .74), V(-.12, 2.90, .70), 7), .040, silver);
  links(k, torso, bend(V(.36, 3.20, .46), V(.26, 3.0, .74), V(.12, 2.90, .70), 7), .040, silver);
  {
    const q = grp(torso, [0, 2.78, .70], [-.04, 0, 0], 1.05);
    for (const s of S2) for (let i = 0; i < 4; i++) F(q, ext(`denPw${s}${i}`, flip(s, [[.05, .12 - i * .05], [.26 - i * .03, .17 - i * .07], [.40 - i * .05, .10 - i * .085], [.36 - i * .05, .02 - i * .075], [.05, .04 - i * .05]]), .06 - i * .01, .01), dark, [0, 0, 0], { px: k.fine * .8 });
    F(q, cyl(.13, .13, .06, 20), hi, [0, .02, .02], { r: [PI / 2, 0, 0] });
    lamp(k, q, .11, gold, eye).position.set(0, -.02, .06);
  }
  seal(k, torso, [-.62, 3.16, .74], [-.20, -.35, .05], { len: .72, wax, n: 1, s: 1.15 });
  seal(k, torso, [-.88, 3.20, .58], [-.20, -.7, .02], { len: .62, wax, n: 1, s: 1.15 });
  seal(k, torso, [-.98, 3.42, .42], [-.5, -.8, .05], { len: .30, wax, n: 1, s: 1.1 });

  const front = robe(k, apron, 'denP0', { a0: -1.95, a1: .52, y1: .14, folds: 6, amp: .06 }, cream, fold);
  const flap = robe(k, apron, 'denP1', { a0: .78, a1: 1.95, y1: .20, dx: .14, folds: 6, amp: .06 }, cream, fold);
  robe(k, apron, 'denPg', { a0: .30, a1: 1.10, y1: .34, r1: [1.12, 1.0] }, green);
  robe(k, cape, 'denP2', { a0: 1.75, a1: 2 * PI - 1.75, y1: .16, dz: -.12, folds: 6, amp: .06 }, cream, fold);
  const LEAF = [[-.035, 0], [0, .13], [.035, 0]];
  sewn(k, apron, 'Pleaf', front(.055), t => [mix(.03, .97, t), .95], 17, LEAF, green);
  sewn(k, apron, 'Pleaf', flap(.055), t => [mix(.06, .94, t), .94], 9, LEAF, green);
  seal(k, apron, [.62, 1.10, .92], [-.30, .55, 0], { len: .50, wax, n: 2, s: 1.15 });

  A(torso, C('denPbelt', () => loft([[1.98, .53, .45], [2.0, .56, .48], [2.13, .56, .48], [2.15, .53, .45]].map(r => [...r, 0, 0, 2.3]), 40)), dark);
  F(torso, box(.44, .24, .10, .03), silver, [0, 2.09, .48], { px });
  lamp(k, torso, .19, silver, eye).position.set(0, 2.06, .56);
  links(k, apron, lin(0, 1, 4).map(t => V(.02, 1.82 - .30 * t, .62 + .10 * t)), .055, silver);
  {
    const Q = lin(-.3, 4.3, 20).map(a => V(Math.sin(a) * .13, 1.30 - .5 * 0 + Math.cos(a) * .13, .80));
    F(apron, strap('denPhook', Q, Q.map(() => V(0, 0, 1)), Q.map(p => V(p.x, p.y - 1.30, 0).normalize()), .030, .035), silver);
  }
  for (const s of S2) {
    const t = grp(grp(torso, [0, 2.0, .02], [0, s * .95, 0]), [0, -.06, .64], [-.56, 0, s * .16], 1.05);
    A(t, ext('denPhip', [[-.27, .14], [.27, .14], [.32, -.20], [.18, -.32], [-.18, -.32], [-.32, -.20]], .06, .02), f);
    F(t, ext('denPhipr', [[-.31, -.16], [.31, -.16], [.32, -.22], [.18, -.34], [-.18, -.34], [-.32, -.22]], .08, .012), gold, [0, 0, 0], { px: 0 });
    for (const x of [-.18, 0, .18]) N(t, cyl(.004, .03, .08, 6), silver, [x, .04, .06], { r: [PI / 2, 0, 0] });
  }
  for (const [a, y] of [[1.55, 1.92], [2.0, 1.92]]) {
    const q = grp(torso, [Math.sin(a) * .74, y, Math.cos(a) * .62], [0, a, 0]);
    A(q, box(.30, .38, .18, .04), 0x6b3f28);
    F(q, box(.32, .16, .20, .03), 0x80502f, [0, .11, 0]);
    N(q, ball(.03, 8), gold, [0, .04, .11]);
  }

  for (const s of S2) {
    const d = V(s * .55, .15, .82).normalize(), q = frame(torso, V(s * .74, 3.66, -.48), d, V(0, 1, 0));
    A(q, cyl(.24, .26, .34, 20), gold);
    F(q, tor(.22, .04), dark, [0, .18, 0], { r: [PI / 2, 0, 0] });
    N(q, cyl(.19, .19, .02, 18), INK, [0, .18, 0]);
    lamp(k, grp(q, [0, .19, 0], [-PI / 2, 0, 0]), .11, silver, eye);
    for (let i = 0; i < 6; i++) { const a = i / 6 * 2 * PI; F(grp(q, [0, 0, 0], [0, a, 0]), cyl(.003, .03, .12, 6), silver, [0, .10, .29], { r: [PI / 2, 0, 0], px: 0 }); }
    const X = x => s * x;
    smoke(k, cape, 'a' + s, [[X(.62), 3.10, -.86], [X(1.20), 2.86, -.88], [X(1.42), 2.48, -.70], [X(1.26), 2.08, -.60], [X(1.46), 1.72, -.52]], t => .07 + .13 * t, 0xc3c8ce);
    smoke(k, cape, 'b' + s, [[X(1.46), 1.78, -.54], [X(1.74), 1.50, -.40], [X(1.86), 1.18, -.20], [X(1.56), 1.02, -.10], [X(1.42), 1.22, -.12]], t => .20 - .10 * t, 0xa0a6ae);
    smoke(k, cape, 'c' + s, [[X(1.36), 1.90, -.62], [X(1.16), 1.44, -.62], [X(1.36), .98, -.50], [X(1.72), .74, -.30]], t => .10 + .10 * t, 0x868c95);
    for (const [x, y, z, w, c] of [[1.70, .84, -.18, .34, 0x747a84], [1.36, .66, -.02, .30, 0x5a606a], [1.86, .52, -.36, .36, 0x434852], [1.44, .44, -.42, .36, 0x343841]]) A(cape, ball(w, 16), c, [X(x), y, z], { s: [1.15, .56, .9] });
  }

  {
    const w = grip(k, b.arm[0], 'denP0', -1, V(-.78, 2.96, 0), V(-1.28, 2.46, .18), V(-1.36, 2.70, .62), V(-.34, .93, .06).normalize(), { f, hi: f, cuff: hi, R: .235, fs: 1.7 });
    F(w, cyl(.062, .062, 1.62, 14), hilt, [0, -.36, 0], { px });
    for (const y of [-1.14, -.92, -.62, -.34, .28]) F(w, cyl(.092, .092, .07, 14), gold, [0, y, 0], { px: k.fine * .8 });
    A(w, ball(.10, 14), gold, [0, -1.24, 0]);
    const q = grp(w, [0, .40, 0]);
    A(q, ext('denPcz', [[-.13, 0], [.13, 0], [.34, .30], [.30, .92], [.12, 1.04], [-.12, 1.04], [-.30, .92], [-.34, .30]], .12, .025), gold);
    N(q, ext('denPcz2', [[-.09, .06], [.09, .06], [.27, .32], [.24, .88], [.09, .97], [-.09, .97], [-.24, .88], [-.27, .32]], .15, .008), 0x8a5a34);
    for (const s of S2) {
      for (let i = 0; i < 4; i++) F(q, ext(`denPcf${s}${i}`, flip(s, [[.03 + i * .045, .74], [.10 + i * .055, .80], [.13 + i * .055, .56 - i * .02], [.07 + i * .04, .16 + i * .06], [.02 + i * .04, .30]]), .07 - i * .012, .01), i & 1 ? 0xd9a566 : gold, [0, 0, .08], { px: k.fine * .6 });
      for (const y of [.34, .56, .78]) F(q, cyl(.003, .035, .12, 6), gold, [s * .38, y, 0], { r: [0, 0, -s * PI / 2], px: k.fine * .7 });
    }
    lamp(k, q, .13, 0xe0b46c, eye).position.set(0, .72, .15);
  }
  {
    const w = grip(k, b.arm[1], 'denP1', 1, V(.78, 2.96, 0), V(1.30, 2.50, .24), V(1.14, 2.86, .66), V(-.30, -.94, .12).normalize(), { f, hi: f, cuff: hi, R: .235, fs: 1.7 });
    greatsword(k, w, 'P', { len: 2.72, wide: .19, light: 0xd9e8ee, dark: 0xa3bfcc, core: 0xbcd3dd, gold, hilt, eye, span: 1.05 });
    for (const [x, y] of [[-.07, .62], [.07, .74]]) N(w, ball(.045, 10), 0xc22a2a, [x, y, .08], { s: [1, 1.6, .5] });
  }
  return b.root;
};

const wingedHelm = (k, g, { f, gold, eye, white }) => {
  const { A, F, N, grp } = k;
  A(g, C('denCh', () => loft([[-.36, .20, .22, 0], [-.18, .24, .265, 0], [.04, .255, .285, -.005], [.18, .24, .27, -.015], [.30, .185, .21, -.03], [.385, .09, .11, -.04], [.40, .03, .04, -.04]].map(r => [...r, 0, 2.3]), 36)), f);
  F(g, box(.06, .05, .30, .015), f, [0, .385, -.02]);
  lamp(k, g, .045, gold, gold).position.set(0, .235, .235);
  for (const s of S2) {
    const m = grp(g, [0, -.02, .315], [-.04, s * .52, 0]);
    A(m, ext('denCm' + s, flip(s, [[0, .02], [.20, .03], [.20, -.28], [.0, -.38]]), .06, .012), f);
    for (let i = 0; i < 3; i++) N(m, ext('denCs', LINE.map(([x, y]) => [x * .026, y * .21]), .02, .003), INK, [s * (.035 + i * .052), -.17 + i * .012, .042]);
    const e = grp(g, [s * .115, .055, .262], [-.06, s * .42, 0]);
    N(e, ext('denCe' + s, flip(s, [[-.10, -.045], [-.09, .01], [.09, .065], [.11, .02], [.03, -.045]]), .03, .004), INK);
    N(e, ext('denCi' + s, flip(s, [[-.075, -.028], [-.06, .005], [.075, .044], [.085, .018], [.02, -.028]]), .05, .004), eye, [0, 0, .004], { e: 1 });
    N(e, ext('denCj' + s, flip(s, [[-.03, -.010], [-.02, .006], [.045, .026], [.05, .012]]), .06, .002), 0xffd0c0, [0, 0, .004], { e: 1 });
    F(g, box(.22, .05, .07, .015), f, [s * .115, .135, .25], { r: [-.1, s * .42, s * .24], px: k.px * .7 });
    A(g, ext('denCrod', [[-.05, -.34], [.05, -.34], [.06, .10], [.045, .62], [.0, 1.16], [-.045, .62], [-.06, .10]], .045, .012), gold, [s * .275, .02, -.02], { r: [-.10, s * .5, -s * .05], px: k.px * .8 });
    for (let i = 0; i < 8; i++) {
      const t = i / 7, q = grp(g, [s * (.30 + .05 * t), .20 + .68 * t, -.05 - .08 * t], [-.10, s * .25, -s * mix(1.05, .22, t ** .8)]);
      q.scale.set(1, .26 + .20 * Math.sin(t * 2.2), 1);
      F(q, ext('denCf', [[-.045, 0], [-.062, .55], [0, 1], [.062, .60], [.045, 0]], .025, .008), white, [0, 0, -.006 * i], { px: k.fine * .8 });
    }
  }
};
const KNIGHT = { f: 0x246b52, hi: 0x3c8f70, gold: 0xc7964a, white: 0xeee8da, silver: 0xa3acb6, eye: 0xff2a2a, linen: 0xcfb98d, fold: 0xa48d66, trim: 0x8f3528, rope: 0x86707a, dark: 0x3a3f4a };

const champion = px => {
  const P = KNIGHT, { f, hi, gold, white, silver, eye, linen, fold, trim, rope: cordC, dark } = P;
  const b = hero(P, { px, belt: 0x4a3a34, collar: 0, reach: .5, swing: [.12, .10], tall: 5.4, top: 4.6, padR: [f, gold, { rim: gold }], padL: [f, gold, { rim: gold }], pad: [1.34, 1.12, 1.18] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  sunrise(k, torso, 'denC', B, 2.96, white, 7, .92, .16);
  lamp(k, torso, .13, white, eye).position.set(0, 2.84, .60);
  gorget(k, torso, 'denC', f, gold, { s: .96 });
  b.head.position.y = 3.66;
  wingedHelm(k, b.head, { f, gold, eye, white });
  const TOOTH = [[-.05, 0], [0, .085], [.05, 0]];
  const vest = tunic(k, torso, 'denCt', linen, { open: .92, low: 2.14, bend: 1.1, y0: 3.16 });
  sewn(k, torso, 'Ctooth', vest, t => [mix(.255, .478, t), .07], 11, TOOTH, trim, 2.0);
  sewn(k, torso, 'Ctooth', vest, t => [mix(.522, .745, t), .07], 11, TOOTH, trim, -2.0);
  const hem = (g, S, e, n = 11) => { for (const s of e) sewn(k, g, 'Ctooth', S(.05), t => [s ? .97 : .03, mix(.10, .96, t)], n, TOOTH, trim, s ? PI / 2 : -PI / 2); };
  hem(apron, robe(k, apron, 'denC0', { a0: -.46, a1: .50, y1: .34, r1: [1.16, 1.12], folds: 9, amp: .05 }, linen, fold), [0, 1]);
  hem(apron, robe(k, apron, 'denC1', { a0: -1.95, a1: -.92, y1: .24, dx: -.16, folds: 7, amp: .07 }, linen, fold), [1]);
  hem(apron, robe(k, apron, 'denC2', { a0: .92, a1: 1.95, y1: .24, dx: .16, folds: 7, amp: .07 }, linen, fold), [0]);
  robe(k, cape, 'denC3', { a0: 1.78, a1: 2 * PI - 1.78, y1: .22, dz: -.10 }, linen, fold);

  for (const [i, y] of [[0, 2.14], [1, 2.05]]) cordage(k, torso, 'C' + i, lin(-PI, PI, 64).map(a => V(Math.sin(a) * .575, y + .02 * Math.cos(a * 2 + i), Math.cos(a) * .495)), .042, cordC);
  for (const [i, x, l] of [[0, .40, .62], [1, .52, .74]]) {
    cordage(k, apron, 'Ct' + i, bend(V(x, 2.10, .50), V(x + .02, 1.80, .72), V(x + .03, 2.06 - l, .84), 16), .040, cordC);
    const q = grp(apron, [x + .03, 2.02 - l, .85], [-.2, 0, .04]);
    F(q, cyl(.065, .065, .17, 14), gold, [0, 0, 0], { px: k.px * .7 });
    F(q, cyl(.055, .09, .20, 12), 0x6a4a44, [0, -.17, 0]);
  }
  links(k, torso, bend(V(-.60, 2.12, .12), V(-.30, 1.84, .92), V(.62, 2.12, .24), 17), .045, silver);
  links(k, torso, bend(V(-.46, 3.26, .30), V(-.50, 2.92, .92), V(-.20, 2.62, .74), 11), .040, dark);
  links(k, torso, bend(V(.46, 3.26, .30), V(.30, 2.70, .98), V(-.20, 2.62, .74), 12), .040, dark);
  badge(k, torso, 'den', [-.20, 2.48, .74], .34, { shape: 'cross', c: silver, in: dark });

  {
    const q = grp(apron, [-.56, 1.40, .86], [-.22, -.42, -.26], 1.25);
    book(k, q, 'denC', [0, 0, 0], { c: 0x6b3029, trim: gold, emblem: 'den' });
    links(k, q, bend(V(-.30, .10, .10), V(0, -.02, .16), V(.30, -.20, .10), 9), .035, dark);
    links(k, q, bend(V(.10, .62, .0), V(.06, .10, .16), V(-.10, -.34, .10), 13), .035, dark);
  }
  for (const s of S2) {
    const t = grp(grp(torso, [0, 1.98, .0], [0, s * 1.35, 0]), [0, -.10, .70], [-.42, 0, 0], 1.05);
    A(t, ext('denChip', [[-.24, .16], [.24, .16], [.28, -.24], [.14, -.36], [-.14, -.36], [-.28, -.24]], .06, .02), f);
  }

  b.pads.forEach((p, i) => {
    for (let j = 0; j < 6; j++) {
      const ts = lin(0, 1, 8), Q = ts.map(t => padAt(mix(1.12, .10 + j * .13, t), mix(.24, .22 - j * .085, t) - .05 * Math.sin(t * 3), .035)), Z = Q.map(q => V(q.x, .1, q.z).normalize());
      const D = Q.map((q, n) => Q[Math.min(n + 1, 8)].clone().sub(Q[Math.max(n - 1, 0)]).cross(Z[n]).normalize());
      F(p, strap('denCpw' + j, Q, D, Z, t => .026 + .018 * t, .035), white, [0, 0, 0], { px: k.fine * .6 });
    }
    for (const y of [.36, .22, .06, -.10, -.24]) N(p, ball(.028, 8), 0xf0d49a, padAt(1.5, y, .06).setX(.05).toArray());
    if (!i) onPad(k, p, 'den', silver, .24, .95, -.14);
  });
  F(b.pads[0], ext('denCst', [[-.05, -.42], [.05, -.42], [.08, .10], [.05, .20], [.07, .30], [0, .40], [-.07, .30], [-.05, .20], [-.08, .10]], .09, .02), white, [.52, .10, .16], { r: [0, PI / 2 - .3, 0] });

  F(b.leg[1].shin.children[0], edging('denCsh', b.leg[1].skin, t => [mix(.24, .76, t), .04], .04, .045, 24), gold);
  halo(k, b.knee[1], [0, .02, .19], .15, gold, 9, .07, { w: .03 });
  lamp(k, b.knee[1], .12, 0xe0b35c, eye).position.set(0, .0, .20);
  kneeRim(k, b, 0, 'denC', hi);
  {
    const p = b.leg[0].skin(.44, .45), n = V(p.x, 0, p.z).normalize();
    seal(k, b.leg[0].shin.children[0], p.addScaledVector(n, .05).toArray(), [0, Math.atan2(n.x, n.z), .12], { len: .42, n: 1, wax: 0x8f2a24, paper: 0xb9a57c });
  }

  {
    const wr = V(-1.30, 2.02, .22), w = grip(k, b.arm[0], 'denC0', -1, V(-.78, 2.96, 0), V(-1.18, 2.48, -.02), wr, V(-.50, -.62, .60).normalize(), { f, hi, cuff: gold, R: .24, fs: 1.6 });
    greatsword(k, w, 'C', { len: 2.35, wide: .16, light: 0x9a86ea, dark: 0x5a45b4, core: 0xd2c6ff, gold, hilt: 0x2b2f38, eye: 0x9a6aff });
    const q = frame(b.arm[0], V(-1.30, 2.26, .30), V(-.14, -1, .28).negate(), V(-.45, 0, .9));
    mark(k, q, 'den', .26, white, [0, 0, .04]);
  }
  {
    const wr = V(1.30, 2.02, .22), el = V(1.18, 2.48, -.02), d = V(.16, -.80, .58).normalize();
    arm(k, b.arm[1], 'denC1', 1, V(.78, 2.96, 0), el, wr, V(1, .1, .1), { ...PD, f, hi, cuff: gold, R: .24, fs: 1.6 });
    const ax = wr.clone().sub(el).normalize(), X = ax.clone().cross(V(0, 0, 1)).normalize(), Z = X.clone().cross(ax);
    cordage(k, b.arm[1], 'Cw', lin(0, 5 * PI, 44).map(a => el.clone().addScaledVector(ax, .16 + a * .012).addScaledVector(X, Math.cos(a) * .27).addScaledVector(Z, Math.sin(a) * .27)), .030, 0xa58f8a);
    const u = frame(b.arm[1], wr.clone().add(V(.02, -.36, .26)), d, V(0, .5, .8));
    u.scale.setScalar(1.12);
    A(u, cyl(.15, .15, .50, 18), gold, [0, -.10, 0]);
    N(u, cyl(.125, .125, .44, 16), 0x3fe0ea, [0, .34, 0], { e: 1 });
    for (let i = 0; i < 4; i++) F(u, tor(.13, .026), 0x1f8fa0, [0, .20 + i * .095, 0], { r: [PI / 2, 0, 0], px: k.fine * .6 });
    for (const x of S2) F(u, box(.05, .52, .10, .015), gold, [x * .155, .34, 0]);
    A(u, cyl(.17, .16, .28, 18), dark, [0, .70, 0]);
    F(u, cyl(.13, .15, .12, 18), gold, [0, .88, 0]);
    N(u, cyl(.085, .085, .02, 14), INK, [0, .945, 0]);
    F(u, box(.10, .13, .26, .02), 0x23262f, [0, -.18, -.20], { r: [-.25, 0, 0] });
  }
  {
    const q = frame(b.arm[1], V(1.68, 2.26, -.10), V(-.05, 1, 0), V(.96, .05, -.26)), o = [[-.50, .98], [0, 1.16], [.50, .98], [.56, .20], [.40, -.66], [0, -1.10], [-.40, -.66], [-.56, .20]];
    A(q, ext('denCsh1', o, .10, .03), gold);
    F(q, ext('denCsh2', o.map(([x, y]) => [x * .84, y * .88]), .15, .01), f, [0, 0, .01], { px: 0 });
    for (const s of S2) for (let i = 0; i < 6; i++) F(q, ext(`denCsw${s}${i}`, flip(s, [[.06, .44 - i * .10], [.34 - i * .02, .72 - i * .15], [.40 - i * .035, .56 - i * .16], [.06, .34 - i * .10]]), .05, .01), white, [0, 0, .10], { px: k.fine * .7 });
    lamp(k, q, .22, gold, eye).position.set(0, .16, .13);
  }
  return b.root;
};

const LORD = { f: 0x173c34, hi: 0x2f7a66, gold: 0xb67c3c, pale: 0xe0b46c, white: 0xe2e8e6, silver: 0xa3b0bc, red: 0x9a2420, bone: 0xd9cba3, cloth: 0x1d6b34, eye: 0xff8a2a };
const star = (n, a, b) => lin(0, 2 * PI, n * 2).slice(0, -1).map((t, i) => { const r = i & 1 ? b : i % 4 ? a * .56 : a; return [Math.sin(t) * r, Math.cos(t) * r]; });

const lord = px => {
  const { f, hi, gold, pale, white, red, bone, cloth, eye } = LORD;
  const b = hero(LORD, { px, belt: 0x5e1a1c, padR: 0, padL: 0, size: 1.22, look: 3.72, tall: 5.7, ARM: [.88, 2.94, 0], swing: [.06, .10] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  for (const i of [0, 1]) {
    const y = 2.34 - i * .14;
    A(torso, C('denLbelly' + i, () => loft([[y - .15, .40, .33], [y - .12, .435, .365], [y - .02, .45, .38], [y + .01, .42, .35]].map(r => [...r, .03, 0, 2.5]), 40)), f, [0, 0, 0], { px: px * .8 });
  }
  {
    const S = (t, v) => B(mix(-1.15, 1.15, t), 2.80 - .10 * Math.cos(mix(-1.15, 1.15, t) * 1.4) + v);
    F(torso, edging('denLband', S, t => [t, 0], .055, .05, 30), gold, [0, 0, 0], { px: px * .8 });
    for (let i = 0; i < 7; i++) {
      const t = .14 + i * .12, p = S(t, 0), a = mix(-1.15, 1.15, t);
      if (i != 3) F(grp(torso, [p.x * 1.08, p.y, p.z + .05 * Math.cos(a)], [0, a, 0]), box(.09, .13, .05, .015), i & 1 ? 0x7c1a1f : 0xb98746);
    }
    sunrise(k, torso, 'denL', B, 2.60, white, 5, .44, .02);
    lamp(k, torso, .15, gold, eye).position.set(0, 2.66, .62);
  }
  A(torso, lathe('denLcollar', [[.30, -.16], [.46, -.08], [.43, .10], [.47, .28], [.44, .31], [.37, .18], [.32, 0]], 40), f, [0, 3.14, -.05], { r: [.24, 0, 0] });
  F(torso, tor(.455, .028), gold, [0, 3.42, .025], { r: [PI / 2 + .24, 0, 0] });
  b.head.position.set(0, 3.76, .09);
  b.head.scale.setScalar(1.24);
  b.face({ skin: 0xd9ab8b, shade: 0x8c5a44, hair: 0xd6cba4, beard: 0xc9bc92, brow: 0xa3946a, lean: 1, iris: 0x3f8f6a });
  {
    const h = grp(torso, [0, 3.94, -.34], [-.06, 0, 0], 1.08), n = 48;
    const Q = new T.CatmullRomCurve3([[-.30, -.10], [-.50, .32], [-.46, .52], [-.26, .74], [0, .96], [.26, .74], [.46, .52], [.50, .32], [.30, -.10]].map(p => V(...p, 0)), false, 'catmullrom', .25).getPoints(n);
    const D = Q.map((p, j) => Q[Math.min(j + 1, n)].clone().sub(Q[Math.max(j - 1, 0)]).normalize());
    A(h, strap('denLarch', Q, D.map(() => V(0, 0, 1)), D.map(d => V(-d.y, d.x, 0)), .055, .07), gold);
    for (let i = 0; i < 11; i++) {
      const j = Math.round(mix(5, 43, i / 10)), o = V(-D[j].y, D[j].x, 0), l = i == 5 ? .42 : i & 1 ? .20 : .32;
      F(grp(h, Q[j].clone().addScaledVector(o, .06).toArray(), [0, 0, Math.atan2(o.y, o.x) - PI / 2]), cyl(.003, .042, l, 8), gold, [0, l / 2, 0], { px: px * .7 });
    }
  }
  plate(k, torso, -1, [-.86, 3.08, -.02], [0, .12, .30], [1.42, 1.16, 1.24], f, gold, { rim: gold, fan: [gold, pale] });
  plate(k, torso, 1, [.86, 3.08, -.02], [0, -.12, .30], [1.42, 1.16, 1.24], f, gold, { rim: gold, badge: white });
  {
    const w = grip(k, b.arm[0], 'denL0', -1, V(-.88, 2.94, 0), V(-1.24, 2.42, .12), V(-1.32, 2.02, .50), V(-.62, -.64, .34).normalize(), { f, hi, R: .235, fs: 1.6, cuff: gold });
    sword(k, w, 'denL', { len: 2.75, w0: .155, blade: 0x7f9aa6, edge: 0xdff3f4, guard: gold, grip: 0x23262f, core: 0x1f9fae });
  }
  {
    arm(k, b.arm[1], 'denL1', 1, V(.88, 2.94, 0), V(1.28, 2.46, .20), V(1.50, 2.34, .62), V(.8, .3, .3), { ...PD, R: .235, fs: 1.6, f, hi });
    const q = frame(b.arm[1], V(1.66, 2.36, .96), V(.10, 1, -.10), V(.40, .06, .92));
    const o = [[-.52, .72], [-.20, .80], [0, .90], [.20, .80], [.52, .72], [.56, .10], [.42, -.55], [0, -1.10], [-.42, -.55], [-.56, .10]], inner = m => o.map(([x, y]) => [x * m, (y + .08) * m - .08]);
    A(q, ext('denLsh1', o, .07, .03), gold);
    F(q, ext('denLsh2', inner(.86), .12, .01), red);
    A(q, ext('denLsh3', inner(.72), .14, .01), 0x6b171b, [0, 0, 0], { px: 0 });
    const h = grp(q, [0, .08, .08]);
    halo(k, h, [0, 0, 0], .24, gold, 12, .15, { w: .03 });
    lamp(k, h, .15, gold, eye).position.z = .02;
    for (const s of S2) for (let i = 0; i < 4; i++) F(q, ext('denLfe' + i, [[0, 0], [.05, -.10], [.02, -.42 + i * .05], [-.05, -.30 + i * .05]], .03, .01), pale, [s * (.07 + i * .085), -.30 + i * .07, .08], { r: [0, s < 0 ? PI : 0, s * (.10 + i * .10)], px: k.fine * .8 });
    for (let i = 0; i < 8; i++) { const [x, y] = o[i < 5 ? i : i + 1]; N(q, ball(.024, 8), 0xf0d49a, [x * .93, y * .93, .07]); }
  }
  square(k, grp(torso, [.12, 2.01, .43]), .15, .12, .045, .06, gold);
  ribbon(k, apron, 'denLbelt', bend(V(.12, 1.96, .44), V(.20, 1.40, .62), V(.10, .92, .56), 10), .05, 0x6b1a1c);
  A(torso, box(.16, .46, .24, .04), 0x23262f, [-.50, 1.62, .22], { r: [-.1, -.4, -.05] });
  F(torso, box(.18, .10, .26, .03), gold, [-.50, 1.82, .22], { r: [-.1, -.4, -.05] });
  for (const s of S2) {
    const S = o => (u, v) => {
      const a = s * mix(s > 0 ? .92 : .42, 1.80, u), r = mix(.46, .98, v ** 1.1);
      return V(Math.sin(a) * r + s * .10 * v, 1.98 - 1.66 * v + .16 * v * u, Math.cos(a) * r * .92 + .08 * Math.sin(u * 9 + v * 2) * v + o);
    };
    A(apron, shell('denLcoat' + s, S(0), 40, 24, .03), bone);
    F(apron, edging('denLhemS' + s, S(.02), t => [.02, t], .035, .05, 24), gold, [0, 0, 0], { px: k.fine * .8 });
    F(apron, edging('denLhemB' + s, S(.02), t => [t, .975], .035, .05, 34), gold, [0, 0, 0], { px: k.fine * .8 });
  }
  flow(k, cape, 'denL', { x0: -.85, x1: .95, y: 3.05, z: -.50, len: 2.80, dx: .10, wide: 2.25, lift: .35, out: .10, folds: 3.1, amp: .22, curl: .85 }, cloth, bone);
  b.knee.forEach((m, i) => {
    F(b.leg[i].shin.children[0], edging('denLknee' + i, b.leg[i].skin, t => [mix(.05, .95, t), .05], .035, .05, 34), gold);
    F(m, ext('denLstar', star(8, .16, .045), .03, .008), white, [0, 0, .20], { px: k.fine * .7 });
  });
  return b.root;
};

export const HEROES = { master, hunter, priest, champion, lord };
