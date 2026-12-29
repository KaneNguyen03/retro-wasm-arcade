import { T, C, INK, box, cyl, ball, tor, ext, loft } from '../kit4.js';
import { V, lin, mix, padAt, shell } from '../marine.js';
import { lamp } from '../classes.js';
import { heavy, hero } from '../body.js';
import { PI, S2, arm, basis, bend, edging, frame, halo, hose, out, ribbon, skin, sword, tabard } from '../suits.js';
import { chain, grip } from '../crew.js';
import { badge, beard, book, gorget, hair, mark, wrap, cut } from '../gear.js';

const SILVER = { f: 0x96a4b4, hi: 0xd3dde8, gold: 0xcba24c, white: 0xe4edf7, silver: 0xbfc9d3, eye: 0x35b4ea }, GLOW = 0xffe3a0;
const STEEL = 0x4c535f, IRON = 0x2b2f38, RED = 0xa3242a, WAX = 0x9c2430, PAPER = 0xe0d3ae, SCRIPT = 0x6a5236;

const STROKES = [
  [[-.022, -.04], [-.006, -.04], [-.006, .0], [.022, .024], [.022, .042], [-.006, .02], [-.006, .04], [-.022, .04]],
  [[-.008, -.04], [.008, -.04], [.008, .012], [.024, .012], [0, .042], [-.024, .012], [-.008, .012]],
  [[-.024, -.04], [-.008, -.04], [.008, .01], [.008, -.04], [.024, -.04], [.024, .04], [.008, .04], [-.008, -.01], [-.008, .04], [-.024, .04]],
  [[-.022, .04], [-.006, .04], [-.006, .008], [.022, .008], [.022, -.008], [-.006, -.008], [-.006, -.04], [-.022, -.04]],
];
const strokes = (k, g, S, path, n, { c = SILVER.gold, s = 1, lift = .075, from = .05, to = .95, centre } = {}) => {
  for (let i = 0; i < n; i++) {
    const h = (i * 3 + (i >> 2)) % 4, t = mix(from, to, (i + .5) / n), z = out(S, ...path(t), centre ?? (p => V(0, p.y, 0)));
    const x = S(...path(t + .02)).sub(S(...path(t - .02))).normalize(), q = basis(g, S(...path(t)).addScaledVector(z, lift), x, z.clone().cross(x), z);
    q.scale.setScalar(s);
    k.N(q, ext('greStroke' + h, STROKES[h], .022, .004), c);
  }
};
const band = (k, g, id, S, path, n, { w = .062, on = IRON, ...o } = {}) => {
  k.F(g, edging('gre' + id, S, path, w, .065, 30, o.centre), on, [0, 0, 0], { px: k.fine * .8 });
  strokes(k, g, S, path, n, o);
};
const seal = (k, g, p, { s = 1, r = [0, 0, 0], slips = [[.55, .08]], c = WAX, w = .075 } = {}) => {
  const q = k.grp(g, p, r, s);
  slips.forEach(([len, lean], i) => {
    const P = bend(V(0, 0, -.01 * i), V(lean * .1, -len * .5, .05), V(lean, -len, .0), 8);
    ribbon(k, q, 'greSlip' + [len, lean, i, w], P, w, PAPER);
    for (let j = 2; j < 8; j++) k.N(q, box(w * (j & 1 ? 1.3 : 1.0), .014, .008, .003), SCRIPT, P[j].clone().add(V(0, 0, .024)).toArray(), { r: [0, 0, lean * .8] });
  });
  k.F(q, cyl(.105, .115, .05, 14), c, [0, 0, .04], { r: [PI / 2, 0, 0] });
  k.N(q, tor(.062, .014), 0xc94a52, [0, 0, .068]);
  return q;
};
const tome = (k, g, p, s, { r = [0, 0, 0], spoon = SILVER.gold, cover = RED, page = 0xe9e2c8, stud = SILVER.gold } = {}) => {
  const q = k.grp(g, p, r, s);
  mark(k, q, 'gre', 1.28, spoon, [0, .04, -.06], .05);
  book(k, q, 0, [0, 0, 0], { open: 1, c: cover, page });
  if (stud) { const l = lamp(k, q, .10, stud, GLOW); l.position.set(0, .0, .06); }
  return q;
};
const spotAt = (a, y, o) => padAt(a, y, o).toArray();
const spot = (k, pad, a, y, o = .05) => {
  const q = k.grp(pad, padAt(a, y, o).toArray());
  q.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2 - a);
  return q;
};
const vents = (k, g, d = .21, w = .44, y = -.02) => {
  k.F(g, box(w + .10, .46, .05, .02), SILVER.silver, [0, y, -d]);
  for (let i = 0; i < 4; i++) k.N(g, box(w, .055, .03, .01), IRON, [0, y - .15 + i * .10, -d - .025]);
};
const soft = (p, n = 4) => new T.CatmullRomCurve3(p.map(q => V(...q, 0)), true, 'catmullrom', .4).getPoints(p.length * n).slice(0, -1).map(q => [q.x, q.y]);
const flag = (k, g, id, { w, h, c = RED, rim = SILVER.gold, bar = STEEL, end = SILVER.silver, fold = .032, sway = .06 }) => {
  const at = (u, v, o = 0) => V((u * 2 - 1) * w / 2 * (1 + .05 * v) + sway * Math.sin(v * 5.2), -.04 - v * h - .03 * Math.cos((u * 2 - 1) * 5), o + fold * Math.sin((u * 2 - 1) * 3.4 + v * 2.6) * (.35 + v)), back = () => V(0, 0, -9);
  k.A(g, shell('gre' + id, at, 44, 18, .035), c);
  for (const [i, [a, b]] of [[[.09, .07], [.91, .07]], [[.09, .93], [.91, .93]], [[.09, .055], [.09, .945]], [[.91, .055], [.91, .945]]].entries())
    k.F(g, edging('gre' + id + i, at, t => [mix(a[0], b[0], t), mix(a[1], b[1], t)], .030, .045, 24, back), rim, [0, 0, 0], { px: k.fine * .7 });
  k.A(g, cyl(.055, .055, w * 1.14, 14), bar, [0, 0, 0], { r: [0, 0, PI / 2] });
  for (const e of S2) k.A(g, cyl(.095, .095, .12, 14), end, [e * w * .60, 0, 0], { r: [0, 0, PI / 2], px: k.px * .8 });
  return at;
};
const scroll = (k, g, id, P, w, n) => {
  ribbon(k, g, 'gre' + id, P, w, PAPER);
  const S = (t, v) => { const j = t * (P.length - 1), i = Math.min(P.length - 2, Math.floor(j)); return P[i].clone().lerp(P[i + 1], j - i).add(V(0, v, 0)); };
  strokes(k, g, S, t => [t, 0], n, { c: IRON, s: w * 11, lift: .02, centre: () => V(0, 0, -9) });
};
const flames = (k, g, id, S, n, c, { u0 = .02, u1 = .98, v = .975, h = .10 } = {}) => k.N(g, C('greFl' + id, () => {
  const p = [];
  for (const o of [-.045, .075]) for (let i = 0; i < n; i++) {
    const at = (q, y) => S(o)(mix(u0, u1, (i + q) / n), y);
    for (const [q, y] of [[0, v], [.94, v], [.5, v - h * (i & 1 ? 1 : .55)]]) p.push(...at(q, y).toArray());
  }
  const G = new T.BufferGeometry();
  G.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  G.computeVertexNormals();
  return G;
}), c, [0, 0, 0], { e: 1 });
const wings = (k, g, p, s, c, { n = 5, gap = .10, up = .55 } = {}) => {
  const q = k.grp(g, p, [0, 0, 0], s);
  for (const e of S2) for (let i = 0; i < n; i++) {
    const f = k.grp(q, [e * (gap + i * .012), -i * .075, -.012 * i], [0, 0, -e * (PI / 2 - up + i * .24)]);
    f.scale.set(1, 1 - i * .13, 1);
    k.F(f, ext('greFeather', [[-.045, 0], [-.085, .45], [-.070, .85], [0, 1], [.060, .85], [.075, .45], [.045, 0]], .05, .015), c, [0, 0, 0], { px: k.fine * .9 });
  }
};
const crest = (k, g, p, s, { r = [0, 0, 0], rim = SILVER.hi, on = RED, sun = 0 } = {}) => {
  const q = k.grp(g, p, r, s), o = m => [[-.44, .52], [.44, .52], [.45, .0], [.32, -.38], [0, -.66], [-.32, -.38], [-.45, .0]].map(([x, y]) => [x * m, (y + .04) * m - .04]);
  k.A(q, ext('greCrA', o(1), .10, .03), rim);
  k.F(q, ext('greCrB', o(.80), .15, .006), on, [0, 0, 0], { px: k.fine * .6 });
  if (sun) { const h = halo(k, q, [0, .12, .09], .19, SILVER.gold, 12, .13, { w: .03 }); k.N(h, cyl(.17, .17, .03, 20), 0xe9dfc4, [0, 0, 0], { r: [PI / 2, 0, 0] }); mark(k, h, 'gre', .28, RED, [0, 0, .02]); return q; }
  k.N(q, ext('greCrC', [[-.35, .02], [-.27, -.14], [-.24, .02], [-.17, -.24], [-.09, -.10], [0, -.34], [.09, -.10], [.17, -.24], [.24, .02], [.27, -.14], [.35, .02], [.34, -.05], [.25, -.34], [0, -.54], [-.25, -.34], [-.34, -.05]], .165, .003), SILVER.white);
  mark(k, q, 'gre', .92, SILVER.gold, [0, .02, .10], .05);
  return q;
};
const shrine = (k, g, p, s, { r = [0, 0, 0], c = SILVER.gold, n = 2 } = {}) => {
  const q = k.grp(g, p, r, s), o = m => [[-.20 * m, -.38 * m], [.20 * m, -.38 * m], [.20 * m, .16 * m], [.12 * m, .32 * m], [0, .44 * m], [-.12 * m, .32 * m], [-.20 * m, .16 * m]];
  k.A(q, ext('greShA', o(1), .08, .02), c, [0, 0, 0], { px: k.px * .8 });
  k.N(q, ext('greShB', o(.74), .11, .004), 0x3a231a);
  for (let i = 0; i < n; i++) k.N(q, ball(.085, 12), 0xf3e4bd, [0, .14 - i * .24, .05], { s: [1, 1.1, .5] });
  return q;
};
const helm = (k, g, { f = SILVER.white, eye = SILVER.eye, metal = SILVER.silver, face = 'holes', crest = SILVER.gold } = {}) => {
  const { A, F, N } = k, c = p => V(0, p.y, -.12);
  A(g, C('greHs', () => loft([[-.31, .16, .17, -.05], [-.12, .222, .225, -.04], [.08, .238, .25, -.035], [.22, .215, .24, -.04], [.32, .15, .185, -.05], [.385, .06, .08, -.055]].map(r => [...r, 0, 2.5]), 36)), f);
  A(g, skin('greHf', (u, v) => { const x = u * 2 - 1, q = Math.abs(x); return V(x * mix(.215, .172, v), mix(.10 + .045 * q, -.335 + .08 * q, v), mix(.292, .318, v) - .150 * q ** 1.1 - .12 * q ** 5); }, 40, 14, .03, c), f);
  const brow = (u, v) => { const a = mix(-1.35, 1.35, u), q = Math.abs(a) / 1.35, e = mix(.10, PI / 2, v), low = .092 + .085 * q; return V(Math.sin(a) * .248 * Math.sin(e), low + (.395 - low) * Math.cos(e), -.035 + Math.cos(a) * .350 * Math.sin(e)); };
  A(g, skin('greHb', brow, 40, 14, .03, c), f);
  for (const s of S2) {
    const m = q => s < 0 ? q.map(([x, y]) => [-x, y]).reverse() : q, h = k.grp(g, [0, 0, .327], [0, s * .62, 0]);
    N(h, ext('greHk' + s, m([[.014, .02], [.014, .12], [.215, .16], [.225, .075], [.12, .035]]), .02, .004), INK);
    N(h, ext('greHe' + s, m([[.030, .040], [.030, .085], [.200, .135], [.205, .092], [.12, .056]]), .035, .004), eye, [0, 0, 0], { e: 1 });
    N(h, ext('greHw' + s, m([[.07, .070], [.17, .112], [.18, .100], [.10, .066]]), .042, .002), 0xd8f6ff, [0, 0, 0], { e: 1 });
    if (face == 'bars') for (const i of [0, 1, 2]) N(h, box(.022, .19 - i * .02, .03, .006), INK, [s * (.050 + i * .056), -.135 + i * .008, .012]);
    else for (const [x, y] of [[.05, -.10], [.11, -.075], [.17, -.05], [.05, -.19], [.11, -.165], [.16, -.14]]) N(h, cyl(.0145, .0145, .03, 10), INK, [s * x, y, .012], { r: [PI / 2, 0, 0] });
    F(g, cyl(.082, .092, .07, 20), f, [s * .245, .0, -.05], { r: [0, 0, PI / 2], px: k.px * .8 });
    F(g, cyl(.042, .048, .09, 14), metal, [s * .252, .0, -.05], { r: [0, 0, PI / 2] });
  }
  if (crest) { F(g, cyl(.050, .058, .05, 16), crest, [0, .225, .275], { r: [PI / 2 - .45, 0, 0] }); N(g, ball(.028, 10), GLOW, [0, .238, .300]); }
};

