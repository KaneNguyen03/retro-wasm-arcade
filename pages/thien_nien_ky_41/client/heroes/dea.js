import { box, cyl, ball, tor, ext } from '../kit4.js';
import { V, lin, mix, nrm, padAt, shell, strap, DARK } from '../marine.js';
import { lamp, tint } from '../classes.js';
import { hero, gravis } from '../body.js';
import { PI, S2, arm, basis, bend, edging, frame, halo, hose, parchment, ribbon, rope, skin, sunrise } from '../suits.js';
import { PD, chain } from '../crew.js';
import { beard, fur, gorget, hair, kneeRim, mark, shinBand, wrap, cut } from '../gear.js';

const EDGE = 0x7fb0c8, RIM = 0x557d94, SLATE = 0x454e60, SILVER = 0xa9b6c2, IRON = 0x6f7783, GOLD = 0xc9924a, RED = 0x5f1c20, RUST = 0x9c443a, HIDE = 0x6b5239, TEAL = 0x2c6675, WHITE = 0xe6e9ee, BONE = 0xd6c59a;
const BLACK = { f: 0x333a49, hi: RIM, gold: GOLD, white: WHITE, silver: SILVER, eye: 0xff5a3a };
const SLAB = { f: BLACK.f, hi: SLATE, cuff: BLACK.f }, BARE = { f: SILVER, hi: IRON, cuff: SILVER };
const bar = (w, h, d, b = .02) => ext('deaBar' + [w, h, d, b], [[b - w / 2, b - h / 2], [w / 2 - b, b - h / 2], [w / 2 - b, h / 2 - b], [b - w / 2, h / 2 - b]], d - 2 * b, b);
const flip = (s, q) => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q;
const inset = (q, m) => { const c = q.reduce((a, p) => [a[0] + p[0] / q.length, a[1] + p[1] / q.length], [0, 0]); return q.map(([x, y]) => [c[0] + (x - c[0]) * m, c[1] + (y - c[1]) * m]); };

const panel = (k, g, id, q, d, c, rim = EDGE, m = .86, o = {}) => {
  k.F(g, ext('dea' + id, q, d, .010), c, [0, 0, 0], o);
  k.N(g, ext('dea' + id + 'e', inset(q, .97), d + .024, .004), rim);
  k.N(g, ext('dea' + id + 'i', inset(q, m), d + .044, .004), c);
};
const oblong = (w, h, c = .04) => [[-w + c, -h], [w - c, -h], [w, -h + c], [w, h - c], [w - c, h], [-w + c, h], [-w, h - c], [-w, -h + c]];

const suit = (make, o) => {
  const b = make(BLACK, { collar: 0, backpack: 0, belt: BLACK.f, ...o });
  for (const l of b.leg) { tint(l.thigh, [RIM, SLATE]); tint(l.foot, [RIM, SLATE]); }
  for (const m of b.torso.children) if (m.geometry == box(.30, .07, .06, .02)) m.visible = false;
  return b;
};
const seam = (b, id, path, w = .013, n = 30, c = EDGE) => b.k.N(b.torso, edging('deaSeam' + id, (t, v) => { const [a, y] = path(t); return b.B(a, y + v); }, t => [t, 0], w, .018, n), c);
const belly = (b, id) => {
  const { k, torso } = b, S = (u, v) => { const a = mix(-.86, .86, u); return V(Math.sin(a) * .47, mix(2.40, 2.05, v), .03 + Math.cos(a) * mix(.47, .40, v)); };
  k.A(torso, skin('deaBelly' + id, S, 22, 10, .03), BLACK.f);
  for (const v of [.10, .92]) k.N(torso, edging('deaBellyRim' + id + v, S, t => [mix(.04, .96, t), v], .013, .045, 22), EDGE);
  for (const s of S2) for (const i of [0, 1]) hose(k, torso, V(s * (.44 - i * .04), 2.44, .20 - i * .16), V(s * (.56 - i * .04), 2.24, .24 - i * .16), V(s * (.42 - i * .04), 2.04, .20 - i * .16), .055, [DARK, IRON], 8);
};
const buckle = (k, g, y, z) => {
  const q = k.grp(g, [0, y, z]);
  panel(k, q, 'Buckle', oblong(.25, .16), .10, BLACK.f, EDGE, .90, { px: k.px });
  k.N(q, tor(.085, .012), EDGE, [0, 0, .068]);
};
const pouch = (k, g, p, r, s = 1) => {
  const q = k.grp(g, p, r, s);
  k.F(q, bar(.27, .32, .14, .035), HIDE, [0, 0, 0], { px: k.px });
  k.F(q, bar(.29, .15, .16, .03), 0x8a6e50, [0, .10, .005]);
  k.N(q, ball(.022, 8), SILVER, [0, .055, .09]);
};
const grenade = (k, g, p, r, round, s = 1) => {
  const q = k.grp(g, p, r, s);
  if (round) k.F(q, ball(.115, 16), IRON);
  else { k.F(q, cyl(.095, .095, .21, 14), IRON); for (const y of [-.055, 0, .055]) k.N(q, cyl(.103, .103, .022, 14), DARK, [0, y, 0]); }
  k.F(q, cyl(.05, .06, .09, 12), SILVER, [0, .145, 0]);
  k.F(q, bar(.04, .20, .03, .01), round ? GOLD : SILVER, [.03, .10, .10], { r: [-.15, 0, 0], px: k.fine * .7 });
};
const RUNE = [[[-.022, .04], [-.008, .04], [-.008, -.04], [-.022, -.04]], [[-.03, .04], [.03, .04], [.03, .026], [-.03, .026]], [[-.03, .007], [.03, .007], [.03, -.007], [-.03, -.007]], [[.008, .04], [.022, .04], [.022, -.04], [.008, -.04]], [[-.03, -.026], [.03, -.026], [.03, -.04], [-.03, -.04]]];
const SIGN = [[0, 1], [1, 3], [0, 2, 3], [2, 0], [1, 4], [3, 4, 2]];
const runes = (k, g, n, m, at, s = 1, c = TEAL) => {
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    if ((i * 7 + j * 5) % 11 == 3) continue;
    const { p, z, up } = at((i + .5) / n, (j + .5) / m), x = up.clone().cross(z).normalize(), q = basis(g, p, x, z.clone().cross(x), z);
    q.scale.setScalar(s);
    for (const e of SIGN[(i * 5 + j * 3 + i * j) % SIGN.length]) k.N(q, ext('deaRune' + e, RUNE[e], .014, .003), c);
  }
};
const padRunes = (k, pad, n = 11, m = 5, s = 1.15) => runes(k, pad, n, m, (u, v) => {
  const S = (a, y) => padAt(mix(-1.25, 1.35, a), mix(.30, -.20, y), .034), z = nrm(S, u, v, 1);
  if (z.dot(S(u, v)) < 0) z.negate();
  return { p: S(u, v), z, up: V(0, 1, 0) };
}, s);

