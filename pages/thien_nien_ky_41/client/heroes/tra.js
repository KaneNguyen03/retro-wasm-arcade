import { T, C, box, cyl, ball, tor, ext, lathe, loft, ringSkin, INK } from '../kit4.js';
import { V, lin, mix } from '../marine.js';
import { hero } from '../body.js';
import { PI, S2, arm, bend, cut, edging, ribbon, skin } from '../suits.js';
import { PD, grip } from '../crew.js';
import { hair, mantle, mark, strips, wrap } from '../gear.js';

const NIGHT = { f: 0x566596, hi: 0xe9e4d4, gold: 0xf0d88a, white: 0xf3efe2, silver: 0xaab4c8, eye: 0xffe27a };
const DEEP = 0x333d66, IVORY = NIGHT.hi, PLUM = 0xc42f78, WINE = 0x7d1f4c, GLOW = 0xffe89a, CRATER = 0xcfc6ae;

const lune = (r, t, n = 18) => [...lin(-PI / 2, PI / 2, n).map(a => [Math.cos(a) * r, Math.sin(a) * r]), ...lin(PI / 2, -PI / 2, n).slice(1, -1).map(a => [Math.cos(a) * r * t, Math.sin(a) * r])];
const phase = (k, g, p, r, t, { turn = 0, ry = 0, c = IVORY, on = DEEP, e = 0 } = {}) => {
  const q = k.grp(g, p, [0, ry, 0], r);
  k.F(q, cyl(1.18, 1.18, .30, 28), on, [0, 0, 0], { r: [PI / 2, 0, 0], px: k.fine * .8 });
  k.N(q, ext('traLune' + t, t <= -1 ? lin(0, 2 * PI, 30).slice(0, -1).map(a => [Math.cos(a), Math.sin(a)]) : lune(1, t), .40, .02), c, [0, 0, 0], { r: [0, 0, turn], e });
  return q;
};
const moonBelt = (k, g, y = 2.01, rx = .485, rz = .40) => [[.55, 0], [0, 0], [-.55, 0], [-1, 0], [-.55, PI], [0, PI], [.55, PI]].forEach(([t, turn], i) => {
  const a = (i - 3) * .36;
  phase(k, g, [Math.sin(a) * rx, y, Math.cos(a) * rz], i == 3 ? .105 : .072, t, { turn, ry: a });
});
const sweep = (id, pts, r, n = 32, m = 12) => C('traSweep' + id, () => {
  const c = new T.CatmullRomCurve3(pts), f = c.computeFrenetFrames(n);
  return ringSkin(lin(0, 1, n).map((t, i) => lin(0, 2 * PI, m).slice(0, -1).map(a => c.getPointAt(t).addScaledVector(f.normals[i], Math.cos(a) * r(t)).addScaledVector(f.binormals[i], Math.sin(a) * r(t)).toArray())));
});
const lames = (k, g, id, s, { n = 3, R = .43, D = .46, c = NIGHT.f, rim = IVORY } = {}) => {
  const q = k.grp(g, [s * .80, 2.90, -.02], [0, 0, -s * .06]), mid = () => V(0, -.2, 0);
  k.A(q, ball(R * .80, 24), DEEP, [0, -.02, 0]);
  for (let i = n - 1; i >= 0; i--) {
    const S = (u, v) => { const t = u * 2 - 1, w = Math.sqrt(1 - (.80 * t) ** 2), p = mix(-1.15 + i * .95, .62 + i * .46 + .22 * (1 - t * t), v), r = R + .035 * (n - 1 - i); return V(s * Math.sin(p) * r * w, Math.cos(p) * r * w, t * D * (1 - .05 * i)); };
    k.A(q, skin(`traLame${id}${s}${i}`, S, 26, 12, .04, mid), i & 1 ? DEEP : c);
    k.F(q, edging(`traRim${id}${s}${i}`, S, t => [mix(.03, .97, t), .95], .035, .06, 26, mid), rim);
  }
  return q;
};
const bib = (k, b, id, y, dip, c, w = .05) => k.F(b.torso, edging('traBib' + id, (t, v) => b.B(mix(-1.25, 1.25, t), y - dip * Math.cos(mix(-1.25, 1.25, t) * 1.25) + v), t => [t, 0], w, .055, 40), c);
const backMoon = (k, b, r = .34) => {
  const q = k.grp(b.torso, [0, 2.80, -.50], [0, PI, 0]);
  k.A(q, cyl(r, r, .12, 34), DEEP, [0, 0, 0], { r: [PI / 2, 0, 0] });
  k.F(q, tor(r, .035), IVORY, [0, 0, .05]);
  mark(k, q, 'tra', r * 1.45, IVORY, [0, 0, .07]);
};
const knees = (k, b, t) => S2.forEach((s, i) => phase(k, b.knee[i], [0, .02, .20], .115, t, { turn: s < 0 ? PI : 0 }));

