import { T, C, box, cyl, ball, tor, ext, loft, lathe, ringSkin, INK } from './kit4.js';
import { V, lin, mix, strap, shell, nrm, padAt, DARK } from './marine.js';
import { PI, S2, frame, basis, skin, edging, rope } from './suits.js';
import { mark as first, MARK } from './legions.js';
import { row } from './heads.js';


const flip = (s, q) => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q;
const disc = (r, n = 24, x = 0, y = 0) => lin(0, 2 * PI, n).slice(0, -1).map(a => [x + Math.cos(a) * r, y + Math.sin(a) * r]);
const star = (n, a, b) => lin(0, 2 * PI, n * 2).slice(0, -1).map((t, i) => [Math.sin(t) * (i & 1 ? b : a), Math.cos(t) * (i & 1 ? b : a)]);

Object.assign(MARK, {
  ang: e => { e('a', [[-.36, -.30], [.20, -.34], [.40, -.14], [.44, .16], [.20, .02], [.02, .0], [-.10, .10], [-.06, .30], [-.16, .44], [-.32, .42], [-.46, .30], [-.30, .28], [-.24, .16], [-.38, -.04]]); },
  sal: e => { e('a', [[0, .50], [.10, .24], [.26, .32], [.30, -.04], [.22, -.30], [0, -.44], [-.22, -.30], [-.32, -.02], [-.20, .10], [-.12, .02], [-.10, .24]]); },
  car: e => { e('a', [[-.40, -.12], [-.16, .20], [.24, .42], [.14, .14], [.26, -.12]]); e('b', [[-.46, -.22], [.46, -.22], [.36, -.36], [-.36, -.36]]); },
  min: e => { for (const s of S2) e('a' + s, flip(s, [[.03, .20], [.22, .34], [.42, .20], [.42, -.08], [.26, -.22], [.14, -.08], [.26, -.04], [.30, .10], [.20, .18], [.03, .02]])); e('b', [[-.10, -.02], [.10, -.02], [.07, -.40], [-.07, -.40]]); },
  dea: e => { for (const s of S2) { e('a' + s, disc(.15, 18, s * .19, .06)); e('b' + s, flip(s, [[.04, .24], [.40, .42], [.34, .20]])); } e('c', [[-.07, -.08], [.07, -.08], [0, -.30]]); },
  gre: e => { e('a', disc(1, 20).map(([x, y]) => [x * .17, .26 + y * .22])); e('b', [[-.045, .06], [.045, .06], [.065, -.46], [-.065, -.46]]); },
  cri: e => { e('a', [[-.22, -.20], [.20, -.20], [.24, .20], [.14, .42], [-.06, .44], [-.20, .26]]); e('b', [[.27, -.10], [.42, .06], [.36, .20], [.27, .12]]); e('c', [[-.25, -.27], [.23, -.27], [.23, -.42], [-.25, -.42]]); },
  rav: e => { e('a', [[-.40, .10], [-.12, .16], [.0, .34], [.20, .34], [.32, .16], [.26, -.12], [.44, -.44], [.10, -.26], [-.06, -.06], [-.14, .04]]); e('b', disc(.10, 16, -.42, -.12)); },
});
export const mark = first;
export const onPad = (k, pad, name, c, s = .5, a = .75, y = .02) => {
  const m = k.grp(pad, padAt(a, y, .05).toArray());
  m.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - a);
  return first(k, m, name, s, c);
};
export const badge = (k, g, name, p, s, { shape = 'disc', c = 0xc89a44, on = 0x23262f, in: inner = 0xe6e9ee, r = [0, 0, 0] } = {}) => {
  const q = k.grp(g, p, r, s), o = {
    disc: disc(.5, 28), star: star(8, .62, .44), diamond: [[0, .62], [.5, 0], [0, -.62], [-.5, 0]],
    cross: [[-.16, .56], [.16, .56], [.13, .15], [.56, .16], [.56, -.16], [.13, -.15], [.16, -.56], [-.16, -.56], [-.13, -.15], [-.56, -.16], [-.56, .16], [-.13, .15]],
    shield: [[-.44, .52], [.44, .52], [.44, -.08], [.28, -.40], [0, -.60], [-.28, -.40], [-.44, -.08]],
  }[shape];
  k.F(q, ext('bdg' + shape, o, .10, .02), c);
  if (shape != 'star' && shape != 'cross') k.N(q, ext('bdi' + shape, o.map(([x, y]) => [x * .82, y * .82]), .13, .006), on);
  if (name) first(k, q, name, .72, inner, [0, 0, .07], .05);
  return q;
};