const tank = (b, id, { p = [0, 3.50, -.62], half = .72, r = .33, tilt = 0, turn = 0 } = {}) => {
  const { k, torso } = b, { A, F, N, grp } = k, q = b.pack = grp(torso, p, [0, turn, tilt]), { f } = BLACK;
  A(q, bar(.92, .92, .42, .08), f, [0, -.42, .02]);
  A(q, cyl(r, r, half * 2, 32), f, [0, 0, 0], { r: [0, 0, PI / 2] });
  for (const s of S2) { A(q, ball(r, 24), f, [s * half, 0, 0]); N(q, tor(r, .016), EDGE, [s * half, 0, 0], { r: [0, PI / 2, 0] }); }
  const S = (u, v) => { const a = mix(-1.0, 1.15, v); return V(mix(-1, 1, u) * half * .92, Math.cos(a) * (r + .03), Math.sin(a) * (r + .03)); };
  const c = pt => V(pt.x, 0, 0);
  A(q, skin('deaTank' + id, S, 24, 14, .035, c), f);
  for (const v of [.06, .94]) N(q, edging('deaTankE' + id + v, S, t => [mix(.03, .97, t), v], .012, .045, 20, c), EDGE);
  for (const u of [.03, .34, .66, .97]) N(q, edging('deaTankS' + id + u, S, t => [u, mix(.06, .94, t)], .012, .045, 14, c), EDGE);
  for (const u of [.08, .92]) for (const v of [.14, .86]) N(q, ball(.022, 8), SILVER, S(u, v).add(V(0, .03, v > .5 ? .03 : 0)).toArray());
  for (const s of S2) F(q, bar(.18, .09, .16, .02), SLATE, [s * .30, r + .07, .06]);
  return q;
};
const sensor = (k, g, p, { r = [0, 0, 0], s = 1, side = 1, green = 0, high = .18 } = {}) => {
  const q = k.grp(g, p, r, s), { A, F, N, grp } = k, f = BLACK.f;
  A(q, cyl(.085, .11, high + .16, 16), IRON, [0, high / 2 - .04, 0]);
  F(q, cyl(.13, .13, .06, 16), SLATE, [0, .02, 0]);
  const h = grp(q, [0, high + .26, 0]), o = flip(side, [[-.42, -.10], [-.26, -.26], [.12, -.26], [.20, -.08], [.44, -.05], [.44, .20], [.30, .30], [-.34, .26], [-.42, .16]]);
  A(h, ext('deaSen' + side, o, .46, .02), f);
  F(h, ext('deaSenE' + side, o, .05, .008), EDGE, [0, 0, .23], { px: 0 });
  N(h, ext('deaSenF' + side, inset(o, .90), .05, .006), 0x4c4a48, [0, 0, .245]);
  const lens = (x, y, R, c) => { F(h, cyl(R, R, .06, 20), SILVER, [side * x, y, .28], { r: [PI / 2, 0, 0], px: k.fine * .8 }); N(h, cyl(R * .76, R * .76, .07, 18), 0x15161c, [side * x, y, .283], { r: [PI / 2, 0, 0] }); N(h, ball(R * .60, 12), c, [side * x, y, .31], { e: 1, s: [1, 1, .5] }); N(h, ball(R * .18, 8), 0xffffff, [side * x - R * .2, y + R * .25, .31 + R * .28], { e: 1 }); };
  lens(-.24, .08, .105, 0xc23a2c);
  lens(-.05, .16, .052, 0xc23a2c);
  lens(-.04, .03, .052, 0xc23a2c);
  if (green) { N(h, bar(.15, .26, .05, .02), SILVER, [side * .22, .09, .27]); N(h, bar(.10, .21, .06, .015), 0x3fae4a, [side * .22, .09, .275], { e: 1 }); }
  else lens(.24, .10, .115, 0xe09a35);
  F(h, cyl(.085, .085, .06, 18), SILVER, [side * -.18, -.14, .28], { r: [PI / 2, 0, 0], px: k.fine * .8 });
  for (const x of [-.03, 0, .03]) N(h, bar(.014, .10, .02, .003), 0x15161c, [side * -.18 + x, -.14, .315]);
  return h;
};
const aerial = (k, g, p, r, l) => {
  const q = k.grp(g, p, r);
  k.F(q, cyl(.045, .05, .10, 10), SILVER, [0, .03, 0]);
  k.F(q, cyl(.030, .030, .05, 10), IRON, [0, .10, 0]);
  k.F(q, cyl(.010, .024, l, 8), 0x4a4e58, [0, .12 + l / 2, 0]);
};
const hold = (b, i, id, el, H, D, o = {}) => {
  const q = { ...PD, ...SLAB, ...o }, s = S2[i], d = H.clone().sub(el).normalize(), wr = H.clone().addScaledVector(d, -(q.ho * q.fs * .9 + .05));
  const J = b.joints.ARM;
  arm(b.k, b.arm[i], 'dea' + id, s, V(s * J[0], J[1], J[2]), el, wr, d.clone().cross(D).multiplyScalar(-s), q);
  return { wr, d, w: frame(b.arm[i], H, D, V(0, 0, 1)) };
};
const headset = (k, h, s) => {
  k.F(h, bar(.05, .20, .13, .02), 0x23262f, [s * .200, .0, -.02]);
  k.F(h, cyl(.05, .05, .04, 14), SILVER, [s * .228, .02, -.02], { r: [0, 0, PI / 2], px: k.fine * .8 });
  k.F(h, bar(.035, .035, .14, .01), SILVER, [s * .195, -.09, .06], { r: [.35, 0, 0], px: k.fine * .8 });
};
const redKnee = (k, b, i, z) => {
  const S = (u, v) => { const a = mix(-1.05, 1.05, u), y = mix(.17, -.20, v), R = Math.sqrt(1 - (y / .33) ** 2); return V(Math.sin(a) * z[0] * R, y, z[1] + Math.cos(a) * z[2] * R); }, c = p => V(0, p.y, z[1]);
  k.F(b.knee[i], skin('deaKnee' + z, S, 18, 10, .035, c), RED);
  for (const v of [.05, .95]) k.N(b.knee[i], edging('deaKneeE' + z + v, S, t => [mix(.05, .95, t), v], .013, .045, 18, c), RUST);
  mark(k, b.knee[i], 'dea', .30, WHITE, [0, -.01, z[1] + z[2] + .035]);
};
const hipPlates = (k, b, w, z) => { for (const s of S2) panel(k, k.grp(b.torso, [s * w, 1.84, z], [-.08, s * .95, s * .24]), 'Hip', [[-.20, .20], [.20, .20], [.24, -.16], [.12, -.30], [-.12, -.30], [-.24, -.16]], .05, BLACK.f, EDGE, .90, { px: k.px }); };