const claws = px => {
  const b = hero(NIGHT, { px, belt: PLUM, collar: 0, backpack: 0, padR: 0, padL: 0, swing: [.06, .34], wide: .95 }), { k, torso, cape, head, A, F, N, grp } = b;
  S2.forEach(s => lames(k, torso, 'Claws', s, { n: 2, R: .40, D: .42 }));
  moonBelt(k, torso);
  bib(k, b, 'Claws', 2.72, .14, IVORY);
  backMoon(k, b);
  A(torso, tor(.34, .085), PLUM, [0, 3.20, .02], { r: [PI / 2 + .16, 0, 0] });
  phase(k, torso, [0, 2.98, .56], .16, .45, { c: GLOW, e: 1 });
  {
    head.position.y += .06;
    head.scale.setScalar(1.22);
    const R = [.345, .325, .325], S = (a, p) => V(Math.sin(a) * Math.sin(p) * R[0], Math.cos(p) * R[1], Math.cos(a) * Math.sin(p) * R[2]), O = () => V(0, 0, 0);
    A(head, ball(1, 36), NIGHT.f, [0, 0, 0], { s: R });
    for (const i of [-1, 0, 1]) F(head, edging('traClawsStripe' + i, (u, v) => S(i * .62 + v / Math.sin(mix(.42, i ? .80 : .98, u)), mix(.42, i ? .80 : .98, u)), t => [t, 0], .028, .022, 14, O), IVORY, [0, 0, 0], { px: k.fine * .6 });
    for (const s of S2) {
      const ear = grp(head, [s * .205, .215, -.02], [-.08, s * .22, -s * .30]);
      A(ear, ext('traClawsEar' + s, [[-.15, -.02], [.15, -.02], [.09, .20], [s * .03, .36], [-.09, .20]], .07, .02), NIGHT.f);
      N(ear, ext('traClawsEarIn' + s, [[-.09, .02], [.09, .02], [.05, .17], [s * .02, .27], [-.05, .17]], .10, .006), PLUM, [0, 0, .015]);
      const eye = grp(head, [s * .150, .035, .280], [-.04, s * .46, s * .24]);
      const almond = (r, h) => [...lin(0, PI, 12).map(a => [Math.cos(a) * r, Math.sin(a) * h]), ...lin(PI, 2 * PI, 12).slice(1, -1).map(a => [Math.cos(a) * r, Math.sin(a) * h * .75])];
      F(eye, ext('traClawsSocket', almond(.125, .095), .05, .006), INK, [0, 0, 0], { px: 0 });
      N(eye, ext('traClawsEye', almond(.100, .074), .06, .004), GLOW, [0, 0, .006], { e: 1 });
      N(eye, ext('traClawsPupil', almond(.020, .066), .07, .003), INK, [-s * .012, 0, .010], { e: 1 });
      F(head, ball(.085, 18), IVORY, [s * .062, -.125, .300], { s: [1, .82, .75] });
      F(head, ext('traClawsTuft' + s, (s < 0 ? q => q.map(([x, y]) => [-x, y]).reverse() : q => q)([[-.05, .07], [.05, .10], [.16, .02], [.08, .0], [.13, -.09], [.02, -.06], [-.03, -.12]]), .05, .012), IVORY, [s * .285, -.115, .13], { r: [0, s * .85, 0], px: k.fine * .8 });
      for (const i of [-1, 0, 1]) N(head, box(.26, .014, .014, .004), IVORY, [s * .27, -.115 + i * .038, .315], { r: [0, s * .50, s * (.05 + i * .16)] });
    }
    F(head, ext('traClawsNose', [[-.040, .024], [.040, .024], [0, -.032]], .05, .010), PLUM, [0, -.070, .352], { px: k.fine * .7 });
  }
  {
    const P = [V(0, 1.98, -.34), V(.10, 1.70, -.74), V(.56, 1.72, -1.10), V(1.02, 2.20, -1.16), V(1.06, 2.80, -1.06), V(.78, 3.22, -1.02), V(.98, 3.66, -.98)], c = new T.CatmullRomCurve3(P), part = (a, z) => lin(a, z, 9).map(t => c.getPointAt(t));
    A(cape, sweep('ClawsTail', part(0, .80), t => mix(.120, .098, t)), NIGHT.f);
    A(cape, sweep('ClawsTip', part(.80, 1), t => .102 * Math.sqrt(Math.max(.02, 1 - t ** 3)), 16), IVORY);
    for (const t of [.44, .56, .68]) F(cape, tor(.105, .032), IVORY, c.getPointAt(t).toArray(), {}).quaternion.setFromUnitVectors(V(0, 0, 1), c.getTangentAt(t));
  }
  const paw = (i, el, wr, back) => {
    const s = S2[i], h = arm(k, b.arm[i], 'traClaws' + i, s, V(s * .78, 2.96, 0), el, wr, back, { ...PD, f: NIGHT.f, hi: IVORY, cuff: IVORY });
    h.clear();
    A(h, ball(.165, 26), NIGHT.f, [0, -.04, 0], { s: [.86, .95, 1.12] });
    N(h, ball(.09, 16), PLUM, [-s * .085, -.05, 0], { s: [.75, .85, 1.05] });
    for (const z of [-.125, -.042, .042, .125]) {
      const y = -.150 + 1.6 * z * z;
      F(h, ball(.058, 16), NIGHT.f, [s * .015, y, z], { px });
      F(h, ext('traClawsNail' + s, lin(0, 1, 9).map(t => [s * (.052 - .10 * t * t + .034 * (1 - t)), -.27 * t]).concat(lin(1, 0, 9).slice(1).map(t => [s * (.052 - .10 * t * t - .034 * (1 - t)), -.27 * t])), .022, .008), IVORY, [0, y - .025, z], { px: k.fine * .9 });
    }
  };
  paw(0, V(-1.28, 2.72, .20), V(-1.30, 3.22, .44), V(-.15, .1, -1));
  paw(1, V(1.18, 2.46, .10), V(1.36, 2.14, .52), V(.55, .75, .1));
  knees(k, b, .35);
  return b.root;
};

