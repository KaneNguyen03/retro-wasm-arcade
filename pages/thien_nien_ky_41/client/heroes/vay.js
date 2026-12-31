import { T, C, box, cyl, ball, tor, ext, loft, ringSkin, mat, INK } from '../kit4.js';
import { V, lin, mix, nrm, ss, padAt, shell } from '../marine.js';
import { beacon, lamp } from '../classes.js';
import { hero } from '../body.js';
import { PI, S2, bend, arm, edging, frame, leg, pistol, ribbon, sunrise, sword } from '../suits.js';
import { PD, grip, jump, square } from '../crew.js';
import { fur, gorget, kneeRim, mark } from '../gear.js';

const WHITE = 0xd6e1f0, RED = 0xb4241f, GOLD = 0xc9924a, SLATE = 0x4a5466;
const P0 = { f: WHITE, hi: 0x7f8996, gold: GOLD, white: 0xdee8f5, silver: 0xa9b6c2, eye: 0xff5a3a };
const REDS = [0x7a1518, 0xb4241f, 0xd8433a], BLACKS = [0x14141a, 0x24262e, 0x3c414c];
const curve = L => { const c = new T.CatmullRomCurve3(L.map(p => V(...p))); return t => c.getPoint(t); };

const tress = (k, g, id, at, { n = 40, r = () => .08, w = .028, m = 8, cols = REDS, wave = .02, ends = .3, px = k.fine * .8, seed = 3 } = {}) => {
  let q = seed * 7919;
  const rnd = () => (q = q * 16807 % 2147483647) / 2147483647, ts = lin(0, 1, m), Q = ts.map(at), F = [];
  Q.forEach((p, j) => {
    const d = Q[Math.min(m, j + 1)].clone().sub(Q[Math.max(0, j - 1)]).normalize(), a = j ? F[j - 1].x : V(.31, .2, .93), x = a.clone().addScaledVector(d, -a.dot(d)).normalize();
    F.push({ d, x, y: d.clone().cross(x) });
  });
  const strands = Array.from({ length: n }, (_, i) => ({ a: i * 2.39996, d: Math.sqrt((i + .5) / n), end: 1 - ends * rnd(), f: rnd() * 6, w: w * (.8 + .5 * rnd()), c: i % cols.length }));
  cols.forEach((c, j) => k.A(g, C(`trs${id}${j}`, () => {
    const v = [], ix = [];
    for (const s of strands.filter(e => e.c == j)) {
      const at0 = v.length / 3;
      ts.forEach((t0, i) => {
        const t = t0 * s.end, e = t * m, h = Math.min(m - 1, Math.floor(e)), u = e - h, p = Q[h].clone().lerp(Q[h + 1], u), { x, y } = F[h], R = s.d * r(t);
        p.addScaledVector(x, Math.cos(s.a) * R + wave * t * Math.sin(t * 7 + s.f)).addScaledVector(y, Math.sin(s.a) * R + wave * t * Math.cos(t * 6 + s.f));
        if (i == m) return v.push(...p.toArray());
        const b = s.w * (1 - .55 * t0 ** 3) * Math.min(1, .6 + t0 * 4);
        for (const [f, l] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) v.push(...p.clone().addScaledVector(x, f * b).addScaledVector(y, l * b).toArray());
      });
      for (let i = 0; i < m; i++) for (let e = 0; e < 4; e++) {
        const A = at0 + i * 4 + e, B = at0 + i * 4 + (e + 1) % 4;
        i == m - 1 ? ix.push(A, B, at0 + m * 4) : ix.push(A, B, A + 4, B, B + 4, A + 4);
      }
    }
    const G = new T.BufferGeometry();
    G.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    G.setIndex(ix);
    G.computeVertexNormals();
    return G;
  }), c, [0, 0, 0], { px }));
};
const cord = (k, g, id, P, r, c, px = k.fine) => k.F(g, C('vco' + id, () => {
  let X = V(.31, .2, .93), s = 0;
  const n = P.length - 1;
  return ringSkin(P.map((p, i) => {
    const d = P[Math.min(n, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize();
    X = X.clone().addScaledVector(d, -X.dot(d)).normalize();
    const Y = d.clone().cross(X);
    if (i) s += p.distanceTo(P[i - 1]);
    return lin(0, 2 * PI, 12).slice(0, -1).map(a => { const R = r * (1 + .26 * Math.cos(3 * a - s / r * 1.5)); return p.clone().addScaledVector(X, Math.cos(a) * R).addScaledVector(Y, Math.sin(a) * R).toArray(); });
  }));
}), c, [0, 0, 0], { px });
const dot = () => C('vdot', () => new T.SphereGeometry(1, 10, 7)), bar = () => C('vbar', () => new T.BoxGeometry(1, 1, 1));
const coat = (k, g, id, S, o) => { fur(k, g, id, S, o); g.remove(g.children[g.children.length - 1]); };
const skinned = (id, S, nu, nv, th = .03) => C('vsk' + id, () => ringSkin(lin(0, 1, nu).map(u => { const q = lin(0, 1, nv); return [...q.map(v => S(u, v).addScaledVector(nrm(S, mix(.01, .99, u), mix(.01, .99, v), 1), th).toArray()), ...q.reverse().map(v => S(u, v).toArray())]; })));
const cloak = (k, g, id, { a: [a0, a1], y: [y0, y1], r0, r1, z0 = -.1, dx = 0, dz = 0, folds = 6, amp = .12, lift = .3 }, out, inn, edge) => {
  const S = o => (u, v) => { const a = mix(a0, a1, u), f = 1 + amp * (.25 + v) * Math.sin(a * folds + v * 1.3), e = v ** 1.2, R = i => mix(r0[i], r1[i], e) * f + o; return V(Math.sin(a) * R(0) + dx * v * v, mix(y0, y1, v) + lift * v * v * Math.abs(Math.sin(a)) ** 3, z0 + Math.cos(a) * R(1) + dz * v * v); };
  k.A(g, skinned(id + 'i', S(0), 48, 14, .02), inn).receiveShadow = false;
  k.A(g, skinned(id + 'o', S(.05), 48, 14, .02), out).receiveShadow = false;
  if (edge !== undefined) for (const [n, path, q] of [['b', t => [mix(.01, .99, t), .96], 50], ['s', t => [.015, mix(.02, .97, t)], 16], ['t', t => [.985, mix(.02, .97, t)], 16]]) k.F(g, edging('vce' + id + n, S(.07), path, .05, .04, q, p => V(0, p.y, z0)), edge, [0, 0, 0], { px: k.fine * .8 });
  return S;
};
const slip = (k, g, id, P, w, c = 0xd9c79f) => {
  ribbon(k, g, id, P, w, c);
  for (let i = 1; i < P.length - 1; i++) k.N(g, bar(), 0x6a5236, P[i].clone().add(V(0, 0, .03)).toArray(), { r: [0, 0, (P[i + 1].x - P[i - 1].x) * 1.2], s: [w * 1.3, .018, .01] });
  k.F(g, cyl(.075, .08, .05, 12), 0x7d2136, P[0].clone().add(V(0, 0, .05)).toArray(), { r: [PI / 2, 0, 0] });
};
const pouch = (k, g, id, p, { r = [0, 0, 0], s = 1, c = 0x8a5532, cols = [0xf0c98a, 0xd1944a, 0xb4241f] } = {}) => {
  const q = k.grp(g, p, r, s), dark = 0x4a2c1c;
  cord(k, q, 'vpo' + id, [[0, .06, 0], [.01, -.10, .01], [0, -.24, 0]].map(e => V(...e)), .035, 0xd9c79f);
  k.A(q, C('vpb', () => loft([[-.72, .10, .08], [-.68, .20, .15], [-.52, .27, .20], [-.38, .24, .18], [-.28, .12, .10], [-.24, .11, .09], [-.18, .17, .14]].map(e => [...e, 0, 0, 2.3]), 22)), c);
  k.F(q, cyl(.135, .135, .06, 16), 0xd9b45a, [0, -.265, 0]);
  k.F(q, ext('vpf', [[-.17, .10], [.17, .10], [.16, -.08], [0, -.20], [-.16, -.08]], .04, .012), dark, [0, -.44, .195], { r: [-.10, 0, 0] });
  k.F(q, dot(), 0xd9b45a, [0, -.56, .235], { s: .04, px: k.fine * .7 });
  cols.forEach((f, i) => k.F(k.grp(q, [.13 - .05 * i, -.28, .06 - .05 * i], [0, 0, PI + .62 - .30 * i]), feather(), f, [0, 0, 0], { s: [.80, .66 - .05 * i, 1], px: k.fine * .8 }));
  return q;
};
const bone = (k, g, p, s, r = [0, 0, 0], c = 0xe8d5a4) => {
  const q = k.grp(g, p, r, s);
  k.F(q, C('vsk', () => loft([[-.46, .13, .12, .13], [-.34, .20, .20, .10], [-.16, .25, .28, .05], [.04, .35, .39, -.02], [.24, .36, .41, -.04], [.42, .25, .30, -.05], [.51, .10, .12, -.05]].map(e => [...e, 0, 2.3]), 22)), c);
  for (const e of S2) k.N(q, dot(), INK, [e * .155, -.01, .315], { s: [.11, .10, .063] });
  k.N(q, ext('vsn', [[0, .07], [.05, -.05], [-.05, -.05]], .05, .004), INK, [0, -.17, .315]);
  for (const x of [-.09, -.03, .03, .09]) k.N(q, bar(), INK, [x, -.36, .285 - Math.abs(x) * .4], { s: [.014, .13, .03] });
  return q;
};
const whiskers = (k, h, id, cols, long) => {
  for (const s of S2) tress(k, h, 'vwm' + id + s, curve([[s * .008, -.105, .232], [s * .055, -.108, .222], [s * .088, -.165, .190], [s * .092, -.25 - long * .6, .165]]), { n: 8, r: t => .014 + .012 * Math.sin(t * 3), w: .014, m: 6, cols, wave: .004, ends: .2, px: k.fine * .6 });
  tress(k, h, 'vwb' + id, curve([[0, -.205, .195], [0, -.29, .205], [0, -.36 - long * .5, .200], [0, -.40 - long, .19]]), { n: 12, r: t => .034 * (1 - .5 * t), w: .018, m: 5, cols, wave: .004, px: k.fine * .6 });
};
const crest = (k, g, p, s, { r = [0, 0, 0], disc = 1, back = 0xe3a41f } = {}) => {
  const q = k.grp(g, p, r, s);
  if (disc) {
    k.F(q, cyl(.5, .5, .10, 32), P0.white, [0, 0, 0], { r: [PI / 2, 0, 0] });
    k.F(q, tor(.5, .055), GOLD, [0, 0, .03]);
  }
  k.F(q, ext('vcr1', [[-.40, .17], [-.13, .10], [.13, .10], [.40, .17], [.40, -.17], [.13, -.10], [-.13, -.10], [-.40, -.17]], .05, .012), RED, [0, 0, .055], { px: k.fine * .7 });
  k.N(q, ext('vcr2', [[-.34, .10], [-.13, .045], [.13, .045], [.34, .10], [.34, -.10], [.13, -.045], [-.13, -.045], [-.34, -.10]], .07, .006), back, [0, 0, .06]);
  mark(k, q, 'vay', .72, RED, [0, 0, .11], .04);
  return q;
};
const padCrest = (k, pad, s, o, a = .75, y = .04) => { const q = crest(k, pad, padAt(a, y, .05).toArray(), s, o); q.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - a); return q; };
const wreath = (k, g, p, s, cols, { r = [0, 0, 0], n = 7 } = {}) => {
  const q = k.grp(g, p, r, s), leaf = ext('vlf', [[0, -.02], [.055, .05], [.05, .13], [0, .22], [-.05, .13], [-.055, .05]], .03, .010);
  for (const e of S2) for (let i = 0; i < n; i++) for (const o of S2) {
    const a = mix(.12, 1.75, i / (n - 1)), t = k.grp(q, [e * Math.sin(a) * .5, -Math.cos(a) * .5 + .1, -.16 * Math.sin(a) ** 2], [0, e * .5 * Math.sin(a), e * (PI / 2 - a) * -1 + e * o * .55]);
    k.F(t, leaf, cols[(i + (o > 0 ? 1 : 0)) % cols.length], [0, 0, 0], { px: k.fine * .6 });
  }
  return q;
};
const seams = (k, b, id) => S2.forEach((s, i) => { for (const [n, v, h] of [['a', .70, .5], ['b', .26, .24]]) k.N(b.leg[i].shin.children[0], edging('vsm' + id + i + n, b.leg[i].skin, t => [mix(.5 - h, .5 + h, t), v], .012, .046, 30), 0x7c8898); });
const feather = () => ext('vfe', [[-.025, .04], [-.085, .28], [-.10, .62], [-.07, .88], [0, 1], [.07, .88], [.10, .62], [.085, .28], [.025, .04]], .03, .010);

const clasp = (k, g, p, r, eye) => {
  const q = k.grp(g, p, r);
  k.A(q, box(.36, .36, .10, .03), GOLD);
  square(k, q, .155, .155, .05, .14, 0xe0b765);
  const l = lamp(k, q, .10, GOLD, eye);
  l.position.z = .05;
  return q;
};
const ruff = (k, g, id, { a0, y, up, rx, rz, z = -.08, r, n = 34, m = 8, len = .27, w = .046 }, cols) => {
  const at = a => V(Math.sin(a) * rx, y + up * (1 - Math.cos(a)) / 2, z + Math.cos(a) * rz);
  const S = d => (u, v) => { const a = mix(a0, 2 * PI - a0, u), f = mix(-1.9, 2.3, v); return at(a).add(V(Math.sin(a) * Math.sin(f) * d * 1.2, Math.cos(f) * d, Math.cos(a) * Math.sin(f) * d * 1.2)); };
  k.A(g, skinned(id, S(r * .94), 26, 10), cols[0]);
  coat(k, g, id, S(r), { n, m, len, w, lift: .50, cols, out: p => at(Math.atan2(p.x / rx, (p.z - z) / rz)) });
};
const eagle = (k, g, p, r, s) => {
  const { A, F, N } = k, all = k.grp(g, p, r, s), q = k.grp(all, [0, 0, 0], [-.14, 0, 0]), BR = [0x9a622c, 0xc88a44, 0xe0ac66, 0xf0c98a], WI = [0x5f3517, 0x8a4f24, 0xa8662e, 0xc07f42], low = k.fine * .7;
  const K = [[.12, .15, .14, .02], [.32, .31, .30, .0], [.64, .39, .39, -.02], [.98, .38, .38, -.03], [1.25, .28, .29, .0], [1.44, .19, .20, .05], [1.58, .165, .18, .08]];
  const body = (a, y) => { let i = 0; while (i < K.length - 2 && y > K[i + 1][0]) i++; const [A0, B0] = [K[i], K[i + 1]], t = (y - A0[0]) / (B0[0] - A0[0]), e = j => mix(A0[j], B0[j], t); return V(Math.sin(a) * e(1), y, e(3) + Math.cos(a) * e(2)); };
  A(q, C('vea', () => loft(K.map(e => [...e, 0, 2]), 28)), BR[1]);
  coat(k, q, 'vab', (u, v) => body(mix(-1.5, 1.5, u), mix(1.62, .16, v)), { n: 13, m: 12, len: .20, w: .055, lift: .14, cols: BR, px: low });
  coat(k, q, 'vac', (u, v) => body(mix(1.5, 4.8, u), mix(1.60, .5, v)), { n: 12, m: 7, len: .26, w: .07, lift: .14, cols: WI, px: low });
  for (const e of S2) {
    const S = (u, v) => { const w = .56 * Math.sin(Math.min(1, v * 1.7 + .42) * PI / 2) * (1 - .55 * v), z = mix(.06, -.50, v), y = mix(1.38, .16, v), d = u - .5; return V(e * (.47 + .16 * Math.sin(v * 2.8) - .16 * v - .60 * d * d * (1 - .4 * v)), y - d * w * .5, z - d * w * 1.5); };
    k.F(q, shell('vas' + e, S, 14, 12, .05, e), WI[1], [0, 0, 0], { px: k.fine });
    coat(k, q, 'vaw' + e, S, { n: 8, m: 9, len: .24, w: .07, lift: .10, cols: WI, px: low, out: t => V(0, t.y, t.z) });
    for (let i = 0; i < 6; i++) {
      const h = k.grp(q, S(.12 + i * .15, .66).add(V(e * (.05 - .012 * i), 0, 0)).toArray(), [mix(.30, .72, i / 5), 0, e * -.10]);
      F(k.grp(h, [0, 0, 0], [0, e * PI / 2, PI]), feather(), [0xd49a52, 0xba7a3a][i & 1], [0, 0, 0], { s: [1.05, .92 - .05 * i, 1], px: k.fine * .8 });
    }
    for (const x of [-.05, .05]) F(all, box(.05, .10, .24, .02), 0x33333b, [e * .15 + x, .03, .08], { px: low });
    A(q, ball(.17, 14), BR[2], [e * .15, .24, .04], { s: [1, 1.3, 1], px: k.fine });
  }
  for (let i = -2; i <= 2; i++) F(k.grp(q, [i * .07, .46, -.40], [.52, 0, i * .09]), feather(), [0xb06d33, 0xd49a52][i & 1], [0, 0, -.02 * Math.abs(i)], { r: [0, 0, PI], s: [1.4, 1.02, 1], px: k.fine * .8 });
  const h = k.grp(q, [0, 1.68, .15], [.14, -.30, 0]);
  A(h, ball(.185, 20), 0xb87236, [0, 0, 0], { s: [.90, .86, 1.12], px: k.fine * 1.3 });
  coat(k, h, 'vah', (u, v) => { const a = mix(.95, 2 * PI - .95, u), t = mix(.10, 1.9, v); return V(Math.sin(a) * Math.sin(t) * .170, Math.cos(t) * .162, Math.cos(a) * Math.sin(t) * .21); }, { n: 10, m: 5, len: .12, w: .036, lift: .12, cols: [0, 0x9a5526, 0xb87236, 0xcf9450], px: low, out: () => V(0, 0, 0) });
  F(h, ext('vbk', [[-.10, .065], [.05, .080], [.13, .055], [.185, .0], [.195, -.10], [.170, -.135], [.150, -.055], [.05, -.060], [-.10, -.060]], .055, .022), 0x3b3f49, [0, -.005, .17], { r: [0, -PI / 2, 0], px: k.fine });
  F(h, box(.10, .10, .08, .03), 0x8b8f98, [0, .0, .19], { px: low });
  for (const e of S2) {
    F(h, box(.035, .04, .19, .012), 0x7a4119, [e * .118, .075, .12], { r: [.22, -e * .30, 0], px: low });
    N(h, dot(), 0xf0cf3a, [e * .125, .030, .130], { s: .040, e: 1 });
    N(h, dot(), INK, [e * .142, .030, .152], { s: .021 });
  }
  return all;
};

const hunter = px => {
  const P = { ...P0, hi: 0x8b95a2 };
  const b = hero(P, { px, belt: GOLD, collar: 0, swing: [.05, .05], tall: 6.1, top: 5.6, wide: .9, backpack: 0, padR: [WHITE, RED, { rim: RED }], padL: [WHITE, RED, { rim: RED }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  gorget(k, torso, 'vhg', WHITE, WHITE, { s: 1.02 });
  b.head.rotation.set(.02, .10, 0);
  b.face({ skin: 0xdcb094, shade: 0x935c49, brow: 0x1d1a1c, scar: 1, lean: 1, iris: 0x4a6a80 });
  whiskers(k, b.head, 'vh', BLACKS, .10);
  {
    const S = (u, v) => { const a = mix(.95, PI + .5, u), t = mix(.10, mix(1.15, 2.2, ss(.95, 1.5, a)), v); return V(Math.sin(a) * Math.sin(t) * .200, .055 + Math.cos(t) * .297, -.018 + Math.cos(a) * Math.sin(t) * .230); };
    F(b.head, C('vhs', () => new T.SphereGeometry(1, 14, 10, PI / 2 + 1.0, 2.6, 0, 1.75)), 0x101015, [0, .055, -.018], { s: [.199, .296, .229] });
    coat(k, b.head, 'vhh', S, { n: 17, m: 9, len: .13, w: .022, lift: .24, cols: [0x14141a, ...BLACKS], px: k.fine * .8, out: () => V(0, .05, 0) });
    tress(k, b.head, 'vhl', curve([[.12, .33, -.06], [.21, .27, -.01], [.26, .06, .0], [.265, -.16, -.03], [.25, -.36, -.04]]), { n: 22, r: t => .045 + .04 * t, w: .020, cols: BLACKS, wave: .015 });
    F(b.head, ball(.055, 12), RED, [.13, .335, -.04], { s: [1.2, .9, 1] });
  }
  ruff(k, torso, 'vhm', { a0: .86, y: 3.52, up: .20, rx: .76, rz: .50, r: .16 }, [0x4a4238, 0x6e6455, 0x93876f, 0xb9ac90]);
  sunrise(k, torso, 'vhs', B, 2.98, RED, 4, .60, .12);
  mark(k, torso, 'vay', .20, P.silver, B(0, 2.98).add(V(0, 0, .05)).toArray());
  const swag = (id, y, dip) => cord(k, torso, 'vh' + id, lin(-1, 1, 40).map(t => B(t * .98, y - dip * (1 - t * t)).add(V(Math.sin(t) * .06, 0, .06))), .054, SLATE);
  swag('a', 2.97, .15);
  swag('b', 2.90, .27);
  F(torso, cyl(.17, .17, .07, 24), GOLD, [-.56, 3.06, .52], { r: [PI / 2, 0, .5] });
  {
    clasp(k, torso, [.56, 3.02, .56], [-.04, .42, 0], P.eye);
    [[[.52, 2.86, .64], [.62, 2.56, .74], [.72, 2.30, .72]], [[.64, 2.86, .60], [.84, 2.62, .66], [1.00, 2.42, .60]]].forEach((L, i) => {
      const at = curve(L), e = L[2];
      cord(k, torso, 'vhd' + i, lin(0, 1, 22).map(at), .046, SLATE);
      bone(k, torso, [e[0] + .01, e[1] - .08, e[2] + .02], .19, [0, .3, .2], 0xd5dae0);
      tress(k, torso, 'vht' + i, curve([[e[0] + .01, e[1] - .14, e[2]], [e[0] + .12, e[1] - .30, e[2] + .02], [e[0] + .32, e[1] - .42 - .08 * (1 - i), e[2] - .02]]), { n: 14, r: t => .045 + .03 * Math.sin(t * 3), w: .020, cols: [0x232833, 0x3a4250, 0x59647a] });
    });
  }
  for (const s of S2) for (let i = 0; i < 3; i++) { const a = s * (.62 + i * .13), p = B(a, 2.60); N(torso, box(.030, .16, .03, .01), INK, p.add(V(Math.sin(a) * .01, i * .02, .01)).toArray(), { r: [0, a, s * -.25] }); }
  crest(k, torso, [0, 2.17, .50], .78, { r: [-.05, 0, 0] });
  for (const [i, x] of [-.24, 0, .24].entries()) {
    F(apron, dot(), P.silver, [x, 1.80 - (i == 1 ? .06 : 0), .54], { s: .042 });
    tress(k, apron, 'vhr' + i, curve([[x, 1.76 - (i == 1 ? .08 : 0), .54], [x + .01, 1.45, .58], [x + .10, 1.12, .64], [x + .24, .80 - .05 * i, .62]]), { n: 26, r: t => .035 + .085 * Math.sin(Math.min(1, t * 1.5) * PI / 2), w: .032, wave: .03, seed: 3 + i });
    F(apron, cyl(.060, .075, .10, 14), RED, [x, 1.69 - (i == 1 ? .08 : 0), .545]);
  }
  A(torso, box(.26, .50, .56, .04), 0x4a2a1c, [-.66, 1.84, .16], { r: [0, -.25, -.16] });
  F(torso, box(.28, .16, .58, .03), 0x6b3e28, [-.64, 2.02, .16], { r: [0, -.25, -.16] });
  {
    A(torso, box(.70, .80, .26, .08), WHITE, [0, 2.9, -.56]);
    const h = grp(torso, [.04, 5.02, -.52]);
    F(h, cyl(.055, .055, 2.1, 14), 0x8a929c, [0, -.85, 0], { px });
    F(h, cyl(.05, .05, 1.24, 14), 0x8a929c, [0, .18, 0], { r: [0, 0, PI / 2], px });
    for (const x of [-.34, 0, .34]) F(h, cyl(.075, .075, .12, 14), 0xa9b6c2, [x, .18, 0], { r: [0, 0, PI / 2] });
    crest(k, h, [0, -.12, .10], .60);
    for (const [x, y, t] of [[-.62, .42, .12], [0, .52, -.05], [.62, .42, -.12]]) bone(k, h, [x, y, .04], .52, [.05, t, 0]);
    tress(k, h, 'vhq0', curve([[-.62, .18, .04], [-.62, -.15, .08], [-.50, -.52, .08], [-.20, -.86, .02]]), { n: 30, r: t => .05 + .10 * Math.sin(t * 2.6), w: .034, wave: .04 });
    tress(k, h, 'vhq1', curve([[.62, .18, .04], [.66, -.15, .08], [.84, -.48, .08], [1.12, -.84, .02]]), { n: 30, r: t => .05 + .10 * Math.sin(t * 2.6), w: .034, wave: .04, seed: 5 });
    for (const s of S2) { bone(k, h, [s * .24, -.42, .12], .15, [0, 0, 0], 0xc3ccd6); tress(k, h, 'vhp' + s, curve([[s * .24, -.48, .12], [s * .26, -.60, .13], [s * .32, -.74, .12]]), { n: 7, r: () => .03, w: .018, cols: [0x3a4250, 0x59647a] }); }
  }
  const robe = cloak(k, cape, 'vhc', { a: [1.02, 2 * PI - 1.55], y: [3.46, .34], r0: [.94, .74], r1: [1.42, .92], dx: 1.10, dz: -.10, amp: .13 }, 0xa98658, 0xc4a478);
  for (const [i, v] of [.60, .78].entries()) { const e = robe(0)(0, v); slip(k, cape, 'vhx' + i, bend(e.clone().add(V(-.02, 0, .06)), e.clone().add(V(.26, .02, .08)), e.clone().add(V(.36 - .06 * i, -.30, .08)), 7), .10); }
  {
    const D = V(.10, 1, -.02).normalize(), el = V(1.28, 2.60, .10), wr = V(1.60, 2.42, .50), w = grp(grip(k, b.arm[1], 'vh1', 1, V(.78, 2.96, 0), el, wr, D, { f: WHITE, hi: P.hi }), [0, 0, 0], [PI, 0, 0]);
    A(w, ext('vhda', [[-.17, .22], [.18, .22], [.25, .55], [.27, 1.10], [.20, 1.62], [.02, 2.10], [-.24, 2.36], [-.36, 2.38], [-.33, 1.95], [-.22, 1.45], [-.17, .90]], .07, .02), 0xb4bfca);
    N(w, ext('vhdb', [[.10, .30], [.18, .56], [.20, 1.10], [.13, 1.60], [-.04, 2.05], [-.24, 2.28], [-.10, 2.02], [.05, 1.55], [.11, 1.05]], .115, .004), 0xe9eef3);
    N(w, ext('vhdc', [[-.155, .26], [-.05, .26], [-.045, .80], [-.10, 1.12], [-.155, .90]], .12, .004), 0x2f9fc4);
    N(w, ext('vhdd', [[-.13, .30], [-.09, .30], [-.085, .74], [-.115, .86]], .13, .003), 0xa9ecff, [0, 0, 0], { e: 1 });
    A(w, box(.66, .13, .24, .03), 0xd9b45a, [.02, .17, 0]);
    F(w, cyl(.075, .070, .86, 14), 0x23262f, [0, -.26, 0], { px });
    for (let i = 0; i < 9; i++) F(w, cyl(.098, .098, .055, 14), 0x343a47, [0, .04 - i * .085, 0], { px: k.fine * .6 });
    const h = grp(w, [0, -.72, 0], [PI, 0, 0], .74);
    F(h, cyl(.10, .11, .08, 14), 0xd9b45a, [0, .0, 0]);
    A(h, ext('vhho', [[-.11, .02], [.10, .02], [.11, .20], [.20, .22], [.32, .15], [.37, .21], [.33, .34], [.17, .48], [.13, .60], [.07, .53], [-.06, .50], [-.17, .36], [-.17, .16]], .15, .035), 0xd9b45a);
    for (let i = 0; i < 5; i++) F(h, ball(.055, 8), 0xb98746, [-.15 + .02 * i * (i > 2 ? 2.2 : .4), .12 + i * .10, 0], { s: [1, 1, 1.5], px: k.fine * .6 });
    for (const s of S2) N(h, ball(.018, 8), INK, [.15, .38, s * .10]);
    for (let i = 0; i < 4; i++) F(grp(h, [.06, -.02, -.10 - .03 * i], [0, 0, -2.45 - .16 * i]), feather(), [0x5c4028, 0x7a5636][i & 1], [0, 0, 0], { s: [.75, .95 - .10 * i, 1], px: k.fine * .8 });
  }
  {
    const LE = 0x4b3324, D = V(-.10, .35, 1).normalize(), el = V(-1.30, 2.66, .06), wr = V(-1.62, 3.02, .30), w = b.arm[0];
    grip(k, w, 'vh0', -1, V(-.78, 2.96, 0), el, wr, D, { f: LE, hi: 0x2c2320, cuff: 0x5f4230 });
    A(w, ball(.215, 20), WHITE, [-1.20, 2.70, .02], { px: k.fine * 1.4 });
    eagle(k, w, [-1.80, 3.22, .34], [0, 1.0, .04], 1.04);
    pouch(k, w, 'vh', [-1.90, 2.98, .66], { r: [0, -.15, .04], s: 1.05 });
    F(w, box(.05, .42, .03, .01), 0x59606c, [-1.52, 2.62, .56], { r: [0, 0, .06] });
    F(w, ball(.05, 8), P.silver, [-1.52, 2.84, .56]);
  }
  padCrest(k, b.pads[1], .52, { disc: 0 }, .85, .02);
  mark(k, b.knee[0], 'vay', .34, RED, [0, .02, .21]);
  wreath(k, b.knee[0], [0, -.30, .22], .60, [0x7f9a34, 0xa3b84a]);
  seams(k, b, 'vh');
  return b.root;
};

const seer = px => {
  const LEATHER = 0x63364a, BROWN = 0x4b4038, BAND = 0xa9713c, TEAL = 0x2c7f88;
  const P = { ...P0, hi: 0xb98a4e };
  const b = hero(P, { px, belt: 0x6b4a30, collar: 0, backpack: 0, reach: .46, swing: [.12, .05], tall: 6.0, top: 4.6, wide: 1, padR: [WHITE, 0xc8d2de, { rim: 0xc8d2de }], padL: [0xc23a28, 0x8e1f1c, {}] });
  const { k, torso, apron, B, A, F, N, grp } = b;
  const gem = (g, p, r = [0, 0, 0], s = 1) => { const q = grp(g, p, r, s); F(q, ext('vgm', [[-.13, .13], [0, .10], [.13, .13], [.10, 0], [.13, -.13], [0, -.10], [-.13, -.13], [-.10, 0]], .05, .015), GOLD); N(q, dot(), 0xd8452c, [0, 0, .04], { s: [.055, .055, .035] }); };
  gorget(k, torso, 'vsg', 0xa62a24, GOLD, { studs: 0xf0d49a, s: 1.04 });
  F(torso, tor(.50, .035), GOLD, [0, 3.08, .02], { r: [PI / 2 + .26, 0, 0] });
  b.head.position.y += .02;
  b.face({ skin: 0xd9aa8b, shade: 0x8c5443, brow: 0x3a2c28, shout: 1, iris: 0x8fa3b0 });
  whiskers(k, b.head, 'vs', [0x2a2220, 0x40332f, 0x574840], -.10);
  {
    const S = (u, v) => { const x = mix(-.11, .11, u), t = mix(.95, -1.5, v), e = Math.sqrt(1 - (x / .20) ** 2); return V(x, .055 + Math.cos(t) * .285 * e, -.018 + Math.sin(t) * .225 * e); };
    coat(k, b.head, 'vsh', S, { n: 9, m: 12, len: .09, w: .020, lift: .42, cols: [0, 0x231d1c, 0x3a302e, 0x574a46], px: k.fine * .8, out: () => V(0, 0, 0) });
    N(b.head, C('vsb', () => new T.SphereGeometry(1, 20, 6, 0, 2 * PI, 0, .80)), 0x9c7562, [0, .058, -.022], { s: [.190, .281, .216] });
  }
  {
    const h = grp(torso, [0, 3.40, -.02]), rim = t => { const a = t * PI; return V(Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** .75 * .42, Math.sin(a) ** .8 * .98, .10 - .16 * Math.sin(a)); };
    const S = o => (u, v) => { const q = rim(u); return V(q.x * (1 - .55 * v * v) * (1 + o), q.y * (1 - .35 * v * v) * (1 + o) + .0, q.z - .42 * Math.sin(v * PI / 2)); };
    A(h, skinned('vsho', S(.10), 40, 8, .02), WHITE);
    N(h, skinned('vshi', S(0), 40, 8, .01), TEAL);
    N(h, box(.60, 1.1, .05, .02), 0x1d5a66, [0, .30, -.30]);
    F(h, edging('vshr', S(.05), t => [t, .02], .05, .06, 44, () => V(0, .3, -.6)), 0xc8d2de);
    for (const s of S2) { A(h, box(.12, .42, .26, .03), 0xc23a28, [s * .285, .20, .06], { px: k.fine }); A(h, box(.16, .30, .20, .04), WHITE, [s * .45, .04, .12]); N(h, box(.05, .16, .02, .01), INK, [s * .45, .05, .225]); }
    for (const [x, y, z] of [[-.10, .82, -.22], [.12, .76, -.24], [0, 1.06, -.04]]) F(h, ball(.055, 10), 0x35b4c4, [x, y, z], { px: k.fine * .7 });
  }
  {
    const q = b.pack = grp(torso, [0, 3.18, -.66]), REDP = 0xc23a28;
    A(q, box(1.12, .92, .44, .10), REDP);
    A(q, cyl(.24, .24, 1.10, 22), REDP, [.10, .56, .0], { r: [0, 0, PI / 2] });
    for (const x of [-.36, .56]) F(q, cyl(.255, .255, .08, 22), 0x9b2a22, [x, .56, 0], { r: [0, 0, PI / 2] });
    for (const s of S2) A(q, ball(.21, 18), 0x8a744e, [s * .70, .40, .06]);
    F(q, box(.56, .34, .06, .03), 0x9b2a22, [0, .52, -.23]);
    for (let i = -2; i <= 2; i++) N(q, box(.05, .24, .04, .015), 0xe0b765, [i * .095, .52, -.265]);
    F(q, cyl(.14, .14, .06, 22), P.silver, [0, .16, -.23], { r: [PI / 2, 0, 0] });
    N(q, cyl(.08, .08, .07, 16), 0x3a4250, [0, .16, -.235], { r: [PI / 2, 0, 0] });
    for (const i of [0, 1, 2]) { const t = grp(q, [0, -.14 - i * .27, -.26 + i * .05], [0, PI, 0]); F(t, ext('vpc', [[-.36, .16], [.36, .16], [.36, -.06], [0, -.22], [-.36, -.06]], .06, .02), REDP); mark(k, t, 'vay', .22, 0xf0d9dc, [0, -.01, .05]); }
    for (const s of S2) cord(k, q, 'vsp' + s, bend(V(s * .46, .02, -.18), V(s * .66, -.50, -.30), V(s * .40, -.92, -.10), 14), .065, 0x59606c);
  }
  {
    const S = (t, v) => { const a = mix(-1.15, 1.15, t); return B(a, 2.70 + .07 * Math.cos(a * 5) - .06 * a + v); };
    F(torso, edging('vsb', S, t => [t, 0], .085, .05, 44), BAND);
    for (let i = 0; i < 9; i++) { const t = .08 + i * .105, a = mix(-1.15, 1.15, t); N(torso, dot(), 0xf0d49a, S(t, 0).add(V(Math.sin(a) * .06, 0, Math.cos(a) * .06)).toArray(), { s: .032 }); }
    for (const s of S2) { const p = B(s * .52, 2.90); F(torso, tor(.075, .024, 4.9), BAND, [p.x + s * .03, p.y, p.z + .035], { r: [-.1, s * .5, s > 0 ? 1.2 : -2.2] }); F(torso, edging('vsq' + s, (t, v) => B(s * mix(.50, 1.05, t), 2.82 - .05 * Math.sin(t * 3) + v), t => [t, 0], .025, .05, 16), BAND); }
  }
  {
    const q = grp(torso, [-.10, 2.12, .46], [-.05, -.08, 0]);
    A(q, cyl(.29, .31, .09, 32), GOLD, [0, 0, 0], { r: [PI / 2, 0, 0], px: k.fine * 1.3 });
    F(q, tor(.18, .028), 0xe0b765, [0, 0, .055]);
    N(q, cyl(.165, .165, .10, 24), 0x8a3046, [0, 0, .01], { r: [PI / 2, 0, 0] });
    for (let i = 0; i < 10; i++) { const a = i / 10 * 2 * PI; N(q, dot(), 0xf0d49a, [Math.cos(a) * .238, Math.sin(a) * .238, .055], { s: .028 }); }
    const u = grp(torso, [.32, 1.92, .50], [-.08, .2, .10]);
    F(u, cyl(.105, .12, .34, 16), 0x8d857a, [0, 0, 0], { px });
    F(u, cyl(.115, .115, .05, 16), GOLD, [0, .10, 0]);
    F(u, cyl(.05, .05, .10, 12), GOLD, [0, .22, 0]);
    for (const [x, y, c] of [[.50, 2.0, 0x3f6b4c], [.62, 1.90, 0x2f5a44]]) F(torso, box(.15, .28, .15, .03), c, [x, y, .40 - (x - .5) * 1.2], { r: [0, .7, 0], px });
    for (const s of S2) { F(torso, ball(.12, 14), 0x2f9aa0, [s * .63, 1.95, .12], { px }); F(torso, cyl(.05, .06, .10, 12), GOLD, [s * .60, 2.07, .12], { r: [0, 0, s * .2] }); }
    for (const [i, x] of [-.30, .10].entries()) {
      tress(k, apron, 'vsa' + i, curve([[x, 1.90, .50], [x + .01, 1.72, .56], [x + .10, 1.52, .60], [x + .22, 1.36, .60]]), { n: 18, r: t => .03 + .075 * Math.sin(Math.min(1, t * 1.6) * PI / 2), w: .030, m: 6, cols: [0x5fa58c, 0xa5cdaa, 0xe6dfb8], ends: .2 });
      F(apron, cyl(.045, .055, .08, 12), GOLD, [x, 1.88, .50]);
    }
  }
  {
    const C0 = cloak(k, torso, 'vsc', { a: [.52, 2 * PI - .52], y: [2.04, .98], r0: [.50, .42], r1: [1.18, .98], z0: 0, folds: 7, amp: .06, lift: .06 }, LEATHER, 0x3d2130, 0x7a5a3a);
    const studs = (u0, v0) => { for (const [du, v] of [[0, .30], [.035, .42], [-.03, .46], [.01, .58], [.05, .66]]) { const u = u0 + du * (u0 > .5 ? -1 : 1), p = C0(.07)(u, v0 + v); N(torso, dot(), 0xc8d2de, p.toArray(), { s: .034 }); } };
    for (const u of [.12, .88, .30, .70]) studs(u, .02);
    for (const s of S2) { const p = C0(.09)(s > 0 ? .055 : .945, .74), q = grp(torso, p.toArray(), [-.35, s * .62, 0]); mark(k, q, 'vay', .24, GOLD); }
    const t = grp(apron, [.02, 1.86, .36], [-.16, 0, 0]);
    A(t, ext('vst', [[-.26, .10], [.26, .10], [.42, -.62], [0, -.98], [-.42, -.62]], .04, .015), 0x7c5a3a);
    F(t, ext('vsu', [[-.22, .08], [.22, .08], [.365, -.59], [0, -.90], [-.365, -.59]], .07, .01), 0x7c1f22, [0, 0, 0], { px: 0 });
    for (const [x, y] of [[-.24, -.56], [.24, -.56], [-.12, -.70], [.12, -.70]]) N(t, dot(), 0xc99a5a, [x, y, .045], { s: .022 });
  }
  const tape = (id, L, w, c, end) => { const at = curve(L); ribbon(k, torso, 'vst' + id, lin(0, 1, 14).map(at), w, c); if (end) gem(torso, V(...L[L.length - 1]).add(V(0, -.02, .03)).toArray(), end); };
  tape('a', [[-.56, 3.26, .42], [-.66, 2.86, .62], [-.66, 2.44, .66], [-.40, 2.12, .72]], .115, 0xcfa46a, [0, 0, .2]);
  tape('b', [[-.48, 3.26, .44], [-.54, 2.86, .66], [-.52, 2.52, .70], [-.30, 2.30, .74]], .09, 0xe0bd84, [0, 0, .3]);
  tape('c', [[.52, 3.34, .40], [.60, 2.90, .64], [.80, 2.52, .74], [1.26, 2.30, .72]], .115, 0xd9b478, [0, 0, -.5]);
  tape('d', [[.42, 3.26, .44], [.46, 2.84, .66], [.68, 2.36, .74], [1.16, 2.04, .72]], .105, 0xc24a5a, [0, 0, -.4]);
  for (const s of S2) F(torso, box(.30, .08, .10, .02), P.silver, [s * .52, 3.30, .42], { r: [0, s * .3, 0] });
  tress(k, torso, 'vsf', curve([[-.30, 3.78, -.10], [-.52, 3.74, .10], [-.76, 3.58, .24], [-.96, 3.38, .34]]), { n: 60, r: t => .13 + .03 * Math.sin(t * 3), w: .045, m: 7, cols: [0x6e6860, 0x9c968c, 0xc9c4ba], wave: .05, ends: .2 });
  {
    const pad = b.pads[0], at = (a, y) => padAt(a, y, .05);
    F(pad, skinned('vsw', (u, v) => padAt(mix(-1.4, 1.4, u), mix(.12, .27, v) - .10 * Math.cos(mix(-1.4, 1.4, u)), .05), 30, 4), 0x6b5a80);
    const q = grp(pad, at(1.25, .16).toArray(), [0, -.32, 0]);
    F(q, ball(.085, 12), GOLD, [0, 0, .05]);
    for (const i of [-1, 0, 1]) F(grp(q, [0, 0, .03], [0, 0, PI + i * .26]), feather(), [0xc98a45, 0xe0ac66][i & 1], [0, 0, 0], { s: [.62, .46, 1], px: k.fine * .7 });
    const m = grp(pad, at(.95, -.13).toArray());
    m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - .95);
    mark(k, m, 'vay', .26, 0xb4243a);
  }
  {
    const pad = b.pads[1];
    pad.rotation.z += .16;
    cord(k, pad, 'vsr', lin(-1.5, 1.5, 34).map(a => padAt(a, -.25 - .09 * Math.cos(a) ** 2, .05)), .060, 0xb39a70);
    for (const [a, y] of [[-.9, .1], [-.3, .15], [.3, .15], [.9, .1], [-.6, -.12], [0, -.12], [.6, -.12]]) F(pad, dot(), 0xe0b765, padAt(a, y, .035).toArray(), { s: .055, px: k.fine * .7 });
  }
  {
    const w = b.arm[0], wr = V(-1.38, 2.10, .36), d = V(-.66, -.62, .36).normalize();
    arm(k, w, 'vs0', -1, V(-.78, 2.96, 0), V(-1.14, 2.52, .06), wr, V(-.6, .7, .2), { ...PD, R: .235, f: BROWN, hi: WHITE, cuff: 0x5a4c42 });
    const u = pistol(k, w, wr.clone().addScaledVector(d, .30).add(V(.02, .10, .04)), d, 1.45);
    F(u, box(.23, .16, .28, .02), 0xcbb68c, [0, .22, .02]);
    A(u, cyl(.105, .105, .16, 16), GOLD, [0, .62, .03]);
    A(u, box(.13, .20, .30, .03), 0x3a4250, [0, .12, -.24]);
    N(u, dot(), 0xd8452c, [.11, .0, .05], { s: .04 });
  }
  {
    const D = V(.17, .985, -.03).normalize(), w = grip(k, b.arm[1], 'vs1', 1, V(.78, 2.96, 0), V(1.26, 2.86, .42), V(1.14, 3.34, .70), D, { f: 0x5a5046, hi: WHITE, cuff: BROWN, R: .20 });
    A(b.arm[1], ball(.22, 18), WHITE, [1.24, 2.92, .38], { px: k.fine * 1.3 });
    F(w, cyl(.075, .085, 1.90, 8), 0x3b4d5a, [0, -1.02, 0], { px });
    for (const [y, r] of [[-1.94, .13], [-2.08, .10], [-2.20, .13]]) F(w, cyl(r, r, .10, 16), GOLD, [0, y, 0], { px });
    tress(k, w, 'vsj', curve([[0, -.16, .02], [0, -.28, .04], [-.02, -.42, .06], [-.04, -.52, .06]]), { n: 16, r: t => .07 + .06 * t, w: .032, m: 5, cols: [0x5fa58c, 0xa5cdaa, 0xe6dfb8], ends: .15 });
    F(w, cyl(.13, .13, .06, 16), P.silver, [0, -.17, 0]);
    F(w, cyl(.075, .075, .62, 14), 0x5c4a66, [0, .46, 0], { px });
    for (let i = 0; i < 6; i++) F(w, cyl(.095, .095, .05, 14), 0x7d6a86, [0, .24 + i * .095, 0], { px: k.fine * .6 });
    F(w, cyl(.12, .12, .06, 16), P.silver, [0, .82, 0]);
    F(w, cyl(.10, .10, .16, 14), 0x8d857a, [0, .92, 0], { px });
    const q = grp(w, [0, 1.0, 0], [0, -.12, 0], 1.02), BONE = 0xe6dcc0;
    A(q, C('vsk0', () => loft([[0, .13, .12, .04], [.06, .165, .15, .05], [.30, .175, .15, .06], [.50, .22, .17, .04], [.62, .30, .20, .01], [.86, .375, .24, -.02], [1.04, .36, .24, -.03], [1.15, .24, .17, -.04], [1.20, .08, .08, -.04]].map(e => [...e, 0, 2.8]), 28)), BONE);
    for (const s of S2) {
      N(q, ext('vsk1' + s, (s < 0 ? P => P.map(([x, y]) => [-x, y]).reverse() : P => P)([[.06, .74], [.22, .70], [.27, .86], [.20, 1.02], [.12, .98], [.15, .86]]), .05, .01), 0x3a2f28, [0, 0, .185]);
      N(q, ext('vsk2' + s, (s < 0 ? P => P.map(([x, y]) => [-x, y]).reverse() : P => P)([[.035, .10], [.085, .14], [.10, .30], [.055, .34]]), .05, .01), 0x3a2f28, [0, 0, .180]);
      F(q, dot(), 0x23262e, [s * .27, .60, .10], { s: [.085, .10, .09], px: k.fine });
      F(q, ext('vsk3' + s, (s < 0 ? P => P.map(([x, y]) => [-x, y]).reverse() : P => P)([[.30, .60], [.42, .66], [.44, .92], [.36, 1.0]]), .16, .02), BONE, [0, 0, -.06]);
    }
    N(q, box(.022, .62, .03, .006), 0x3a2f28, [0, .84, .215]);
    F(q, C('vsk4', () => loft([[.50, .235, .195, .04], [.52, .255, .215, .04], [.62, .315, .23, .02], [.64, .30, .21, .01]].map(e => [...e, 0, 2.8]), 28)), 0xc43a50);
    F(q, box(.44, .085, .04, .012), 0xc43a50, [.02, .92, .225], { r: [0, 0, .20] });
    cord(k, q, 'vsk5', bend(V(-.30, .62, .02), V(-.52, .26, .02), V(-.12, .02, .0), 12), .055, 0x59606c);
    for (const [i, L, c] of [[0, [[.22, .52, .04], [.34, .26, .06], [.62, .10, .08]], 0xc43a50], [1, [[.20, .48, .0], [.28, .16, .02], [.52, -.08, .04]], 0x2f7f80]]) ribbon(k, q, 'vsk6' + i, lin(0, 1, 10).map(curve(L)), .075, c);
    const f = grp(q, [.20, .02, .10], [0, 0, PI + .52]);
    F(f, feather(), 0xd99a4a, [0, 0, 0], { s: [1.25, .82, 1] });
    for (let i = 0; i < 5; i++) N(f, bar(), 0x8a5426, [0, .18 + i * .12, .02], { s: [.17 - .02 * Math.abs(i - 2), .035, .012] });
    F(q, ball(.07, 12), GOLD, [.20, .02, .12]);
  }
  {
    const L = b.leg[0].skin, zig = u => .12 * Math.abs((u * 5) % 1 * 2 - 1);
    N(b.leg[0].shin.children[0], skinned('vsz', (u, v) => L(mix(.80, .20, u), mix(.50 + zig(u), .93, v)), 40, 4, .052), 0xa82822);
    for (const x of [-.13, .13]) { const p = b.leg[1].skin(.5 + x * .9, .22), q = grp(b.leg[1].shin.children[0], [p.x, p.y, p.z + .06], [0, x * 2, 0]); mark(k, q, 'vay', .26, GOLD); }
    b.leg.forEach((l, i) => { kneeRim(k, b, i, 'vsk', GOLD); l.foot.traverse(o => { if (o.isMesh && o.material == mat(P.hi)) o.material = mat(0x9aa6b4); }); });
  }
  return b.root;
};

const jumper = px => {
  const HAIR = [0x9c1216, 0xd4201f, 0xf04a3a], LEATHER = 0x5a3a28, WINE = 0x9c2622;
  const P = { ...P0, hi: 0x8b95a2 };
  const b = hero(P, { px, belt: LEATHER, collar: 0, backpack: 0, swing: [.05, .05], tall: 5.7, top: 5.0, wide: .8, padR: [WHITE, GOLD, { rim: WINE }], padL: [WHITE, GOLD, { rim: WINE }], pad: [1.28, 1.04, 1.12] });
  const { k, torso, apron, B, A, F, N, grp } = b;
  gorget(k, torso, 'vjg', WHITE, WHITE, { p: [0, 3.05, -.02], s: 1.08 });
  {
    const q = grp(torso, [0, .14, 0]);
    jump(k, q, { ...P, hi: 0xd9b45a }, { c: WHITE, fins: 0 });
    for (const s of S2) F(grp(q, [s * .86, 2.98, -.78], [.34, 0, s * .42]), cyl(.385, .385, .08, 28), 0xd9b45a, [0, .12, 0]);
  }
  {
    const h = b.head;
    h.position.set(0, 3.70, .12);
    b.helmet({ f: WHITE, stripe: 0xb7c3d3, metal: 0x8f9bab, eye: 0xd6281e });
    F(h, ext('vjf', [[-.10, -.02], [-.13, .10], [-.06, .07], [-.05, .19], [.02, .10], [.08, .18], [.08, .06], [.15, .08], [.11, -.05], [.03, .0]], .03, .008), 0xc8231f, [.128, .178, .212], { r: [-.70, .46, 0], s: [1.1, 1, 1], px: k.fine * .7 });
    F(h, ext('vjc', [[-.05, .08], [.06, .11], [.05, -.03], [.0, -.12], [-.04, -.02]], .03, .008), 0xc8231f, [.215, -.12, .235], { r: [.05, .75, 0], px: k.fine * .7 });
    const q = grp(h, [0, .37, -.05], [-.06, 0, 0]);
    F(q, cyl(.075, .09, .07, 16), P.silver, [0, 0, 0], { px });
    F(q, cyl(.055, .060, .30, 14), 0x8e1f1c, [0, .17, 0], { px });
    for (let i = 0; i < 4; i++) F(q, cyl(.070, .070, .035, 14), 0xc23a30, [0, .07 + i * .065, 0], { px: k.fine * .5 });
    F(q, cyl(.085, .070, .10, 16), P.silver, [0, .35, 0], { px });
    tress(k, q, 'vjp', curve([[0, .38, 0], [0, .66, -.03], [.03, .84, -.16], [.10, .62, -.38], [.15, .20, -.46], [.16, -.22, -.44]]), { n: 66, m: 12, r: t => .045 + .115 * Math.sin(Math.min(1, t * 2.2 + .08) * PI / 2), w: .034, cols: HAIR, wave: .02, ends: .25 });
  }
  sunrise(k, torso, 'vjs', B, 2.84, 0xe0b040, 6, .72, .20);
  mark(k, torso, 'vay', .26, WINE, B(0, 2.80).add(V(0, 0, .04)).toArray());
  const arch = (t, v) => { const a = mix(-1.2, 1.2, t); return B(a, 2.43 + .13 * Math.cos(a * 1.5) + v); };
  F(torso, edging('vja', arch, t => [t, 0], .045, .06, 40), GOLD, [0, 0, 0], { px });
  for (let i = 1; i < 12; i++) { const t = i / 12, a = mix(-1.2, 1.2, t); N(torso, dot(), 0xf0d49a, arch(t, 0).add(V(Math.sin(a) * .065, 0, Math.cos(a) * .065)).toArray(), { s: .02 }); }
  for (const [i, y0, y1, dip] of [[0, 3.02, 3.03, .06], [1, 2.60, 3.00, .02], [2, 2.47, 2.95, .04]]) {
    const at = t => { const a = mix(-.92, .55, t); return B(a, mix(y0, y1, t) - dip * Math.sin(t * PI)).add(V(Math.sin(a) * .07, 0, .07)); };
    cord(k, torso, 'vjr' + i, lin(0, 1, 34).map(at), .030, 0x9c2a2a);
    for (const t of [.16, .58]) F(torso, cyl(.055, .055, .02, 14), 0xe0b765, at(t).add(V(0, -.09, .02)).toArray(), { r: [PI / 2, 0, 0], px: k.fine * .7 });
  }
  clasp(k, torso, [.46, 3.06, .60], [-.04, .36, 0], P.eye);
  for (const x of [.42, .54]) {
    cord(k, torso, 'vjt' + x, lin(0, 1, 10).map(t => V(x, 2.90 - t * .26, .66)), .024, 0x9c2a2a);
    tress(k, torso, 'vju' + x, curve([[x, 2.66, .67], [x + .01, 2.54, .69], [x + .02, 2.40, .69]]), { n: 14, m: 4, r: t => .025 + .035 * t, w: .022, cols: [0x7a1c20, 0x9c2a2a, 0xb84842], ends: .1 });
    F(torso, dot(), GOLD, [x, 2.67, .67], { s: .042, px: k.fine * .7 });
  }
  for (let i = 0; i < 3; i++) { const a = .72 + i * .12, p = B(a, 2.66 - i * .03); N(torso, box(.035, .20, .03, .01), INK, p.add(V(Math.sin(a) * .01, 0, .01)).toArray(), { r: [0, a, .45] }); }
  A(torso, ext('vjb', [[-.32, .16], [.32, .16], [.26, -.16], [-.26, -.16]], .10, .03), WHITE, [0, 2.36, .31], { px: k.fine });
  N(torso, box(.46, .018, .02, .004), RED, [0, 2.25, .395]);
  crest(k, torso, [0, 2.04, .46], .68, { r: [-.04, 0, 0] });
  for (const s of S2) F(torso, cyl(.115, .115, .07, 18), 0xd9b45a, [s * .42, 2.04, .38], { r: [PI / 2, 0, -s * .5] });
  A(torso, box(.20, .32, .22, .05), 0x7d6654, [-.58, 1.94, .22], { r: [0, -.6, 0], px: k.fine });
  beacon(k, torso, [.36, 1.42, .56], .40, GOLD, P.eye);
  for (const [i, x] of [-.26, -.04, .16].entries()) {
    F(apron, dot(), P.silver, [x, 1.73, .53], { s: .038 });
    F(apron, cyl(.045, .055, .20, 12), 0x8e2a26, [x, 1.60, .54]);
    for (const y of [1.55, 1.61, 1.67]) F(apron, cyl(.060, .060, .022, 12), 0x5e1a1a, [x, y, .54], { px: 0 });
    tress(k, apron, 'vjh' + i, curve([[x, 1.52, .54], [x, 1.32, .58], [x + .02, 1.06, .60], [x + .03, .80 + .05 * i, .57]]), { n: 34, r: t => .03 + .085 * Math.sin(Math.min(1, t * 1.8) * PI / 2), w: .030, cols: HAIR, wave: .025, seed: 4 + i });
  }
  {
    const q = grp(torso, [.86, 2.44, .34], [-.10, .30, .16]), BR = 0x4a2f22;
    F(q, cyl(.052, .052, .42, 12), 0x2a2d37, [0, .06, 0], { px });
    for (let i = 0; i < 5; i++) F(q, cyl(.066, .066, .03, 12), 0x59606c, [0, -.08 + i * .075, 0], { px: 0 });
    F(q, box(.12, .16, .12, .03), 0xd9b45a, [0, .33, .01], { px });
    A(q, box(.26, .10, .15, .025), 0xd9b45a, [0, -.18, 0]);
    A(q, ext('vjk', [[-.085, 0], [.085, 0], [.095, -.60], [.075, -1.20], [.02, -1.60], [-.13, -1.60], [-.095, -1.20], [-.075, -.60]], .09, .02), BR, [0, -.22, 0]);
    for (const [y, h] of [[-.32, .12], [-.72, .07]]) F(q, box(.23, h, .15, .02), 0xd9b45a, [.01, y, 0]);
    F(q, ext('vjl', [[-.125, .30], [.085, .30], [.045, -.02], [.0, -.08], [-.15, -.08]], .13, .015), 0xd9b45a, [0, -1.58, 0]);
  }
  b.pads.forEach((pad, i) => {
    F(pad, skinned('vjw', (u, v) => { const a = mix(-1.5, 1.5, u); return padAt(a, mix(-.13, -.20, v) - .09 * Math.cos(a) ** 2, .035); }, 30, 2), GOLD, [0, 0, 0], { px: k.fine * .7 });
    padCrest(k, pad, .44, { disc: 0 }, i ? .55 : .8, .10);
    const q = grp(pad, padAt(1.22, -.20, .10).toArray());
    q.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - 1.22);
    if (i) { F(q, cyl(.17, .17, .05, 24), P.white, [0, 0, 0], { r: [PI / 2, 0, 0] }); F(q, tor(.17, .026), GOLD, [0, 0, .02]); mark(k, q, 'vay', .24, RED, [0, 0, .04]); }
    else { F(q, cyl(.09, .09, .05, 18), WINE, [0, .10, 0], { r: [PI / 2, 0, 0] }); ribbon(k, q, 'vjx', bend(V(0, .04, .03), V(.03, -.12, .08), V(-.06, -.30, .04), 7), .045, 0xd9d2b4); }
  });
  {
    const GLOVE = 0x7c4a34, D = V(-.44, -.74, .50).normalize(), w = grip(k, b.arm[0], 'vj0', -1, V(-.80, 2.96, 0), V(-1.18, 2.50, .02), V(-1.34, 2.04, .20), D, { f: GLOVE, hi: 0x3a2f2a, cuff: 0x4a3228, R: .225, fs: 1.6 });
    sword(k, w, 'vj', { len: 2.42, w0: .14, blade: 0x76828f, edge: 0xc9d4df, guard: 0x343946, grip: 0x23262f });
    N(w, ext('vjv', [[-.02, .42], [.03, .42], [.0, .70], [.05, .74], [-.03, 1.06], [.03, 1.10], [-.02, 1.42], [.03, 1.46], [.0, 2.04], [-.03, 1.44], [-.06, 1.12], [-.01, 1.02], [-.05, .76], [-.04, .68]], .135, .002), 0x7fdcff, [0, 0, 0], { e: 1 });
  }
  {
    const w = b.arm[1], el = V(1.18, 2.50, .02), wr = V(1.36, 2.04, .24), d = V(.34, -.72, .52).normalize(), up = wr.clone().sub(el).normalize();
    arm(k, w, 'vj1', 1, V(.80, 2.96, 0), el, wr, V(.95, .2, .1), { ...PD, R: .235, fs: 1.6, f: WHITE, hi: P.hi, cuff: 0xc8332a });
    const m = frame(w, el.clone().lerp(wr, .52).add(V(.17, .06, .14)), up.clone().negate(), V(.75, 0, .65));
    F(m, ext('vjm', [[-.12, .20], [.13, .24], [.14, -.16], [.02, -.20], [.05, -.04], [-.12, -.10], [-.02, .06]], .05, .012), 0xc8332a, [0, 0, .02], { px: k.fine * .8 });
    const u = pistol(k, w, wr.clone().addScaledVector(d, .46).add(V(.03, .04, .05)), d, 1.42);
    F(u, box(.24, .30, .30, .03), 0xb4241f, [0, .20, .03]);
    N(u, box(.255, .20, .22, .02), 0x35d0e6, [0, .20, .05], { e: 1 });
    for (let i = 0; i < 4; i++) N(u, bar(), 0xc9f6ff, [0, .13 + i * .047, .05], { s: [.262, .016, .23], e: 1 });
    A(u, cyl(.125, .125, .14, 18), 0x2b2f38, [0, .60, .03]);
  }
  {
    const [r, l] = b.leg, [hr, hl] = [V(-.26, 1.76, .02), V(.26, 1.76, .02)], shin = q => q.shin.children[0];
    for (const [q, h, i] of [[r, hr, 0], [l, hl, 1]]) {
      const kn = V((i ? 1 : -1) * .52, 1.07, .146);
      k.limb(q.thigh, 'vjy', h, kn, [[.36, .275, .285], [.38, .285, .295], [.54, .285, .295], [.56, .275, .285]].map(e => [...e, 0, 0, 2.7]), LEATHER, { px: k.fine });
      kneeRim(k, b, i, 'vjz', 0xd9b45a);
      F(shin(q), edging('vjo' + i, q.skin, t => [mix(.06, .94, t), .80], .013, .048, 34), 0xc8332a, [0, 0, 0], { px: 0 });
    }
    seams(k, b, 'vj');
    mark(k, b.knee[1], 'vay', .36, RED, [0, .02, .21]);
    wreath(k, b.knee[1], [0, -.32, .23], .58, [0x2f6b45, 0x4c8a5a]);
    const e = lamp(k, b.knee[1], .075, GOLD, P.eye);
    e.position.set(0, -.52, .27);
    slip(k, b.knee[1], 'vjq', lin(0, 1, 5).map(t => V(.15 + .02 * Math.sin(t * 3), -.60 - .26 * t, .22 + .02 * t)), .05, 0xb8985c);
    const z = u => .10 * Math.abs((u * 3) % 1 * 2 - 1);
    N(shin(r), skinned('vjn', (u, v) => r.skin(mix(.28, .10, u), mix(.30 + z(u), .74 - z(u + .3), v)), 24, 3, .052), 0xb4241f);
    F(b.knee[0], ext('vji', [[-.16, .14], [-.04, .20], [.02, .08], [.08, .12], [.0, -.06], [-.04, .04], [-.12, -.04]], .03, .01), RED, [-.04, .06, .19], { r: [-.15, -.2, 0], px: k.fine * .7 });
  }
  return b.root;
};

const hullOf = (id, S) => C('vhl' + id, () => {
  const v = [], n = S[0][1].length, at = (i, j) => [...S[i][1][j % n], S[i][0]], tri = (...L) => L.forEach(p => v.push(...p));
  for (let i = 0; i < S.length - 1; i++) for (let j = 0; j < n; j++) { const [a, b, c, d] = [at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)]; tri(a, b, c); tri(b, d, c); }
  for (const [i, f] of [[0, 1], [S.length - 1, 0]]) { const m = S[i][1].reduce((t, p) => [t[0] + p[0] / n, t[1] + p[1] / n], [0, 0]); for (let j = 0; j < n; j++) f ? tri([...m, S[i][0]], at(i, j + 1), at(i, j)) : tri([...m, S[i][0]], at(i, j), at(i, j + 1)); }
  const G = new T.BufferGeometry();
  G.setAttribute('position', new T.Float32BufferAttribute(v, 3));
  G.computeVertexNormals();
  return G;
});
const octagon = (w, h, y, c = .4) => [[w, y - h * (1 - c)], [w, y + h * (1 - c)], [w * (1 - c), y + h], [-w * (1 - c), y + h], [-w, y + h * (1 - c)], [-w, y - h * (1 - c)], [-w * (1 - c), y - h], [w * (1 - c), y - h]];

const bike = (k, g) => {
  const { A, F, N, grp } = k, WINE = 0xa82420, IRON = 0x2b2f38, STEEL = 0x8b929c, COPPER = 0x9a6644, LENS = 0x1fb59c;
  A(g, hullOf('b', [[-2.30, octagon(.26, .20, 1.86)], [-2.05, octagon(.40, .34, 1.78)], [-1.0, octagon(.54, .44, 1.62)], [.10, octagon(.72, .66, 1.52, .36)], [.75, octagon(.94, .96, 1.62, .36)], [1.80, octagon(.98, 1.06, 1.62, .36)]]), WHITE);
  A(g, hullOf('f', [[1.62, octagon(1.00, 1.08, 1.62, .36)], [1.70, octagon(1.06, 1.15, 1.62, .36)], [2.26, octagon(1.10, 1.20, 1.62, .36)], [2.36, octagon(1.03, 1.12, 1.62, .36)], [2.34, octagon(.88, .97, 1.62, .36)], [2.12, octagon(.84, .93, 1.62, .36)]]), WINE);
  F(g, hullOf('g', [[2.0, octagon(.86, .95, 1.62, .36)], [2.16, octagon(.86, .95, 1.62, .36)]]), IRON);
  for (const s of S2) {
    const q = grp(g, [s * .972, 1.62, 1.66], [0, s * PI / 2, 0]), m = P => s < 0 ? P : P.map(([x, y]) => [-x, y]).reverse();
    F(q, ext('vbt' + s, m([[.05, .62], [-.10, .62], [-.30, .02], [-.16, .04], [-.62, -.62], [.05, -.62]]), .05, .008), WINE, [0, 0, 0], { px: k.fine * .8 });
    for (const [x, y, r] of [[1.09, 1.92, 0], [1.09, 1.36, 0], [.93, 2.56, s * .82], [.93, .68, s * -.82]]) {
      const t = grp(g, [s * x, y, 1.98], [0, 0, r]);
      F(t, box(.05, .40, .30, .02), 0x5a4a44);
      for (const e of [-.10, 0, .10]) N(t, bar(), 0xb9a89c, [s * .03, e, 0], { s: [.02, .035, .20] });
      for (const e of S2) N(t, bar(), 0xb9a89c, [s * .03, 0, e * .10], { s: [.02, .30, .03] });
    }
  }
  for (let i = 0; i < 9; i++) F(g, box(.86, .055, .10, .015), i & 1 ? 0x59606c : STEEL, [0, 1.52 + i * .095, 2.20 - i * .006], { r: [.35, 0, 0], px: k.fine * .5 });
  for (const s of S2) {
    A(g, box(.13, 1.10, .20, .03), 0x59606c, [s * .52, 1.86, 2.22], { px: k.fine });
    A(g, cyl(.105, .105, 1.22, 16), STEEL, [s * .74, 1.62, 2.52]);
    F(g, cyl(.135, .135, .46, 16), COPPER, [s * .74, 1.50, 2.52], { px: k.px });
    A(g, ball(.125, 14), STEEL, [s * .74, 2.25, 2.52]);
    A(g, ball(.125, 14), STEEL, [s * .74, 1.0, 2.52]);
    F(g, cyl(.09, .09, .34, 12), STEEL, [s * .74, .98, 2.36], { r: [PI / 2, 0, 0] });
    F(g, cyl(.09, .09, .34, 12), STEEL, [s * .58, 2.36, 2.38], { r: [PI / 2, 0, 0] });
  }
  A(g, cyl(.105, .105, 1.46, 16), STEEL, [0, 2.32, 2.52], { r: [0, 0, PI / 2] });
  F(g, cyl(.135, .135, .86, 16), COPPER, [0, 2.32, 2.52], { r: [0, 0, PI / 2], px: k.px });
  A(g, ext('vbg', [[-.50, .28], [.50, .28], [.62, -.10], [.36, -.42], [-.36, -.42], [-.62, -.10]], .16, .03), STEEL, [0, 1.04, 2.24]);
  {
    const q = grp(g, [0, 1.04, 2.38], [PI / 2, 0, 0]);
    A(q, cyl(.30, .30, .40, 24), 0x23262e, [0, .02, 0]);
    F(q, tor(.30, .03), 0x59606c, [0, .10, 0], { r: [PI / 2, 0, 0] });
    for (let i = 0; i < 6; i++) { const a = i * PI / 3 + .3, p = [Math.cos(a) * .17, .24, Math.sin(a) * .17]; F(q, cyl(.068, .068, .14, 12), 0xb0b8c2, p, { px: k.fine * .7 }); N(q, cyl(.040, .040, .02, 10), INK, [p[0], .312, p[2]]); }
  }
  A(g, hullOf('c', [[.20, octagon(.48, .30, 2.66)], [.95, octagon(.52, .36, 2.70)], [1.18, octagon(.50, .28, 2.66)], [1.52, octagon(.40, .06, 2.62)]]), WHITE);
  F(g, ext('vbs', [[-.42, -.14], [.42, -.14], [.34, .17], [-.34, .17]], .05, .012), 0x1b1d26, [0, 2.78, 1.36], { r: [-.94, 0, 0] });
  for (const s of S2) {
    F(g, cyl(.115, .115, .10, 18), 0x59606c, [s * .20, 2.83, 1.38], { r: [.62, 0, 0] });
    N(g, dot(), LENS, [s * .20, 2.875, 1.42], { s: .092 });
    N(g, dot(), 0xc9fff0, [s * .20 - .03, 2.93, 1.475], { s: .028, e: 1 });
    F(g, box(.04, .05, .40, .01), COPPER, [s * .53, 2.72, .62], { px: k.fine * .7 });
    F(g, box(.10, .10, .12, .02), WHITE, [s * .28, 3.07, .60]);
  }
  A(g, hullOf('u', [[-1.7, octagon(.30, .12, 1.12)], [-1.2, octagon(.50, .20, .98)], [1.4, octagon(.62, .24, .56)], [1.9, octagon(.50, .14, .58)]]), IRON);
  for (const s of S2) for (let i = 0; i < 6; i++) {
    const t = grp(g, [s * (.70 - .035 * i), .56 + .085 * i, 1.42 - i * .50], [0, 0, s * .34]);
    A(t, box(.20, .50, .42, .04), 0x33363f, [0, 0, 0], { px: k.fine * 1.3 });
    F(t, box(.06, .26, .26, .02), 0x565b66, [s * .10, .02, 0], { px: k.fine * .7 });
    F(t, box(.12, .08, .46, .02), 0x59606c, [s * .04, -.24, 0], { px: k.fine * .7 });
  }
  for (const s of S2) {
    A(g, cyl(.20, .20, .90, 20), 0x9a7440, [s * .74, 1.78, -1.42], { r: [PI / 2, 0, 0] });
    for (const y of [-.07, .07]) for (let i = 0; i < 4; i++) N(g, bar(), INK, [s * .935, 1.78 + y, -1.12 - i * .19], { s: [.03, .06, .10] });
    F(g, cyl(.145, .145, .50, 16), 0x8b8f98, [s * .70, 1.72, -.82], { r: [PI / 2, 0, s * -.10], px: k.px });
  }
  A(g, cyl(.30, .26, .30, 22), IRON, [0, 1.80, -2.36], { r: [PI / 2, 0, 0] });
  N(g, cyl(.20, .20, .02, 20), 0x4fe0d4, [0, 1.80, -2.52], { r: [PI / 2, 0, 0], e: 1 });
  F(g, skinned('bs', (u, v) => V(.985 + .03 * Math.sin(u * PI) - .10 * u * u, 2.10 - .50 * Math.sin(u * PI) - .20 * v * Math.sin(u * PI) ** .5 - .02 * v, 1.36 - .98 * u), 18, 2, .03), 0x7a4632, [0, 0, 0], { px: k.fine });
  for (const [x, z] of [[1.0, 1.36], [.90, .38]]) F(g, ext('vbh', [[-.05, .16], [.05, .16], [.08, .02], [.02, -.12], [-.04, -.02]], .08, .02), 0x23262e, [x, 2.08, z], { r: [0, PI / 2, 0], px: k.px });
  F(g, cyl(.055, .065, .13, 12), 0xe0c79a, [1.06, 1.86, 1.40]);
  tress(k, g, 'vbr', curve([[1.06, 1.80, 1.40], [1.09, 1.60, 1.39], [1.12, 1.36, 1.34]]), { n: 20, m: 5, r: t => .03 + .07 * t, w: .030, ends: .2 });
  pouch(k, g, 'vb', [.99, 1.98, .52], { r: [0, .95, 0], s: 1.0 });
};

const rider = px => {
  const P = { ...P0, hi: 0x7f8996 }, GLOVE = 0x5a2f28, TURN = .45;
  const b = hero(P, { px, belt: 0x5b3322, collar: 0, float: true, size: .78, look: 4.12, tall: 5.9, top: 4.2, swing: [.1, .04], padR: [0x8e2320, GOLD, { rim: GOLD }], padL: [WHITE, GOLD, {}] });
  const { k, torso, cape, B, A, F, N, grp } = b;
  for (const l of b.leg) for (const q of [l.thigh, l.shin, l.foot]) q.clear();
  torso.position.set(0, .56, -.40);
  torso.rotation.y = TURN;
  const g = grp(torso, V(0, -.56, .40).applyAxisAngle(V(0, 1, 0), -TURN).toArray(), [0, -TURN, 0]);
  bike(k, g);
  S2.forEach((s, i) => {
    const q = leg(k, g, 'vr' + i, s, V(s * .30, 2.24, -.42), V(s * .98, 2.12, .22), V(s * 1.06, 1.02, -.12), s * .22, { f: WHITE, hi: P.hi, w0: .275, w1: .325, over: .13, arch: .30, th: .27, bs: .88, pitch: .12 }), m = grp(q, [0, q.userData.L, .20], [-.12, 0, 0]);
    A(m, ball(.24, 22), WHITE, [0, 0, .05], { s: [1, 1.08, .66] });
    F(m, tor(.236, .030), P.hi, [0, 0, .05], { s: [1, 1.08, 1] });
    if (i) F(m, ext('vrk', [[0, .15], [.10, 0], [0, -.15], [-.10, 0]], .04, .012), GOLD, [0, .0, .20]);
  });
  gorget(k, torso, 'vrg', WHITE, WHITE, { s: 1.03 });
  F(torso, tor(.40, .035), P.silver, [0, 3.30, .02], { r: [PI / 2 + .26, 0, 0] });
  b.head.position.set(0, 3.66, .12);
  b.head.rotation.set(.04, .06, .03);
  b.face({ skin: 0x96624a, shade: 0x54301f, brow: 0x17120f, shout: 1, iris: 0x6b4a30 });
  whiskers(k, b.head, 'vr', BLACKS, -.08);
  {
    const S = (u, v) => { const x = mix(-.075, .075, u), t = mix(.98, -1.3, v), e = Math.sqrt(1 - (x / .20) ** 2); return V(x, .055 + Math.cos(t) * .288 * e, -.018 + Math.sin(t) * .228 * e); }, h = b.head;
    coat(k, h, 'vrh', S, { n: 7, m: 12, len: .10, w: .020, lift: .34, cols: [0, ...BLACKS], px: k.fine * .8, out: () => V(0, 0, 0) });
    F(h, cyl(.062, .075, .15, 14), RED, [.02, .385, -.09], { r: [-.15, 0, -.12], px });
    for (const y of [.35, .40]) F(h, tor(.066, .014), 0x7a1518, [.018, y, -.09], { r: [PI / 2, 0, 0], px: 0 });
    tress(k, h, 'vrt', curve([[.03, .45, -.10], [.10, .64, -.14], [.34, .76, -.24], [.68, .68, -.38], [1.02, .50, -.50]]), { n: 54, m: 11, r: t => .04 + .10 * Math.sin(Math.min(1, t * 1.7) * PI / 2) * (1 - .3 * t), w: .032, cols: [0x17171d, 0x2b2d36, 0x4a4e5a], wave: .05, ends: .4 });
    F(h, dot(), P.silver, [-.17, .10, .10], { s: .022, px: 0 });
  }
  ruff(k, torso, 'vrf', { a0: 1.25, y: 3.42, up: .28, rx: .58, rz: .46, r: .13, n: 28, m: 7, len: .25 }, [0x5e605f, 0x8a8c88, 0xb0b1aa, 0xd2d2c8]);
  for (const [i, y, dip] of [[0, 2.98, .16], [1, 2.88, .26], [2, 2.78, .30]]) cord(k, torso, 'vrs' + i, lin(-1, 1, 36).map(t => B(t * .92, y - .10 * t - dip * (1 - t * t)).add(V(Math.sin(t) * .06, 0, .06))), .052, i == 1 ? 0xc23a2c : 0xa82a22);
  {
    const q = grp(torso, [.42, 2.86, .62], [-.06, .36, 0]);
    A(q, box(.36, .34, .10, .03), GOLD);
    F(q, box(.24, .22, .13, .02), 0x3a2a20, [0, 0, 0], { px: 0 });
    F(q, dot(), 0x1f9a78, [0, 0, .06], { s: [.085, .085, .06], px: k.fine * .8 });
    N(q, dot(), 0xc9ffe8, [-.025, .03, .105], { s: .02, e: 1 });
  }
  A(torso, ball(.22, 18), GOLD, [-.58, 3.12, .46], { s: [1, 1, .55], px: k.fine * 1.4 });
  {
    const [r, l] = b.pads, z = u => .13 * Math.abs((u * 4) % 1 * 2 - 1);
    F(r, skinned('vrz', (u, v) => padAt(mix(-1.2, 1.2, u), mix(.36, .06 + z(u), v), .036), 36, 4, .02), WHITE, [0, 0, 0], { px: k.fine * .5 });
    for (const a of [1.12, 1.36]) F(l, skinned('vrb' + a, (u, v) => padAt(mix(a - .08, a + .08, u), mix(.40, -.30, v), .036), 3, 12, .03), GOLD, [0, 0, 0], { px: k.fine * .8 });
    padCrest(k, l, .46, { disc: 0 }, .45, .06);
    slip(k, l, 'vrx', bend(V(.52, -.16, .22), V(.72, -.26, .24), V(.66, -.52, .20), 6), .07);
  }
  {
    const D = V(.88, -.455, -.13).normalize(), hl = V(1.12, 2.40, .66), hr = hl.clone().addScaledVector(D, -2.62), hi = 0x3a2522, o = { f: GLOVE, hi, cuff: 0x3e211d, R: .205 };
    const w = grip(k, b.arm[1], 'vr1', 1, V(.78, 2.96, 0), V(1.22, 2.60, .16), hl.clone().add(V(-.02, .10, -.16)), D, o);
    grip(k, b.arm[0], 'vr0', -1, V(-.78, 2.96, 0), V(-1.32, 2.86, .42), hr.clone().add(V(.04, -.10, -.16)), D, o);
    F(w, cyl(.052, .052, 3.6, 12), 0x23262f, [0, -1.05, 0], { px });
    for (let i = 0; i < 7; i++) F(w, cyl(.072, .072, .05, 12), 0x3f4654, [0, .20 + i * .085, 0], { px: k.fine * .5 });
    for (const [y, r, h] of [[.84, .095, .18], [.97, .13, .07], [1.06, .085, .12], [1.14, .15, .06]]) F(w, cyl(r, r, h, 16), GOLD, [0, y, 0], { px });
    const e0 = grp(w, [0, .07, 0]);
    e0.scale.set(1, .80, 1);
    A(e0, ext('vrl', [[-.09, 1.36], [.10, 1.36], [.15, 1.62], [.17, 2.0], [.10, 2.36], [-.10, 2.72], [-.08, 2.36], [-.07, 1.9], [-.12, 1.62]], .06, .022), 0x147a6c);
    N(e0, ext('vre', [[.07, 1.42], [.115, 1.42], [.155, 1.66], [.165, 2.0], [.09, 2.34], [-.08, 2.62], [.05, 2.28], [.095, 1.96], [.09, 1.66]], .105, .004), 0x7fe8cf);
    N(e0, dot(), 0xb8fff0, [0, 1.62, .06], { s: [.035, .05, .02], e: 1 });
    F(w, cyl(.09, .09, .24, 14), GOLD, [0, -2.92, 0], { px });
    A(w, ext('vro', [[-.06, -3.02], [.06, -3.02], [.10, -3.16], [.26, -3.22], [.30, -3.08], [.34, -3.28], [.16, -3.42], [-.04, -3.34]], .08, .02), 0x4a505c);
    tress(k, w, 'vrq', curve([[.02, .22, .04], [.12, .30, .10], [.10, .30, .24], [.16, .34, .44]]), { n: 20, m: 6, r: t => .03 + .07 * t, w: .028 });
    const e = lamp(k, w, .065, GOLD, P.eye);
    e.position.set(0, .22, .10);
  }
  {
    const S = o => (u, v) => { const f = .17 * Math.sin(u * 17 + v * 2.6) * (.35 + .65 * u); return V(mix(-.66, 1.55, u) + (.20 * v + .12 * Math.sin(v * 3)) * u, mix(3.50 + .62 * u ** 1.6 + .05 * Math.sin(u * 17), 2.42 - .42 * Math.sin(u * 2.6) + .10 * u + .07 * Math.sin(u * 17 + 1), v), -.96 - .62 * u * u - .16 * Math.sin(v * PI) + f + o); };
    const sheet = (n, o, c, v0, v1) => { A(cape, skinned('vrc' + n, (u, v) => S(o)(u, mix(v0, v1, v)), 56, 8, .02), c).receiveShadow = false; };
    sheet('a', 0, 0xa82420, 0, .84);
    sheet('b', -.03, 0x8e1f1c, 0, .84);
    sheet('c', 0, 0xd9cdb0, .84, 1);
  }
  F(g, cyl(.06, .06, .46, 12), 0x23262f, [.90, 2.64, .72], { px });
  for (let i = 0; i < 4; i++) F(g, cyl(.08, .08, .05, 12), 0x3f4a60, [.90, 2.52 + i * .085, .72], { px: k.fine * .5 });
  A(g, cyl(.10, .08, .10, 12), 0x3a3f4a, [.90, 2.90, .72], { px: k.fine });
  A(g, box(.22, .10, .16, .02), 0x3a3f4a, [.90, 2.40, .72], { px: k.fine });
  return b.root;
};

export const HEROES = { hunter, rider, seer, jumper };