const soldier = px => {
  const b = suit(gravis, { px, swing: [.10, .05], look: 3.62, tall: 5.5, padR: [BLACK.f, SLATE, { rim: SLATE }], padL: [SILVER, 0xc6d0d8, { rim: 0xc6d0d8 }] });
  const { k, torso, A, F, N, grp } = b, { f } = BLACK;
  b.head.position.y += .02;
  b.head.rotation.set(.04, -.34, 0);
  b.face({ skin: 0x8a5a45, shade: 0x46281f, brow: 0x6a5a54, lean: 1, iris: 0x3a2a20 });
  cut(k, b.head, 'deaSo', [0x8f969c, 0xaab1b6, 0xc9cfd3, 0xe4e8ea], { line: .19 });
  headset(k, b.head, 1);
  N(torso, cyl(.21, .27, .30, 20), DARK, [0, 3.10, .08]);
  sunrise(k, torso, 'deaSo', b.B, 2.70, 0xc9d8de, 6, .70, .30);
  { const l = lamp(k, torso, .15, GOLD); l.position.set(0, 2.66, .74); F(torso, bar(.34, .07, .07, .02), GOLD, [0, 2.88, .73]); F(torso, bar(.24, .06, .07, .02), GOLD, [0, 2.47, .72]); }
  buckle(k, torso, 2.02, .50);
  grenade(k, torso, [-.42, 1.98, .44], [0, -.5, 0], 0);
  grenade(k, torso, [.40, 2.00, .46], [0, .4, 0], 0);
  grenade(k, torso, [.60, 1.96, .32], [0, .8, 0], 0);
  hipPlates(k, b, .62, .10);
  tank(b, 'So', { p: [0, 3.72, -.74], half: .82, r: .37 });
  {
    const h = sensor(k, b.pack, [.34, .38, .02], { r: [.04, -.12, .04], s: 1.08, high: .30 });
    aerial(k, h, [-.30, .28, .05], [0, 0, .06], .42);
    aerial(k, h, [-.12, .28, .0], [0, 0, .05], .28);
    hose(k, h, V(.30, -.08, .10), V(.34, -.52, .16), V(.04, -.36, .08), .028, [RUST, RED], 12);
  }
  {
    const q = b.pads[0], S = (a0, a1, y0, y1) => (u, v) => padAt(mix(a0, a1, u), mix(y0, y1, v), .030);
    F(q, shell('deaSoYellow', S(.62, 1.50, .33, -.18), 14, 10, .022), 0xe8ad24);
    F(q, shell('deaSoWhite', S(.30, .56, .30, -.10), 8, 10, .022), WHITE);
  }
  padRunes(k, b.pads[1]);
  { const m = grp(b.pads[1], padAt(.55, .06, .06).toArray()); m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - .55); lamp(k, m, .11, GOLD); F(m, bar(.34, .06, .05, .015), GOLD, [0, .16, 0]); }
  {
    const { wr, d, w } = hold(b, 0, 'So0', V(-1.24, 2.46, .20), V(-.30, 2.30, .98), V(.30, .90, .30).normalize(), { r: .18, R: .26, fs: 1.7 });
    F(w, cyl(.055, .055, .50, 12), IRON);
    F(w, ball(.10, 14), SILVER, [0, .28, 0]);
    F(w, bar(.18, .16, .20, .03), IRON, [0, -.28, 0]);
    const u = frame(b.arm[0], wr.clone().addScaledVector(d, -.34).add(V(-.02, .28, .10)), d, V(0, 1, .5));
    panel(k, u, 'SoBox', oblong(.17, .24, .05), .14, f, EDGE, .86, { px });
    N(u, bar(.12, .14, .19, .02), SLATE);
    F(b.arm[0], tor(.275, .05), HIDE, wr.clone().addScaledVector(d, -.02).toArray()).quaternion.setFromUnitVectors(V(0, 0, 1), d);
  }
  {
    const D = V(.62, .78, .05).normalize(), C0 = V(1.66, 3.04, .86);
    hold(b, 1, 'So1', V(1.34, 2.46, .10), V(1.78, 2.80, .60), D, { ...BARE, r: .18, R: .26, fs: 1.7 });
    heavyGun(k, frame(b.arm[1], C0, D, V(0, 0, 1)));
  }
  redKnee(k, b, 1, [.30, .04, .20]);
  return b.root;
};
const RIB = 13;
const heavyGun = (k, u) => {
  const { A, F, N } = k, o = [[-.27, -.98], [.16, -1.10], [.24, -.92], [.24, -.40], [.31, -.34], [.31, .10], [.22, .20], [.22, .62], [.30, .70], [.30, .96], [-.10, 1.06], [-.27, 1.04]];
  A(u, ext('deaGunA', o, .30, .025), RUST);
  N(u, ext('deaGunB', inset(o, .90), .36, .008), RED);
  for (let i = 0; i < RIB; i++) F(u, bar(.10, .075, .16, .015), SILVER, [-.31, -.88 + i * .145, .02], { px: k.fine * .7 });
  F(u, ext('deaGunC', [[-.14, -.72], [.12, -.72], [.12, -.36], [-.04, -.36], [-.14, -.48]], .40, .010), 0x15161c);
  F(u, bar(.17, .22, .42, .02), SILVER, [.02, -.55, 0]);
  F(u, ext('deaGunD', [[-.05, .42], [.05, .52], [.05, .92], [-.05, .80]], .40, .006), 0x15161c, [.04, 0, 0], { px: 0 });
  { const l = lamp(k, u, .085, GOLD); l.position.set(-.02, .26, .20); for (let i = 0; i < 4; i++) F(u, bar(.045, .34 - i * .05, .03, .01), i & 1 ? BONE : GOLD, [.03 + i * .042, -.02 + i * .03, .20], { r: [0, 0, .12], px: k.fine * .6 }); }
  A(u, cyl(.13, .13, .34, 20), IRON, [-.10, 1.20, .02]);
  F(u, cyl(.155, .155, .10, 20), SILVER, [-.10, 1.36, .02]);
  N(u, cyl(.09, .09, .02, 16), 0x15161c, [-.10, 1.42, .02]);
  A(u, cyl(.10, .10, .26, 16), IRON, [.17, 1.10, .02]);
  F(u, bar(.34, .13, .32, .02), SILVER, [-.02, 1.08, 0]);
  A(u, bar(.26, .34, .32, .03), IRON, [.40, .56, .02]);
  F(u, bar(.14, .20, .36, .02), SILVER, [.42, .56, .02]);
  A(u, bar(.34, .44, .34, .04), IRON, [.44, -.24, .04]);
  F(u, bar(.20, .22, .38, .02), 0x3a3f4a, [.46, -.22, .04]);
  for (const x of [.42, .50]) N(u, ball(.036, 10), 0xe09a35, [x, -.22, .235]);
  A(u, bar(.40, .26, .30, .04), IRON, [-.04, -1.16, 0]);
  F(u, bar(.14, .34, .16, .03), DARK, [.24, -1.10, .0], { r: [0, 0, .5] });
  const P = bend(V(.52, .60, .10), V(1.55, -.55, .18), V(.16, -1.30, .10), 26);
  ribbon(k, u, 'deaGunStrap', P, .055, 0x7a5a3a);
  for (const i of [3, 6, 9, 12]) { const c = P[i].toArray(); F(u, cyl(.088, .088, .16, 18), GOLD, [c[0] + .02, c[1], c[2] + .03], { r: [PI / 2, 0, 0] }); N(u, cyl(.045, .045, .17, 12), 0x5a3018, [c[0] + .02, c[1], c[2] + .032], { r: [PI / 2, 0, 0] }); }
  F(u, bar(.12, .16, .10, .02), GOLD, P[26].toArray());
};