export const fur = (k, g, id, S, { n = 26, m = 7, len = .34, w = .075, lift = .34, cols, seed = 7, px = k.px * .7, out = p => V(0, p.y, 0), under = 1 } = {}) => {
  let r = seed * 7919 % 2147483647;
  const rnd = () => (r = r * 16807 % 2147483647) / 2147483647, L = [[], [], []];
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) L[(i * 5 + j * 3 + (rnd() * 3 | 0)) % 3].push([(i + (j & 1 ? .5 : 0) + rnd() * .5) / n, (j + rnd() * .5) / m, .8 + rnd() * .5, (rnd() - .5) * .7]);
  L.forEach((T0, c) => k.A(g, C(`fur${id}${c}`, () => {
    const v = [], ix = [];
    for (const [u, t, q, turn] of T0) {
      const p = S(Math.min(1, u), t), a = S(Math.min(1, u), Math.min(1, t + .02)), b = S(Math.min(1, u), Math.max(0, t - .02)), d = a.sub(b).normalize();
      let N = nrm(S, Math.min(.98, Math.max(.02, u)), Math.min(.98, Math.max(.02, t)), 1);
      if (N.dot(p.clone().sub(out(p))) < 0) N.negate();
      const X = N.clone().cross(d).normalize();
      d.addScaledVector(X, turn).normalize();
      const at = v.length / 3, l = len * q, rows = [[-.04, .55, .3], [.22, 1, .62], [.62, .72, .5], [1, 0, 0]];
      rows.forEach(([s, ww, hh], y) => {
        const o = p.clone().addScaledVector(d, s * l).addScaledVector(N, Math.sin(Math.min(1, s + .1) * 2.4) * lift * l);
        if (y == 3) return v.push(...o.toArray());
        for (const [e, f] of [[-1, 0], [0, 1], [1, 0], [0, -.5]]) v.push(...o.clone().addScaledVector(X, e * w * ww).addScaledVector(N, f * w * hh).toArray());
      });
      for (const y of [0, 1]) for (let e = 0; e < 4; e++) { const A = at + y * 4 + e, B = at + y * 4 + (e + 1) % 4; ix.push(A, A + 4, B, B, A + 4, B + 4); }
      for (let e = 0; e < 4; e++) ix.push(at + 8 + e, at + 12, at + 8 + (e + 1) % 4);
    }
    const G = new T.BufferGeometry();
    G.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    G.setIndex(ix);
    G.computeVertexNormals();
    return G;
  }), cols[c + 1], [0, 0, 0], { px }));
  if (under) k.A(g, skin('fsk' + id, S, 40, 12, .05, out), cols[0]);
};
export const mantle = (k, g, id, { a0 = .62, a1 = 2 * PI - a0, y = 3.52, rx = [.46, 1.42], rz = [.34, .80], z = -.10, drop = .80, dip = .25, ...o }) =>
  fur(k, g, id, (u, v) => { const a = mix(a0, a1, u), q = v * PI / 2, s = Math.sin(q); return V(Math.sin(a) * mix(rx[0], rx[1], s), y - drop * (1 - Math.cos(q)) - dip * Math.max(0, Math.cos(a)) * v, z + Math.cos(a) * mix(rz[0], rz[1], s)); }, o);