const shade = px => {
  const b = hero(NIGHT, { px, belt: PLUM, collar: 0, backpack: 0, padR: 0, padL: 0, swing: [.10, .03], reach: .52, wide: .55 }), { k, torso, cape, A, F, N, grp } = b;
  const hc = [0, 3.52, -.04], hr = [.49, .56, .50], op = [.325, 3.55, .37];
  moonBelt(k, torso);
  A(torso, cut('traShade', hc, hr, op), DEEP);
  {
    const ts = lin(-PI / 2, 1.5 * PI, 20), at = (a, o = 0) => { const x = op[0] * Math.cos(a), y = op[1] + op[2] * Math.sin(a); return V(x, y, hc[2] + (hr[2] + o) * Math.sqrt(Math.max(.02, 1 - (x / hr[0]) ** 2 - ((y - hc[1]) / hr[1]) ** 2))); };
    F(torso, sweep('ShadeRim', ts.map(a => at(a, .015)), () => .040, 64, 10), IVORY);
  }
  A(torso, sweep('ShadeTip', [V(0, 3.86, -.10), V(.02, 4.14, -.34), V(.10, 4.20, -.70), V(.18, 3.92, -.96), V(.20, 3.66, -1.00)], t => mix(.32, .05, t ** .7), 26, 16), DEEP);
  { const q = grp(torso, [.20, 3.46, -1.00], [0, .5, 0]); F(q, ext('traShadeCharm', lune(.17, .35), .06, .015), NIGHT.gold, [-.06, 0, 0]); }
  N(torso, ball(1, 30), 0x12152a, [0, 3.52, -.04], { s: [.43, .49, .38] });
  for (const s of S2) {
    const e = grp(torso, [s * .150, 3.60, .315], [-.06, s * .22, 0]);
    N(e, ball(.118, 22), GLOW, [0, 0, 0], { s: [1, 1.15, .5], e: 1 });
    N(e, ball(.060, 16), INK, [.036, -.022, .040], { s: [1, 1.15, .5], e: 1 });
    N(e, ball(.020, 10), 0xffffff, [.016, .020, .066], { e: 1 });
    N(e, ball(.055, 14), 0xf0609c, [s * .020, -.170, .010], { s: [1.2, .55, .5], e: 1 });
  }
  {
    const S = o => (u, v) => { const a = mix(.52, 2 * PI - .52, u), q = v * PI / 2, s = Math.sin(q), f = 1 + .035 * v * Math.sin(a * 9); return V(Math.sin(a) * (mix(.34, 1.16, s) * f + o), 3.30 - .78 * (1 - Math.cos(q)) - .10 * v * Math.max(0, Math.cos(a)), -.04 + Math.cos(a) * (mix(.34, .74, s) * f + o)); };
    A(torso, skin('traShadeCapeIn', S(0), 60, 14, .03), PLUM);
    A(torso, skin('traShadeCape', S(.045), 60, 14, .03), NIGHT.f);
    F(torso, edging('traShadeHem', S(.05), t => [mix(.01, .99, t), .95], .040, .045, 70), IVORY);
  }
  {
    const S = wrap(k, cape, 'traShade', { a0: .95, a1: 2 * PI - .95, y0: 2.95, y1: .34, r0: [.92, .56], r1: [1.24, .92], z0: -.10, dz: -.10, folds: 8, amp: .07 }, DEEP, PLUM, IVORY)(.085), star = lin(0, 2 * PI, 8).slice(0, -1).map((a, i) => [Math.sin(a) * (i & 1 ? .34 : 1), Math.cos(a) * (i & 1 ? .34 : 1)]);
    for (const [u, v, r] of [[.50, .42, .12], [.36, .55, .07], [.63, .60, .08], [.44, .72, .06], [.57, .80, .07], [.28, .74, .08], [.72, .42, .06], [.74, .76, .07], [.20, .52, .06], [.82, .58, .06]]) {
      const p = S(u, v), q = grp(cape, p.toArray(), [0, 0, 0], r);
      q.quaternion.setFromUnitVectors(V(0, 0, 1), V(p.x * .7, 0, p.z + .1).normalize());
      N(q, ext('traShadeStar', star, .22, .02), u == .5 ? NIGHT.gold : IVORY);
    }
  }
  {
    const el = V(1.02, 2.66, .46), wr = V(.66, 3.02, .80);
    arm(k, b.arm[1], 'traShade1', 1, V(.78, 2.96, 0), el, wr, V(.5, .4, .8), { ...PD, f: NIGHT.f, hi: IVORY, cuff: IVORY });
    const top = new T.CatmullRomCurve3([V(-.66, 3.10, .52), V(-.30, 3.22, .72), V(.10, 3.30, .84), V(.46, 3.24, .92), V(.80, 3.02, .78), V(1.06, 2.78, .50)]);
    const S = o => (u, v) => { const p = top.getPoint(u), q = u * 2 - 1; return V(p.x * (1 + .10 * v) + .04 * v, p.y - v * (1.72 - .42 * q * q) - .05 * Math.sin(u * PI * 5) * v, p.z - .10 * v + .065 * Math.sin(u * 19) * (.15 + v) + o); }, c = () => V(0, 2.4, -3);
    A(b.arm[1], skin('traShadeVeilIn', S(-.04), 50, 18, .03, c), PLUM);
    A(b.arm[1], skin('traShadeVeil', S(0), 50, 18, .03, c), NIGHT.f);
    F(b.arm[1], edging('traShadeVeilTop', S(.01), t => [mix(.01, .99, t), .02], .045, .05, 44, c), IVORY);
    F(b.arm[1], edging('traShadeVeilLow', S(.01), t => [mix(.01, .99, t), .95], .035, .045, 50, c), IVORY);
    const p = S(.05)(.44, .52);
    mark(k, b.arm[1], 'tra', .52, IVORY, p.toArray());
  }
  {
    const wr = V(-1.26, 2.20, .58), lamp = grp(b.arm[0], [-1.34, 1.42, .74]);
    arm(k, b.arm[0], 'traShade0', -1, V(-.78, 2.96, 0), V(-1.16, 2.46, .14), wr, V(-1, .2, 0), { ...PD, f: NIGHT.f, hi: IVORY, cuff: IVORY });
    F(lamp, cyl(.018, .018, .40, 8), IVORY, [0, .50, 0]);
    A(lamp, lathe('traShadeCap', [[0, .36], [.05, .35], [.09, .28], [.24, .20], [.25, .15], [0, .15]], 28), DEEP);
    F(lamp, tor(.30, .030), IVORY, [0, 0, 0], { px });
    N(lamp, ball(.255, 28), GLOW, [0, 0, 0], { e: 1 });
    for (const z of S2) N(lamp, ball(.200, 28), DEEP, [.080, -.01, z * .085]);
    A(lamp, lathe('traShadeFoot', [[0, -.30], [.07, -.30], [.17, -.23], [.17, -.19], [0, -.19]], 24), DEEP);
    F(lamp, ball(.045, 12), IVORY, [0, -.34, 0]);
  }
  strips(k, b.apron, 'traShade', { n: 5, half: .70, y: 1.86, len: .84, w: .20, tip: IVORY }, NIGHT.f, DEEP);
  knees(k, b, .5);
  return b.root;
};