const LIGHT = 0xc6d0d8, STEELBLUE = 0x7f9fb8, DEEP = 0x27476e, BRONZE = 0xb57a48;
const armRunes = (k, g, el, wr, R, n, m, s, c) => {
  const d = wr.clone().sub(el).normalize(), X = d.clone().cross(V(0, 0, 1)).normalize(), Z = X.clone().cross(d);
  runes(k, g, n, m, (u, v) => { const a = mix(-1.5, 1.5, u), z = X.clone().multiplyScalar(Math.sin(a)).addScaledVector(Z, Math.cos(a)); return { p: el.clone().lerp(wr, mix(.80, .22, v)).addScaledVector(z, R), z, up: d }; }, s, c);
};
const collarBand = (k, q, id, a0, a1, c) => {
  const ts = lin(a0, a1, 16);
  return k.F(q, strap(id, ts.map(a => V(Math.sin(a) * .465, .09, Math.cos(a) * .465)), ts.map(() => V(0, 1, 0)), ts.map(a => V(Math.sin(a), 0, Math.cos(a))), .105, .055), c);
};

const captain = px => {
  const b = suit(hero, { px, look: 3.68, tall: 5.4, swing: [.05, .06], pad: [1.26, 1.04, 1.14], padR: [BLACK.f, LIGHT, { rim: LIGHT }], padL: [STEELBLUE, LIGHT, { rim: LIGHT }] });
  const { k, torso, A, F, N, grp } = b, { f } = BLACK;
  belly(b, 'Ca');
  b.head.position.y += .06;
  b.head.rotation.set(-.02, -.10, 0);
  b.face({ skin: 0xe0a580, shade: 0x9a5a40, brow: 0x9a7432, shout: 1, lean: 1, scar: 1 });
  cut(k, b.head, 'deaCa', [0xa67c34, 0xc19a48, 0xd8b460, 0xe8cb80], { line: .195 });
  {
    const q = gorget(k, torso, 'deaCa', f, SLATE, { s: 1.04 });
    for (const s of S2) { collarBand(k, q, 'deaCaBand' + s, s * .26, s * 1.35, 0x9a2a22); for (const a of [.40, .80, 1.22]) for (const y of [.03, .15]) N(q, ball(.022, 8), LIGHT, [Math.sin(s * a) * .525, y, Math.cos(a) * .525]); }
    for (const s of S2) for (const y of [.03, .15]) N(q, ball(.022, 8), LIGHT, [s * .10, y, .515]);
  }
  sunrise(k, torso, 'deaCa', b.B, 2.74, 0xe2dccb, 5, .62, .20);
  { const l = lamp(k, torso, .115, GOLD); l.position.set(0, 2.72, .60); }
  for (const [x, y, z] of [[-.50, 2.98, .52], [.46, 2.96, .56]]) { F(torso, cyl(.12, .12, .06, 18), GOLD, [x, y, z], { r: [PI / 2, 0, 0] }); const l = lamp(k, torso, .07, 0xe0b46c); l.position.set(x, y, z + .04); }
  for (const e of [0, 1]) rope(k, torso, lin(-1, 1, 14).map(t => V(-.26 + t * .20, 2.62 - (.26 + e * .10) * (1 - t * t), .62 + .02 * e)), .026, 0xe2dccb, 0xc4bca6);
  seam(b, 'CaL', t => [mix(-1.2, 1.2, t), 2.42]);
  buckle(k, torso, 2.01, .41);
  hipPlates(k, b, .50, .12);
  pouch(k, torso, [.44, 1.98, .34], [0, .75, 0], .86);
  F(torso, bar(.20, .24, .13, .03), SLATE, [-.42, 1.98, .34], { r: [0, -.7, 0] });
  parchment(k, b.apron, 'deaCaPaper', bend(V(.26, 1.96, .42), V(.36, 1.72, .56), V(.60, 1.58, .54), 8), .075);
  mark(k, grp(b.pads[0], padAt(.80, .04, .05).toArray(), [0, PI / 2 - .80, 0]), 'dea', .46, WHITE);
  F(b.pads[0], shell('deaCaRed', (u, v) => padAt(mix(.2, 1.3, u), mix(.43, .33, v), .02), 14, 6, .022), 0x9a2a22);
  padRunes(k, b.pads[1], 10, 4, 1.45, DEEP);
  { const m = grp(b.pads[1], padAt(.42, .10, .06).toArray(), [0, PI / 2 - .42, 0]); lamp(k, m, .12, GOLD); F(m, bar(.32, .06, .05, .015), GOLD, [0, .17, 0]); }
  {
    const q = tank(b, 'Ca', { p: [.10, 3.56, -.64], half: .72, r: .32, tilt: -.16 }), h = grp(q, [.02, .62, .06], [0, 0, .10]);
    halo(k, h, [0, 0, 0], .44, BRONZE, 9, .28, { a0: -.12, a1: PI + .12, w: .062 });
    for (const s of S2) F(h, bar(.05, .42, .06, .01), GOLD, [s * .10, .02, 0]);
    for (let i = 0; i < 4; i++) F(h, cyl(.085, .085, .04, 14), BRONZE, [0, -.12 + i * .10, 0], { px: k.fine * .8 });
    F(h, bar(.34, .07, .16, .02), GOLD, [0, -.24, 0]);
  }
  {
    const D = V(-.80, .59, .08).normalize(), X = D.clone().cross(V(0, 0, 1)).normalize(), H = V(-1.50, 3.26, .44), el = V(-1.34, 2.78, .10);
    const { wr } = hold(b, 0, 'Ca0', el, H, X, { f: 0x949da8, hi: IRON, cuff: LIGHT });
    F(b.arm[0], cyl(.17, .17, .10, 18), LIGHT, el.clone().add(V(-.04, -.02, .17)).toArray(), { r: [PI / 2, 0, 0] });
    N(b.arm[0], cyl(.10, .10, .11, 16), DARK, el.clone().add(V(-.04, -.02, .175)).toArray(), { r: [PI / 2, 0, 0] });
    const u = frame(b.arm[0], H.clone().addScaledVector(X, .36).addScaledVector(D, .42), D, V(0, 0, 1));
    fireGun(k, u);
    hose(k, b.arm[0], wr.clone().add(V(.10, .28, .02)), V(-1.30, 2.30, .55), V(-.62, 2.62, .30), .055, [0xd08a3a, 0xb8732c], 18);
    hose(k, b.arm[0], wr.clone().add(V(.20, .22, -.04)), V(-1.02, 2.34, .62), V(-.56, 2.78, .34), .048, [0x23262f, 0x59606c], 20);
  }
  {
    const el = V(1.16, 2.42, .34), H = V(.26, 2.10, 1.04), D = V(-.86, .46, .20).normalize(), o = { f: STEELBLUE, hi: IRON, cuff: LIGHT, R: .235, fs: 1.65 };
    const { wr, w } = hold(b, 1, 'Ca1', el, H, D, o);
    armRunes(k, b.arm[1], el, wr, .255, 6, 3, 1.35, DEEP);
    const e = grp(b.arm[1], [1.22, 2.56, .60], [-.25, .35, 0]);
    A(e, cyl(.22, .22, .07, 24), GOLD, [0, 0, 0], { r: [PI / 2, 0, 0] });
    F(e, ext('deaCaStar', lin(0, 2 * PI, 10).slice(0, -1).map((a, i) => [Math.sin(a) * (i & 1 ? .075 : .17), Math.cos(a) * (i & 1 ? .075 : .17)]), .06, .015), 0xe0b46c, [0, 0, .05]);
    lamp(k, e, .06, BRONZE).position.z = .09;
    greatBlade(k, w);
  }
  wrap(k, b.cape, 'deaCa', { a0: 1.10, a1: 2 * PI - 1.45, y0: 3.0, y1: .62, r0: [.66, .52], r1: [1.12, .86], dx: .62, dz: -.22, lift: .34, folds: 5, amp: .08, w: .07 }, 0xe9e6df, 0xd2ccc0, 0x9a2a22);
  redKnee(k, b, 0, [.25, .05, .155]);
  kneeRim(k, b, 1, 'deaCa', LIGHT);
  shinBand(k, b, 1, 'deaCa', LIGHT, .46, .20);
  { const p = b.leg[1].skin(.5, .46), q = grp(b.leg[1].shin.children[0], [p.x, p.y, p.z + .07]); F(q, cyl(.13, .13, .05, 18), BRONZE, [0, 0, 0], { r: [PI / 2, 0, 0] }); lamp(k, q, .075, GOLD).position.z = .035; }
  return b.root;
};
const fireGun = (k, u) => {
  const { A, F, N } = k, o = [[-.30, -.72], [.24, -.80], [.34, -.62], [.34, -.44], [.22, -.36], [.22, .16], [.44, .24], [.46, .42], [.24, .46], [.22, .80], [-.26, .86], [-.32, .30]];
  A(u, ext('deaFireA', o, .30, .025), RUST);
  N(u, ext('deaFireB', inset(o, .90), .36, .008), 0x8e2a22);
  F(u, ext('deaFireC', [[-.06, .10], [.12, .22], [.12, .44], [-.06, .34]], .40, .006), 0x15161c, [0, 0, 0], { px: 0 });
  F(u, bar(.40, .34, .40, .03), SILVER, [-.20, -.12, 0]);
  F(u, bar(.20, .16, .44, .02), LIGHT, [-.20, -.12, 0]);
  F(u, cyl(.07, .07, .42, 14), LIGHT, [.02, -.60, 0], { r: [PI / 2, 0, 0] });
  A(u, bar(.56, .26, .22, .03), IRON, [-.56, .10, 0], { r: [0, 0, .16] });
  F(u, bar(.09, .36, .28, .03), SILVER, [-.84, .05, 0], { r: [0, 0, .16] });
  for (const x of [-.46, -.62]) N(u, bar(.03, .27, .235, .008), 0x3a3f4a, [x, .10 + (x + .56) * .16, 0], { r: [0, 0, .16] });
  A(u, cyl(.12, .12, .30, 18), SILVER, [-.12, .98, 0]);
  F(u, cyl(.15, .15, .12, 18), LIGHT, [-.12, 1.10, 0]);
  N(u, cyl(.085, .085, .02, 14), 0x15161c, [-.12, 1.17, 0]);
  A(u, cyl(.075, .075, .44, 14), IRON, [.14, .96, 0]);
  A(u, cyl(.19, .19, .44, 22), 0x7e4524, [.14, 1.36, 0]);
  for (const y of [1.14, 1.58]) F(u, cyl(.21, .21, .05, 22), BRONZE, [.14, y, 0]);
  for (let j = 0; j < 3; j++) for (let i = 0; i < 9; i++) { const a = (i + (j & 1) * .5) / 9 * 2 * PI; N(u, ball(.034, 8), 0x15161c, [.14 + Math.sin(a) * .188, 1.24 + j * .12, Math.cos(a) * .188], { s: [1, 1, 1] }); }
  F(u, ball(.09, 12), 0x3a3f4a, [.26, 1.62, .04]);
};
const greatBlade = (k, w) => {
  const { A, F, N } = k, q = (x, l) => [[-x, .34], [x, .34], [x * 1.06, l - .30], [0, l], [-x * 1.06, l - .30]], L = 2.52;
  A(w, ext('deaBladeA', q(.19, L), .05, .035), 0xa9c0d0);
  F(w, ext('deaBladeB', q(.115, L - .22), .15, .004), DEEP, [0, 0, 0], { px: 0 });
  for (const s of S2) runes(k, w, 10, 1, u => ({ p: V(0, mix(.52, L - .56, u), s * .080), z: V(0, 0, s), up: V(-s, 0, 0) }), 1.55, 0xa9c0d0);
  A(w, bar(.60, .20, .24, .05), GOLD, [0, .30, 0]);
  F(w, bar(.36, .30, .28, .05), BRONZE, [0, .32, 0]);
  for (const s of S2) { const l = lamp(k, w, .105, 0xe0b46c); l.position.set(0, .32, s * .15); if (s < 0) l.rotation.y = PI; F(w, ext('deaBladeW' + s, flip(s, [[.10, -.02], [.40, .10], [.46, .24], [.10, .12]]), .20, .02), GOLD, [0, .30, 0]); }
  F(w, cyl(.055, .055, .70, 14), 0x3a2a24, [0, -.06, 0], { px: k.px });
  F(w, cyl(.09, .07, .08, 14), GOLD, [0, -.36, 0]);
  A(w, ball(.13, 16), 0xe2b088, [0, -.48, 0]);
  for (const s of S2) lamp(k, w, .07, GOLD).position.set(0, -.48, s * .11);
};

