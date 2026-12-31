import { T, C, box, cyl, ball, tor, ext, loft, INK, ringSkin } from '../kit4.js';
import { V, lin, mix, cl, ss, nrm, shell, padAt } from '../marine.js';
import { lamp, tint } from '../classes.js';
import { gravis, hero } from '../body.js';
import { PI, S2, arm, basis, edging, frame, hose, parchment, skin, sunrise } from '../suits.js';
import { PD, chain, grip } from '../crew.js';
import { gorget, kneeRim, mark, onPad, shaft, strips } from '../gear.js';

const FIRE = [0xff9d1c, 0xf87a1a, 0xe04818, 0x5e1d16], HEART = 0xffde52;
const MAROON = [0x6b2430, 0x853342, 0x9f4a57], STEEL = 0x8d95a0, BLACK = 0x2b2f38;
const axis = p => V(0, p.y, 0);
const dice = seed => { let r = seed * 7919 % 2147483647; return () => (r = r * 16807 % 2147483647) / 2147483647; };
const EMBER = [0xff9d1c, 0xe8501c, 0xa8392c, 0x6f6768];
const curve = (n, ...p) => new T.CatmullRomCurve3(p.map(q => V(...q))).getPoints(n);

const CELL = {
  croc: { o: [[-.46, -.45], [.46, -.45], [.46, .45], [-.46, .45]], inset: .84, top: 1.0, lift: () => 1 },
  drake: { o: [[-.50, -.45], [.50, -.45], [.55, .20], [0, .90], [-.55, .20]], inset: .72, top: 1.0, lift: y => .45 + .65 * (y + .45) },
  pebble: { o: [[-.26, -.50], [.26, -.50], [.52, 0], [.26, .50], [-.26, .50], [-.52, 0]], inset: .78, top: 1.0, lift: () => 1 },
  gem: { o: [[-.28, -.52], [.24, -.48], [.52, .02], [.22, .50], [-.30, .46], [-.52, -.04]], inset: .70, top: 1.14, lift: () => 1 },
};
const scales = (k, g, id, S, { kind = 'croc', nu = 12, nv = 10, h = .04, cols = MAROON, size = () => 1, jit = .12, seed = 5, c = axis, px = k.fine * .8 }) => {
  const rnd = dice(seed), L = cols.map(() => []), { o, inset, top, lift } = CELL[kind];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const u = (i + .5 + (j & 1 ? .5 : 0)) / nu, v = (j + .5) / nv, s = size(u, v) * (1 + (rnd() - .5) * 2 * jit), q = L[rnd() * cols.length | 0];
    if (s > .1 && u < 1 - .3 / nu) q.push([u, v, s]);
  }
  L.forEach((Q, n) => Q.length && k.F(g, C(`scl${id}${n}`, () => {
    const f = [], tri = (a, b, d, to) => { if (b.clone().sub(a).cross(d.clone().sub(a)).dot(to) < 0) [b, d] = [d, b]; for (const p of [a, b, d]) f.push(...p.toArray()); };
    for (const [u, v, s] of Q) {
      const p = S(u, v), at = (x, y) => S(cl(u + x * s / nu), cl(v + y * s / nv)), N = nrm(S, cl(u, .01, .99), cl(v, .01, .99), 1);
      if (N.dot(p.clone().sub(c(p))) < 0) N.negate();
      const low = o.map(([x, y]) => at(x, y).addScaledVector(N, -.012)), up = o.map(([x, y]) => at(x * inset, y * inset).addScaledVector(N, h * s * lift(y))), mid = p.clone().addScaledVector(N, h * s * top);
      o.forEach((_, i) => {
        const j = (i + 1) % o.length, out = low[i].clone().add(low[j]).multiplyScalar(.5).sub(p);
        tri(low[i], low[j], up[j], out);
        tri(low[i], up[j], up[i], out);
        tri(up[i], up[j], mid, N);
      });
    }
    const q = new T.BufferGeometry();
    q.setAttribute('position', new T.Float32BufferAttribute(f, 3));
    q.computeVertexNormals();
    return q;
  }), cols[n], [0, 0, 0], { px }));
};
const hide = (k, g, id, { a0, a1, y0, y1, r0, r1, z0 = -.1, dx = 0, dz = 0, folds = 5, amp = .08, bow = 1.2, lift = 0, torn = .1, teeth = 6, even = 0 }, out, inn, sc) => {
  const hem = u => 1 - torn * (.5 + .32 * Math.sin(u * teeth * 6.28 + 1) + .18 * Math.sin(u * teeth * 14.7));
  const S = o => (u, v0) => {
    const a = mix(a0, a1, u), v = v0 * mix(1, hem(u), v0 ** even), e = v ** bow, f = 1 + amp * (.25 + v) * Math.sin(a * folds + v * 1.3), R = i => mix(r0[i], r1[i], e) * f + o;
    return V(Math.sin(a) * R(0) + dx * v * v, mix(y0, y1, v) + lift * v * v * Math.abs(Math.sin(a)) ** 3, z0 + Math.cos(a) * R(1) + dz * v * v);
  };
  k.A(g, shell('hdi' + id, S(0), 54, 16, .025), inn).receiveShadow = false;
  k.A(g, shell('hdo' + id, S(.045), 54, 16, .025), out).receiveShadow = false;
  if (sc) scales(k, g, id, S(.068), sc);
  return S;
};
const cover = (k, pad, id, { a0 = -1.5, a1 = 1.5, s0 = .12, y1 = -.30, o = .05, torn = .08, teeth = 3 }, c, sc) => {
  const S = q => (u, v) => {
    const a = mix(a0, a1, u), low = PI / 2 - y1 / .45, s = mix(s0, low, v * (1 - torn * (.5 + .5 * Math.sin(u * teeth * 6.28)))), y = s < PI / 2 ? .45 * Math.cos(s) : (PI / 2 - s) * .45;
    return padAt(a, y, o + q).setY(y * (1 + (o + q) / .45));
  };
  k.A(pad, skin('cov' + id, S(0), 36, 16, .035), c);
  if (sc) scales(k, pad, id, S(.035), sc);
  return S;
};

const licks = (k, g, id, S, { n = 7, u0 = .1, u1 = .9, v0 = .92, up = -.3, w = .05, sway = .5, t = .04, H = [.8, .5, 1, .6, .9, .45], c = axis }, c1, c2) => {
  for (let i = 0; i < n; i++) {
    const u = mix(u0, u1, (i + .5) / n), h = up * H[i % H.length], d = (u1 - u0) / n * sway * (i & 1 ? 1 : -1), at = e => [u + d * Math.sin(e * 4.2) * (.4 + e), v0 + h * e];
    k.F(g, edging(`lka${id}${i}`, S, at, e => w * (1 - e) ** .62 + .003, t, 10, c), c1, [0, 0, 0], { px: k.fine * .7 });
    if (c2 !== undefined) k.N(g, edging(`lkb${id}${i}`, S, e => at(e * .62), e => w * .48 * (1 - e) ** .62 + .002, t * 1.35, 8, c), c2);
  }
};
const greaveFire = (k, b, i, id, c1, c2, { y0 = .16, high = .52, over = .13, arch = .30, ...o } = {}) => {
  const g = b.leg[i].shin.children[0], S = b.leg[i].skin, L = b.leg[i].long;
  const at = (u, v) => { const a = mix(-PI, PI, u), up = L + over * (.75 + .25 * Math.cos(a)), low = -.18 + arch * ss(1.05, .2, Math.abs(a)); return S(u, (up - y0 - (1 - v) * high) / (up - low)); };
  k.F(g, edging('gfb' + id + i, at, t => [mix(.12, .88, t), 1], .055, .055, 40), c1);
  licks(k, g, 'g' + id + i, at, { n: 7, u0: .22, u1: .78, v0: .97, up: -.95, w: .070, t: .045, sway: .32, ...o }, c1, c2);
};
const tongue = (k, g, id, P, r, { cols = FIRE, at = [0, .34, .62, .84, 1], flat = .5, view = V(0, 0, 1), heart = HEART, px = k.px * .7 } = {}) => {
  const n = P.length - 1, W = P.map((p, j) => P[Math.min(j + 1, n)].clone().sub(P[Math.max(j - 1, 0)]).cross(view).normalize());
  const wide = t => t < .3 ? Math.sin(mix(.35, PI / 2, t / .3)) : 1 - ((t - .3) / .7) ** 1.35;
  const ring = (i, a, d) => lin(0, 2 * PI, 10).slice(0, -1).map(e => P[i].clone().addScaledVector(W[i], Math.cos(e) * a).addScaledVector(view, Math.sin(e) * d).toArray());
  const body = (name, i0, i1, size, c, line) => k.F(g, C('tng' + id + name, () => ringSkin(lin(i0, i1, i1 - i0).map(q => { const i = Math.round(q); return ring(i, ...size(i)); }))), c, [0, 0, 0], { px: line, e: 1 });
  cols.forEach((c, q) => body(q, Math.round(at[q] * n), Math.round(at[q + 1] * n), i => [wide(i / n) * r + .003, wide(i / n) * r * flat + .003], c, px));
  const h0 = Math.ceil(n * .06), h1 = Math.round(n * .66);
  if (heart) body('h', h0, h1, i => { const t = (i - h0) / (h1 - h0); return [wide(t) * r * .52 + .002, wide(t) * r * flat * 1.12 + (t < 1 ? .012 : 0)]; }, heart, 0);
};
const pyre = (k, g, id, p, { r = .42, ring = 0x9a5a3e, sign = 0xf2ede0, stem = STEEL, spikes = 0, s = 1 }, tongues) => {
  const q = k.grp(g, p, [0, 0, 0], s), { A, F, N } = k;
  A(q, tor(r, .052), ring);
  F(q, tor(r * .70, .024), ring, [0, 0, 0], { px: k.fine * .7 });
  for (let i = 0; i < 4; i++) { const a = PI / 4 + i * PI / 2; N(q, box(r * .34, .03, .03, .005), ring, [Math.cos(a) * r * .84, Math.sin(a) * r * .84, 0], { r: [0, 0, a] }); }
  for (let i = 0; i < spikes; i++) { const a = i / spikes * 2 * PI + .2; F(q, cyl(.002, .030, .13, 6), STEEL, [Math.cos(a) * r * .84, Math.sin(a) * r * .84, 0], { r: [0, 0, a - PI / 2], px: k.fine * .5 }); }
  mark(k, q, 'sal', r * 1.12, sign, [0, -.01, 0], .07);
  F(q, box(.20, .10, .14, .02), stem, [0, -r - .06, 0], { px: k.px * .8 });
  A(q, cyl(.05, .065, .34, 14), stem, [0, -r - .26, 0]);
  F(q, cyl(.10, .10, .07, 16), ring, [0, -r - .20, 0]);
  tongues.forEach(([P, w, o], i) => tongue(k, q, id + i, curve(18, ...P), w, o));
  return q;
};