export const hair = (k, g, id, cols, { style = 'crop', len = .10, n = 30, m = 9, long = 0, line = .175, w = .020, lift = .30, puff = .012, px = k.fine * .9 } = {}) => {
  const c = [0, .055, -.018], r = [.193 + puff, .292 + puff, .222 + puff], g3 = (x, y, s) => Math.exp(-(((x - y) / s) ** 2));
  const low = a => { const q = Math.abs(a > PI ? a - 2 * PI : a), y = q < .60 ? line - .02 * (q / .6) ** 2 : q < 1.2 ? mix(line - .02, .04, (q - .6) / .6) : q < 1.8 ? mix(.04, .0, (q - 1.2) / .6) : mix(.0, -.16, Math.min(1, (q - 1.8) / .7)); return Math.acos(Math.max(-1, Math.min(1, (y - c[1]) / r[1]))); };
  const S = style == 'crop'
    ? (u, v) => { const a = u * 2 * PI, p = mix(.10, low(a), v); return V(Math.sin(a) * Math.sin(p) * r[0], c[1] + Math.cos(p) * r[1], c[2] + Math.cos(a) * Math.sin(p) * r[2]); }
    : (u, v) => { const f = mix(-1.28, 1.28, u), e = Math.cos(f), t = mix(Math.acos(Math.min(.98, (line - c[1]) / r[1])) * mix(1.12, 1, e), -2.05, Math.min(1, v / (long ? .72 : 1))), d = long ? Math.max(0, (v - .72) / .28) : 0; return V(Math.sin(f) * r[0] * (1 + .25 * d), c[1] + r[1] * e ** .7 * Math.cos(t) - long * d, c[2] + r[2] * (.35 + .65 * e) * Math.sin(t) - .05 * d); };
  fur(k, g, 'hr' + id, S, { n, m, len, w, lift, cols, px, out: () => V(...c) });
};
export const cut = (k, g, id, cols, { line = .185, peak = .07, top = .010, len = .13, n = 17, m = 7, w = .025, lift = .09, side = cols[0], px = k.fine * .55 } = {}) => {
  const c = V(0, .05, -.02), low = q => q < .85 ? line + peak * (q / .85) ** 2 : q < 1.25 ? mix(line + peak, .05, (q - .85) / .4) : q < 1.75 ? mix(.05, .0, (q - 1.25) / .5) : mix(.0, -.17, Math.min(1, (q - 1.75) / .7));
  const at = (a, y, o) => { const [x, d, z] = row(Math.max(-.33, Math.min(.334, y))); return V(Math.sin(a) * (x + o), y > .30 ? y + o : y, z + Math.cos(a) * (d + o)); };
  k.A(g, skin('ctb' + id, (u, v) => { const a = (u * 2 - 1) * PI; return at(a, mix(low(Math.abs(a)), .334, 1 - (1 - v) ** 1.5), .003 + .007 * Math.min(1, v * 5)); }, 60, 12, .012, () => c), side, [0, 0, 0], { px });
  fur(k, g, 'ct' + id, (u, v) => {
    const f = mix(-1.30, 1.30, u), e = Math.cos(f), t = mix(Math.asin((line - .05) / .285) + peak * 2.6 * (Math.abs(f) / 1.3) ** 2, 2.9, v), o = .016 + top * (1 - v);
    return V(Math.sin(f) * (.186 + o) * (.72 + .28 * Math.sin(t)), .05 + (.283 + o) * Math.sin(t) * Math.max(.05, e) ** .40, -.022 + (.214 + o * .5) * Math.cos(t) * (.62 + .38 * e));
  }, { n, m, len, w, lift, cols, px, out: () => c, under: 0 });
};
export const beard = (k, g, id, cols, { long = .1, len = .13, n = 18, m = 6, w = .022, wide = 1, lift = .22, moustache = 1, px = k.fine * .9 } = {}) => {
  const top = a => mix(-.190, .02, Math.max(0, (Math.abs(a) - .32) / .93) ** .8);
  fur(k, g, 'bd' + id, (u, v) => { const a = mix(-1.25, 1.25, u) * wide, e = Math.abs(a) / 1.25, y = mix(top(a), -.345 - long * (1 - .75 * e), v), q = Math.max(0, (-.20 - y) / .30), s = 1 - .42 * Math.min(1, q); return V(Math.sin(a) * .180 * s, y, .010 + Math.cos(a) * (.212 - .03 * Math.min(1, q)) + .03 * Math.sin(v * PI)); }, { n, m, len, w, lift, cols, px, out: p => V(0, p.y, 0) });
  if (moustache) for (const s of S2) k.F(g, ext('bmu' + s, flip(s, [[.004, .010], [.045, .022], [.085, -.020], [.100, -.085], [.070, -.055], [.035, -.022], [.004, -.018]]), .035, .010), cols[2], [0, -.108, .208], { r: [0, s * .22, 0], px });
};