const breaker = px => {
  const b = suit(hero, { px, wide: 1, look: 3.62, swing: [.05, .05], pad: [1.30, 1.06, 1.16], padR: [BLACK.f, LIGHT, { rim: LIGHT }], padL: [SILVER, LIGHT, { rim: LIGHT }] });
  const { k, torso, A, F, N, grp } = b, { f } = BLACK;
  belly(b, 'Br');
  gorget(k, torso, 'deaBr', f, EDGE, { s: 1.16, p: [0, 3.10, -.02], lean: .30 });
  b.head.position.set(-.02, 3.74, .16);
  b.head.rotation.set(.06, -.16, 0);
  b.face({ skin: 0xdda68a, shade: 0x8e5344, brow: 0x9a7138, shout: 1, lean: 1, iris: 0x4a6a7c });
  locks(k, b.head, 'deaBr', [0x96692e, 0xb98a46, 0xd2a660, 0xe6c484]);
  beard(k, b.head, 'deaBr', [0x96692e, 0xb98a46, 0xc99b55, 0xdcb672], { long: .02, len: .085, w: .016, n: 12, m: 4, wide: .55 });
  F(b.head, bar(.05, .17, .10, .02), 0x23262f, [-.232, -.06, .06]);
  F(b.head, cyl(.035, .035, .10, 12), LIGHT, [-.236, -.13, .10], { px: k.fine * .8 });
  chestKit(b);
  seam(b, 'BrL', t => [mix(-1.2, 1.2, t), 2.43]);
  buckle(k, torso, 2.01, .41);
  hipPlates(k, b, .52, .12);
  pouch(k, torso, [.50, 1.92, .40], [0, .62, 0], 1.0);
  ribbon(k, torso, 'deaBrTail', bend(V(.58, 2.02, .16), V(.86, 1.92, .20), V(1.10, 1.52, .16), 10), .06, BONE);
  F(torso, ball(.09, 12), 0x5e2440, [.62, 2.04, .18]);
  tank(b, 'Br', { p: [.04, 3.56, -.66], half: .74, r: .34, tilt: .14 });
  { const h = sensor(k, b.pack, [-.60, .36, .02], { r: [0, -.10, -.10], s: .82, side: 1, green: 0 }); aerial(k, h, [-.40, .12, .05], [0, 0, .95], .22); aerial(k, h, [-.04, .28, 0], [0, 0, 0], .08); }
  {
    const m = grp(b.pads[0], padAt(.78, .02, .05).toArray(), [0, PI / 2 - .78, 0]);
    for (const [y, r] of [[.10, .40], [-.12, -.40]]) F(m, ext('deaBrBar', [[.12, -.028], [.38, -.040], [.44, 0], [.38, .040], [.12, .028]], .03, .008), 0xd2452c, [0, y, 0], { r: [0, 0, r] });
    mark(k, m, 'dea', .54, WHITE);
  }
  padRunes(k, b.pads[1]);
  {
    const D = V(.78, .61, .08).normalize(), H0 = V(-.52, 1.92, .96), H1 = H0.clone().addScaledVector(D, 1.84), e0 = V(-1.20, 2.36, .24), e1 = V(1.32, 2.56, .42);
    const { wr, d, w } = hold(b, 0, 'Br0', e0, H0, D);
    hold(b, 1, 'Br1', e1, H1, D, BARE);
    const g = b.both();
    {
      const u = frame(g, e0.clone().lerp(wr, .55).add(V(-.03, .17, .15)), d, V(0, .8, .6));
      panel(k, u, 'BrBox', oblong(.18, .21, .04), .12, f, EDGE, .88, { px });
      N(u, bar(.24, .17, .165, .02), 0x15161c, [0, .06, 0]);
      N(u, bar(.20, .13, .175, .01), 0x2fae5a, [0, .06, 0], { e: 1 });
      for (const x of [-.09, 0, .09]) N(u, bar(.055, .05, .17, .01), SILVER, [x, -.10, 0]);
    }
    chain(k, g, bend(wr.clone().add(V(-.10, -.10, .16)), V(-.86, 1.82, 1.10), V(-.84, 1.72, 1.06), 6), .030, 0xe0c090);
    {
      const m = grp(g, [-.84, 1.48, 1.06], [0, -.12, 0]);
      A(m, cyl(.185, .185, .07, 24), GOLD, [0, 0, 0], { r: [PI / 2, 0, 0] });
      F(m, tor(.16, .030), 0xe0b46c, [0, 0, .04]);
      N(m, cyl(.12, .12, .08, 20), 0x3a2414, [0, 0, 0], { r: [PI / 2, 0, 0] });
      lamp(k, m, .085, 0xe0b46c).position.z = .05;
      for (let i = 0; i < 8; i++) F(m, bar(.06, .07, .06, .015), GOLD, [Math.sin(i * PI / 4) * .21, Math.cos(i * PI / 4) * .21, 0], { r: [0, 0, -i * PI / 4], px: k.fine * .7 });
    }
    maul(k, w);
  }
  redKnee(k, b, 1, [.25, .05, .155]);
  return b.root;
};
const locks = (k, g, id, cols) => {
  const c = V(0, .03, -.02);
  for (const s of S2) fur(k, g, id + s, (u, v) => {
    const f = mix(-1.35, 1.12, u), t = Math.min(1, v / .58), h = Math.max(0, (v - .58) / .42), e = Math.cos(f), a = mix(.03, PI / 2 + .05, t);
    return V(s * Math.sin(a) * mix(.205, .225, h) * mix(e, 1, .55 * t + .35), .055 + Math.cos(a) * .300 * Math.max(.30, e) ** .42 - h * .33, -.018 + Math.sin(f) * mix(.238, .150, t));
  }, { n: 14, m: 6, len: .22, w: .030, lift: .10, seed: 7 + s, cols, px: k.fine * .9, out: () => c });
};
const chestKit = b => {
  const { k, torso, F } = b;
  F(torso, bar(.30, .10, .10, .02), SLATE, [-.40, 2.74, .50], { r: [0, -.45, 0] });
  grenade(k, torso, [-.42, 2.88, .56], [0, -.4, PI / 2 - .25], 1, 1.05);
  grenade(k, torso, [-.40, 2.63, .60], [0, -.4, PI / 2 - .10], 0, 1.05);
  const l = lamp(k, torso, .10, 0xe0a53c);
  l.position.set(0, 2.80, .58);
  pouch(k, torso, [.36, 2.86, .54], [-.05, .52, 0], 1.06);
};
const maul = (k, w) => {
  const { A, F, N, grp } = k;
  F(w, cyl(.078, .078, 2.45, 14), 0x2f323a, [0, .86, 0], { px: k.px });
  for (let j = 0; j < 15; j++) for (let i = 0; i < 6; i++) { const a = (i + (j & 1) * .5) / 6 * 2 * PI, y = -.26 + j * .150; N(w, ext('deaMaulD', [[0, .070], [.036, 0], [0, -.070], [-.036, 0]], .02, .006), 0xb4b7ba, [Math.sin(a) * .078, y, Math.cos(a) * .078], { r: [0, a, 0] }); }
  A(w, cyl(.10, .08, .12, 14), SILVER, [0, -.38, 0]);
  A(w, cyl(.135, .125, .62, 18), 0x8e2a26, [0, 2.36, 0]);
  for (const y of [2.08, 2.36, 2.64]) F(w, cyl(.150, .150, .06, 18), RUST, [0, y, 0], { px: k.fine * .8 });
  for (const y of [2.22, 2.50]) F(w, bar(.10, .12, .10, .015), SILVER, [0, y, .10], { px: k.fine * .8 });
  hose(k, w, V(-.12, 2.16, .04), V(-.44, 2.40, .06), V(-.26, 2.76, .02), .030, [0x23262f, IRON], 10);
  const q = grp(w, [0, 3.02, 0]), S = 0x9aa3ad;
  A(q, bar(.42, .34, .40, .04), 0x5d646f);
  F(q, bar(.30, .26, .46, .03), GOLD);
  for (const s of S2) lamp(k, q, .095, 0xe0b46c).position.set(0, 0, s * .25);
  for (const s of S2) {
    const h = grp(q, [s * .47, 0, 0]);
    A(h, bar(.44, .60, .66, .04), S);
    F(h, bar(.10, .66, .72, .03), LIGHT, [s * -.17, 0, 0]);
    F(h, bar(.10, .66, .72, .03), LIGHT, [s * .19, 0, 0]);
    for (const z of S2) { N(h, bar(.24, .46, .05, .01), 0x2a1c14, [s * .01, 0, z * .325]); const l = lamp(k, h, .115, GOLD); l.position.set(s * .01, 0, z * .35); for (const y of S2) N(h, bar(.20, .045, .04, .01), 0xe0b46c, [s * .01, y * .19, z * .35]); }
    for (const z of S2) F(h, bar(.05, .22, .20, .02), 0x6f7783, [s * .245, .12, z * .16]);
    for (const z of S2) F(h, bar(.05, .22, .20, .02), 0x6f7783, [s * .245, -.14, z * .16]);
  }
  F(q, cyl(.12, .17, .16, 16), 0x5d646f, [0, .24, 0], { px: k.px });
  A(q, cyl(.004, .11, .62, 8), LIGHT, [0, .62, 0]);
};