const gun = (g, p, D, up = V(0, 1, 0)) => {
  const x = D.clone().normalize(), z = x.clone().cross(up).normalize(), q = basis(g, p, x, z.clone().cross(x), z);
  return Object.assign(q, { put: (a, b, c) => V(a, b, c).multiply(q.scale).applyQuaternion(q.quaternion).add(q.position) });
};
const hold = (k, b, i, id, el, at, D, o, sh = V(S2[i] * .78, 2.96, 0)) => {
  const d = at.clone().sub(el).normalize();
  return grip(k, b.arm[i], id, S2[i], sh, el, at.clone().addScaledVector(d, -.108 * (o.fs ?? 1.5) - .05), D, o);
};
const flamer = (k, q, id, { body, jacket, metal, trim, tank = 1, len = 1 }) => {
  const { A, F, N, grp } = k, L = .16 + len;
  A(q, box(.66, .40, .28, .04), body, [-.17, .0, 0]);
  F(q, box(.30, .13, .33, .02), metal, [-.26, .13, 0]);
  F(q, box(.12, .34, .33, .02), metal, [.10, .02, 0]);
  for (const [x, y, c] of [[-.38, .02, trim], [-.24, -.06, trim], [-.10, -.10, 0xc23a22]]) F(q, cyl(.042, .042, .34, 14), c, [x, y, 0], { r: [PI / 2, 0, 0], px: k.fine * .7 });
  A(q, ext('flj' + id, [[.12, .23], [L - .04, .23], [L + .10, .13], [L - .08, -.08], [.12, -.08]], .26, .025), jacket);
  F(q, ext('flk' + id, [[.12, .27], [L - .04, .27], [L - .02, .22], [.12, .22]], .30, .01), metal, [0, 0, 0], { px: k.fine * .7 });
  const n = Math.round((len - .1) / .19);
  for (let i = 0; i < n; i++) { N(q, cyl(.050, .050, .33, 14), INK, [.28 + i * .19, .13, 0], { r: [PI / 2, 0, 0] }); if (i < n - 1) N(q, cyl(.050, .050, .33, 14), INK, [.375 + i * .19, .0, 0], { r: [PI / 2, 0, 0] }); }
  A(q, cyl(.105, .105, len * .74, 18), body, [.10 + len * .37, -.19, 0], { r: [0, 0, PI / 2] });
  for (let i = 0; i < 4; i++) N(q, cyl(.115, .115, .03, 18), INK, [.22 + i * len * .14, -.19, 0], { r: [0, 0, PI / 2] });
  F(q, cyl(.07, .085, .16, 14), metal, [.16 + len * .80, -.19, 0], { r: [0, 0, -PI / 2] });
  F(q, box(.10, .20, .10, .02), trim, [.22 + len * .86, -.15, 0], { r: [0, 0, -.5] });
  F(q, box(.12, .30, .14, .03), INK, [-.40, -.28, 0], { r: [0, 0, -.25] });
  if (!tank) return;
  const t = grp(q, [-.02, -.36, .06], [.42, 0, .30]);
  A(t, cyl(.17, .17, .40, 22), body, [0, -.12, 0]);
  F(t, tor(.165, .03), trim, [0, .04, 0], { r: [PI / 2, 0, 0] });
  F(t, tor(.165, .03), trim, [0, -.24, 0], { r: [PI / 2, 0, 0] });
  A(t, cyl(.13, .15, .07, 20), metal, [0, -.35, 0]);
  N(t, cyl(.075, .075, .02, 16), INK, [0, -.392, 0]);
  mark(k, t, 'sal', .20, trim, [0, -.10, .17]);
  hose(k, q, V(-.16, -.16, .15), V(-.24, -.42, .30), V(-.08, -.36, .24), .035, [trim, metal], 6);
};

const flap = (k, g, id, { x0, x1, y0 = 1.98, y1 = .8, z = .44, out = .12, slip = 0, wide = 1, torn = .16, teeth = 2, even = 0 }, c, sc) => {
  const S = o => (u, v0) => {
    const v = v0 * (1 - torn * (.5 + .5 * Math.sin(u * teeth * 6.28 + .8)) * v0 ** even), m = (x0 + x1) / 2;
    return V(m + (u - .5) * (x1 - x0) * mix(1, wide, v) + slip * v * v, mix(y0, y1, v), z + out * v - .10 * (2 * u - 1) ** 2 + .03 * Math.sin(u * 9 + v * 4) * v + o);
  }, back = p => V(p.x, p.y, p.z - 1);
  k.A(g, skin('flp' + id, S(0), 26, 16, .04, back), c);
  if (sc) scales(k, g, id, S(.035), { c: back, ...sc });
  return S;
};
const chestFire = (k, g, id, B, c1, c2, { a = 1.05, y = 2.44, up = .30, n = 9, bow = .10, ...o } = {}) => {
  const S = (u, v) => { const t = mix(-a, a, u); return B(t, y - bow * (1 - Math.cos(t)) * 1.2 + (1 - v) * up); };
  k.F(g, edging('cfb' + id, S, t => [t, 1], .055, .05, 44), c1);
  licks(k, g, 'c' + id, S, { n, u0: .02, u1: .98, v0: .96, up: -.95, w: .075, ...o }, c1, c2);
};
const snout = (k, head, c, dark) => {
  const { A, F, N } = k;
  A(head, box(.19, .19, .15, .05), c, [0, -.235, .315]);
  F(head, box(.10, .13, .06, .03), c, [0, -.12, .335]);
  for (const s of S2) {
    F(head, cyl(.062, .075, .10, 16), c, [s * .13, -.245, .27], { r: [PI / 2 - .2, 0, -s * .7] });
    N(head, cyl(.040, .040, .02, 14), dark, [s * .165, -.255, .315], { r: [PI / 2 - .2, 0, -s * .7] });
  }
  for (const y of [-.205, -.24, -.275]) N(head, box(.11, .013, .02, .003), INK, [0, y, .388]);
};

const blackPack = (k, torso) => {
  const { A, F, N } = k, p = k.grp(torso, [0, 3.06, -.66]);
  A(p, box(.92, .95, .36, .08), BLACK);
  A(p, box(.60, .30, .44, .08), 0x3a404a, [0, .52, 0]);
  F(p, cyl(.27, .27, .10, 26), 0x3f4651, [0, .05, -.18], { r: [PI / 2, 0, 0] });
  F(p, ext('salPk', [[-.30, 0], [.30, 0], [.13, -.42], [-.13, -.42]], .30, .03), 0x3a404a, [0, -.42, -.02]);
  for (const s of S2) {
    A(p, ball(.24, 24), BLACK, [s * .58, .42, .02]);
    F(p, cyl(.15, .185, .14, 20), STEEL, [s * .70, .36, -.18], { r: [PI / 2 - .3, 0, s * .3] });
    N(p, cyl(.11, .11, .02, 18), INK, [s * .72, .335, -.255], { r: [PI / 2 - .3, 0, s * .3] });
  }
  return p;
};
const beast = (k, g, p, c, s = 1) => {
  const q = k.grp(g, p, [.10, -.30, .05], s), { A, F, N } = k, dark = 0x3a2c22;
  A(q, C('salBsk', () => loft([[-.30, .16, .15, .02], [-.10, .27, .24, .0], [.12, .26, .23, .0], [.30, .19, .17, -.01], [.62, .15, .11, -.04], [.80, .11, .08, -.05], [.86, .06, .05, -.05]].map(r => [...r, 0, 2.6]), 28).rotateX(PI / 2)), c);
  A(q, C('salBjw', () => loft([[-.10, .20, .06, 0], [.30, .15, .055, 0], [.66, .10, .05, -.02], [.74, .05, .03, -.03]].map(r => [...r, 0, 2.8]), 24).rotateX(PI / 2)), 0xc4b68c, [0, -.30, .02], { r: [.18, 0, 0] });
  for (const e of S2) {
    N(q, ball(.085, 14), dark, [e * .20, .07, .20], { s: [.7, .9, 1.1] });
    F(q, box(.10, .05, .24, .02), c, [e * .20, .165, .20], { r: [.12, e * .3, 0] });
    N(q, ball(.030, 10), dark, [e * .055, .10, .78], { s: [.8, .7, 1.2] });
    tongue(k, q, 'salBhn' + e, curve(10, [e * .16, .16, -.02], [e * .30, .34, -.22], [e * .34, .40, -.50], [e * .26, .54, -.72]), .085, { cols: [c, c, 0xb5a67c, 0x7d7050], heart: null, flat: .9, px: k.px });
    for (let i = 0; i < 5; i++) { const z = .30 + i * .11, l = i == 4 ? .22 : .13 + .03 * (i & 1); F(q, cyl(.030, .003, l, 8), 0xf2ead2, [e * (.155 - i * .014), -.08 - l / 2, z], { px: k.fine * .7 }); }
  }
};
const torch = (k, g, id, p, c, tongues, s = 1) => {
  const q = k.grp(g, p, [0, 0, 0], s), { A, F, N } = k;
  A(q, cyl(.055, .070, .46, 14), STEEL, [0, -.20, 0]);
  F(q, cyl(.11, .11, .07, 16), 0x59606c, [0, -.30, 0]);
  A(q, cyl(.17, .08, .13, 18), c, [0, .06, 0]);
  N(q, cyl(.20, .15, .34, 16), 0xffa21f, [0, .30, 0], { e: 1 });
  for (const [y, r] of [[.16, .185], [.31, .215], [.46, .245]]) F(q, tor(r, .026), c, [0, y, 0], { r: [PI / 2, 0, 0] });
  for (let i = 0; i < 7; i++) { const a = i / 7 * 2 * PI + .2; F(q, box(.05, .44, .035, .01), c, [Math.sin(a) * .215, .32, Math.cos(a) * .215], { r: [.14 * Math.cos(a), 0, -.14 * Math.sin(a)], px: k.fine * .7 }); }
  tongues.forEach(([P, w, o], i) => tongue(k, q, id + i, curve(20, ...P), w, o));
  return q;
};
const bare = b => b.leg.forEach(l => l.thigh.children.slice(1).forEach(o => o.removeFromParent()));