export const wrap = (k, g, id, { a0 = .8, a1 = 2 * PI - .8, y0 = 3.2, y1 = .25, r0 = [.8, .45], r1 = [1.5, 1.0], z0 = -.1, dx = 0, dz = 0, folds = 7, amp = .08, bow = 1.2, lift = 0, w = .05, edges = 'bs' }, out, inn = out, edge) => {
  const S = o => (u, v) => {
    const a = mix(a0, a1, u), e = v ** bow, f = 1 + amp * (.25 + v) * Math.sin(a * folds + v * 1.3), R = i => mix(r0[i], r1[i], e) * f + o;
    return V(Math.sin(a) * R(0) + dx * v * v, mix(y0, y1, v) + lift * v * v * Math.abs(Math.sin(a)) ** 3, z0 + Math.cos(a) * R(1) + dz * v * v);
  }, nu = Math.round(16 + (a1 - a0) * 11);
  const m = [k.A(g, shell('wri' + id, S(0), nu, 20, .025), inn), k.A(g, shell('wro' + id, S(.045), nu, 20, .025), out)];
  m[0].receiveShadow = false;
  if (edge) {
    const c = p => V(0, p.y, z0), E = (n, path, q = 26) => k.F(g, edging('wre' + id + n, S(.05), path, w, .04, q, c), edge, [0, 0, 0], { px: k.fine * .8 });
    if (edges.includes('b')) E('b', t => [mix(.01, .99, t), .97], nu);
    if (edges.includes('s')) { E('s', t => [.02, mix(.02, .98, t)]); E('t', t => [.98, mix(.02, .98, t)]); }
  }
  return S;
};

export const strips = (k, g, id, { n = 7, half = .95, y = 1.98, rx = .47, rz = .40, len = 1.15, w = .17, bend = .10, stud, tip, end = 'point' }, c, c2 = c) => {
  for (let i = 0; i < n; i++) {
    const q = i - (n - 1) / 2, a = n > 1 ? q / ((n - 1) / 2) * half : 0, l = len * (1 - bend * Math.abs(q) / n * 2), t = k.grp(g, [Math.sin(a) * rx, y, Math.cos(a) * rz], [-.13 * Math.cos(a), a, Math.sin(a) * .16]);
    k.F(t, ext(`stp${id}${i}`, [[-w * .42, .05], [w * .42, .05], [w * .60, -l], [-w * .60, -l]], .04, .012), i & 1 ? c2 : c, [0, 0, .03 * (i & 1)], { px: k.fine * 1.1 });
    if (stud !== undefined) for (const h of [.20, .48, .76]) k.N(t, ball(.022, 8), stud, [0, -l * h, .03 * (i & 1) + .035]);
    if (tip === undefined) continue;
    if (end == 'disc') { k.F(t, tor(w * .42, w * .17), tip, [0, -l - w * .25, .03 * (i & 1) + .02], { px: k.fine * .8 }); k.F(t, box(w * 1.3, .07, .07, .02), tip, [0, -l + .02, .03 * (i & 1)], { px: k.fine * .8 }); }
    else k.F(t, ext(`ste${id}`, [[-w * .66, .05], [w * .66, .05], [w * .66, -.05], [0, -.17], [-w * .66, -.05]], .06, .012), tip, [0, -l, .03 * (i & 1)], { px: k.fine * .8 });
  }
};

export const gorget = (k, g, id, c, trim, { p = [0, 3.14, -.04], s = 1, lean = .26, studs } = {}) => {
  const q = k.grp(g, p, [lean, 0, 0], s);
  k.A(q, lathe('grg', [[.30, -.16], [.50, -.08], [.46, .08], [.50, .27], [.47, .30], [.40, .18], [.34, 0]], 44), c);
  k.F(q, tor(.485, .032), trim, [0, .28, 0], { r: [PI / 2, 0, 0] });
  if (studs !== undefined) for (let i = -4; i <= 4; i++) k.N(q, ball(.025, 8), studs, [Math.sin(i * .3) * .49, .10, Math.cos(i * .3) * .49]);
  return q;
};