const soldier = px => {
  const P = SILVER, { f, hi, gold, white, silver } = P;
  const b = hero(P, { px, belt: f, collar: 0, face: 1.12, swing: [.18, .18], wide: .7, padR: [white, gold, { rim: gold }], padL: [f, gold, { rim: gold }] });
  const { k, torso, B, A, F, N, grp } = b;
  gorget(k, torso, 0, f, hi, { s: .94, p: [0, 3.12, -.02] });
  b.head.position.y -= .07;
  helm(k, b.head, { face: 'bars' });
  vents(k, b.pack);
  band(k, torso, 'SoB', (t, v) => B(mix(-1.12, 1.12, t), 2.93 - .10 * Math.cos(mix(-1.12, 1.12, t) * 1.5) + v), t => [t, 0], 14, { w: .07, s: 1.25 });
  {
    const m = grp(torso, [0, 2.80, .60], [-.05, 0, 0]);
    F(m, ext('greSoG', [[-.50, .03], [-.42, .09], [-.36, .045], [.36, .045], [.42, .09], [.50, .03], [.44, -.10], [.36, -.055], [-.36, -.055], [-.44, -.10]], .06, .015), 0x3d5068, [0, -.10, -.02]);
    F(m, ext('greSoD', [[-.06, .0], [.06, .0], [.075, -.12], [0, -.34], [-.075, -.12]], .06, .015), hi, [0, -.12, .0]);
    F(m, box(.25, .27, .10, .025), gold, [0, .01, .03], { px });
    mark(k, m, 'gre', .24, IRON, [0, .01, .085]);
  }
  {
    A(torso, ext('greSoP', [[-.44, .06], [-.16, .08], [-.12, .14], [.12, .14], [.16, .08], [.44, .06], [.44, -.06], [.16, -.08], [.12, -.14], [-.12, -.14], [-.16, -.08], [-.44, -.06]], .06, .015), silver, [0, 2.05, .40]);
    F(torso, cyl(.125, .135, .07, 24), hi, [0, 2.05, .455], { r: [PI / 2, 0, 0] });
    const l = lamp(k, torso, .085, gold, GLOW);
    l.position.set(0, 2.045, .50);
    A(torso, ext('greCod', [[-.22, .16], [.22, .16], [.19, -.16], [.09, -.30], [-.09, -.30], [-.19, -.16]], .08, .02), f, [0, 1.80, .34], { r: [.06, 0, 0] });
  }
  {
    const pad = b.pads[0], S = (u, v) => { const a = mix(-1.45, .52, u); return padAt(a, mix(.42, -.25 - .09 * Math.cos(a) ** 2, v), .036); };
    F(pad, skin('greSoH', S, 30, 16, .014), RED, [0, 0, 0], { px: 0 });
    mark(k, spot(k, pad, .10, .04, .06), 'gre', .38, white);
    tome(k, spot(k, b.pads[1], .75, .06, .07), [0, 0, 0], .40, { spoon: 0x3d5068, stud: 0 });
  }
  const blade = w => {
    F(w, cyl(.055, .055, .50, 14), IRON, [0, -.10, 0]);
    A(w, box(.17, .13, .17, .03), gold, [0, -.34, 0]);
    A(w, ext('greSoQ', [[-.20, .19], [-.15, .30], [.15, .30], [.20, .19], [.13, .15], [-.13, .15]], .19, .02), gold);
    F(w, ext('greSoR', [[-.12, .28], [.12, .28], [.14, .40], [0, .47], [-.14, .40]], .15, .015), gold);
    A(w, ext('greSoE', [[-.11, .36], [.11, .36], [.125, 1.30], [.02, 1.66], [-.11, 1.36]], .035, .025), 0xd5dce2);
    F(w, ext('greSoI', [[-.085, .40], [.06, .40], [.065, 1.28], [.0, 1.46], [-.085, 1.28]], .10, .005), STEEL, [0, 0, 0], { px: 0 });
    for (let i = 0; i < 6; i++) N(w, box(.075, .014, .12, .003), i & 1 ? 0xaeb8c4 : 0x8b95a3, [-.012, .60 + i * .12, 0], { r: [0, 0, i & 1 ? .6 : -.4] });
  };
  blade(grip(k, b.arm[0], 'greSo0', -1, V(-.78, 2.96, 0), V(-1.16, 2.44, -.02), V(-1.24, 2.04, .24), V(-.10, -.97, .20).normalize(), { f, hi, cuff: gold }));
  {
    const el = V(1.18, 2.46, .0), wr = V(1.34, 2.08, .28), d = wr.clone().sub(el).normalize();
    blade(grip(k, b.arm[1], 'greSo1', 1, V(.78, 2.96, 0), el, wr, V(.18, -.96, .20).normalize(), { f, hi, cuff: gold }));
    const u = frame(b.arm[1], el.clone().addScaledVector(d, .28).add(V(.34, .20, .12)), d, V(0, .3, 1));
    u.scale.setScalar(1.22);
    A(u, cyl(.165, .165, .62, 24), IRON);
    for (const y of [-.20, .12]) F(u, cyl(.18, .18, .07, 24), silver, [0, y, 0]);
    F(u, cyl(.12, .12, .20, 18), silver, [0, .38, 0], { px });
    N(u, cyl(.075, .075, .02, 14), INK, [0, .485, 0]);
    F(u, box(.10, .12, .12, .02), silver, [-.19, -.05, .02]);
    A(u, box(.24, .34, .24, .03), hi, [-.32, -.06, .04]);
    for (const y of [-.09, -.03, .03, .09]) N(u, box(.16, .030, .02, .004), 0x7a4a22, [-.32, y - .06, .162]);
  }
  {
    const l = lamp(k, b.knee[1], .16, gold, GLOW);
    l.position.set(0, .02, .19);
    const q = b.leg[1].shin.children[0], S = b.leg[1].skin, path = t => [.5, mix(.30, .74, t)];
    F(q, edging('greSoK', S, path, .055, .04, 16), IRON);
    for (let i = 0; i < 4; i++) N(q, tor(.030, .012), gold, S(...path((i + .5) / 4)).add(V(0, 0, .045)).toArray());
    band(k, b.leg[0].shin.children[0], 'SoL', b.leg[0].skin, t => [mix(.32, .68, t), .42], 6, { w: .075, s: 1.2 });
    k.ribs(b.leg[0].thigh, 'greSoT', V(-.27, 1.74, .04), V(-.42, 1.36, .11), .275, 5);
  }
  return b.root;
};