const FORE = [[.34, -.14], [1.02, -.12], [1.66, .20], [2.06, .74], [2.26, 1.36], [1.72, 1.36], [1.06, 1.08], [.42, .58]];
const HIND = [[.36, .10], [1.02, .02], [1.36, -.36], [1.16, -.80], [1.10, -1.24], [1.30, -1.82], [1.08, -1.90], [.74, -1.38], [.50, -.95], [.22, -.60]];
const mothWing = (k, g, id, s, L, { z = 0, c, band, spot, bow = .22, ribs }) => {
  const o = new T.CatmullRomCurve3(L.map(([x, y]) => V(s * x, y, 0)), false, 'catmullrom', .5), q = k.grp(g, [s * .20, 3.02, z], [0, s * .26, 0]);
  const S = (u, v) => { const p = o.getPoint(u), t = mix(.07, 1, v); return V(p.x * t, p.y * t, bow * Math.sin(t * PI) - .10 * t); };
  k.A(q, skin(`traWing${id}${s}`, S, 54, 14, .045, () => V(0, 0, -9)), c);
  for (const [n, e, th] of [['f', V(0, 0, -9), .062], ['b', V(0, 0, 9), .040]]) {
    const E = (m, path, w, col, seg = 50, px = k.fine * .7) => k.F(q, edging(`traWing${id}${s}${n}${m}`, S, path, w, th, seg, () => e), col, [0, 0, 0], { px });
    E('band', t => [mix(.02, .98, t), .84], .075, band, 60, 0);
    E('rim', t => [mix(.005, .995, t), .97], .038, IVORY, 64);
    ribs.forEach((u, i) => E('rib' + i, t => [u, mix(.04, .74, t)], .016, IVORY, 12, 0));
    const p = S(...spot.at), m = k.grp(q, [p.x, p.y, p.z + (n == 'f' ? .055 : -.03)], [0, n == 'f' ? 0 : PI, 0], spot.r);
    k.F(m, cyl(1.25, 1.25, .16, 30), IVORY, [0, 0, 0], { r: [PI / 2, 0, 0], px: k.fine * .8 });
    k.N(m, cyl(1.05, 1.05, .22, 30), WINE, [0, 0, 0], { r: [PI / 2, 0, 0] });
    k.N(m, ext('traLune-0.2', lune(1, -.2), .30, .02), GLOW, [0, 0, 0], { r: [0, 0, n == 'f' == s > 0 ? .5 : PI - .5], e: 1, s: .86 });
  }
};
const wings = px => {
  const b = hero(NIGHT, { px, belt: PLUM, collar: 0, backpack: 0, padR: 0, padL: 0, size: 1.22, look: 3.80, reach: .66, wide: .8, tall: 5.3, top: 5.3 }), { k, torso, cape, apron, head, A, F, N, grp } = b;
  for (const s of S2) {
    mothWing(k, cape, 'Hind', s, HIND, { z: -.74, c: 0x55629a, band: PLUM, spot: { at: [.30, .55], r: .17 }, ribs: [.14, .42, .62] });
    mothWing(k, cape, 'Fore', s, FORE, { z: -.60, c: 0x6a78b4, band: PLUM, spot: { at: [.52, .58], r: .20 }, ribs: [.22, .38, .70, .84] });
    lames(k, torso, 'Wings', s, { n: 3, R: .42, D: .46 });
  }
  moonBelt(k, torso);
  mantle(k, torso, 'traWings', { cols: [0xb9b1a0, 0xcfc7b4, 0xe6dfcd, 0xf6f1e4], a0: .12, y: 3.30, rx: [.38, .98], rz: [.32, .66], drop: .42, dip: .12, len: .26, w: .060, n: 40, m: 7, lift: .42 });
  {
    head.position.set(0, 3.86, .18);
    head.scale.setScalar(1.24);
    A(head, ball(.37, 34), NIGHT.f, [0, .02, -.06], { s: [1, 1, .84] });
    A(head, ball(.345, 36), IVORY, [0, .02, .06], { s: [1, 1, .66] });
    const at = (x, y, o = 0) => V(x, y + .02, .06 + .345 * .66 * Math.sqrt(Math.max(.02, 1 - (x * x + y * y) / .345 ** 2)) + o), put = (g, p) => { g.position.copy(p); g.lookAt(g.parent.localToWorld(V(p.x * 2.1, (p.y - .02) * 2.1 + .02, .06 + (p.z - .06) * 4.8))); return g; };
    for (const [x, y, r] of [[.19, .20, .050], [-.05, .27, .030], [-.24, .13, .034], [.25, -.06, .028], [-.19, -.20, .036]]) N(put(grp(head), at(x, y)), cyl(r, r, .012, 18), CRATER, [0, 0, 0], { r: [PI / 2, 0, 0] });
    for (const s of S2) {
      const e = put(grp(head), at(s * .125, .045));
      F(e, cyl(.080, .080, .02, 24), INK, [0, 0, 0], { r: [PI / 2, 0, 0], px: 0 });
      N(e, cyl(.058, .058, .03, 22), PLUM, [-s * .006, -.010, 0], { r: [PI / 2, 0, 0], e: 1 });
      N(e, cyl(.026, .026, .04, 16), INK, [-s * .006, -.020, 0], { r: [PI / 2, 0, 0], e: 1 });
      F(e, ext('traWingsLid', lin(0, PI, 14).map(a => [Math.cos(a) * .092, Math.sin(a) * .092]), .05, .006), CRATER, [0, .006, .006], { r: [0, 0, s * .26], px: k.fine * .8 });
      N(e, box(.19, .036, .05, .012), WINE, [s * .004, .105, .02], { r: [0, 0, s * .36] });
      F(put(grp(head), at(s * .195, -.125)), ball(.070, 18), 0xe59ab8, [0, 0, -.018], { s: [1, .86, .55], px: k.fine * .6 });
    }
    F(put(grp(head), at(0, -.215, .012)), tor(.075, .020, PI), WINE, [0, -.03, 0], { px: 0 });
    N(head, ball(.036, 12), CRATER, at(0, -.03, 0).toArray(), { s: [.8, 1.1, .6] });
    for (const s of S2) {
      const c = new T.CatmullRomCurve3([V(s * .10, .30, .10), V(s * .20, .50, .16), V(s * .42, .68, .10), V(s * .70, .70, 0), V(s * .92, .54, -.06)]);
      F(head, sweep('WingsHorn' + s, lin(0, 1, 8).map(t => c.getPointAt(t)), t => mix(.034, .014, t), 26, 8), IVORY, [0, 0, 0], { px });
      for (let i = 0; i < 13; i++) {
        const t = mix(.20, .97, i / 12), p = c.getPointAt(t), d = c.getTangentAt(t), l = .24 * Math.sin(mix(.35, 2.7, i / 12)), a = Math.atan2(d.y, d.x);
        for (const e of S2) F(head, ext('traWingsBarb', [[-.016, 0], [.016, 0], [.022, .6], [0, 1], [-.022, .6]], .02, .004), IVORY, p.toArray(), { r: [0, 0, a - PI / 2 + e * .95], s: [1, l, 1], px: k.fine * .6 });
      }
    }
  }
  {
    const o = { ...PD, f: NIGHT.f, hi: IVORY, cuff: IVORY };
    arm(k, b.arm[0], 'traWings0', -1, V(-.78, 2.96, 0), V(-.98, 2.46, .44), V(-.22, 2.66, .80), V(0, .4, 1), o);
    arm(k, b.arm[1], 'traWings1', 1, V(.78, 2.96, 0), V(.98, 2.40, .46), V(.24, 2.42, .92), V(0, .3, 1), o);
    b.both();
  }
  strips(k, apron, 'traWings', { n: 7, half: 1.05, y: 1.84, rx: .50, rz: .42, len: 1.12, w: .23, tip: IVORY }, WINE, PLUM);
  knees(k, b, -.3);
  return b.root;
};