export const sawBlade = (k, w, id, { len = 2.5, wide = .17, teeth = 1, body = 0x3a3f4c, bar = 0x8d97a5, tooth = 0xc3ccd6, trim = 0xc89a44, grip = 0x6b1c33, guard = 1, eye } = {}) => {
  const { A, F, N } = k, m = q => flip(teeth || 1, q), a = .74, side = teeth ? [teeth] : S2;
  F(w, cyl(.06, .06, .62, 14), grip, [0, 0, 0], { px: k.px });
  for (let i = 0; i < 4; i++) F(w, cyl(.072, .072, .05, 14), grip, [0, -.20 + i * .13, 0], { px: 0 });
  A(w, cyl(.10, .08, .11, 14), trim, [0, -.35, 0]);
  A(w, ext('chh' + id + teeth, m([[-wide * 1.25, .30], [wide * 1.5, .30], [wide * 1.6, .46], [wide * 1.25, a + .10], [-wide * 1.05, a + .10], [-wide * 1.35, .60]]), .20, .025), body);
  F(w, ext('cht' + id + teeth, m([[-wide * .9, .40], [wide * .4, .40], [wide * .1, a], [-wide * .8, a]]), .26, .012), trim);
  N(w, cyl(.055, .055, .28, 14), bar, [-(teeth || 1) * -wide * .75, .52, 0], { r: [PI / 2, 0, 0] });
  if (eye !== undefined) N(w, ball(.045, 10), eye, [(teeth || 1) * wide * .75, .52, .14], { e: 1 });
  A(w, ext('chb' + id + teeth, m([[-wide, a], [wide, a], [wide, len - .30], [wide * .55, len - .04], [-wide * .35, len], [-wide, len - .22]]), .10, .022), body);
  F(w, ext('chi' + id + teeth, m([[-wide * .55, a + .16], [wide * .35, a + .16], [wide * .35, len - .40], [-wide * .30, len - .26], [-wide * .55, len - .42]]), .135, .008), bar, [0, 0, 0], { px: 0 });
  const n = Math.round((len - a - .20) / .135);
  for (const s of side) for (let i = 0; i < n; i++) F(w, ext('cto' + s, flip(s, [[-.02, -.055], [.055, -.05], [.12, .045], [-.02, .055]]), .07, .008), tooth, [s * wide, a + .16 + i * .135, 0], { px: k.fine * .7 });
  if (guard) A(w, ext('chg' + teeth, m([[.12, .32], [.40, .30], [.42, -.30], [.10, -.38], [.10, -.29], [.32, -.23], [.31, .20], [.12, .22]]), .11, .02), trim);
};

export const rifle = (k, g, p, d, { sc = 1, type = 'rifle', c = 0x2b2f38, metal = 0x59606c, trim, up = V(0, 1, 0), scope = 1, drum = 0, glow, strapTo } = {}) => {
  const Y = d.clone().normalize(), Z = up.clone().addScaledVector(Y, -up.dot(Y)).normalize(), u = basis(g, p, Y.clone().cross(Z), Y, Z), long = type == 'rifle';
  u.scale.setScalar(sc);
  const { A, F, N } = k, L = long ? .66 : .34;
  A(u, box(.21, .86, .34, .03), c, [0, .10, .10]);
  A(u, box(.17, .30, .22, .03), c, [0, -.42, .08]);
  F(u, box(.235, .30, .13, .02), trim ?? metal, [0, .18, .16]);
  A(u, box(.17, L, .20, .025), metal, [0, .50 + L / 2, .12]);
  for (let i = 0; i < (long ? 4 : 2); i++) N(u, box(.18, .04, .10, .008), INK, [0, .62 + i * .13, .12]);
  A(u, cyl(.075, .075, .30, 16), 0x9aa0a8, [0, .60 + L, .13]);
  F(u, cyl(.10, .10, .14, 16), metal, [0, .72 + L, .13]);
  N(u, cyl(.05, .05, .02, 12), INK, [0, .795 + L, .13]);
  F(u, box(.10, .13, .30, .025), 0x23262f, [0, -.10, -.16], { r: [-.25, 0, 0] });
  if (drum) A(u, cyl(.20, .20, .20, 20), metal, [0, .30, -.16], { r: [0, 0, PI / 2] });
  else A(u, box(.13, .18, .42, .03), metal, [0, .30, -.22], { r: [.18, 0, 0] });
  if (scope) { F(u, cyl(.06, .06, .40, 14), 0x23262f, [0, .16, .34]); N(u, cyl(.045, .045, .02, 12), glow ?? 0x7fe6e2, [0, .37, .34], { e: 1 }); F(u, box(.06, .10, .10, .01), metal, [0, .14, .28]); }
  return u;
};