const keeper = px => {
  const P = { ...SILVER, f: 0x8a9cb2 }, { f, hi, gold, white, silver } = P;
  const b = hero(P, { px, belt: IRON, collar: 0, face: 1.14, swing: [.05, .05], wide: .85, tall: 7.7, top: 6.9, padR: [f, hi, { rim: hi }], padL: [white, STEEL, { rim: STEEL }] });
  const { k, torso, apron, cape, B, A, F, N, grp } = b;
  gorget(k, torso, 0, STEEL, hi, { studs: silver, s: 1.06, p: [0, 3.14, -.02] });
  helm(k, b.head);
  for (const [i, c] of [[0, [0xb02a26, 0x7c1a1f]], [1, [0xd9a62a, IRON]]]) hose(k, b.head, V(-.20, .16 - i * .06, .12), V(-.40, .14 - i * .08, .02), V(-.26, -.22, .06 - i * .06), .028, c, 9);
  {
    const S = (u, v) => { const a = mix(-1.0, 1.0, u); return V(Math.sin(a) * mix(.40, .48, v), mix(4.16 - .24 * a * a, 3.30, v), -.02 - Math.cos(a) * .42); };
    A(torso, skin('greKeA', S, 30, 12, .05), STEEL);
    F(torso, edging('greKeAe', S, t => [mix(.02, .98, t), .03], .04, .06, 30), hi);
  }
  vents(k, b.pack);
  band(k, torso, 'KeB', (t, v) => B(mix(-1.12, 1.12, t), 2.97 - .10 * Math.cos(mix(-1.12, 1.12, t) * 1.5) + v), t => [t, 0], 14, { w: .075, s: 1.35 });
  A(torso, ext('greKeP', [[-.20, .12], [.20, .12], [.24, -.22], [.16, -.34], [-.16, -.34], [-.24, -.22]], .07, .02), hi, [0, 2.38, .44], { r: [.10, 0, 0] });
  tome(k, torso, [0, 2.72, .62], .66, { r: [.04, 0, 0] });
  seal(k, torso, [-.44, 2.94, .56], { s: 1.1, r: [-.05, -.42, 0], slips: [[.62, -.02], [.60, .14]], w: .085 });
  A(torso, cyl(.245, .26, .09, 30), hi, [0, 2.03, .44], { r: [PI / 2, 0, 0] });
  F(torso, box(.27, .27, .08, .025), gold, [0, 2.03, .49]);
  { const l = lamp(k, torso, .10, IRON, GLOW); l.position.set(0, 2.03, .53); }
  chain(k, torso, bend(V(.22, 2.14, .46), V(.42, 1.62, .66), V(.66, 2.10, .24), 14), .042, silver);
  chain(k, torso, bend(V(.24, 2.06, .48), V(.40, 1.86, .60), V(.60, 2.06, .30), 9), .042, silver);
  book(k, torso, 0, [.86, 1.96, .22], { r: [-.08, -1.0, .16], s: 1.05, c: 0x7c1f45, trim: gold });
  {
    const q = grp(torso, [-.38, 1.80, .44]);
    F(q, ball(.115, 16), 0x6a4aa8, [0, 0, 0], { s: [1, 1.1, .9] });
    N(q, ball(.03, 8), 0xe2d8ff, [-.035, .04, .09], { e: 1 });
    F(q, cyl(.035, .05, .12, 12), 0x9db6c8, [0, .16, 0]);
    F(q, cyl(.055, .055, .05, 12), gold, [0, .23, 0]);
  }
  shrine(k, apron, [.14, 1.40, .56], .72, { r: [-.10, .1, -.12] });
  chain(k, apron, [0, 1, 2].map(i => V(.10 + i * .015, 1.94 - i * .085, .47 + i * .03)), .036, silver);
  seal(k, apron, [.46, 1.70, .44], { s: 1.0, r: [-.10, .35, 0], slips: [[.72, -.16], [.42, -.20]], w: .085 });
  for (const i of [0, 1]) {
    const q = b.leg[i].shin.children[0], S = b.leg[i].skin;
    band(k, q, 'KeL' + i, S, t => [mix(.30, .70, t), .70], 7, { w: .07, s: 1.3 });
  }
  tome(k, b.leg[1].shin.children[0], b.leg[1].skin(.5, .30).add(V(0, 0, .09)).toArray(), .44, { stud: 0 });
  seal(k, b.leg[0].shin.children[0], b.leg[0].skin(.60, .02).add(V(.02, .06, .08)).toArray(), { r: [0, .3, 0], slips: [[.44, .06], [.52, .16]], w: .08 });
  mark(k, b.leg[0].shin.children[0], 'gre', .42, gold, b.leg[0].skin(.47, .40).add(V(0, 0, .06)).toArray(), .05);
  crest(k, b.pads[1], spotAt(1.02, -.10, .13), .66, { r: [0, PI / 2 - 1.02, 0] });
  {
    const t = spot(k, b.pads[0], .62, .05, .07);
    book(k, t, 0, [-.05, .06, 0], { open: 1, c: RED, page: PAPER, s: .42 });
    F(t, cyl(.05, .05, .34, 12), RED, [.17, -.02, .03], { r: [0, 0, -.35] });
    for (const e of S2) F(t, cyl(.068, .068, .07, 12), gold, [.17 + e * .062, -.02 + e * .17, .03], { r: [0, 0, -.35] });
    band(k, b.pads[0], 'KeR', (u, v) => { const a = mix(-.5, 1.35, u); return padAt(a, -.17 - .07 * Math.cos(a) ** 2 + v, .0); }, t => [t, 0], 9, { w: .055, s: 1.1 });
  }
  {
    F(torso, cyl(.06, .06, 3.2, 14), STEEL, [0, 4.80, -.62], { px });
    const m = grp(torso, [-.04, 6.36, -.54], [0, -.06, -.06]), at = flag(k, m, 'KeF', { w: 1.62, h: 2.10 });
    for (const s of S2) {
      const o = soft([[.02, .02], [.58, .02], [.50, .12], [.52, .30], [.43, .14], [.35, .22], [.37, .46], [.26, .22], [.17, .34], [.19, .66], [.07, .42], [.02, .60]], 5).map(([x, y]) => [-s * x, y]);
      N(m, ext('greKeW' + s, s > 0 ? o.reverse() : o, .04, .004), white, at(s < 0 ? .125 : .875, .905, .055).toArray());
    }
    const w = grp(m, at(.5, .50, .06).toArray());
    F(w, ext('greKeS', [[-.045, .50], [.045, .50], [.055, -.52], [0, -.72], [-.055, -.52]], .04, .015), 0x1c1a22);
    F(w, ext('greKeG', [[-.26, .46], [-.20, .54], [0, .50], [.20, .54], [.26, .46], [.18, .43], [0, .45], [-.18, .43]], .05, .012), 0x1c1a22);
    F(w, cyl(.035, .035, .26, 10), 0x1c1a22, [0, .62, 0]);
    F(w, ball(.055, 12), 0x1c1a22, [0, .76, 0]);
    for (let i = 0; i < 6; i++) F(w, tor(.082, .020), silver, [0, .30 - i * .15, 0], { r: [PI / 2 - .5 * (i & 1 ? 1 : -1), 0, 0], s: [1, .6, 1], px: k.fine * .6 });
    mark(k, m, 'gre', .40, gold, at(.24, .47, .05).toArray());
    { const l = lamp(k, m, .115, gold, GLOW); l.position.copy(at(.77, .47, .06)); }
    scroll(k, m, 'KeSc', lin(-1, 1, 14).map(t => V(t * .56, -.36 + .10 * Math.cos(t * 1.6), .10)), .085, 9);
    A(m, box(.24, .22, .18, .03), silver, [0, .06, .02]);
    const h = halo(k, m, [0, .28, .02], .36, gold, 9, .34, { a0: 0, a1: PI, w: .045 });
    A(h, box(.86, .08, .10, .02), gold, [0, -.02, 0]);
    F(h, cyl(.04, .05, .26, 10), gold, [0, -.12, 0]);
    seal(k, m, [-.12, -2.10, .10], { s: 1.25, r: [0, 0, -.25], slips: [[.62, -.10]], w: .10 });
  }
  flames(k, cape, 'Ke', wrap(k, cape, 'greKe', { a0: 1.75, a1: 2 * PI - 1.05, y0: 3.05, y1: .40, r0: [.98, .58], r1: [1.62, 1.0], dx: -1.05, dz: -.10, folds: 6, amp: .10, lift: .62 }, 0xa1231f, 0xb92d27), 30, white);
  {
    const g = b.arm[0], el = V(-1.22, 2.50, -.02), wr = V(-1.46, 2.34, .42), d = wr.clone().sub(el).normalize();
    arm(k, g, 'greKe0', -1, V(-.78, 2.96, 0), el, wr, V(-.8, .5, .1), { r: .145, R: .215, fs: 1.5, ho: .12, f, hi, cuff: STEEL });
    const u = frame(g, wr.clone().add(V(-.14, .36, .0)), d, V(0, 1, 0));
    A(u, box(.50, .72, .40, .04), IRON);
    F(u, box(.54, .10, .44, .02), silver, [0, -.22, 0]);
    F(u, box(.54, .06, .44, .02), silver, [0, .30, 0]);
    for (const x of [-.12, .12]) { A(u, cyl(.10, .10, .22, 16), silver, [x, .44, .04]); N(u, cyl(.065, .065, .02, 14), INK, [x, .555, .04]); }
    const m = grp(g, wr.clone().add(V(-.14, .36, .0)).toArray());
    m.quaternion.copy(u.quaternion);
    F(m, box(.26, .30, .05, .02), gold, [0, .02, .205]);
    { const l = lamp(k, m, .09, IRON, GLOW); l.position.set(0, .02, .22); }
    bend(wr.clone().add(V(.16, .16, -.16)), V(-1.05, 1.85, .30), V(-.62, 2.20, -.05), 13).forEach((p, i) => {
      const q = grp(g, p.toArray(), [.35, 0, .12 * (i - 6) / 6]);
      F(q, cyl(.036, .036, .17, 10), 0xb07a3a, [0, 0, 0], { px: k.fine * .8 });
      N(q, cyl(.004, .034, .10, 10), 0x6a4030, [0, -.13, 0]);
    });
  }
  {
    const D = V(.40, -.91, .10).normalize(), el = V(1.20, 2.56, .02), wr = V(1.42, 2.36, .40), w = grip(k, b.arm[1], 'greKe1', 1, V(.78, 2.96, 0), el, wr, D, { f, hi, cuff: STEEL });
    const DARK = 0x241a2c, VIOLET = 0x7d2a86, HOT = 0xf06ab8;
    F(w, cyl(.06, .06, .62, 14), 0x3b2030, [0, -.12, 0], { px });
    A(w, ball(.10, 14), 0x9a6a3a, [0, -.46, 0], { s: [1, .8, 1] });
    A(w, ext('greKeH', [[-.34, .34], [-.16, .20], [.16, .20], [.40, .40], [.18, .34], [0, .38], [-.16, .32]], .13, .02), DARK);
    A(w, ext('greKeV', soft([[-.10, .32], [.11, .32], [.13, .60], [.09, .84], [.18, 1.08], [.12, 1.32], [.22, 1.60], [.15, 1.84], [.25, 2.08], [.12, 2.28], [-.04, 2.56], [-.17, 2.28], [-.12, 2.06], [-.23, 1.84], [-.14, 1.58], [-.20, 1.32], [-.10, 1.08], [-.16, .84], [-.09, .60]]), .07, .03), DARK);
    F(w, ext('greKeU', soft([[-.04, .44], [.06, .44], [.07, .84], [.03, 1.04], [.12, 1.30], [.06, 1.56], [.15, 1.84], [.08, 2.10], [-.04, 2.36], [-.11, 2.06], [-.03, 1.84], [-.12, 1.58], [-.05, 1.30], [-.10, 1.04], [-.03, .82]]), .135, .006), VIOLET, [0, 0, 0], { px: 0 });
    for (const [x, y, t, l] of [[.01, .66, .3, .30], [-.02, 1.00, -.3, .28], [.05, 1.34, .35, .30], [-.03, 1.66, -.35, .30], [.06, 1.96, .3, .26], [-.02, 2.18, .1, .16]]) N(w, box(.030, l, .165, .006), HOT, [x, y, 0], { r: [0, 0, t], e: 1 });
    for (const [y, l, i] of [[.80, .52, 0], [1.20, .92, 1], [1.62, .66, 0], [1.94, .74, 1], [2.18, .46, 0]])
      A(w, ext('greKeT', soft([[-.06, -.18], [.26, -.20], [.56, -.14], [.80, -.20], [1, -.46], [.98, -.12], [.76, .08], [.44, .10], [-.06, .20]]), .05, .02), i ? DARK : 0x4d2766, [.08, y, 0], { s: [l, l * .85, 1], px: px * .8 });
    for (const y of [.12, .40]) F(w, tor(.10, .045), PAPER, [0, y, 0], { r: [PI / 2, .2, 0] });
    seal(k, b.arm[1], w.position.clone().add(V(-.06, -.10, .20)).toArray(), { s: 1.05, slips: [[.42, -.10], [.34, .10]], w: .085 });
    seal(k, b.arm[1], w.position.clone().add(V(.10, .10, .20)).toArray(), { s: .95, slips: [[.30, -.05]], w: .08 });
  }
  return b.root;
};