const shield = px => {
  const b = suit(hero, { px, wide: 1, look: 3.62, swing: [.12, .05], pad: [1.26, 1.06, 1.14], padR: [BLACK.f, 0xe3a02a, { rim: 0xe3a02a }], padL: [SILVER, LIGHT, { rim: LIGHT }] });
  const { k, torso, A, F, N, grp } = b, { f } = BLACK;
  belly(b, 'Sh');
  gorget(k, torso, 'deaSh', f, EDGE, { s: 1.16, p: [0, 3.10, -.02], lean: .30 });
  b.head.position.set(-.03, 3.64, .14);
  b.head.rotation.set(-.06, .34, -.10);
  b.face({ skin: 0xe2ab8c, shade: 0x98594a, brow: 0xa87a44, shout: 1, lean: 1, iris: 0x4a6a7c });
  cut(k, b.head, 'deaSh', [0xb08548, 0xc4995a, 0xd6ad6e, 0xe4c288], { line: .205 });
  headset(k, b.head, -1);
  chestKit(b);
  seam(b, 'ShL', t => [mix(-1.2, 1.2, t), 2.43]);
  buckle(k, torso, 2.01, .41);
  hipPlates(k, b, .52, .12);
  pouch(k, torso, [.40, 1.90, .42], [0, .5, 0], 1.0);
  ribbon(k, torso, 'deaShTail', bend(V(.60, 2.06, .18), V(.86, 1.98, .28), V(1.24, 1.72, .22), 10), .065, BONE);
  F(torso, ball(.10, 12), 0x5e2440, [.62, 2.08, .22]);
  tank(b, 'Sh', { p: [.06, 3.56, -.66], half: .74, r: .34, tilt: .10 });
  { const h = sensor(k, b.pack, [-.34, .38, .04], { r: [0, .12, -.10], s: .84, side: 1, green: 1 }); aerial(k, h, [-.40, .16, .05], [0, 0, 1.0], .24); aerial(k, h, [.02, .28, 0], [0, 0, 0], .10); }
  F(b.pads[0], shell('deaShRed', (u, v) => padAt(mix(-.1, .86, u), mix(.36, -.16, v), .026), 16, 12, .024), 0x8e2a26);
  mark(k, grp(b.pads[0], padAt(.42, .06, .055).toArray(), [0, PI / 2 - .42, 0]), 'dea', .40, WHITE);
  padRunes(k, b.pads[1]);
  {
    const D = V(-.87, .03, .50).normalize(), el = V(-1.16, 2.40, .04), { wr, d, w } = hold(b, 0, 'Sh0', el, V(-1.12, 1.80, .34), D);
    panel(k, frame(b.arm[0], el.clone().lerp(wr, .5).add(V(-.10, 0, .20)), d, V(-.3, 0, 1)), 'ShArm', oblong(.10, .16), .08, f, EDGE, .84);
    mace(k, w);
  }
  {
    const Y = V(-.44, .89, -.06).normalize(), n = V(.30, .12, .95).normalize(), at = V(1.30, 2.86, 1.02), q = frame(b.arm[1], at, Y, n);
    hold(b, 1, 'Sh1', V(1.24, 2.56, .16), V(1.26, 2.78, .72), V(1, .2, 0).normalize(), BARE);
    bulwark(k, q);
  }
  redKnee(k, b, 1, [.25, .05, .155]);
  return b.root;
};
const mace = (k, w) => {
  const { A, F, N, grp } = k, S = 0x8f979f;
  F(w, cyl(.065, .065, .95, 14), 0x5a1c34, [0, .02, 0], { px: k.px });
  for (let i = 0; i < 9; i++) F(w, cyl(.076, .076, .035, 14), 0x7e2f4c, [0, -.36 + i * .095, 0], { px: 0 });
  A(w, cyl(.09, .07, .10, 14), GOLD, [0, -.48, 0]);
  F(w, cyl(.10, .10, .07, 14), GOLD, [0, .48, 0]);
  A(w, cyl(.10, .10, .26, 16), 0x4a4e58, [0, .62, 0]);
  F(w, bar(.10, .22, .24, .02), BRONZE, [.08, .62, 0]);
  hose(k, w, V(-.09, .54, 0), V(-.34, .66, 0), V(-.08, .80, 0), .026, [0xe3a02a, 0x23262f], 10);
  const h = grp(w, [0, 1.16, 0]);
  A(h, cyl(.17, .15, .62, 8), 0x5d646f, [0, 0, 0]);
  for (let i = 0; i < 4; i++) {
    const r = grp(h, [0, 0, 0], [0, i * PI / 2 + PI / 4, 0]);
    A(r, ext('deaMace', [[.08, -.28], [.24, -.26], [.27, -.02], [.44, .10], [.47, .30], [.30, .24], [.16, .42], [.06, .42]], .09, .025), S);
    F(r, ext('deaMaceI', [[.12, -.20], [.20, -.19], [.22, .02], [.13, .10]], .13, .008), LIGHT, [0, 0, 0], { px: 0 });
  }
  A(h, cyl(.12, .20, .12, 16), S, [0, .38, 0]);
  F(h, ball(.13, 16), LIGHT, [0, .46, 0]);
};
const wall = m => {
  const bite = (x, y, r) => lin(1.95, 4.33, 10).map(a => [x + Math.cos(a) * (r + m), y + Math.sin(a) * (r + m)]), R = [[.50 - m, 1.38 - m], [.52 - m, 1.24], ...bite(.60, 1.07, .16), [.62 - m, .88 - m], [.62 - m, -.04 + m], ...bite(.62, -.24, .17), [.53 - m, -.46 - m], [.53 - m, -1.16], [.33 - m * .6, -1.40 + m]];
  return [...R, ...R.map(([x, y]) => [-x, y]).reverse()];
};
const bulwark = (k, q) => {
  const { A, F, N, grp } = k;
  A(q, ext('deaWallA', wall(0), .09, .03), SILVER);
  F(q, ext('deaWallB', wall(.075), .16, .008), 0x1f242e, [0, 0, 0], { px: k.fine * .7 });
  for (const [x0, x1, y0, y1, n, m] of [[.02, .44, 1.26, .62, 4, 5], [.26, .55, .56, -.02, 3, 4], [-.02, .42, -.50, -1.24, 4, 6]]) runes(k, q, n, m, (u, v) => ({ p: V(mix(x0, x1, u), mix(y0, y1, v), .088), z: V(0, 0, 1), up: V(0, 1, 0) }), 1.15, 0x7fb4c4);
  { const m = grp(q, [-.02, .10, .09]); F(m, bar(.13, .92, .06, .015), SILVER); for (const y of S2) F(m, bar(.40, .11, .07, .015), SILVER, [0, y * .44, 0]); A(m, cyl(.17, .17, .06, 22), GOLD, [0, 0, .04], { r: [PI / 2, 0, 0] }); for (const s of S2) for (const e of [0, 1, 2]) F(m, ext('deaWallR' + e, [[.12, -.022], [.34 - e * .04, -.036], [.38 - e * .04, 0], [.34 - e * .04, .036], [.12, .022]], .05, .01), e & 1 ? 0xe0b46c : GOLD, [0, .10 - e * .10, .03], { r: [0, s < 0 ? PI : 0, .30 - e * .30], px: k.fine * .7 }); lamp(k, m, .125, 0xe0b46c).position.z = .09; }
  for (const [x, y] of [[-.42, 1.28], [.42, 1.28], [-.54, .80], [.54, .80], [-.54, .02], [.54, .02], [-.45, -.52], [.45, -.52], [-.45, -1.10], [.45, -1.10]]) N(q, ball(.026, 8), LIGHT, [x, y, .085]);
  F(q, bar(.30, .50, .10, .03), SLATE, [0, .0, -.10]);
};

export const HEROES = { soldier, captain, breaker, shield };