const champion = px => {
  const b = hero(NIGHT, { px, belt: PLUM, collar: 0, backpack: 0, padR: 0, padL: 0, swing: [.05, .03], wide: .85, face: 1.24, tall: 5.9, top: 4.6 }), { k, torso, cape, apron, head, A, F, N, grp } = b;
  lames(k, torso, 'Champion', -1, { n: 3 });
  lames(k, torso, 'Champion', 1, { n: 3, c: IVORY, rim: PLUM });
  moonBelt(k, torso);
  bib(k, b, 'ChampionA', 2.80, .16, IVORY);
  bib(k, b, 'ChampionB', 2.62, .16, PLUM, .03);
  b.face({ skin: 0x9a6242, shade: 0x542c1c, brow: 0xe8e2d2, lean: 1, iris: 0xe0b83a });
  hair(k, head, 'traChampion', [0xcfc7b4, 0xe2dac8, 0xf1ebdc, 0xfffaf0], { style: 'back', len: .15, puff: .012, line: .185, n: 26, m: 8, w: .026, lift: .45 });
  A(head, C('traChampionMask', () => loft([[-.42, .19, .20, .02], [-.33, .225, .250, .02], [-.20, .222, .262, .02], [-.085, .200, .250, .01], [-.075, .18, .22, .01]].map(r => [...r, 0, 2.2]), 34)), PLUM, [0, 0, 0], { px: k.fine * 1.2 });
  for (const [y, z] of [[-.17, .281], [-.27, .275]]) N(head, box(.20, .016, .02, .005), WINE, [.01, y, z], { r: [0, 0, y < -.2 ? -.10 : .08] });
  A(torso, tor(.30, .105), PLUM, [0, 3.20, .02], { r: [PI / 2 + .18, 0, 0] });
  F(torso, tor(.36, .085), WINE, [0, 3.10, .04], { r: [PI / 2 + .24, .10, 0], px });
  {
    const h = grp(torso, [0, 3.86, -.24], [-1.18, 0, 0]);
    A(h, lathe('traChampionHat', [[0, .34], [.10, .31], [.26, .16], [.40, .07], [.90, -.02], [.92, -.06], [.88, -.09], [0, -.09]], 48), DEEP);
    F(h, tor(.90, .035), IVORY, [0, -.055, 0], { r: [PI / 2, 0, 0], px });
    F(h, cyl(.80, .80, .03, 48), 0xfff3cf, [0, -.095, 0], { px: k.fine * .8 });
    for (const [x, z, r] of [[.52, -.38, .13], [-.58, -.20, .10], [-.36, -.56, .08], [.62, .08, .07], [-.60, .22, .06]]) N(h, cyl(r, r, .03, 22), 0xe6d49c, [x, -.102, z]);
    for (const a of [.6, 1.5, 2.4]) { const q = grp(h, [Math.cos(a) * -.62, .055, Math.sin(a) * -.62 * -1], [-PI / 2, 0, a * 2], .13); N(q, ext('traLune0.35', lune(1, .35), .40, .02), IVORY); }
  }
  {
    const D = V(-.14, .98, .06).normalize(), w = grip(k, b.arm[0], 'traChampion0', -1, V(-.78, 2.96, 0), V(-1.24, 2.60, .16), V(-1.42, 2.92, .54), D, { f: NIGHT.f, hi: IVORY, cuff: PLUM });
    const L = 2.30, y0 = .30, X = t => -.34 * t * t, W = t => .125 * (1 - t ** 5) + .012, edge = (a, z, m) => [...lin(a, z, 16).map(t => [X(t) + W(t) * m, mix(y0, L, t)]), ...lin(z, a, 16).map(t => [X(t) - W(t) * m, mix(y0, L, t)])];
    A(w, ext('traChampionEdge', edge(0, 1, 1), .045, .025), IVORY);
    F(w, ext('traChampionFace', edge(.02, .93, .62), .100, .004), 0x55629a, [0, 0, 0], { px: 0 });
    [.75, .35, -.1, -.6, -1].forEach((t, i) => { const u = .14 + i * .165; N(w, ext('traLune' + t, t <= -1 ? lin(0, 2 * PI, 30).slice(0, -1).map(a => [Math.cos(a), Math.sin(a)]) : lune(1, t), .40, .02), GLOW, [X(u), mix(y0, L, u), 0], { s: [.062, .062, .36], e: 1 }); });
    A(w, ext('traChampionGuard', lune(.30, .30), .13, .02), NIGHT.gold, [0, .42, 0], { r: [0, 0, -PI / 2] });
    F(w, cyl(.055, .055, .66, 14), WINE, [0, -.12, 0], { px });
    for (let i = 0; i < 5; i++) F(w, cyl(.066, .066, .035, 14), PLUM, [0, -.34 + i * .10, 0], { px: 0 });
    A(w, ball(.095, 18), NIGHT.gold, [0, -.48, 0]);
  }
  {
    const wr = V(.36, 2.88, .80);
    arm(k, b.arm[1], 'traChampion1', 1, V(.78, 2.96, 0), V(1.04, 2.50, .44), wr, V(.5, .3, .8), { ...PD, f: NIGHT.f, hi: IVORY, cuff: PLUM });
    k.limb(b.arm[1], 'traChampionHush', V(.12, 3.04, .86), V(-.02, 3.44, .64), [[0, .052, .052], [.5, .050, .050], [.92, .046, .046], [1, .028, .028]].map(r => [...r, 0, 0, 2.2]), NIGHT.f, { px: k.fine * 1.2 });
  }
  {
    const S = wrap(k, cape, 'traChampion', { a0: 1.25, a1: 4.40, y0: 3.10, y1: .62, r0: [.66, .50], r1: [1.38, 1.0], z0: -.08, dx: .10, folds: 7, amp: .08, bow: .8 }, DEEP, PLUM, IVORY), p = S(.12)(.60, .46);
    mark(k, grp(cape, p.toArray(), [-.10, PI, 0]), 'tra', .80, IVORY);
  }
  for (const [i, e] of [[V(-.10, 3.14, -.34), V(-.70, 3.02, -.95), V(-1.02, 2.30, -1.10)], [V(-.04, 3.08, -.34), V(-.46, 2.70, -.95), V(-.62, 1.86, -1.16)]].entries()) ribbon(k, cape, 'traChampion' + i, bend(...e, 16).map((p, j) => p.add(V(0, .04 * Math.sin(j * .9), 0))), .115, i ? WINE : PLUM);
  strips(k, apron, 'traChampion', { n: 5, half: .80, y: 1.84, len: .92, w: .24, tip: IVORY }, NIGHT.f, DEEP);
  knees(k, b, .2);
  return b.root;
};

export const HEROES = { claws, shade, wings, champion };