const hammerLord = px => {
  const P = { ...SILVER, f: 0x7d8a9a, gold: SILVER.hi, belt: 0x5e1a1c }, { f, hi, silver } = P, gold = SILVER.gold, CREAM = 0xe6dcc6;
  const b = heavy(P, { px, arch: 1, swing: [.05, .05], reach: .55, tall: 5.6, face: 1.36 });
  const { k, torso, apron, cape, B, A, F, N, grp } = b, front = () => V(0, 0, -9);
  b.head.position.y -= .02;
  b.face({ skin: 0xd0a288, shade: 0x7a4a3c, brow: 0x8b8580, lean: 1 });
  cut(k, b.head, 'greHa', [0x9a7a68, 0x8a8886, 0xaeb0b2, 0xc9ccce], { line: .235 });
  beard(k, b.head, 'greHa', [0x807a76, 0x8d8b8a, 0xa9abad, 0xc9ccce], { long: .02, len: .075, w: .016 });
  for (const s of S2) band(k, b.hood, 'HaH' + s, (t, v) => V(s * mix(.635, .665, t) + v, mix(-.44, .22, t), .055), t => [t, 0], 6, { w: .062, s: 1.2, centre: front, lift: .07 });
  {
    F(torso, box(.20, .30, .20, .03), gold, [0, 4.10, .10]);
    const h = halo(k, torso, [0, 4.46, .14], .34, gold, 12, .15, { w: .052 });
    F(h, cyl(.004, .042, .42, 8), gold, [0, .58, 0]);
    A(h, cyl(.31, .31, .05, 32), IRON, [0, 0, -.03], { r: [PI / 2, 0, 0] });
    for (let i = 0; i < 6; i++) N(h, box(.030, .60 - .10 * Math.abs(i - 2.5), .03, .006), CREAM, [(i - 2.5) * .085, 0, .01]);
    { const l = lamp(k, h, .17, gold, GLOW); l.position.set(0, -.01, .06); }
    wings(k, torso, [0, 4.22, .08], .62, gold, { n: 5, gap: .50, up: .50 });
  }
  shrine(k, torso, [0, 2.72, .74], .72, { c: silver, n: 1 });
  for (const s of S2) for (const [a, y] of [[.36, 2.92], [.42, 2.70], [.34, 2.50]]) N(torso, ball(.045, 10), 0x7d2136, B(s * a, y).multiply(V(1, 1, 1.03)).toArray(), { s: [1, 1, .7] });
  crest(k, torso, [.60, 2.82, .74], .92, { r: [-.04, .28, .04], sun: 1 });
  chain(k, torso, bend(V(-.55, 2.52, .60), V(0, 2.16, .92), V(.56, 2.46, .62), 15), .040, silver);
  { F(torso, box(.30, .24, .10, .03), gold, [0, 2.07, .47], { px }); const l = lamp(k, torso, .10, IRON, GLOW); l.position.set(0, 2.06, .53); }
  seal(k, torso, [-.34, 2.10, .46], { s: 1.05, r: [0, -.3, 0], slips: [[.52, -.14], [.66, .02]], w: .085 });
  seal(k, torso, [.32, 2.10, .47], { s: 1.05, r: [0, .3, 0], slips: [[.60, .10]], w: .085 });
  book(k, torso, 0, [.60, 1.98, .52], { r: [-.10, .45, -.25], s: .72, c: 0x8d6a2c, trim: gold, emblem: 'gre' });
  book(k, torso, 0, [1.42, 1.62, -.12], { r: [0, -1.15, -.06], s: 1.75, c: 0x5b3a26, trim: gold, page: 0xcfd0bd });
  for (const y of [0, .13]) F(torso, cyl(.05, .05, .20, 12), gold, [-.68 - y * .6, 1.98 - y * .5, .50 - y], { r: [0, 0, .3] });
  tabard(k, apron, 'greHaR', { w: .86, y: 1.98, len: 1.66, z: .44, flare: .30 }, RED);
  tabard(k, apron, 'greHaW', { w: .56, y: 2.0, len: 1.76, z: .52, flare: .34 }, CREAM);
  for (const s of S2) tabard(k, grp(apron, [s * .40, 0, 0], [0, s * .3, 0]), 'greHaS', { w: .16, y: 1.98, len: 1.34, z: .52, flare: .7 }, CREAM);
  shrine(k, apron, [.02, 1.28, .70], .84, { n: 3, r: [-.10, 0, 0] });
  chain(k, apron, [0, 1, 2].map(i => V(.02, 1.84 - i * .09, .60 + i * .02)), .036, silver);
  for (const i of [0, 1]) {
    const q = b.leg[i].shin.children[0], S = b.leg[i].skin;
    band(k, q, 'HaL' + i, S, t => [mix(.32, .68, t), .72], 7, { w: .08, s: 1.5 });
    if (i) {
      const m = grp(b.knee[1], [0, .04, .02]);
      halo(k, m, [0, 0, 0], .17, silver, 9, .16, { a0: -.2, a1: PI + .2, w: .045 });
      const l = lamp(k, m, .13, gold, GLOW);
      l.position.set(0, -.01, .03);
      for (const [x, n] of [[-.15, .40], [0, .46], [.15, .38]]) seal(k, m, [x, -.20, .0], { s: .9, slips: [[n, x * .25]], w: .09, c: x ? gold : WAX });
    } else {
      const l = lamp(k, b.knee[0], .15, gold, GLOW);
      l.position.set(0, .08, .02);
      wings(k, b.knee[0], [0, .06, .0], .42, gold, { n: 4, gap: .20, up: .25 });
    }
  }
  for (const i of [0, 1]) {
    const t = spot(k, b.pads[i], .85, .05, .05);
    if (i) tome(k, t, [0, 0, 0], .40, { stud: 0 });
    else { mark(k, t, 'gre', .52, gold); band(k, b.pads[0], 'HaP', (u, v) => { const a = mix(-.4, 1.3, u); return padAt(a, -.16 - .07 * Math.cos(a) ** 2 + v, 0); }, t => [t, 0], 8, { w: .05, s: 1.0 }); }
  }
  vents(k, b.pack, .24, .60);
  wrap(k, cape, 'greHa', { a0: 1.12, a1: 2 * PI - 1.45, y0: 3.05, y1: .16, r0: [1.02, .66], r1: [1.62, 1.12], dx: .34, dz: -.10, folds: 6, amp: .09, lift: .20 }, CREAM, 0xb02a26);
  {
    const w = grip(k, b.arm[0], 'greHa0', -1, V(-1.02, 2.95, 0), V(-1.44, 2.52, .10), V(-1.72, 2.86, .50), V(-.03, 1, -.02).normalize(), { r: .21, R: .34, fs: 2.15, ho: .13, f, hi }), y0 = -w.position.y + .05;
    F(w, cyl(.075, .075, 1.62 - y0, 16), STEEL, [0, (1.62 + y0) / 2, 0], { px });
    for (const [a, c] of [[y0 + .45, y0 + 1.20], [y0 + 1.62, y0 + 2.36]]) {
      F(w, cyl(.10, .10, c - a, 16), 0x7c1f2c, [0, (a + c) / 2, 0]);
      for (let i = 0; i < 7; i++) N(w, tor(.10, .012), 0x4a1018, [0, mix(a + .06, c - .06, i / 6), 0], { r: [PI / 2 + (i & 1 ? .45 : -.45), 0, 0] });
    }
    for (const y of [y0 + .40, y0 + 1.26, y0 + 1.56, y0 + 2.42, .52, 1.10]) F(w, cyl(.125, .125, .08, 16), hi, [0, y, 0]);
    A(w, C('greHaF', () => loft([[0, .22, .20], [.10, .31, .28], [.24, .31, .28], [.40, .14, .13]].map(r => [...r, 0, 0, 2]), 6)), 0x8b96a3, [0, y0, 0]);
    const h = grp(w, [0, 1.92, 0], [0, .12, .06]);
    A(h, box(1.18, .54, .56, .05), silver);
    F(h, box(1.04, .42, .60, .02), IRON);
    F(h, box(1.04, .60, .40, .02), IRON);
    for (const e of S2) {
      A(h, box(.17, .66, .66, .05), hi, [e * .62, 0, 0]);
      F(h, box(.09, .50, .50, .03), gold, [e * .72, 0, 0]);
      for (const z of S2) for (let i = 0; i < 4; i++) {
        const q = grp(h, [e * .13, .13 - i * .085, z * .31], [0, z < 0 ? PI : 0, 0]);
        F(q, ext('greHaQ' + i + e * z, (e * z < 0 ? L => L.map(([x, y]) => [-x, y]).reverse() : L => L)([[0, -.03], [.30 - i * .05, .02], [.40 - i * .06, .09], [.28 - i * .05, .075], [0, .035]]), .03, .008), CREAM, [0, 0, 0], { px: k.fine * .6 });
      }
    }
    for (const z of S2) { const l = lamp(k, grp(h, [0, 0, z * .30], [0, z < 0 ? PI : 0, 0]), .20, gold, GLOW); l.position.z = .02; }
    A(h, box(.24, .20, .30, .03), gold, [0, -.34, 0]);
    F(w, tor(.16, .030, 4.2), 0x7fe0f2, [-.16, 1.30, .02], { r: [0, 0, 1.2] });
    seal(k, w, [.12, 1.22, .10], { s: 1.35, r: [0, 0, .06], slips: [[.56, .10], [.44, .20]], w: .10 });
  }
  {
    const g = b.arm[1], el = V(1.42, 2.66, .06), wr = V(1.62, 3.00, .56), d = wr.clone().sub(el).normalize();
    arm(k, g, 'greHa1', 1, V(1.02, 2.95, 0), el, wr, V(.35, .8, -.5), { r: .21, R: .34, fs: 2.15, ho: .13, f, hi });
    const u = frame(g, wr.clone().add(V(.18, .46, .02)), V(.10, .16, 1), V(0, 1, 0));
    A(u, box(.56, .78, .36, .05), STEEL);
    A(u, box(.52, .16, .32, .10), silver, [0, .44, 0]);
    for (const x of [-.13, .13]) { F(u, cyl(.115, .115, .10, 18), hi, [x, .53, 0]); N(u, cyl(.080, .080, .03, 16), INK, [x, .575, 0]); }
    F(u, box(.18, .40, .14, .02), hi, [0, -.02, .22]);
    A(u, box(.46, .50, .52, .03), silver, [.50, .06, -.24], { r: [0, .35, 0] });
    F(u, box(.36, .54, .42, .02), 0x8b96a3, [.50, .06, -.24], { r: [0, .35, 0] });
  }
  return b.root;
};