export const hammer = (k, w, id, { at = 1.2, s = 1, c = 0x8b929c, face = 0x59606c, trim = 0xc89a44, glow, emblem, in: inner = 0xe6e9ee } = {}) => {
  const q = k.grp(w, [0, at, 0], [0, 0, 0], s), { A, F, N } = k;
  A(q, box(.86, .46, .46, .06), c);
  for (const e of S2) { A(q, box(.18, .56, .56, .05), face, [e * .46, 0, 0]); F(q, box(.05, .60, .60, .02), trim, [e * .36, 0, 0]); if (glow !== undefined) N(q, box(.02, .40, .40, .02), glow, [e * .555, 0, 0], { e: 1 }); }
  F(q, cyl(.12, .15, .22, 14), trim, [0, -.32, 0]);
  F(q, cyl(.10, .06, .16, 14), trim, [0, .30, 0]);
  if (emblem) first(k, q, emblem, .46, inner, [0, 0, .25], .03);
  return q;
};
export const shaft = (k, w, y0, y1, c, ring, { r = .055, n = 4, end = 1 } = {}) => {
  k.F(w, cyl(r, r, y1 - y0, 14), c, [0, (y0 + y1) / 2, 0], { px: k.px });
  for (let i = 0; i < n; i++) k.F(w, cyl(r * 1.4, r * 1.4, .08, 14), ring, [0, mix(y0 + .12, y1 - .12, n > 1 ? i / (n - 1) : .5), 0]);
  if (end) k.A(w, C('shf', () => new T.LatheGeometry([[0, -.26], [.05, -.16], [.095, -.06], [.07, .03], [.055, .08]].map(p => new T.Vector2(...p)), 14)), ring, [0, y0, 0]);
};

export const tassel = (k, g, p, { s = 1, len = .5, c = 0x8e2420, c2 = 0x5e1518, r = [0, 0, 0] } = {}) => {
  const q = k.grp(g, p, r, s);
  rope(k, q, lin(0, 1, 9).map(t => V(.02 * Math.sin(t * 5), -t * len, 0)), .042, c, c2);
  k.F(q, ball(.085, 14), c, [0, -len, 0]);
  k.F(q, C('tsl', () => loft([[-.34, .13, .10], [-.30, .135, .105], [-.06, .07, .06], [0, .05, .045]].map(e => [...e, 0, 0, 2]), 18)), c, [0, -len - .02, 0]);
  for (let i = -2; i <= 2; i++) k.N(q, box(.010, .22, .02, .003), c2, [i * .045, -len - .22, .095 - .012 * i * i], { r: [-.1, 0, i * .1] });
  return q;
};
export const book = (k, g, id, p, { r = [0, 0, 0], s = 1, c = 0x6b1b1f, trim = 0xc89a44, emblem, page = 0xe3d7b4, open = 0 } = {}) => {
  const q = k.grp(g, p, r, s);
  if (open) {
    for (const e of S2) { const h = k.grp(q, [0, 0, 0], [0, e * .22, 0]); k.A(h, box(.44, .62, .05, .02), c, [e * .22, 0, -.05]); k.F(h, box(.40, .56, .09, .03), page, [e * .21, 0, 0], { px: k.fine * .7 }); for (let i = 0; i < 5; i++) k.N(h, box(.28, .018, .01, .002), 0x6a5236, [e * .21, .18 - i * .09, .05]); }
    return q;
  }
  k.A(q, box(.46, .58, .17, .03), c);
  k.F(q, box(.42, .52, .12, .01), page, [.05, 0, 0], { px: 0 });
  for (const e of S2) k.F(q, box(.10, .10, .20, .02), trim, [.17, e * .23, 0], { px: k.fine * .7 });
  k.F(q, box(.06, .60, .19, .01), trim, [-.20, 0, 0], { px: k.fine * .7 });
  if (emblem) first(k, q, emblem, .30, trim, [.02, 0, .095], .02);
  return q;
};
export const banner = (k, g, id, { w = 1.1, h = 1.6, c = 0x8e2420, trim = 0xc89a44, bar = trim, emblem, in: inner = 0xe6e9ee, tails = 2, s = .9 } = {}) => {
  k.A(g, cyl(.045, .045, w * 1.25, 12), bar, [0, 0, 0], { r: [0, 0, PI / 2] });
  for (const e of S2) k.F(g, ball(.075, 12), bar, [e * w * .64, 0, 0]);
  const S = o => (u, v) => { const x = u * 2 - 1, cut = tails ? .16 * h * Math.abs(Math.sin(x * PI * tails / 2)) ** .8 : 0; return V(x * w / 2, -.05 - v * (h - cut * v), o + .05 * Math.sin(x * 5 + v * 2) * v); };
  k.A(g, shell('bnn' + id, S(0), 40, 16, .03), c);
  for (const e of [.03, .97]) k.F(g, edging('bne' + id + e, S(.02), t => [e, mix(.02, .98, t)], .035, .04, 20, () => V(0, 0, -9)), trim, [0, 0, 0], { px: k.fine * .8 });
  k.F(g, edging('bnb' + id, S(.02), t => [mix(.03, .97, t), .96], .035, .04, 34, () => V(0, 0, -9)), trim, [0, 0, 0], { px: k.fine * .8 });
  if (emblem) first(k, g, emblem, w * s, inner, [0, -h * .45, .07], .03);
};