const soldier = px => {
  const P = { f: 0x23793c, hi: 0x5fca3c, gold: 0xb9893f, white: 0xe6e9ee, silver: STEEL, eye: 0xffe83a }, PAD = 0x2a3036, BRONZE = 0x5c4036, RIM = 0x7d5a42;
  const plate = [PAD, P.hi, { rim: P.hi }], b = hero(P, { px, backpack: 0, collar: 0, belt: BRONZE, padR: plate, padL: plate, swing: [.05, .05], wide: .9 });
  const { k, torso, B, A, F, N, grp } = b, { f, hi, gold } = P, o = { f, hi, cuff: hi };
  gorget(k, torso, 'salSol', f, hi, { s: .98, p: [0, 3.08, -.04] });
  b.helmet({ f, stripe: 0x3a9a48, metal: 0x8a5a3c, eye: P.eye });
  snout(k, b.head, 0x8a5a3c, 0x3a241c);
  b.head.rotation.y = .16;
  sunrise(k, torso, 'salSol', B, 2.88, 0xd2a24c, 6, .62, .22);
  mark(k, torso, 'sal', .30, 0xe8c06a, [0, 2.84, .57]);
  {
    const p = grp(torso, [0, 3.18, -.64]);
    A(p, box(.90, .90, .34, .09), BRONZE, [0, -.08, 0]);
    A(p, cyl(.26, .26, .92, 26), BRONZE, [0, .60, .06], { r: [0, 0, PI / 2] });
    for (const x of [-.30, 0, .30]) F(p, cyl(.275, .275, .05, 26), RIM, [x, .60, .06], { r: [0, 0, PI / 2] });
    for (const s of S2) {
      A(p, ball(.25, 24), gold, [s * .64, .50, .08]);
      F(p, cyl(.15, .18, .12, 20), RIM, [s * .83, .56, .08], { r: [0, 0, -s * PI / 2] });
      N(p, cyl(.11, .11, .02, 18), INK, [s * .90, .56, .08], { r: [0, 0, PI / 2] });
      F(p, box(.10, .12, .10, .02), RIM, [s * .22, .88, .06]);
    }
  }
  const g = gun(b.arm[0], V(-.02, 2.20, .84), V(.90, -.14, .36));
  g.scale.setScalar(1.18);
  flamer(k, g, 'salSol', { body: BRONZE, jacket: 0xb08c3c, metal: RIM, trim: 0xc99a45, len: 1.0 });
  A(g, ext('salSolGrip', [[-.18, .18], [-.14, .46], [.38, .46], [.42, .18], [.32, .18], [.29, .36], [-.05, .36], [-.08, .18]], .10, .02), BRONZE);
  tongue(k, g, 'salSolCurl', curve(12, [.92, -.28, .02], [1.06, -.36, .02], [1.18, -.32, .02], [1.30, -.42, .02]), .045, { cols: [gold, gold, 0xd9ab55, 0xd9ab55], heart: null });
  hold(k, b, 0, 'salSol0', V(-1.22, 2.42, .04), g.put(-.41, -.27, 0), g.put(-.36, 0, 0).sub(g.put(-.42, -.3, 0)).normalize(), o);
  hold(k, b, 1, 'salSol1', V(1.20, 2.62, .34), g.put(.12, .42, 0), V(.90, -.14, .36).normalize(), o);
  b.both();
  for (const i of [0, 1]) {
    const S = b.leg[i].skin, q = b.leg[i].shin.children[0];
    kneeRim(k, b, i, 'salSol', hi);
    for (const u of [.27, .73]) F(q, edging('salSolLine' + i + u, S, t => [u + (u - .5) * .10 * t, mix(.10, .90, t)], .020, .045, 14), hi, [0, 0, 0], { px: k.fine * .5 });
  }
  A(torso, box(.30, .30, .20, .04), 0x5a3a2c, [.56, 1.86, .20], { r: [-.05, .9, 0] });
  F(torso, box(.31, .10, .22, .03), gold, [.56, 1.96, .20], { r: [-.05, .9, 0] });
  A(torso, box(.18, .44, .24, .04), 0x33241f, [-.56, 1.70, .10], { r: [-.05, -.9, -.1] });
  onPad(k, b.pads[1], 'sal', 0xf0f2ee, .44, 1.0);
  return b.root;
};