const wanderer = px => {
  const P = { ...SILVER, f: 0x8896a6, belt: IRON }, { f, hi, gold, silver } = P, CLOTH = 0x8f1f24, FIELD = 0x3b4656;
  const b = heavy(P, { px, swing: [.05, .04], reach: .52, tall: 7.7, top: 6.9, face: 1.22 });
  const { k, torso, apron, cape, A, F, N, grp } = b, front = () => V(0, 0, -9);
  helm(k, b.head, { f: 0xd8eefa, eye: 0x1f9fe0 });
  for (const s of S2) band(k, b.hood, 'WaH' + s, (t, v) => V(s * .635 + v, mix(-.40, .30, t), .055), t => [t, 0], 6, { w: .045, s: 1.0, on: FIELD, c: hi, centre: front, lift: .07 });
  vents(k, b.pack, .24, .66);
  {
    F(torso, cyl(.075, .075, 3.4, 14), STEEL, [0, 5.0, -.86], { px });
    A(torso, box(.26, .30, .22, .03), silver, [0, 3.95, -.84]);
    const m = grp(torso, [0, 6.30, -.74], [0, 0, -.02]), at = flag(k, m, 'WaF', { w: 1.62, h: 2.02, c: CLOTH, fold: .05, rim: 0x5a1216 });
    for (let i = 0; i < 10; i++) { const a = (i + .5) / 10 * 2 * PI, x = Math.sin(a), y = Math.cos(a); if (Math.abs(x) > .25) F(m, box(.030, .26, .03, .008), gold, at(.5 + x * .33, .44 - y * .30, .06).toArray(), { r: [0, 0, -a], px: k.fine * .6 }); }
    const e = grp(m, at(.5, .44, .10).toArray());
    mark(k, e, 'gre', 1.12, gold, [0, .06, -.02], .05);
    F(e, box(.52, .50, .10, .03), 0x9a6a2a);
    for (const s of S2) F(e, box(.07, .56, .13, .02), gold, [s * .22, 0, 0]);
    { const l = lamp(k, e, .13, gold, GLOW); l.position.z = .07; }
    scroll(k, m, 'WaS', lin(-1, 1, 16).map(t => V(t * .68, -1.70 + .09 * t * t + .03 * Math.sin(t * 6), .17)), .10, 0);
    A(m, box(.26, .24, .20, .03), STEEL, [0, .06, 0]);
    A(m, cyl(.085, .13, .52, 14), STEEL, [0, .40, 0]);
    for (const y of [.26, .38, .50]) F(m, cyl(.15, .15, .05, 14), silver, [0, y, 0]);
    const h = halo(k, m, [0, .92, .02], .27, gold, 9, .19, { a0: -.55, a1: PI + .55, w: .05 });
    A(h, cyl(.22, .22, .10, 24), IRON, [0, 0, 0], { r: [PI / 2, 0, 0] });
    { const l = lamp(k, h, .15, silver, GLOW); l.position.z = .07; }
    A(m, box(.50, .07, .16, .02), STEEL, [0, 1.34, 0]);
    for (const s of S2) for (const x of [0, .16]) {
      const r = grp(m, [s * (.62 - x), -.30, -.13], [0, 0, s * .12]);
      F(r, cyl(.045, .045, .50, 10), PAPER);
      F(r, ball(.075, 12), gold, [0, -.28, 0]);
      F(r, ball(.065, 12), gold, [0, .27, 0]);
    }
  }
  A(torso, box(.40, .40, .12, .03), silver, [0, 2.10, .48]);
  F(torso, box(.27, .29, .15, .02), gold, [0, 2.10, .50]);
  { const l = lamp(k, torso, .10, IRON, GLOW); l.position.set(0, 2.10, .60); }
  book(k, torso, 0, [-.80, 2.06, .52], { r: [-.15, -.35, .55], s: .95, c: 0x7a3a24, trim: gold });
  seal(k, torso, [-1.02, 2.24, .52], { s: .95, slips: [[.26, -.12]], w: .09 });
  F(torso, ball(.13, 16), gold, [-.46, 1.80, .66], { s: [1, 1.1, .9], px });
  F(torso, cyl(.04, .06, .20, 12), gold, [-.44, 1.99, .64]);
  chain(k, apron, bend(V(-.22, 1.92, .60), V(.02, 1.34, .92), V(.34, 1.86, .60), 14), .040, silver);
  badge(k, apron, 0, [.05, 1.38, .84], .44, { shape: 'cross', c: STEEL, r: [-.10, 0, .08] });
  { const l = lamp(k, apron, .085, silver, GLOW); l.position.set(.05, 1.38, .89); }
  wrap(k, apron, 'greWaA', { a0: -1.0, a1: 1.0, y0: 2.02, y1: .14, r0: [.54, .44], r1: [.92, .78], z0: 0, folds: 9, amp: .10 }, CLOTH, 0x4a1014);
  wrap(k, cape, 'greWa', { a0: 1.30, a1: 2 * PI - 1.30, y0: 2.10, y1: .14, r0: [.62, .48], r1: [1.36, 1.10], z0: -.06, dx: -.16, folds: 7, amp: .10 }, 0xa1232a, 0x5a1418);
  for (const i of [0, 1]) {
    const q = b.leg[i].shin.children[0], S = b.leg[i].skin;
    band(k, q, 'WaL' + i, S, t => [mix(.32, .68, t), .74], 6, { w: .08, s: 1.5, on: FIELD, c: hi });
    tome(k, b.knee[i], [.02, -.10, .02], .52, { cover: gold, page: 0xd9b45a, stud: 0, r: [0, 0, -.18] });
    seal(k, b.knee[i], [-.26, .0, -.03], { s: .85, slips: [[.36, -.10]], w: .09 });
  }
  for (const [a, y] of [[1.05, .20], [.72, .10]]) seal(k, spot(k, b.pads[0], a, y, .03), [0, 0, 0], { s: .78, slips: [[.44, .10], [.40, -.08]], w: .10 });
  tome(k, spot(k, b.pads[1], .55, .10, .06), [0, 0, 0], .50, { cover: gold, page: 0xd9b45a, stud: 0 });
  {
    const g = b.arm[0], el = V(-1.50, 2.84, .10), wr = V(-1.86, 2.90, .50), D = V(-.62, -.07, .78).normalize();
    const w = grip(k, g, 'greWa0', -1, V(-1.02, 2.95, 0), el, wr, D, { r: .21, R: .33, fs: 2.05, ho: .13, f, hi, cuff: gold });
    sword(k, w, 'greWa', { len: 2.55, w0: .15, blade: 0x2f8fd6, edge: 0xd4f2ff, guard: gold, grip: IRON, core: 0xeafaff });
    F(w, box(.34, .18, .26, .03), gold, [0, .22, 0], { px });
    const u = frame(g, el.clone().lerp(wr, .55).add(V(-.02, .50, -.02)), V(-.72, .02, .62), V(0, 1, 0));
    A(u, box(.32, .88, .32, .04), IRON);
    F(u, box(.36, .20, .36, .02), silver, [0, -.20, 0]);
    for (let i = 0; i < 4; i++) for (const e of S2) N(u, box(.02, .05, .20, .005), silver, [e * .165, .02 + i * .10, 0]);
    for (const x of [-.08, .08]) { A(u, cyl(.075, .075, .20, 14), silver, [x, .52, .02]); N(u, cyl(.046, .046, .02, 12), INK, [x, .625, .02]); }
    F(u, box(.08, .44, .10, .02), STEEL, [0, .02, .20]);
  }
  {
    const g = b.arm[1];
    arm(k, g, 'greWa1', 1, V(1.02, 2.95, 0), V(1.42, 2.46, .12), V(1.18, 2.24, .62), V(.6, .3, .6), { r: .21, R: .33, fs: 2.05, ho: .11, f, hi });
    const q = frame(g, V(1.02, 1.98, 1.16), V(.07, 1, -.05), V(.26, 0, 1)), o = m => [[-.76, 1.24], [-.40, 1.15], [0, 1.22], [.40, 1.15], [.76, 1.24], [.80, .30], [.72, -.50], [.44, -1.02], [0, -1.32], [-.44, -1.02], [-.72, -.50], [-.80, .30]].map(([x, y]) => [x * m, (y + .05) * (m * .5 + .5 * m) - .05]);
    A(q, ext('greWaS', o(1), .08, .03), hi);
    F(q, ext('greWaT', o(.90), .14, .006), FIELD, [0, 0, 0], { px: k.fine * .7 });
    for (const [y, x0, x1, n] of [[.98, -.60, -.14, 5], [.98, .16, .62, 5], [.80, -.60, -.20, 4], [.80, .24, .62, 4], [.62, -.60, -.30, 3], [.62, .34, .62, 3]])
      strokes(k, q, (t, v) => V(mix(x0, x1, t), y + v, 0), t => [t, 0], n, { c: silver, s: 1.7, lift: .085, centre: front });
    mark(k, q, 'gre', 2.25, gold, [0, -.10, .11], .06);
    for (const [y, x, t] of [[.02, -.50, .25], [-.42, -.36, .12], [-.62, .16, .16], [-.30, .42, -.2]]) F(q, ext('greWaP', [[-.24, -.05], [-.18, .07], [.0, .04], [.20, .08], [.26, -.04], [.10, -.07], [-.06, -.05]], .02, .006), PAPER, [x, y, .10], { r: [0, 0, t], px: k.fine * .7 });
    F(q, box(.56, .50, .12, .03), 0xa8782f, [0, .06, .15], { px });
    for (const s of S2) { F(q, box(.08, .58, .15, .02), gold, [s * .24, .06, .15]); F(q, box(.44, .06, .15, .02), gold, [0, .06 + s * .24, .15]); }
    { const l = lamp(k, q, .14, gold, GLOW); l.position.set(0, .05, .23); }
    for (const [x, y] of [[.56, -.18], [.52, -.40]]) seal(k, q, [x, y, .09], { s: .85, slips: [[.34, .14]], w: .10 });
    for (const [x, y] of [[-.42, -.74], [-.22, -.70], [-.28, -.92], [.22, -.86], [.36, -.70], [-.08, -1.08], [.10, -1.10]]) F(q, ball(.066, 12), gold, [x, y, .09], { s: [1, 1.1, .7], px: k.fine * .7 });
  }
  return b.root;
};

export const HEROES = { soldier, keeper, hammer: hammerLord, wanderer };