export const skull = (k, g, { c = 0xe4dcc4, shell: sh = 0x23262f, eye = 0xff4a20, jaw = 1 } = {}) => {
  const { A, F, N } = k;
  A(g, C('skb', () => loft([[-.20, .21, .22, -.06], [.0, .245, .27, -.05], [.18, .23, .26, -.05], [.30, .16, .20, -.06], [.37, .06, .08, -.07]].map(r => [...r, 0, 2.4]), 34)), sh);
  A(g, C('skf', () => loft([[-.16, .125, .12, .13], [-.08, .19, .14, .12], [.02, .215, .165, .10], [.12, .225, .19, .07], [.22, .19, .18, .05], [.30, .11, .12, .04], [.33, .04, .05, .03]].map(r => [...r, 0, 2.3]), 34)), c);
  for (const s of S2) {
    N(g, ext('sks' + s, flip(s, [[.025, -.02], [.05, .055], [.13, .075], [.155, .01], [.12, -.055], [.05, -.06]]), .07, .006), INK, [0, .02, .232], { r: [-.05, s * .16, 0] });
    N(g, ball(.030, 10), eye, [s * .088, .025, .258], { e: 1, s: [1.2, .8, .6] });
    F(g, ext('skc' + s, flip(s, [[.10, -.06], [.20, .0], [.215, -.06], [.13, -.14]]), .06, .015), c, [0, 0, .19], { r: [0, s * .35, 0], px: k.fine * .8 });
    F(g, box(.16, .035, .06, .015), c, [s * .085, .105, .245], { r: [-.1, s * .22, s * .20], px: k.fine * .7 });
    F(g, cyl(.07, .08, .07, 18), sh, [s * .245, .0, -.03], { r: [0, 0, PI / 2] });
  }
  N(g, ext('skn', [[0, .045], [.028, -.03], [0, -.018], [-.028, -.03]], .03, .003), INK, [0, -.07, .262]);
  for (let i = -3; i <= 3; i++) F(g, box(.032, .065, .035, .008), c, [i * .036, -.165, .245 - .006 * i * i], { px: k.fine * .5 });
  if (jaw) { A(g, C('skj', () => loft([[-.36, .10, .09, .13], [-.30, .15, .13, .11], [-.22, .165, .14, .10], [-.20, .15, .13, .10]].map(r => [...r, 0, 2.6]), 30)), c); for (let i = -2; i <= 2; i++) N(g, box(.012, .07, .02, .003), INK, [i * .045, -.25, .236 - .006 * i * i]); }
};

export const kneeRim = (k, b, i, id, c) => k.F(b.leg[i].shin.children[0], edging('knr' + id + i, b.leg[i].skin, t => [mix(.20, .80, t), .03], .045, .05, 30), c);
export const shinBand = (k, b, i, id, c, v = .55, half = .22) => k.F(b.leg[i].shin.children[0], edging('knb' + id + i, b.leg[i].skin, t => [mix(.5 - half, .5 + half, t), v], .06, .045, 24), c);