const spear = px => {
  const P = { f: 0x239640, hi: 0xb07c5c, gold: 0xc98a4a, white: 0xeef0ea, silver: STEEL, eye: 0xffe03a }, PALE = 0xcfc6b8, ORANGE = 0xf08a2a;
  const b = hero(P, { px, belt: 0x6b3f30, collar: 0, backpack: 0, swing: [.05, .10], wide: .45, tall: 5.9, padR: [P.f, P.hi, { rim: P.hi }], padL: [P.f, P.hi, { rim: P.hi }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi, white, silver } = P, o = { f, hi, cuff: hi };
  gorget(k, torso, 'salSpe', hi, 0xcfa382, { s: .94, p: [0, 3.05, -.02] });
  b.head.position.y += .05;
  bare(b);
  hose(k, torso, V(-.50, 3.10, .36), V(0, 2.84, .86), V(.50, 3.10, .36), .085, [BLACK, 0x565e69], 15);
  b.helmet({ f, stripe: hi, metal: 0x9aa3ad, eye: P.eye });
  A(b.head, box(.13, .15, .10, .02), hi, [0, .40, .10], { r: [-.5, 0, 0] });
  for (const s of S2) F(b.head, box(.08, .12, .10, .02), hi, [s * .17, .30, .10], { r: [-.3, 0, -s * .45] });
  chestFire(k, torso, 'salSpe', B, hi, 0xf6d9a0);
  for (const s of S2) {
    const d = grp(torso, B(s * .62, 2.93).toArray(), [-.25, s * .52, 0]);
    A(d, cyl(.165, .165, .07, 26), hi, [0, 0, .03], { r: [PI / 2, 0, 0] });
    F(d, cyl(.125, .125, .09, 24), s < 0 ? f : BLACK, [0, 0, .035], { r: [PI / 2, 0, 0] });
    if (s < 0) N(d, ball(.11, 18), 0x35b052, [0, 0, .05], { s: [1, 1, .5] }); else lamp(k, d, .06, white, ORANGE).position.z = .08;
  }
  {
    const p = blackPack(k, torso);
    pyre(k, p, 'salSpe', [0, 1.40, .02], { r: .40, ring: hi, sign: 0x8a3140 }, [
      [[[-.44, -.14, 0], [-.54, .22, 0], [-.30, .56, 0], [.18, .78, 0], [.56, 1.08, 0], [.76, 1.60, 0]], .21],
      [[[-.02, .44, .05], [.40, .52, .05], [.78, .72, .05], [1.12, 1.12, .05]], .15],
      [[[-.42, .24, .06], [-.48, .55, .06], [-.28, .80, .06], [-.34, 1.08, .06]], .11],
      [[[-.10, .50, -.05], [.06, .86, -.05], [.32, 1.06, -.05], [.26, 1.36, -.05]], .12],
      [[[.42, .02, -.03], [.50, .28, -.03], [.66, .46, -.03], [.92, .58, -.03]], .09],
    ]);
  }
  cover(k, b.pads[0], 'salSpe0', { a0: -1.55, a1: 1.45, y1: -.16, o: .05, torn: .14, teeth: 2.4 }, 0x5a1d28, { kind: 'gem', nu: 8, nv: 6, h: .06, size: (u, v) => v > .5 ? .84 : 0 });
  cover(k, b.pads[0], 'salSpe2', { a0: -1.55, a1: 1.50, y1: .05, o: .12, torn: .26, teeth: 1.3 }, PALE);
  cover(k, b.pads[1], 'salSpe1', { a0: -1.55, a1: 1.45, y1: .02, o: .05, torn: .16, teeth: 2.4 }, 0x5a1d28, { kind: 'gem', nu: 8, nv: 5, h: .07, size: () => .84 });
  const S = hide(k, cape, 'salSpeA', { a0: 1.05, a1: 2 * PI - 1.55, y0: 3.24, y1: .40, r0: [1.02, .66], r1: [1.42, .92], dx: .34, dz: -.10, folds: 4, amp: .10, torn: .12, teeth: 5 }, 0x6e2532, 0xab9484, {
    kind: 'gem', nu: 10, nv: 13, h: .06, jit: .08, cols: [0x8a3442, 0xa04754, 0xb8616c], size: (u, v) => { const e = Math.abs(u - .52), n = Math.sin(u * 91 + v * 57); return v < .38 ? 0 : e < .20 ? .84 + .10 * n : e < .38 ? (n > -.5 ? .52 : 0) : n > .50 ? .38 : 0; },
  });
  scales(k, cape, 'salSpeH', S(-.01), { kind: 'gem', nu: 12, nv: 10, h: .012, jit: .4, cols: [0x4f3a38], c: p => V(p.x * 2, p.y, p.z * 2), px: 0, size: (u, v) => v > .55 && Math.sin(u * 77 + v * 31) > .45 ? .8 : 0 });
  hide(k, cape, 'salSpeB', { a0: PI - .78, a1: PI + 1.05, y0: 3.34, y1: 1.70, r0: [1.08, .74], r1: [1.12, .92], torn: .62, teeth: 1.0, folds: 5, amp: .05 }, PALE, 0x9d9284);
  {
    const m = grp(torso, [0, 2.03, .43]);
    A(m, cyl(.27, .27, .10, 30), BLACK, [0, 0, .0], { r: [PI / 2, 0, 0] });
    A(m, tor(.27, .045), hi, [0, 0, .05]);
    mark(k, m, 'sal', .40, white, [0, 0, .08]);
  }
  flap(k, apron, 'salSpe', { x0: .02, x1: .58, y0: 1.92, y1: .72, slip: .10, wide: 1.1 }, 0x5a1d28, { kind: 'gem', nu: 4, nv: 9, h: .05, size: () => .84 });
  chain(k, apron, curve(13, [.30, 1.98, .50], [.44, 1.74, .62], [.38, 1.46, .64], [.42, 1.20, .64]), .036, 0xd0935a);
  tongue(k, apron, 'salSpeCh', curve(10, [.40, 1.30, .66], [.32, 1.12, .68], [.42, .96, .70], [.36, .80, .70]), .055);
  A(torso, box(.20, .56, .26, .04), BLACK, [-.60, 1.74, .22], { r: [-.10, -.5, -.06] });
  F(torso, box(.22, .10, .28, .03), 0x565e69, [-.61, 1.98, .24], { r: [-.10, -.5, -.06] });
  A(torso, cyl(.13, .13, .34, 20), 0x7a4632, [.66, 1.98, .28]);
  for (const y of [1.84, 2.12]) F(torso, cyl(.15, .15, .06, 20), hi, [.66, y, .28]);
  {
    const D = V(-.70, -.20, .69).normalize(), w = hold(k, b, 0, 'salSpe0', V(-1.18, 2.46, -.02), V(-1.30, 2.02, .30), D, o);
    shaft(k, w, -1.45, .80, 0x9aa3ad, hi, { r: .058, n: 0, end: 1 });
    for (let i = 0; i < 6; i++) F(w, cyl(.076, .076, .06, 14), i & 1 ? BLACK : silver, [0, .34 + i * .085, 0], { px: k.fine * .7 });
    for (let i = 0; i < 9; i++) F(w, cyl(.068, .068, .05, 12), i & 1 ? 0x7a4632 : 0x59606c, [0, -1.25 + i * .10, 0], { px: 0 });
    F(w, tor(.12, .028, PI), BLACK, [0, .52, .06], { r: [0, 0, 0] });
    A(w, ext('salSpeGd', [[-.30, .98], [-.20, .84], [0, .80], [.20, .84], [.30, .98], [.14, .94], [0, .92], [-.14, .94]], .12, .02), hi);
    for (const [x, r] of [[-.10, .45], [0, 0], [.10, -.45]]) tongue(k, w, 'salSpeCl' + x, curve(8, [x, .88, 0], [x * 1.9, 1.08, .02], [x * 1.4 + r * .05, 1.34, .02]), .075, { cols: [BLACK, BLACK, 0x474e59, 0x474e59], heart: null, flat: .8 });
    tongue(k, w, 'salSpeBl', curve(16, [0, .98, 0], [0, 1.30, 0], [0, 1.65, 0], [0, 2.12, 0]), .165, { cols: [0xffe07a, 0xffa92a, 0xd9581e, 0x5a2a22], flat: .26, at: [0, .40, .66, .86, 1], px: k.px });
    const at = y => w.position.clone().addScaledVector(D, y);
    for (const [i, x, l] of [[0, .10, .80], [1, .26, .62]]) parchment(k, b.arm[0], 'salSpeR' + i, curve(9, at(.55).add(V(0, -.06, .08)).toArray(), at(.55).add(V(x, -.34, .10)).toArray(), at(.55).add(V(x + .16, -l, .04)).toArray(), at(.55).add(V(x + .34, -l - .14, .10)).toArray()), .062);
  }
  {
    const el = V(1.20, 2.60, .0), at = V(1.44, 1.80, .42), d = at.clone().sub(el).normalize();
    hold(k, b, 1, 'salSpe1', el, at, V(-.35, .28, .90).normalize(), { ...o, R: .24 });
    const q = frame(b.arm[1], el.clone().addScaledVector(d, .38), d.clone().negate(), V(.30, .30, .90));
    A(q, box(.60, .72, .44, .10), hi, [0, 0, .04]);
    A(q, box(.50, .60, .50, .08), BLACK, [0, 0, .045]);
    mark(k, q, 'sal', .52, white, [0, 0, .31], .05);
    for (const x of [-.265, .265]) for (const y of [-.28, 0, .28]) N(q, ball(.028, 8), 0xe0b080, [x, y, .265]);
    F(q, box(.64, .10, .48, .03), f, [0, .40, .03], { px: k.px });
    for (const s of S2) { A(q, cyl(.065, .065, .42, 14), silver, [s * .11, -.52, -.24]); N(q, cyl(.042, .042, .02, 12), INK, [s * .11, -.735, -.24]); }
  }
  for (const i of [0, 1]) { kneeRim(k, b, i, 'salSpe', hi); greaveFire(k, b, i, 'salSpe', hi, 0xf6d9a0); }
  return b.root;
};

const captain = px => {
  const P = { f: 0x1f9a3c, hi: 0xa8845c, gold: 0xb99466, white: 0xe9e6dc, silver: STEEL, eye: 0xff4a20 }, LIGHT = 0x46b85a, ORANGE = 0xf08a35;
  const b = hero(P, { px, belt: 0x4a3a30, collar: 0, backpack: 0, swing: [.05, .04], wide: 1, tall: 5.8, padR: [BLACK, P.hi, { rim: P.hi }], padL: [0x2c3444, 0x3e4a60, { rim: 0x3e4a60 }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi, white, silver } = P, o = { f, hi: LIGHT, cuff: hi };
  bare(b);
  gorget(k, torso, 'salCap', f, LIGHT, { s: 1.10, p: [0, 3.06, -.04], lean: .30 });
  {
    const h = b.head;
    h.position.y += .08;
    h.rotation.set(.04, .42, 0);
    b.face({ skin: 0x4a4341, shade: 0x1f1a1a, brow: 0x231d1d, iris: 0xff5a24, lean: 1 });
    A(h, ball(.175, 26), f, [0, -.17, .085], { s: [1.06, .80, .98], px: k.fine * 1.4 });
    A(h, cyl(.085, .11, .16, 18), f, [0, -.18, .27], { r: [PI / 2, 0, 0], px: k.fine * 1.4 });
    F(h, tor(.085, .020), LIGHT, [0, -.18, .35]);
    for (const x of [-.035, 0, .035]) N(h, box(.014, .10, .02, .003), INK, [x, -.18, .358]);
    for (const s of S2) {
      hose(k, h, V(s * .10, -.25, .28), V(s * .25, -.30, .20), V(s * .22, -.12, -.06), .038, [BLACK, 0x565e69], 9);
      F(h, box(.05, .17, .15, .02), f, [s * .195, .0, -.02]);
      F(h, cyl(.055, .065, .05, 16), LIGHT, [s * .215, .03, .0], { r: [0, 0, PI / 2] });
    }
    F(h, box(.05, .05, .20, .02), f, [-.175, .07, .10], { r: [0, .22, 0] });
    for (const [x, y, z] of [[.05, .17, .185], [.085, .205, .155], [.055, .245, .135], [.10, .15, .175]]) F(h, ball(.017, 10), 0xc4384a, [x, y, z], { px: k.fine * .5 });
  }
  {
    const v = grp(torso, B(0, 2.76).add(V(0, 0, .02)).toArray(), [-.08, 0, 0]);
    A(v, cyl(.205, .225, .10, 30), f, [0, 0, .03], { r: [PI / 2, 0, 0] });
    F(v, tor(.185, .035), LIGHT, [0, 0, .085]);
    N(v, cyl(.165, .165, .11, 28), INK, [0, 0, .035], { r: [PI / 2, 0, 0] });
    for (const x of [-.10, -.035, .035, .10]) N(v, box(.036, .28 - 1.2 * Math.abs(x), .04, .012), 0xb4bcc6, [x, 0, .09]);
    for (const s of S2) for (const [y, x, z] of [[2.66, .72, .10], [2.86, .76, .30]]) hose(k, torso, V(s * .24, 2.76 + (y - 2.76) * .8, .60), V(s * .62, y - .06, .72), V(s * x, y - .32, z), .060, [BLACK, 0x565e69], 11);
    const d = grp(torso, B(.66, 2.98).toArray(), [-.30, .55, 0]);
    A(d, cyl(.19, .19, .07, 28), hi, [0, 0, .03], { r: [PI / 2, 0, 0] });
    F(d, cyl(.145, .145, .09, 26), f, [0, 0, .035], { r: [PI / 2, 0, 0] });
    mark(k, d, 'sal', .22, 0x7ad27a, [0, 0, .085]);
  }
  {
    const back = p => V(0, p.y, 0), S = (u, v) => { const a = mix(-1.0, 1.0, u); return V(Math.sin(a) * .50, mix(2.46, 2.03, v) - .05 * Math.cos(a * 1.5), .03 + Math.cos(a) * .44); };
    A(torso, skin('salCapB', S, 34, 12, .05, back), 0x6e5138);
    for (const v of [.05, .95]) F(torso, edging('salCapBe' + v, S, t => [mix(.02, .98, t), v], .035, .075, 34), hi);
    for (const s of S2) licks(k, torso, 'capB' + s, S, { n: 3, u0: s < 0 ? .08 : .66, u1: s < 0 ? .34 : .92, v0: .92, up: -.80, w: .060, t: .075 }, 0xf0601c, 0xffc83a);
    const m = grp(torso, [0, 2.23, .53]);
    lamp(k, m, .115, hi, 0xffb83a).position.z = -.01;
    for (const s of S2) for (const i of [0, 1]) F(m, ext('salCapHn' + s + i, [[0, 0], [.05, .02], [.13 - .04 * i, .13 - i * .05], [.10 - .04 * i, .17 - i * .05], [.07, .08], [0, .06]].map(([x, y]) => [s * x, y]), .05, .01), hi, [s * .06, .05 - i * .08, .0], { px: k.fine * .7 });
  }
  chain(k, apron, curve(17, [-.42, 1.98, .42], [-.18, 1.84, .55], [.12, 1.82, .57], [.44, 1.98, .42]), .034, 0x9aa3ad);
  {
    const S = flap(k, apron, 'salCap', { x0: -.34, x1: .40, y0: 1.96, y1: .56, slip: -.06, wide: 1.45, torn: .05, z: .42, out: .16 }, 0x26262d);
    licks(k, apron, 'cap', S(.03), { n: 6, u0: .02, u1: .98, v0: .98, up: -.34, w: .080, t: .03, c: p => V(p.x, p.y, p.z - 1) }, 0xf0601c, 0xffd23a);
    tongue(k, apron, 'salCapH', curve(8, [-.16, 1.80, .60], [-.13, 1.62, .62], [-.20, 1.50, .63]), .050, { cols: [0x9f3b52, 0x9f3b52, 0x7a2438, 0x7a2438], heart: null });
    F(apron, box(.045, .26, .045, .01), silver, [.16, 1.68, .60]);
    F(apron, box(.19, .11, .10, .02), 0xc99a5a, [.16, 1.53, .61]);
  }
  hide(k, cape, 'salCap', { a0: 1.45, a1: 2 * PI - 1.10, y0: 3.20, y1: .62, r0: [.98, .62], r1: [1.25, .92], dx: -.72, dz: -.20, folds: 5, amp: .12, lift: .42, torn: .10, teeth: 4 }, 0x45443e, 0x605e55, { kind: 'gem', nu: 11, nv: 10, h: .014, jit: .4, cols: [0x37362f], px: 0, size: (u, v) => Math.sin(u * 77 + v * 41) > .35 ? .7 : 0 });
  torch(k, blackPack(k, torso), 'salCap', [.16, 1.02, .02], hi, [
    [[[0, .40, 0], [-.10, .70, .0], [-.42, .86, 0], [-.80, .80, 0], [-1.15, .52, 0], [-1.60, .50, 0]], .20, { cols: EMBER }],
    [[[.06, .42, .06], [-.06, .82, .06], [-.40, 1.02, .06], [-.84, .98, .06], [-1.20, .84, .06]], .13, { cols: EMBER }],
    [[[.08, .45, -.05], [.14, .68, -.05], [.04, .90, -.05], [.02, 1.06, -.05]], .12, { cols: [FIRE[0], FIRE[1], FIRE[2], 0xb8321c] }],
    [[[-.05, .36, .12], [-.24, .56, .12], [-.52, .58, .12], [-.80, .46, .12]], .10, { cols: [FIRE[0], FIRE[1], FIRE[2], 0xb8321c] }],
  ]);
  onPad(k, b.pads[0], 'sal', ORANGE, .72, .95);
  {
    const S = cover(k, b.pads[0], 'salCap0', { a0: -1.45, a1: .35, y1: -.22, o: .03, torn: 0 }, 0x7a4a28);
    scales(k, b.pads[0], 'salCap0', S(.035), { kind: 'drake', nu: 7, nv: 6, h: .035, cols: [0xd9823c, 0xe8994e, 0xc46f30], size: () => .92 });
  }
  cover(k, b.pads[1], 'salCap1', { a0: -1.55, a1: 1.50, y1: -.08, o: .045, torn: .12, teeth: 2.6 }, 0x5c1f30, { kind: 'gem', nu: 9, nv: 6, h: .06, cols: [0x9a4458, 0xb05a6c, 0xc4707f], size: () => .82 });
  {
    const D = V(-.56, -.62, .55).normalize(), w = hold(k, b, 0, 'salCap0', V(-1.14, 2.44, -.04), V(-1.32, 1.98, .24), D, o);
    F(w, cyl(.060, .060, 1.70, 14), 0x2c2d34, [0, .30, 0], { px: k.px });
    for (const [y, r, h, c] of [[-.50, .085, .12, hi], [.22, .085, .10, hi], [.46, .080, .16, silver], [.66, .085, .10, 0x8a3a30], [.80, .11, .12, hi]]) F(w, cyl(r, r, h, 16), c, [0, y, 0]);
    hose(k, w, V(.07, .20, .06), V(.20, .44, .10), V(.09, .74, .06), .028, [0x8a3a30, 0x5e241f], 9);
    const q = grp(w, [0, 1.12, 0]);
    A(q, cyl(.255, .255, .62, 28), BLACK, [-.06, 0, 0], { r: [0, 0, PI / 2] });
    for (const x of [-.30, -.18]) F(q, cyl(.275, .275, .06, 28), 0x474e59, [x, 0, 0], { r: [0, 0, PI / 2] });
    A(q, cyl(.27, .29, .14, 28), hi, [.30, 0, 0], { r: [0, 0, PI / 2] });
    A(q, cyl(.25, .27, .12, 28), 0x9aa3ad, [.42, 0, 0], { r: [0, 0, PI / 2] });
    F(q, cyl(.17, .17, .04, 24), 0xc6cdd6, [.485, 0, 0], { r: [0, 0, PI / 2] });
    A(q, cyl(.25, .23, .10, 28), 0x3a404a, [-.42, 0, 0], { r: [0, 0, PI / 2] });
    const m = grp(q, [.02, .0, .25], [0, 0, -PI / 2 + .75]);
    lamp(k, m, .115, 0xc99a5a, 0xffb83a);
    for (const [i, x, l] of [[0, -.10, .60], [1, .04, .74]]) parchment(k, b.arm[0], 'salCapR' + i, curve(8, [-1.02 + x * .3, 1.88, .40], [-1.05 + x, 1.62, .46], [-1.18 + x, 1.88 - l, .40]), .055);
  }
  {
    const at = V(1.50, 2.92, .66), d = V(.80, .04, .60).normalize();
    hold(k, b, 1, 'salCap1', V(1.18, 2.84, .16), at, V(.12, 1, -.10).normalize(), o);
    const g = gun(b.arm[1], at.clone().addScaledVector(d, .22).add(V(0, .24, 0)), d);
    g.scale.setScalar(.86);
    flamer(k, g, 'salCap', { body: BLACK, jacket: 0xa5663c, metal: 0x9aa3ad, trim: 0xd0a05c, tank: 0, len: .62 });
    lamp(k, g, .075, 0xd0a05c, 0xffb83a).position.set(-.02, .02, .13);
    hose(k, b.arm[1], g.put(.0, -.18, 0), V(1.92, 2.05, .80), V(1.22, 2.32, .28), .062, [BLACK, 0x565e69], 18);
    F(b.arm[1], cyl(.10, .10, .12, 16), hi, [1.22, 2.36, .24], { r: [0, 0, .9] });
  }
  for (const i of [0, 1]) { kneeRim(k, b, i, 'salCap', hi); greaveFire(k, b, i, 'salCap', hi, 0xffa436); }
  return b.root;
};

const smith = px => {
  const P = { f: 0x1d7a3a, hi: 0x9c6440, gold: 0xb67a48, white: 0xe6dfcc, silver: STEEL, eye: 0xff5a20 }, DARKRED = 0x4a2c22, OLIVE = [0x6b6a34, 0x7f7c42, 0x59592b], TAN = 0xa8904e, BONE = 0xd8cba2;
  const rim = { rim: P.hi }, b = hero(P, { px, belt: P.hi, collar: 0, backpack: 0, size: 1.22, tall: 5.3, swing: [.03, .22], wide: .75, face: 1.10, padR: [P.f, P.hi, rim], padL: [BLACK, P.hi, rim] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, hi, gold, white, silver } = P, o = { f, hi: gold, cuff: hi };
  bare(b);
  gorget(k, torso, 'salSmi', hi, gold, { s: .90, p: [0, 3.02, -.02] });
  b.head.position.y += .06;
  b.head.rotation.set(.07, .14, 0);
  b.face({ skin: 0x4c4542, shade: 0x1f1a19, brow: 0x2a2321, iris: 0xff5a20, lean: 1 });
  for (const s of S2) N(b.head, ball(.017, 10), 0xff5a20, [s * .071, .030, .215], { e: 1, s: [1.5, .8, .6] });
  sunrise(k, torso, 'salSmi', B, 2.86, gold, 7, .84, .26);
  mark(k, torso, 'sal', .46, white, [0, 2.80, .57], .07);
  chestFire(k, torso, 'salSmi', B, hi, 0xe09a56, { y: 2.42, up: .24, n: 11 });
  for (const i of [0, 1]) {
    const y = 2.34 - i * .14;
    A(torso, C('salSmiAb' + i, () => loft([[y - .15, .40, .33], [y - .12, .435, .365], [y - .02, .45, .38], [y + .01, .42, .35]].map(r => [...r, .03, 0, 2.5]), 40)), f, [0, 0, 0], { px: px * .8 });
  }
  {
    const m = grp(torso, B(-.62, 2.46).add(V(0, 0, .04)).toArray(), [0, -.50, 0]);
    A(m, tor(.15, .045), gold);
    N(m, cyl(.13, .13, .04, 24), BLACK, [0, 0, 0], { r: [PI / 2, 0, 0] });
    F(m, ball(.075, 16), 0x46d060, [0, 0, .02], { s: [1, 1.2, .7] });
  }
  F(torso, box(.40, .26, .12, .03), gold, [0, 2.02, .42], { px });
  lamp(k, torso, .095, white, 0xffa030).position.set(0, 2.02, .49);
  strips(k, apron, 'salSmi', { n: 5, half: .72, y: 1.94, rx: .44, rz: .42, len: .92, w: .175, stud: gold, tip: gold }, DARKRED, 0x5c3a2c);
  for (const s of S2) {
    const S = (u, v) => { const a = s * mix(.86, 1.85, u), q = v * .10; return V(Math.sin(a) * (.50 + q), mix(1.98, 1.46, v) - .04 * Math.sin(u * PI), Math.cos(a) * (.42 + q)); };
    A(torso, skin('salSmiH' + s, S, 20, 10, .04), 0x4a4f24);
    scales(k, torso, 'salSmiH' + s, (u, v) => { const p = S(u, v); return p.addScaledVector(V(p.x, 0, p.z).normalize(), .04); }, { kind: 'drake', nu: 6, nv: 5, h: .035, cols: OLIVE });
    F(torso, edging('salSmiHe' + s, S, t => [mix(.03, .97, t), .95], .035, .055, 20), hi);
  }
  for (const i of [0, 1]) {
    const q = b.leg[i].shin.children[0], S = b.leg[i].skin;
    kneeRim(k, b, i, 'salSmi', gold);
    greaveFire(k, b, i, 'salSmi', hi, 0xe09a56, { high: .56 });
    scales(k, q, 'salSmiG' + i, (u, v) => S(mix(.24, .76, u), mix(.12, .62, v)), { kind: 'drake', nu: 7, nv: 6, h: .05, cols: [0x8a5636, 0x9c6440, 0x7a4a2e], size: (u, v) => v > .55 && Math.abs(u - .5) < .25 ? 0 : .95 });
    const m = b.knee[i];
    A(m, tor(.225, .060), hi, [0, 0, .06], { s: [1, 1.08, 1] });
    for (const x of [-2, -1, 0, 1, 2]) F(m, cyl(.028, .002, .12, 8), 0xf0e8d0, [x * .062, .05 - .012 * x * x, .20 - .010 * x * x], { px: k.fine * .5 });
    N(m, box(.34, .035, .05, .01), hi, [0, .115, .165]);
  }
  beast(k, torso, [-.80, 3.42, .10], BONE, 1.0);
  flap(k, torso, 'salSmi', { x0: -.92, x1: -.50, y0: 3.12, y1: 1.86, z: .60, out: .02, slip: .02, wide: .9, torn: .22, teeth: 1.5 }, 0x55552a, { kind: 'drake', nu: 4, nv: 9, h: .05, cols: OLIVE });
  {
    const pad = b.pads[1];
    onPad(k, pad, 'sal', white, .42, .85);
    licks(k, pad, 'smiP', (u, v) => padAt(mix(-1.3, 1.3, u), mix(.30, -.24, v), .02), { n: 9, u0: 0, u1: 1, v0: .98, up: -.62, w: .06 }, hi, 0xe09a56);
    for (let i = 0; i < 7; i++) { const a = -.95 + i * .36, t = grp(pad, padAt(a, -.36, .0).toArray(), [0, PI / 2 - a, 0]); F(t, box(.15, .30, .04, .015), i & 1 ? DARKRED : 0x5c3a2c, [0, -.10, 0]); F(t, box(.16, .05, .06, .015), gold, [0, -.25, 0], { px: k.fine * .7 }); }
  }
  {
    const p = grp(torso, [0, 3.04, -.66]);
    A(p, box(.90, .92, .36, .08), f);
    F(p, box(.62, .14, .42, .04), hi, [0, .42, 0]);
    F(p, cyl(.24, .24, .10, 26), hi, [0, .02, -.18], { r: [PI / 2, 0, 0] });
    F(p, ball(.12, 18), 0x46d060, [0, .02, -.22], { s: [1, 1, .6] });
    for (const s of S2) { A(p, ball(.24, 24), f, [s * .60, .36, .02]); F(p, cyl(.16, .19, .14, 20), silver, [s * .76, .44, -.04], { r: [0, 0, -s * 1.1] }); N(p, cyl(.12, .12, .02, 18), INK, [s * .835, .48, -.04], { r: [0, 0, -s * 1.1] }); }
    A(p, C('salSmiCr', () => new T.TorusGeometry(.40, .055, 8, 24, PI)), hi, [.22, .46, .06]);
    for (let i = 0; i < 9; i++) {
      const a = mix(1.62, -.35, i / 8), l = .62 - .03 * Math.abs(i - 4) - (i & 1 ? .16 : 0), at = r => [.22 + Math.sin(a) * r, .46 + Math.cos(a) * r, .06 - (i & 1) * .05];
      tongue(k, p, 'salSmiF' + i, curve(10, at(.38), at(.38 + l * .5).map((v, j) => v + (j == 0 ? .05 : 0)), at(.38 + l)), .085, { cols: [0x7a4526, 0x9c5c34, 0xb4703e, 0x7a4526], heart: 0xd28a4a });
    }
  }
  hide(k, cape, 'salSmiC', { a0: .95, a1: 2 * PI - 1.35, y0: 3.26, y1: .30, r0: [1.10, .68], r1: [1.52, 1.0], dx: .52, dz: -.22, folds: 5, amp: .09, lift: .12, torn: .08, teeth: 9 }, 0x4f4e26, TAN, { kind: 'drake', nu: 17, nv: 14, h: .075, cols: OLIVE });
  {
    const at = V(-1.36, 3.62, .52), D = V(.40, .72, -.56).normalize(), w = hold(k, b, 0, 'salSmi0', V(-1.44, 2.84, .10), at, D, { ...o, cuff: gold });
    F(w, cyl(.065, .065, 1.55, 14), 0x7a3a26, [0, .15, 0], { px });
    scales(k, w, 'salSmiS', (u, v) => { const a = u * 2 * PI; return V(Math.sin(a) * .066, mix(-.12, -.62, v), Math.cos(a) * .066); }, { kind: 'drake', nu: 6, nv: 5, h: .025, cols: [0x7a3a26, 0x96502f] });
    for (const [y, r, h, c] of [[-.66, .09, .10, gold], [.20, .085, .10, gold], [.42, .085, .20, BLACK], [.60, .095, .10, gold]]) F(w, cyl(r, r, h, 16), c, [0, y, 0]);
    A(w, cyl(.045, .003, .26, 10), gold, [0, -.82, 0]);
    const q = grp(w, [0, 1.0, 0], [0, .35, 0]);
    A(q, box(.52, .50, .50, .04), 0x3a2a24);
    A(q, box(.40, .58, .58, .03), 0xa9a898, [-.42, 0, 0]);
    F(q, box(.05, .44, .44, .02), 0xc6c4b4, [-.63, 0, 0]);
    A(q, box(.26, .58, .58, .04), hi, [.34, 0, 0]);
    F(q, box(.10, .50, .50, .03), 0x59606c, [.51, 0, 0]);
    for (const x of [-.18, .16]) F(q, box(.06, .60, .60, .02), gold, [x, 0, 0]);
    F(q, cyl(.13, .15, .14, 16), gold, [0, .32, 0]);
    for (const e of S2) mark(k, q, 'sal', .36, 0xf08a35, [-.01, 0, e * .265], .03);
  }
  {
    const el = V(1.24, 2.50, .06), wr = V(1.52, 1.98, .44);
    arm(k, b.arm[1], 'salSmi1', 1, V(.78, 2.96, 0), el, wr, V(.55, .75, .35), { ...PD, R: .235, fs: 1.6, f, hi, cuff: gold });
    const d = wr.clone().sub(el).normalize(), q = frame(b.arm[1], el.clone().addScaledVector(d, .34), d.clone().negate(), V(.5, .5, .7));
    const S = (u, v) => { const a = u * 2 * PI; return V(Math.sin(a) * .245, mix(.24, -.18, v), Math.cos(a) * .245); };
    scales(k, q, 'salSmiA', S, { kind: 'drake', nu: 9, nv: 4, h: .05, cols: [0x9c6440, 0xb67a48, 0x7a4a2e] });
    F(q, tor(.255, .04), gold, [0, .26, 0], { r: [PI / 2, 0, 0] });
  }
  {
    const h = grp(torso, [-.66, 1.62, .10], [-.10, -.8, -.08]);
    A(h, box(.10, .46, .14, .03), 0x3a2a22);
    A(h, cyl(.085, .085, .22, 16), silver, [0, .20, .06]);
    F(h, cyl(.035, .035, .30, 12), silver, [0, -.24, .06]);
  }
  return b.root;
};

const CROC = [0x68382f, 0x7a463a, 0x895447], RAW = 0x3f221c, GILT = 0xb98d45, PELT = 0xa9a396;
const tanned = (k, pad, id, y1, front = .98) => {
  cover(k, pad, id, { a0: -1.52, a1: front + .1, y1, o: .045, torn: .10, teeth: 2 }, RAW, { kind: 'croc', nu: 7, nv: 6, h: .028, cols: CROC, size: () => .96 });
  cover(k, pad, id + 'p', { a0: front, a1: 1.54, y1: y1 - .04, o: .075, torn: .14, teeth: 1.4 }, PELT);
};
const clasp = (k, g, p, turn, r, ring, on, light) => {
  const q = k.grp(g, p, [-.2, turn, 0]);
  k.A(q, cyl(r, r, .07, 26), ring, [0, 0, .03], { r: [PI / 2, 0, 0] });
  k.F(q, cyl(r * .76, r * .76, .09, 24), on, [0, 0, .035], { r: [PI / 2, 0, 0] });
  lamp(k, q, r * .42, ring, light).position.z = .07;
};
const barrelFire = (k, q, id, x0, x1, r, y = 0, z = 0) => licks(k, q, id, (u, v) => V(mix(x0, x1, v), y + Math.cos(u * 2 * PI) * r, z + Math.sin(u * 2 * PI) * r), { n: 6, u0: 0, u1: 1, v0: 1, up: -.9, w: .050, t: .022, sway: .3, c: p => V(p.x, y, z) }, GILT);
const cracks = (k, q, L, z) => { for (const [x, y, l, a] of L) for (const e of S2) { k.N(q, box(l, .035, .02, .006), 0xff7a1e, [x, y, e * z], { r: [0, 0, a], e: 1 }); k.N(q, box(l * .55, .016, .02, .004), 0xffd45a, [x, y, e * (z + .004)], { r: [0, 0, a], e: 1 }); } };

const cowl = (k, g, id, c, rim) => {
  const m = V(0, .02, -.04), R = V(.345, .430, .375), rear = V(0, .12, -1).normalize();
  const S = (u, v) => {
    const t = u * 2 * PI - PI / 2, up = Math.max(0, Math.sin(t)), x = .235 * Math.cos(t) * (1 - .42 * up * up) / R.x, y = (-.06 + (up ? .275 : .30) * Math.sin(t)) / R.y;
    const a = V(x, y, Math.sqrt(Math.max(.05, 1 - x * x - y * y))).normalize(), w = a.angleTo(rear), q = a.multiplyScalar(Math.sin((1 - v) * w)).addScaledVector(rear, Math.sin(v * w)).divideScalar(Math.sin(w));
    q.multiplyScalar(1 + .025 * Math.sin(t * 7) * Math.sin(v * PI));
    return V(q.x * R.x, q.y * R.y + .075 * Math.max(0, q.y) ** 5, q.z * R.z + .075 * Math.max(0, q.z) * up).add(m);
  };
  k.A(g, skin('cwl' + id, S, 60, 18, .035, () => m), c);
  k.F(g, edging('cwr' + id, S, t => [mix(.005, .995, t), .02], .030, .055, 56, () => m), rim);
  k.N(g, ball(1, 26), 0x0d0f14, [0, .02, -.065], { s: [.30, .38, .260] });
};
const longRifle = (k, q, id, f) => {
  const { A, F, N } = k, across = { r: [0, 0, PI / 2] };
  A(q, ext(id + 'Stk', [[-1.02, .10], [-.44, .15], [-.44, -.10], [-.66, -.10], [-1.02, -.24]], .13, .02), BLACK);
  F(q, box(.07, .37, .18, .02), GILT, [-1.03, -.07, 0]);
  A(q, box(.96, .30, .22, .03), 0x2f2a2a, [.0, .0, 0]);
  F(q, box(.98, .06, .15, .015), 0x59606c, [.06, .17, 0]);
  A(q, box(.46, .21, .20, .03), 0x3a404a, [.68, -.02, 0]);
  for (let i = 0; i < 4; i++) N(q, box(.035, .13, .22, .006), INK, [.54 + i * .09, -.02, 0]);
  A(q, box(.18, .32, .15, .02), 0x4a3b30, [-.02, -.26, 0]);
  F(q, box(.20, .06, .17, .015), GILT, [-.02, -.41, 0]);
  F(q, box(.11, .28, .13, .03), INK, [-.36, -.26, 0], { r: [0, 0, -.25] });
  cracks(k, q, [[-.34, .03, .16, 1.0], [-.22, -.04, .13, -.9], [.42, .05, .15, .8]], .112);
  for (const e of S2) mark(k, q, 'sal', .25, 0xe0b050, [.14, .0, e * .115], .03);
  A(q, cyl(.088, .088, .60, 18), f, [.0, .33, 0], across);
  A(q, cyl(.098, .118, .17, 20), GILT, [.36, .33, 0], across);
  barrelFire(k, q, id + 'Sc', -.02, .28, .088, .33);
  N(q, cyl(.090, .090, .02, 18), 0x7fe6b0, [.45, .33, 0], { ...across, e: 1 });
  F(q, cyl(.105, .095, .13, 18), BLACK, [-.34, .33, 0], across);
  F(q, cyl(.05, .05, .09, 14), GILT, [-.04, .44, 0]);
  for (const x of [-.18, .20]) F(q, box(.08, .12, .13, .01), 0x59606c, [x, .23, 0]);
  F(q, cyl(.055, .055, .34, 14), 0x59606c, [1.05, .0, 0], { ...across, px: k.px * .8 });
  A(q, cyl(.120, .120, .50, 20), f, [1.44, .0, 0], across);
  A(q, cyl(.128, .128, .17, 20), GILT, [1.76, .0, 0], across);
  barrelFire(k, q, id + 'Mz', 1.24, 1.69, .12);
  N(q, cyl(.075, .075, .02, 16), INK, [1.85, .0, 0], across);
  N(q, cyl(.042, .042, .262, 14), INK, [1.76, .0, 0], { r: [PI / 2, 0, 0], s: [1.35, 1, 1] });
};
const sniper = px => {
  const P = { f: 0x2a7f3c, hi: GILT, gold: GILT, white: 0xe9e6dc, silver: STEEL, eye: 0xff5a24 }, LIGHT = 0x4aa85a, HOOD = 0x474c55, LEATHER = 0x2b2a2e;
  const rim = { rim: GILT }, b = hero(P, { px, belt: LEATHER, collar: 0, swing: [.05, .05], wide: .85, cap: [0x2f343c, P.f], padR: [BLACK, GILT, rim], padL: [BLACK, GILT, rim] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, silver } = P, o = { f, hi: LIGHT, cuff: 0x3a404a };
  bare(b);
  gorget(k, torso, 'salSni', f, LIGHT, { s: .98, p: [0, 3.05, -.04] });
  {
    const h = b.head;
    h.position.y += .06;
    for (const s of S2) {
      N(h, ext('salSniEy' + s, [[-.045, -.004], [.0, .024], [.050, .034], [.040, .002], [.0, -.014]].map(([x, y]) => [s * x, y]), .04, .004), 0xff5a24, [s * .085, .030, .195], { e: 1, r: [0, s * .3, 0] });
      N(h, box(.05, .010, .02, .003), 0xffd08a, [s * .088, .038, .222], { e: 1, r: [0, s * .3, s * .35] });
    }
    A(h, ext('salSniMk', [[-.055, .09], [.055, .09], [.10, .0], [.150, -.07], [.125, -.17], [.07, -.25], [-.07, -.25], [-.125, -.17], [-.150, -.07], [-.10, .0]], .16, .03), f, [0, -.07, .165], { r: [-.06, 0, 0], px: k.fine * 1.3 });
    F(h, ext('salSniNs', [[-.040, .10], [.040, .10], [.070, -.10], [-.070, -.10]], .10, .015), LIGHT, [0, -.075, .250], { r: [-.12, 0, 0] });
    for (const y of [-.095, -.125, -.155]) N(h, box(.09, .013, .02, .003), INK, [0, y, .318]);
    A(h, box(.13, .15, .12, .03), f, [0, -.255, .255], { px: k.fine * 1.3 });
    for (const x of [-.035, 0, .035]) N(h, box(.015, .10, .02, .003), INK, [x, -.255, .320]);
    for (const s of S2) {
      F(h, cyl(.060, .070, .07, 16), silver, [s * .125, -.170, .270], { r: [PI / 2 - .2, 0, -s * .6] });
      hose(k, h, V(s * .14, -.18, .29), V(s * .32, -.36, .30), V(s * .23, -.06, .12), .046, [0x7d858f, 0x4a505b], 10);
    }
    cowl(k, h, 'salSni', HOOD, 0x585e69);
  }
  chestFire(k, torso, 'salSni', B, GILT, 0xe8903a, { y: 2.55, up: .36, w: .085 });
  F(torso, edging('salSniBt', (t, v) => B(mix(-.72, .98, t), mix(3.04, 2.50, t) + v), t => [t, 0], .060, .055, 30), LEATHER, [0, 0, 0], { px: k.px * .8 });
  clasp(k, torso, B(.36, 2.98).toArray(), .30, .13, 0xd0a04c, f, 0xffb83a);
  licks(k, torso, 'salSniDs', (u, v) => B(mix(.12, .60, u), mix(3.18, 2.98, v)), { n: 4, u0: .05, u1: .95, v0: .9, up: -.8, w: .035, t: .03 }, GILT);
  tanned(k, b.pads[0], 'salSni0', -.22);
  tanned(k, b.pads[1], 'salSni1', .10);
  for (const i of [0, 1]) licks(k, b.pads[i], 'salSniP' + i, (u, v) => padAt(mix(-1.3, 1.3, u), mix(.20, -.25, v), .02), { n: 8, u0: 0, u1: 1, v0: .98, up: -.62, w: .055 }, GILT, 0xe8903a);
  onPad(k, b.pads[1], 'sal', 0xf0f2ee, .28, .50, -.02);
  for (const s of S2) clasp(k, torso, [s * .60, 2.98, .50], s * .5, .125, GILT, 0x4a3a28, 0xffb83a);
  chain(k, torso, curve(8, [-.62, 2.96, .60], [-.80, 2.78, .62], [-1.02, 2.82, .54]), .034, 0x59606c);
  for (const [x, y] of [[-.76, 2.76], [-.96, 2.78]]) tongue(k, torso, 'salSniTh' + x, curve(8, [x, y, .62], [x - .05, y - .15, .65], [x + .05, y - .28, .66]), .050, { cols: [0xe6dcc0, 0xe6dcc0, 0xd2c49c, 0xb09c70], heart: null });
  {
    const m = grp(torso, [0, 1.99, .43]);
    for (const s of S2) F(m, ext('salSniBk' + s, [[.16, .12], [.44, .08], [.46, -.08], [.16, -.12]].map(([x, y]) => [s * x, y]), .06, .015), GILT, [0, 0, -.03], { r: [0, s * .28, 0] });
    A(m, cyl(.215, .215, .10, 30), BLACK, [0, 0, .02], { r: [PI / 2, 0, 0] });
    A(m, tor(.215, .040), GILT, [0, 0, .07]);
    mark(k, m, 'sal', .30, 0xe0b050, [0, 0, .09]);
  }
  chain(k, apron, curve(10, [-.26, 1.86, .50], [0, 1.68, .60], [.28, 1.86, .50]), .034, 0x7d8591);
  for (const [x, l] of [[.08, .24], [.20, .22]]) tongue(k, apron, 'salSniFg' + x, curve(8, [x, 1.72, .62], [x + .05, 1.72 - l * .6, .65], [x - .03, 1.72 - l, .66]), .045, { cols: [0xe6dcc0, 0xe6dcc0, 0xd2c49c, 0xb09c70], heart: null });
  F(apron, box(.035, .26, .035, .008), 0x8b929c, [-.10, 1.56, .63]);
  F(apron, box(.12, .10, .06, .015), 0xe07a2a, [-.08, 1.40, .64]);
  flap(k, apron, 'salSni', { x0: -.27, x1: .27, y0: 1.94, y1: .80, wide: 1.10, torn: .18, teeth: 1.4, even: 4 }, RAW, { kind: 'croc', nu: 4, nv: 10, h: .028, cols: CROC, size: () => .96 });
  hide(k, cape, 'salSniC', { a0: 1.75, a1: 2 * PI - 1.75, y0: 3.22, y1: .80, r0: [.98, .55], r1: [1.02, .84], folds: 5, amp: .07, torn: .12, teeth: 5, even: 6 }, RAW, 0x3a211d, { kind: 'croc', nu: 13, nv: 12, h: .032, cols: CROC, size: () => .96 });
  for (let i = 0; i < 3; i++) { const t = grp(torso, [-.62 - i * .02, 1.90 - i * .19, .16], [-.05, -.85, -.06]); A(t, box(.32, .18, .18, .03), LEATHER, [0, 0, 0], { px: k.px * .8 }); F(t, box(.33, .07, .20, .02), 0x3f3d43, [0, .06, 0], { px: k.fine * .7 }); N(t, ball(.026, 8), GILT, [0, -.01, .105]); }
  A(torso, box(.20, .60, .25, .04), 0x2f343c, [.68, 1.70, .12], { r: [-.08, .4, .10] });
  F(torso, cyl(.08, .08, .20, 16), 0x59606c, [.72, 1.34, .16], { r: [-.08, 0, .10] });
  F(torso, cyl(.085, .085, .05, 16), GILT, [.73, 1.23, .165], { r: [-.08, 0, .10] });
  { const t = grp(torso, [.47, 1.70, .42], [-.12, .45, .06]); for (const x of [-.055, .055]) F(t, box(.06, .34, .06, .012), 0x7d8591, [x, .06, 0]); F(t, tor(.095, .030), 0x7d8591, [0, -.18, 0]); }
  for (const [i, s] of S2.entries()) { const d = V(s * .26, -.69, .13).normalize(), m = F(b.leg[i].thigh, cyl(.282, .282, .075, 26), LEATHER, [s * .37, 1.47, .075]); m.quaternion.setFromUnitVectors(V(0, -1, 0), d); }
  const g = gun(b.arm[0], V(-.10, 2.16, .86), V(.84, -.19, .50));
  g.scale.setScalar(1.12);
  longRifle(k, g, 'salSni', f);
  hold(k, b, 0, 'salSni0', V(-1.20, 2.46, .02), g.put(-.36, -.24, 0), g.put(-.30, 0, 0).sub(g.put(-.37, -.3, 0)).normalize(), o);
  hold(k, b, 1, 'salSni1', V(1.20, 2.42, .30), g.put(.70, -.14, .02), V(.84, -.19, .50).normalize(), o);
  {
    const q = frame(b.arm[1], V(1.05, 2.34, .52), V(.72, .10, -.68).normalize(), V(.4, .5, .7));
    A(q, box(.24, .30, .12, .03), 0x3a404a, [0, 0, .20], { px: k.px * .8 });
    N(q, box(.15, .17, .02, .01), 0x8be04a, [0, 0, .265], { e: 1 });
  }
  b.both();
  for (const y of [-.12, -.04, .04, .12]) N(b.knee[0], box(.36 - Math.abs(y) * .9, .018, .03, .005), INK, [0, y, .195 - Math.abs(y) * .25]);
  mark(k, b.knee[1], 'sal', .26, 0xf0f2ee, [0, .01, .20]);
  for (const i of [0, 1]) greaveFire(k, b, i, 'salSni', GILT, 0xe8903a);
  return b.root;
};

const melter = (k, q, id, f) => {
  const { A, F, N } = k, across = { r: [0, 0, PI / 2] };
  A(q, box(1.02, .46, .36, .05), 0x2f2a2a, [-.08, 0, 0]);
  F(q, box(1.04, .07, .38, .02), 0x7a5a3a, [-.08, .22, 0]);
  A(q, box(.72, .22, .30, .04), 0x4a3b30, [-.10, -.31, 0]);
  for (let i = 0; i < 6; i++) N(q, box(.035, .15, .32, .008), INK, [-.38 + i * .10, -.31, 0]);
  cracks(k, q, [[-.44, .04, .20, 1.3], [-.02, .10, .17, 1.1], [.33, -.06, .22, 1.25], [-.20, -.12, .14, -.5]], .183);
  for (const e of S2) { mark(k, q, 'sal', .38, 0xe0b050, [.16, .01, e * .185], .04); F(q, cyl(.07, .07, .30, 16), 0x9aa3ad, [-.28, .13, e * .19], across); }
  A(q, box(.17, .66, .44, .04), GILT, [.47, -.03, 0]);
  A(q, ext(id + 'Hd', [[-.10, .22], [-.04, .48], [.42, .48], [.46, .22], [.35, .22], [.33, .38], [.05, .38], [.01, .22]], .11, .02), 0x3a404a);
  A(q, box(.34, .12, .14, .03), 0x3a404a, [-.66, .20, 0]);
  for (let i = 0; i < 3; i++) {
    const y = .08 - i * .13;
    F(q, cyl(.075, .075, .16, 14), 0x9aa3ad, [-.65, y, 0], across);
    hose(k, q, V(-.70, y, 0), V(-1.12 + i * .06, y - .28, .06), V(-.42 - i * .04, -.50 - i * .05, .08), .050, [0x7a4a3a, 0x52312a], 12);
  }
  for (const [n, y, z] of [[0, .16, -.02], [1, -.20, .06]]) {
    A(q, cyl(.178, .178, .62, 24), f, [.86, y, z], across);
    barrelFire(k, q, id + n, .62, 1.15, .178, y, z);
    A(q, cyl(.192, .192, .13, 24), GILT, [1.21, y, z], across);
    A(q, cyl(.150, .165, .15, 22), 0x59606c, [1.33, y, z], across);
    N(q, cyl(.105, .105, .02, 18), INK, [1.412, y, z], across);
    for (const h of [-.065, .065]) for (const x of [.68, .88]) N(q, box(.13, .042, .358, .018), INK, [x, y + h, z]);
  }
};
const heavy = px => {
  const P = { f: 0x33883e, hi: GILT, gold: GILT, white: 0xe9e6dc, silver: STEEL, eye: 0xffc83a }, LIGHT = 0x55ad58, IRON = 0x59606c;
  const rim = { rim: GILT }, b = gravis(P, { px, hood: 0, face: 1.10, tall: 5.7, swing: [.05, .05], padR: [0x3a3330, GILT, rim], padL: [0x3a3330, GILT, rim] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, { f, silver } = P, o = { f, hi: LIGHT, cuff: GILT, R: .27, fs: 1.75, r: .18 };
  bare(b);
  {
    const S = (u, v) => { const a = mix(-PI, PI, u), back = (1 - Math.cos(a)) / 2; return V(Math.sin(a) * mix(.52, .60, v), mix(3.04, 3.21 + .84 * back ** 1.7, v), -.03 + Math.cos(a) * mix(.48, .56, v)); };
    A(torso, skin('salHeaCo', S, 48, 12, .06), f);
    F(torso, edging('salHeaCe', S, t => [mix(.004, .996, t), .97], .055, .075, 56), GILT);
    N(torso, cyl(.30, .40, .40, 24), 0x15171d, [0, 3.18, -.04]);
  }
  b.head.position.set(0, 3.66, .10);
  b.helmet({ f, stripe: f, metal: 0x3a404a, eye: P.eye });
  mark(k, b.head, 'sal', .11, 0xe0b050, [0, .20, .245]);
  snout(k, b.head, 0x3f6b45, 0x23262f);
  chestFire(k, torso, 'salHea', B, GILT, 0xe8903a, { y: 2.46, up: .36, w: .095, a: 1.15, n: 10 });
  {
    const v = grp(torso, [0, 2.96, .70], [-.10, 0, 0]);
    A(v, cyl(.185, .20, .12, 30), silver, [0, 0, .02], { r: [PI / 2, 0, 0] });
    N(v, cyl(.135, .135, .13, 28), INK, [0, 0, .022], { r: [PI / 2, 0, 0] });
    for (const x of [-.07, 0, .07]) N(v, box(.040, .20 - 1.0 * Math.abs(x), .04, .012), 0xc6cdd6, [x, 0, .085]);
    for (const s of S2) hose(k, torso, V(s * .20, 2.96, .70), V(s * .56, 2.90, .92), V(s * .72, 3.22, .42), .062, [0x8d95a0, 0x565e69], 13);
  }
  tanned(k, b.pads[0], 'salHea0', -.10);
  tanned(k, b.pads[1], 'salHea1', -.06);
  for (const [i, s] of S2.entries()) {
    licks(k, b.pads[i], 'salHeaP' + i, (u, v) => padAt(mix(-1.3, 1.3, u), mix(.20, -.25, v), .02), { n: 8, u0: 0, u1: 1, v0: .98, up: -.62, w: .055 }, GILT, 0xe8903a);
    clasp(k, torso, [s * .74, 3.02, .58], s * .45, .150, IRON, 0x2b2f38, 0xffb83a);
    flap(k, torso, 'salHeaS' + i, { x0: s * .74 - .12, x1: s * .74 + .12, y0: 2.95, y1: 2.26, z: .60, out: .05, torn: .22, teeth: 1.5 }, RAW, { kind: 'croc', nu: 2, nv: 6, h: .028, cols: CROC, size: () => .95 });
  }
  {
    A(torso, C('salHeaBl', () => loft([[1.92, .56, .46], [1.94, .59, .49], [2.09, .59, .49], [2.11, .56, .46]].map(r => [...r, .01, 0, 2.7]), 40)), 0x7a5a30);
    const S = (u, v) => { const a = mix(-1.1, 1.1, u); return V(Math.sin(a) * .62, mix(2.12, 1.92, v), .01 + Math.cos(a) * .52); };
    licks(k, torso, 'salHeaBf', S, { n: 8, u0: 0, u1: 1, v0: .95, up: -.85, w: .045, t: .04 }, 0xd0a04c);
    const m = grp(torso, [0, 2.01, .54]);
    A(m, cyl(.225, .225, .10, 30), BLACK, [0, 0, .02], { r: [PI / 2, 0, 0] });
    A(m, tor(.225, .042), GILT, [0, 0, .07]);
    mark(k, m, 'sal', .32, 0xe0b050, [0, 0, .09]);
  }
  chain(k, apron, curve(11, [-.34, 1.90, .52], [0, 1.72, .66], [.36, 1.90, .52]), .036, 0x7d8591);
  flap(k, apron, 'salHea', { x0: -.27, x1: .27, y0: 1.92, y1: .86, z: .52, out: .14, wide: 1.05, torn: .30, teeth: 2.2, even: 4 }, RAW, { kind: 'croc', nu: 4, nv: 9, h: .028, cols: CROC, size: () => .96 });
  hide(k, cape, 'salHeaC', { a0: 1.35, a1: 2 * PI - 1.60, y0: 3.18, y1: .55, r0: [1.12, .76], r1: [1.34, 1.02], dx: .38, dz: -.12, folds: 4, amp: .10, torn: .13, teeth: 5, even: 6 }, RAW, 0x4d6b62, { kind: 'pebble', nu: 17, nv: 15, h: .030, jit: .06, cols: CROC, size: () => .92 });
  {
    const p = b.pack;
    tint(p, [f, 0x4b403b]);
    A(p, cyl(.20, .20, .86, 22), 0x5c4036, [0, .54, .02], { r: [0, 0, PI / 2] });
    for (const x of [-.26, 0, .26]) F(p, cyl(.215, .215, .06, 22), IRON, [x, .54, .02], { r: [0, 0, PI / 2] });
    for (const s of S2) { F(p, cyl(.20, .235, .14, 22), 0x5c4036, [s * 1.02, .50, .04], { r: [0, 0, -s * 1.25] }); N(p, cyl(.145, .145, .02, 18), INK, [s * 1.095, .524, .04], { r: [0, 0, -s * 1.25] }); }
    pyre(k, p, 'salHea', [0, 1.56, .04], { r: .44, ring: 0x8f583f, sign: 0xd0a050, spikes: 12 }, [
      [[[-.46, .06, 0], [-.50, .30, 0], [-.34, .56, 0], [-.40, .84, 0]], .13],
      [[[-.30, .34, .05], [-.22, .62, .05], [-.06, .78, .05], [-.12, 1.06, .05]], .14],
      [[[.04, .42, -.04], [.02, .66, -.04], [.18, .84, -.04], [.12, 1.00, -.04]], .13],
      [[[.28, .34, .04], [.26, .58, .04], [.42, .72, .04], [.40, .94, .04]], .13],
      [[[.46, .06, -.02], [.50, .30, -.02], [.44, .50, -.02], [.60, .70, -.02]], .10],
    ]);
  }
  {
    const D = V(.80, -.17, .58).normalize(), g = gun(b.arm[0], V(-.26, 1.88, 1.02), D);
    g.scale.setScalar(1.06);
    melter(k, g, 'salHea', f);
    const el = [V(-1.42, 2.36, -.04), V(1.34, 2.40, .24)], at = [g.put(-.74, .20, 0), g.put(.19, .44, 0)], ax = [D, D];
    S2.forEach((s, i) => hold(k, b, i, 'salHea' + i, el[i], at[i], ax[i], o, V(s * .92, 2.92, 0)));
    S2.forEach((s, i) => {
      const d = at[i].clone().sub(el[i]).normalize(), q = frame(b.arm[i], el[i].clone().addScaledVector(d, .36), d, V(s * .55, .55, .62));
      A(q, box(.34, .40, .10, .03), GILT, [0, 0, .25], { px: k.px * .8 });
      F(q, box(.26, .32, .12, .02), i ? f : BLACK, [0, 0, .25], { px: k.fine * .7 });
      mark(k, q, 'sal', .22, i ? 0xe9e6dc : 0xe0b050, [0, 0, .32]);
    });
    b.both();
  }
  for (const i of [0, 1]) {
    kneeRim(k, b, i, 'salHea', GILT);
    greaveFire(k, b, i, 'salHea', GILT, 0xe8903a, { over: .16, arch: .34, high: .58, w: .085 });
  }
  {
    const S = b.leg[1].skin, p = S(.5, .47), q = grp(b.leg[1].shin.children[0], [p.x, p.y, p.z + .04]);
    for (const s of S2) { const t = grp(q, [0, 0, 0], [0, 0, s * .75]); F(t, box(.05, .40, .05, .01), GILT); F(t, box(.17, .10, .09, .015), GILT, [0, .19, 0]); }
  }
  return b.root;
};

export const HEROES = { soldier, spear, captain, smith, sniper, heavy };
