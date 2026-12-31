import { T, PI, V, box, lerp, kit, loft, ringSkin, tube, prof, rand, coil } from './shapes.js';

const PAL = {
  nhai: { main: 0x1f9496, vest: 0x166e74, dark: 0x105259, helm: 0x1b8084, lite: 0x4cc4bc },
  min: { main: 0xd5762c, vest: 0xb25a1c, dark: 0x874317, helm: 0xdc8132, lite: 0xf0a458 },
  pha: { main: 0xab3a2b, vest: 0x8a2a1f, dark: 0x661c16, helm: 0x9c3122, lite: 0xc85844 },
  tia: { main: 0x9aaa3e, vest: 0x7c8c30, dark: 0x5a6824, helm: 0x8b9c36, lite: 0xbccc5a },
};
PAL.lai = PAL.sung = PAL.nhai;
PAL.day = PAL.y = PAL.pha;
const ROPE = 0xdfbd72, BRASS = 0xd0a548, CANVAS = 0xdccba4, REFLECT = 0xdfe8ea;
const SKIN = 0xc8946e, MASK = 0x464a54, GLOVE = 0x40424a, BOOT = 0x5c4330, SOLE = 0x2c2420, WEB = 0x454650;
const STEEL = 0x8e96a4, STEEL_L = 0xc4ccd6, STEEL_D = 0x565d6a, GLASS = 0x1c2a34, GLINT = 0x7f98a8, WOOD = 0x9a7244;

const ball = (r, a = 14, b = 10) => new T.SphereGeometry(r, a, b);
const cyl = (a, b, h, n = 20) => new T.CylinderGeometry(a, b, h, n);
const torus = (r, t, n = 28, m = 8) => new T.TorusGeometry(r, t, m, n);
const slab = (pts, depth, bev = .025) => {
  const g = new T.ExtrudeGeometry(new T.Shape(pts.map(p => new T.Vector2(...p))), { depth, bevelEnabled: bev > 0, bevelSize: bev, bevelThickness: bev, bevelSegments: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
};
const hex = (w, h, d, bev) => slab([[-w * .62, h], [w * .62, h], [w, h * .38], [w, -h * .5], [w * .52, -h], [-w * .52, -h], [-w, -h * .5], [-w, h * .38]], d, bev);
const caps = rings => {
  const mid = r => {
    const c = r.reduce((a, p) => a.map((v, i) => v + p[i] / r.length), [0, 0, 0]);
    return r.map(() => c);
  };
  return ringSkin([mid(rings[0]), ...rings, mid(rings.at(-1))]);
};
const arc = (a0, a1, n, section) => caps(Array.from({ length: n + 1 }, (_, i) => {
  const u = i / n, a = lerp(a0, a1, u), c = Math.cos(a), s = Math.sin(a);
  return section(u, a).map(([rx, y, rz = rx, zo = 0]) => [c * rx, y, s * rz + zo]);
}));
const band = (y0, y1, rx, rz, th, half, zo = 0, n = 24) => arc(PI / 2 - half, PI / 2 + half, n, () => [[rx, y0, rz, zo], [rx, y1, rz, zo], [rx - th, y1, rz - th, zo], [rx - th, y0, rz - th, zo]]);
const aim = (obj, dir, from = V(0, 1, 0)) => {
  obj.quaternion.setFromUnitVectors(from, dir.clone().normalize());
  return obj;
};

const hand = (k, g, p, dir, s, side) => {
  const q = k.grp(g, p.toArray(), [0, 0, 0], s);
  aim(q, dir, V(0, -1, 0));
  k.A(q, loft([[-.22, .055, .07, .03, 0, 2.6], [-.14, .085, .115, .02, 0, 3], [0, .095, .125, 0, 0, 3], [.12, .1, .11, 0, 0, 2.6]], 20), GLOVE);
  k.F(q, tube([V(-side * .04, .02, .1), V(-side * .09, -.07, .16), V(-side * .08, -.16, .14)], .042, { n: 8, seg: 8 }), GLOVE);
  for (const z of [-.05, .03]) k.N(q, new T.BoxGeometry(.02, .11, .012), SOLE, [side * .092, -.14, z]);
};

const grip = (k, g, p, axis, side, s = 1) => {
  const q = k.grp(g, p.toArray(), [0, 0, 0], s);
  aim(q, axis);
  k.A(q, cyl(.11, .105, .28, 12), GLOVE);
  for (let i = 0; i < 4; i++) k.F(q, torus(.108, .042, 18), GLOVE, [0, -.11 + i * .073, 0], { r: [PI / 2, 0, 0] });
  k.F(q, tube([V(side * .09, .1, .07), V(0, .14, .15), V(-side * .08, .08, .13)], .043, { n: 8, seg: 8 }), GLOVE);
};

const legs = (k, limb, c, b) => {
  for (const s of [-1, 1]) {
    const { thigh, shin, foot } = limb(s);
    const hip = V(s * .25, 2.22, -.02), knee = V(s * .34, 1.25, .04), ankle = V(s * .39, .42, .01);
    k.A(thigh, tube([hip, V(s * .31, 1.74, .03), knee], prof([[0, .24 * b], [.45, .232 * b], [1, .178 * b]]), { n: 18, seg: 18 }), c.main);
    k.A(shin, tube([knee, V(s * .365, .85, .0), ankle], prof([[0, .178 * b], [.3, .198 * b], [.72, .162 * b], [1, .19 * b]]), { n: 18, seg: 18 }), c.main);
    k.F(shin, torus(.158 * b, .06 * b, 24), c.main, [s * .388, .57, .012], { r: [PI / 2, 0, 0] });
    k.A(shin, hex(.14 * b, .19, .07), c.dark, [s * .342, 1.25, .165 * b + .02], { r: [-.06, s * .08, 0] });
    k.F(shin, hex(.075, .09, .03, .015), c.vest, [s * .342, 1.25, .165 * b + .085]);
    k.F(shin, torus(.185 * b, .022, 28, 6), WEB, [s * .345, 1.13, .03], { r: [PI / 2, 0, 0] });
    const px = s * (.31 + .215 * b);
    k.A(thigh, box(.13, .34, .27, .05), c.main, [px, 1.7, .02], { r: [0, 0, s * .11] });
    k.F(thigh, box(.155, .09, .29, .035), c.vest, [px + s * .012, 1.85, .02], { r: [0, 0, s * .11] });
    const boot = k.grp(foot, [s * .4, 0, .02], [0, s * .17, 0], b > 1 ? 1.06 : 1);
    k.A(boot, loft([[0, .19, .34, .11, 0, 3.4], [.09, .2, .355, .11, 0, 3.2], [.11, .17, .3, .1, 0, 3]], 28), SOLE);
    k.A(boot, loft([[.09, .18, .32, .11, 0, 3], [.2, .182, .29, .09, 0, 2.6], [.31, .172, .21, .02, 0, 2.4], [.55, .178, .19, 0, 0, 2.4], [.57, .15, .16, 0, 0, 2.4]], 28), BOOT);
    for (const [y, z] of [[.27, .3], [.36, .22], [.45, .205]]) k.F(boot, box(.19, .03, .04, .012), SOLE, [0, y, z]);
  }
};

const torso = (k, g, c, unit) => {
  const heavy = unit == 'min', w = heavy ? 1.1 : 1, d = heavy ? 1.2 : 1;
  k.A(g, loft([[2.02, .38, .25, 0, 0, 2.4], [2.18, .45, .29, 0, 0, 2.6], [2.34, .42, .27, 0, 0, 2.6], [2.62, .45, .28, 0, 0, 2.6], [2.95, .56, .32, 0, 0, 2.8], [3.16, .63, .31, 0, 0, 2.8], [3.3, .54, .26, 0, 0, 2.4], [3.4, .3, .21, -.01, 0, 2.2], [3.44, .13, .15, -.01, 0, 2]].map(([y, a, b, ...r]) => [y, a * w, b * d, ...r]), 44), c.main);
  k.A(g, loft([[2.2, .465 * w, .315 * d, 0, 0, 3], [2.36, .46 * w, .31 * d, 0, 0, 3]], 44), WEB);
  k.A(g, box(.17, .12, .07, .02), STEEL, [0, 2.28, .325 * d]);
  for (const a of [-1.05, -.55, .55, 1.05, 2.2, 3.14, 4.08]) {
    const q = k.grp(g, [Math.sin(a) * .47 * w, 2.19, Math.cos(a) * .33 * d], [0, a, 0]);
    k.A(q, box(.17, .25, .12, .045), c.vest, [0, 0, .015]);
    k.F(q, box(.18, .07, .13, .025), c.dark, [0, .1, .02]);
  }

  const fz = .33 * d;
  k.A(g, hex(.43 * w, .34, .14, .045), c.vest, [0, 2.83, fz - .02], { r: [-.04, 0, 0] });
  k.A(g, hex(.43 * w, .36, .13, .045), c.vest, [0, 2.83, -fz + .02]);
  k.A(g, loft([[2.46, .478 * w, .325 * d, 0, 0, 3.2], [2.7, .5 * w, .34 * d, 0, 0, 3.2]], 44), c.dark);
  for (const s of [-1, 1]) {
    k.A(g, tube([V(s * .27 * w, 3.1, fz + .02), V(s * .33, 3.34, .2 * d), V(s * .36, 3.42, -.03), V(s * .33, 3.34, -.22 * d), V(s * .27 * w, 3.1, -fz)], .078, { n: 10, seg: 20, flat: .55 }), c.vest);
    k.F(g, box(.15, .09, .07, .02), STEEL_D, [s * .29 * w, 3.12, fz + .08]);
  }
  for (const y of [2.99, 3.07]) k.N(g, box(.5 * w, .022, .02, .006), c.dark, [0, y, fz + .1]);
  for (const x of [-.235, 0, .235]) {
    k.A(g, box(.2, .34, .13, .04), c.main, [x * w, 2.66, fz + .1]);
    k.F(g, box(.215, .09, .145, .025), c.dark, [x * w, 2.82, fz + .1]);
    k.F(g, box(.045, .08, .02, .008), STEEL_D, [x * w, 2.77, fz + .18]);
  }
  k.A(g, box(.2, .26, .13, .04), STEEL_D, [.34 * w, 3.03, fz + .07]);
  k.F(g, box(.11, .05, .03, .01), GLASS, [.34 * w, 3.09, fz + .14]);
};

const arm = (k, g, c, s, elbow, wrist, unit) => {
  const b = unit == 'min' ? 1.2 : 1;
  const root = V(s * .5, 3.15, -.02), delt = V(s * (.74 + (b - 1) * .2), 3.03, -.01);
  k.A(g, tube([root, delt, delt.clone().lerp(elbow, .55).add(V(s * .02, 0, 0)), elbow], prof([[0, .19 * b], [.3, .215 * b], [.65, .18 * b], [1, .148 * b]]), { n: 18, seg: 22 }), c.main);
  const patch = delt.clone().lerp(elbow, .2).add(V(s * .19 * b, .03, 0));
  k.F(g, hex(.14, .17, .045, .02), c.vest, patch.toArray(), { r: [0, s * PI / 2, 0] }).rotateX(-.22);
  k.A(g, ball(.152 * b, 18, 12), c.main, elbow.toArray());
  k.A(g, hex(.11, .14, .06, .025), c.dark, elbow.clone().add(V(s * .14 * b, 0, -.04)).toArray(), { r: [0, s * 2.1, 0] });
  k.A(g, tube([elbow, elbow.clone().lerp(wrist, .45), wrist], prof([[0, .148 * b], [.35, .158 * b], [1, .108 * b]]), { n: 18, seg: 16 }), c.main);
  const f = wrist.clone().sub(elbow).normalize();
  aim(k.F(g, torus(.115 * b, .045, 22), GLOVE, wrist.clone().addScaledVector(f, -.02).toArray()), f, V(0, 0, 1));
  aim(k.F(g, torus(.158 * b, .026, 22), c.vest, elbow.clone().lerp(wrist, .28).toArray()), f, V(0, 0, 1));
};

const head = (k, g, c, unit) => {
  k.A(g, cyl(.135, .165, .24, 18), MASK, [0, 3.45, -.01]);
  k.A(g, loft([[3.45, .11, .12, .04, 0, 2.4], [3.54, .175, .18, .025, 0, 2.4], [3.66, .198, .2, .01, 0, 2.2], [3.8, .2, .2, 0, 0, 2.2]], 32), SKIN);
  k.A(g, loft([[3.44, .118, .135, .045, 0, 2.4], [3.52, .185, .195, .035, 0, 2.4], [3.575, .2, .212, .022, 0, 2.3], [3.585, .17, .18, .02, 0, 2.3]], 32), MASK);
  k.A(g, box(.05, .085, .06, .022), SKIN, [0, 3.6, .205]);
  k.A(g, band(3.615, 3.715, .225, .238, .03, 1.12), c.dark);
  k.F(g, band(3.632, 3.698, .236, .25, .012, .94), GLASS);
  k.N(g, band(3.672, 3.688, .24, .254, .008, .2), GLINT).rotateY(.45);

  const cap = [[3.72, .268, .3, -.015, 0, 2.2], [3.8, .272, .305, -.015, 0, 2.2], [3.89, .238, .27, -.02, 0, 2.2], [3.955, .155, .18, -.02, 0, 2.2], [3.98, .02, .03, -.02, 0, 2]];
  k.A(g, loft(cap, 44), c.helm);
  k.A(g, arc(PI / 2 + 1.2, PI / 2 + PI * 2 - 1.2, 30, u => {
    const low = 3.56 + .07 * Math.max(0, 1 - Math.sin(PI * u) * 2.2) + (Math.abs(u - .5) > .22 && Math.abs(u - .5) < .4 ? .07 : 0);
    return [[.27, low, .3, -.015], [.272, 3.74, .305, -.015], [.235, 3.74, .265, -.015], [.235, low, .265, -.015]];
  }), c.helm);
  k.F(g, loft([[3.718, .282, .316, -.015, 0, 2.2], [3.748, .282, .316, -.015, 0, 2.2]], 44), c.dark);
  for (const s of [-1, 1]) {
    k.F(g, box(.035, .045, .3, .012), STEEL_D, [s * .275, 3.78, -.03]);
    k.A(g, cyl(.092, .092, .09, 18), WEB, [s * .278, 3.6, -.02], { r: [0, 0, PI / 2] });
    k.F(g, torus(.06, .018, 18), STEEL_D, [s * .325, 3.6, -.02], { r: [0, PI / 2, 0] });
    k.F(g, tube([V(s * .26, 3.6, .05), V(s * .2, 3.47, .14), V(0, 3.43, .2)], .018, { n: 6, seg: 10 }), WEB);
  }
  k.A(g, box(.13, .085, .06, .018), STEEL_D, [0, 3.83, .3]);
  k.F(g, box(.05, .15, .045, .012), STEEL_D, [0, 3.91, .31], { r: [-.35, 0, 0] });
  k.F(g, box(.2, .05, .06, .015), STEEL_D, [0, 3.97, .27], { r: [-.5, 0, 0] });
  for (const x of [-.07, .07]) {
    const tubeG = k.grp(g, [x, 3.985, .235], [.95, 0, 0]);
    k.A(tubeG, cyl(.052, .052, .19, 14), STEEL_D);
    k.F(tubeG, cyl(.062, .062, .055, 14), WEB, [0, .11, 0]);
    k.N(tubeG, new T.CircleGeometry(.04, 14), GLASS, [0, .139, 0], { r: [-PI / 2, 0, 0] });
  }
};

const frog = (k, body, gear, c) => {
  for (const s of [-1, 1]) {
    const x = s * .36, z = -.6;
    k.A(gear, cyl(.215, .215, 1.2, 26), STEEL_L, [x, 2.86, z]);
    k.A(gear, new T.SphereGeometry(.215, 26, 10, 0, PI * 2, 0, PI / 2), STEEL_L, [x, 3.46, z]);
    k.A(gear, new T.SphereGeometry(.215, 26, 8, 0, PI * 2, PI / 2, PI / 2), STEEL_L, [x, 2.26, z], { s: [1, .5, 1] });
    for (const y of [2.5, 3.22]) k.F(gear, torus(.222, .032, 30), c.dark, [x, y, z], { r: [PI / 2, 0, 0] });
    k.A(gear, cyl(.065, .085, .2, 14), STEEL_D, [x, 3.72, z]);
    k.A(gear, torus(.075, .028, 16), c.lite, [x, 3.84, z], { r: [PI / 2, 0, 0] });
  }
  k.A(gear, tube([V(-.36, 3.72, -.6), V(0, 3.66, -.58), V(.36, 3.72, -.6)], .05, { n: 10, seg: 10 }), STEEL_D);
  k.A(gear, box(.62, 1.0, .18, .07), c.dark, [0, 2.86, -.45]);
  k.A(gear, tube([V(-.3, 3.72, -.58), V(-.52, 3.6, -.2), V(-.5, 3.42, .22), V(-.27, 3.2, .48), V(-.03, 3.27, .52)], .048, { n: 10, seg: 30 }), WEB);
  k.A(body, box(.4, .19, .09, .07), c.dark, [.02, 3.24, .47], { r: [-.12, 0, .05] });
  for (const x of [-.09, .11]) k.F(body, box(.165, .12, .03, .04), GLASS, [x, 3.24, .515], { r: [-.12, 0, .05] });
  k.N(body, box(.07, .018, .012, .004), GLINT, [-.12, 3.27, .535], { r: [0, 0, .5] });
  k.A(body, cyl(.07, .07, .12, 16), STEEL_D, [-.02, 3.08, .52], { r: [PI / 2, 0, 0] });
  for (const x of [-.33, .33]) k.A(body, box(.17, .17, .1, .03), STEEL, [x, 2.28, .36], { r: [0, x * .9, 0] });

  for (const s of [-1, 1]) {
    const fin = k.grp(gear, [s * .66, 2.24, -.06], [0, s * .3, s * .2]);
    k.A(fin, box(.11, .14, .09, .03), WEB, [0, .03, 0]);
    k.A(fin, loft([[-.4, .14, .095, 0, 0, 2.4], [-.2, .115, .1, 0, 0, 2.4], [-.02, .085, .07, 0, 0, 2.4], [0, .02, .02, 0, 0, 2]], 20), c.dark);
    k.A(fin, slab([[-.14, -.34], [.14, -.34], [.31, -1.36], [.2, -1.44], [0, -1.28], [-.2, -1.44], [-.31, -1.36]], .055, .02), c.dark);
    k.F(fin, slab([[-.07, -.42], [.07, -.42], [.13, -1.18], [-.13, -1.18]], .02, .008), c.lite, [0, 0, .048]);
    for (const e of [-1, 1]) k.F(fin, tube([V(e * .135, -.34, .02), V(e * .2, -.8, .045), V(e * .3, -1.37, .02)], .03, { n: 8, seg: 8 }), WEB);
  }

  const x = -1.08, z = .34;
  k.A(gear, tube([V(x - .02, 1.3, z), V(x + .03, 3.34, z - .02)], .068, { n: 12, seg: 4 }), STEEL_D);
  k.A(gear, ball(.085), STEEL, [x - .02, 1.3, z]);
  k.A(gear, cyl(.085, .085, .66, 16), c.vest, [x + .008, 2.84, z - .01], { r: [0, 0, -.025] });
  k.A(gear, cyl(.095, .095, .14, 16), STEEL, [x + .03, 3.32, z - .02]);
  k.A(gear, tube([V(x + .03, 3.36, z - .02), V(x + .05, 4.3, z - .03)], .03, { n: 8, seg: 2 }), STEEL_L);
  k.A(gear, new T.ConeGeometry(.095, .27, 4), STEEL_L, [x + .053, 4.42, z - .03], { r: [0, PI / 4, 0] });
  for (const s of [-1, 1]) k.F(gear, new T.ConeGeometry(.035, .2, 4), STEEL_L, [x + .05 + s * .075, 4.24, z - .03], { r: [0, 0, PI - s * .55] });
  for (const s of [-1, 1]) k.F(gear, tube([V(x + .03 + s * .06, 3.34, z), V(x + s * .155, 2.95, z + .02), V(x + s * .09, 2.42, z + .04)], .024, { n: 6, seg: 14 }), SOLE);
  k.A(gear, box(.1, .27, .11, .035), WEB, [x, 2.02, z - .12], { r: [.55, 0, 0] });
  k.A(gear, cyl(.11, .11, .1, 18), STEEL, [x + .1, 2.55, z + .03], { r: [0, 0, PI / 2] });
  k.F(gear, torus(.075, .022, 18), c.lite, [x + .155, 2.55, z + .03], { r: [0, PI / 2, 0] });
};

const eod = (k, body, gear, c, { limb, apron, arm }) => {
  k.A(body, arc(PI / 2 + .62, PI / 2 + PI * 2 - .62, 40, u => {
    const back = Math.sin(PI * u) ** .6, top = 3.52 + .16 * back;
    return [[.5, 3.22, .44], [.47, top - .05, .42], [.42, top, .38], [.36, top - .05, .33], [.3, 3.3, .27]];
  }), c.main);
  for (const s of [-1, 1]) k.F(body, tube([V(s * .28, 3.55, .34), V(s * .48, 3.42, .1), V(s * .47, 3.44, -.14)], .016, { n: 6, seg: 14 }), c.dark);
  k.A(body, slab([[-.34, 3.42], [.34, 3.42], [.45, 3.2], [.3, 2.98], [-.3, 2.98], [-.45, 3.2]], .12, .04), c.lite, [0, 0, .44]);
  for (const [y, w] of [[2.96, .5], [2.52, .48]]) k.A(body, tube([V(-w, y, .3), V(-w * .5, y, .52), V(0, y, .56), V(w * .5, y, .52), V(w, y, .3)], .062, { n: 10, seg: 24 }), c.main);
  for (const x of [-.4, .4]) k.F(body, box(.07, .5, .06, .02), WEB, [x, 2.74, .52]);
  k.A(apron, slab([[-.3, 2.24], [.3, 2.24], [.34, 1.78], [.2, 1.48], [-.2, 1.48], [-.34, 1.78]], .13, .045), c.vest, [0, 0, .4], { r: [-.04, 0, 0] });
  for (const y of [2.02, 1.76]) k.N(apron, box(.56, .025, .02, .006), c.dark, [0, y, .495]);
  for (const s of [-1, 1]) {
    const { shin } = limb(s);
    k.A(shin, hex(.19, .33, .11, .04), c.vest, [s * .37, .82, .2], { r: [.02, s * .12, -s * .04] });
    for (const y of [.66, .98]) k.F(shin, torus(.215, .03, 28, 6), WEB, [s * .37, y, .0], { r: [PI / 2, 0, 0] });
    for (const t of [.35, .66]) k.F(arm(s), torus(.19, .045, 26), c.main, [s * (.93 + .06 * t), lerp(2.45, 1.86, t), .02 + .08 * t], { r: [PI / 2, s * .12, 0] });
  }

  const glass = new T.Mesh(band(3.42, 3.82, .325, .365, .014, 1.12), new T.MeshBasicMaterial({ color: 0x9fd4e4, transparent: true, opacity: .26, depthWrite: false, side: T.DoubleSide }));
  body.add(glass);
  k.A(body, band(3.8, 3.865, .34, .385, .045, 1.2), STEEL_D);
  k.F(body, band(3.405, 3.435, .332, .372, .03, 1.14), STEEL_D);
  for (const s of [-1, 1]) {
    k.F(body, box(.07, .09, .09, .02), STEEL_D, [s * .31, 3.8, .14]);
    k.N(body, box(.016, .3, .012, .004), 0xe8f6fa, [-.2 + s * .03, 3.62, .312 + s * .004], { r: [0, -.6, -.35] });
  }

  const d = V(-1.34, .1, .84);
  k.A(gear, torus(.4, .065, 40, 10), STEEL_D, d.toArray(), { r: [PI / 2, 0, 0] });
  k.A(gear, torus(.22, .04, 32, 8), c.lite, d.toArray(), { r: [PI / 2, 0, 0] });
  for (const r of [0, PI / 2]) k.F(gear, box(.78, .035, .07, .012), STEEL, d.toArray(), { r: [0, r + PI / 4, 0] });
  k.A(gear, cyl(.075, .1, .13, 14), STEEL_D, [d.x, .16, d.z]);
  k.A(gear, tube([V(d.x, .2, d.z), V(-1.2, 1.25, .62), V(-1.08, 2.14, .38), V(-1.02, 2.52, .2)], .046, { n: 10, seg: 24, tension: .2 }), STEEL_L);
  k.A(gear, box(.2, .34, .16, .045), c.dark, [-1.15, 1.66, .5], { r: [-.3, 0, -.08] });
  k.F(gear, box(.13, .1, .02, .012), GLASS, [-1.155, 1.73, .585], { r: [-.3, 0, -.08] });
  for (const x of [-1.19, -1.11]) k.F(gear, cyl(.028, .028, .03, 10), STEEL_L, [x, 1.59, .57], { r: [PI / 2 - .3, 0, 0] });
  k.A(gear, coil(V(d.x + .02, .28, d.z - .02), V(-1.17, 1.46, .57), .066, 9, .015), SOLE);
  k.A(gear, torus(.14, .04, 22, 8), WEB, [-1.02, 2.5, .19], { r: [PI / 2 + .4, 0, 0] });
};

const breach = (k, body, gear, c) => {
  const x0 = .98, z0 = .72, R = 1.55, half = Math.asin(.57 / R);
  const sheet = (y0, y1, lift, th, chamfer) => caps(Array.from({ length: 17 }, (_, i) => {
    const u = i / 16, a = lerp(-half, half, u), e = Math.max(0, Math.abs(2 * u - 1) - .68) / .32 * chamfer;
    const n = [Math.sin(a), Math.cos(a)], p = (y, d) => [x0 + n[0] * (R + d), y, z0 - R + n[1] * (R + d)];
    return [p(y0 + e * .8, lift), p(y1 - e, lift), p(y1 - e, lift - th), p(y0 + e * .8, lift - th)];
  }));
  k.A(gear, sheet(.52, 3.16, 0, .09, .24), c.vest);
  k.F(gear, sheet(1.28, 1.4, .032, .04, 0), c.dark);
  k.F(gear, sheet(2.2, 2.32, .032, .04, 0), c.dark);
  k.A(gear, box(.62, .29, .06, .025), STEEL_D, [x0, 2.72, z0 + .015]);
  k.F(gear, box(.49, .17, .03, .02), GLASS, [x0, 2.72, z0 + .052]);
  k.N(gear, box(.13, .022, .012, .004), GLINT, [x0 - .1, 2.75, z0 + .07], { r: [0, 0, .5] });
  for (const s of [-1, 1]) for (const y of [.8, 1.34, 1.8, 2.26, 2.92]) {
    const a = s * half * .86;
    k.F(gear, ball(.04, 10, 8), STEEL_L, [x0 + Math.sin(a) * (R + (y == 1.34 || y == 2.26 ? .04 : .008)), y, z0 - R + Math.cos(a) * (R + (y == 1.34 || y == 2.26 ? .04 : .008))]);
  }

  const from = V(.66, 1.42, -.6), to = V(-.82, 3.9, -.6), u = to.clone().sub(from).normalize();
  k.A(gear, tube([from, to], .068, { n: 10, seg: 2 }), WOOD);
  k.A(gear, ball(.09), STEEL_D, from.toArray());
  const h = aim(k.grp(gear, to.toArray()), u);
  k.A(h, cyl(.19, .19, .62, 8), STEEL, [0, .04, 0], { r: [0, 0, PI / 2] });
  for (const s of [-1, 1]) {
    k.A(h, cyl(.24, .24, .16, 8), STEEL_D, [s * .35, .04, 0], { r: [0, 0, PI / 2] });
    k.F(h, cyl(.15, .19, .06, 8), STEEL_L, [s * .46, .04, 0], { r: [0, 0, -s * PI / 2] });
  }
  k.F(h, cyl(.1, .1, .2, 10), STEEL_D, [0, -.2, 0]);
  k.A(body, tube([V(-.4, 3.38, .26), V(-.2, 3.05, .46), V(.14, 2.68, .53), V(.42, 2.4, .42)], .055, { n: 8, seg: 16, flat: .4 }), WEB);
  for (const [x, y] of [[-.5, 2.02], [-.4, 2.0]]) k.A(gear, cyl(.07, .07, .3, 12), STEEL_D, [x, y, .34]);
};

const leafShape = slab([[0, 0], [.066, -.075], [.052, -.18], [0, -.29], [-.052, -.18], [-.066, -.075]], .014, 0);

const sniper = (k, body, gear, c) => {
  const r = rand(77);
  const greens = [c.lite, c.main, c.vest, c.dark, 0xc2a85c];
  const leaf = (parent, p, n, hang, size) => {
    const y = hang.clone().normalize().negate();
    const z = n.clone().addScaledVector(y, -n.dot(y)).normalize();
    const color = greens[r() < .08 ? 4 : Math.floor(r() * 4)];
    const m = (r() < .4 ? k.F : k.N)(parent, leafShape, color, p.toArray());
    m.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(y.clone().cross(z), y, z));
    m.rotateY((r() - .5) * 1.1);
    m.rotateZ((r() - .5) * .7);
    m.scale.setScalar(size);
    return m;
  };
  const ROWS = [[3.42, .34, .3, .8], [3.27, .78, .4, .66], [2.85, .93, .5, .92], [2.3, .86, .56, 1.12], [1.7, .9, .62, 1.22], [1.2, .95, .68, 1.3]];
  const atRow = t => {
    const i = Math.min(ROWS.length - 2, Math.floor(t * (ROWS.length - 1))), f = t * (ROWS.length - 1) - i;
    return ROWS[i].map((v, j) => lerp(v, ROWS[i + 1][j], f));
  };
  const surface = (u, t, out = 0) => {
    const [y, rx, rz, gap] = atRow(t), a = PI / 2 + gap + u * (PI * 2 - gap * 2);
    const fold = 1 + .06 * Math.sin(u * 37) * t;
    return V(Math.cos(a) * (rx * fold + out), y, Math.sin(a) * (rz * fold + out) - .06);
  };
  k.A(gear, caps(Array.from({ length: 49 }, (_, i) => {
    const u = i / 48, rows = [0, .2, .4, .6, .8, 1];
    const low = t => t == 1 ? (r() - .5) * .22 : 0;
    const outer = rows.map(t => { const p = surface(u, t); return [p.x, p.y + low(t), p.z]; });
    const inner = [...rows].reverse().map(t => { const p = surface(u, t, -.045); return [p.x, p.y + .02, p.z]; });
    return [...outer, ...inner];
  })), c.dark);
  for (let j = 0; j < 12; j++) {
    const t = (j + .25) / 11.6, count = Math.round(lerp(18, 34, Math.min(1, t * 2)));
    for (let i = 0; i < count; i++) {
      const u = (i + (j % 2) * .5 + (r() - .5) * .5) / count;
      if (u < -.01 || u > 1.01) continue;
      const p = surface(u, Math.min(1, t + (r() - .5) * .04), .03);
      const n = V(p.x, .25, p.z + .06).normalize();
      leaf(gear, p, n, V(n.x * .3, -1, n.z * .3), .85 + r() * .55);
    }
  }
  for (const s of [-1, 1]) for (let i = 0; i < 16; i++) {
    const a = r() * PI, x = s * (.42 + r() * .42);
    const y = 3.34 - Math.max(0, Math.abs(x) - .5) * .55 + Math.sin(a) * .04;
    leaf(gear, V(x, y, -.05 + Math.cos(a) * .3), V(s * .4, .8, Math.cos(a)), V(s * .5, -.8, Math.cos(a) * .7), .7 + r() * .45);
  }
  for (let i = 0; i < 34; i++) {
    const a = PI / 2 + .95 + r() * (PI * 2 - 1.9), h = r();
    const y = lerp(3.72, 3.94, h), R = lerp(.29, .17, h);
    leaf(gear, V(Math.cos(a) * R, y, Math.sin(a) * R * 1.12 - .02), V(Math.cos(a), .6, Math.sin(a)), V(Math.cos(a) * .7, -.8, Math.sin(a) * .7), .5 + r() * .35);
  }
  k.A(gear, arc(PI / 2 + 1.25, PI / 2 + PI * 2 - 1.25, 26, u => {
    const d = Math.sin(PI * u);
    return [[.34, 3.62 - d * .12, .36, -.08], [.33, 3.74, .37, -.1], [.3, 3.6, .33, -.07], [.4, 3.34, .36, -.06], [.44, 3.36, .42, -.07]];
  }), c.vest);

  const from = V(1.02, 1.36, -.86), to = V(-1.04, 4.42, -.86), axis = to.clone().sub(from).normalize();
  const gun = aim(k.grp(gear, from.toArray()), axis);
  k.A(gun, slab([[-.2, 0], [.11, 0], [.1, .98], [-.08, .98], [-.07, .62]], .11, .025), WOOD);
  k.F(gun, box(.33, .09, .14, .03), WEB, [-.05, .03, 0]);
  k.A(gun, box(.22, .8, .17, .04), STEEL_D, [.01, 1.36, 0]);
  k.A(gun, box(.14, .26, .11, .03), STEEL_D, [-.17, 1.34, 0], { r: [0, 0, .16] });
  k.A(gun, box(.17, .78, .15, .045), c.dark, [.015, 2.13, 0]);
  k.A(gun, cyl(.052, .062, 1.02, 14), STEEL, [.015, 3.0, 0]);
  k.A(gun, cyl(.092, .092, .26, 8), STEEL_D, [.015, 3.56, 0]);
  for (const s of [-1, 1]) k.F(gun, cyl(.022, .022, .62, 8), STEEL_D, [.015 + s * .085, 2.62, .05]);
  k.A(gun, cyl(.068, .068, .66, 14), STEEL_D, [.21, 1.58, 0]);
  for (const [y, R] of [[1.22, .092], [1.95, .108]]) k.A(gun, cyl(R, R, .16, 16), STEEL_D, [.21, y, 0]);
  k.N(gun, new T.CircleGeometry(.085, 16), GLINT, [.21, 2.035, 0], { r: [-PI / 2, 0, 0] });
  for (const y of [1.4, 1.76]) k.F(gun, box(.09, .07, .07, .015), STEEL, [.13, y, 0]);
  k.A(body, tube([V(-.4, 3.38, .26), V(-.2, 3.05, .46), V(.14, 2.68, .53), V(.45, 2.36, .4)], .058, { n: 8, seg: 16, flat: .4 }), WOOD);
  for (const s of [-1, 1]) k.A(gear, cyl(.075, .085, .22, 14), STEEL_D, [-.28 + s * .085, 2.98, .55]);
  k.F(gear, box(.1, .08, .08, .02), WEB, [-.28, 3.0, .55]);
};

const driver = (k, body, gear, c) => {
  for (const s of [-1, 1]) {
    k.A(body, loft([[2.3, .2, .1, .37, s * .25, 3.4], [2.46, .255, .19, .39, s * .26, 3], [3.0, .275, .2, .37, s * .27, 3], [3.22, .2, .12, .3, s * .28, 3]], 30), c.lite);
    k.A(body, tube([V(s * .33, 3.14, .42), V(s * .46, 3.44, .18), V(s * .48, 3.46, -.12), V(s * .36, 3.16, -.44)], .13, { n: 12, seg: 22, flat: .6 }), c.lite);
    k.N(body, box(.36, .055, .02, .006), REFLECT, [s * .27, 3.04, .575]);
  }
  k.A(body, loft([[2.34, .52, .14, -.4, 0, 3.4], [2.6, .57, .19, -.4, 0, 3.2], [3.2, .58, .18, -.38, 0, 3.2], [3.34, .46, .1, -.34, 0, 3]], 36), c.lite);
  for (const y of [2.5, 2.8]) {
    k.A(body, box(1.06, .075, .05, .015), WEB, [0, y, .575]);
    k.F(body, box(.15, .12, .05, .015), STEEL_L, [0, y, .61]);
  }
  k.A(body, arc(PI / 2 + .72, PI / 2 + PI * 2 - .72, 40, u => {
    const back = Math.sin(PI * u) ** .6, top = 3.5 + .36 * back;
    return [[.54, 3.24, .47], [.6, top - .09, .52], [.5, top, .44], [.37, top - .07, .33], [.33, 3.3, .29]];
  }), c.lite);

  k.A(body, band(3.595, 3.745, .252, .27, .05, 1.2), WEB);
  for (const x of [-.108, .108]) {
    k.F(body, box(.185, .12, .04, .045), STEEL_L, [x, 3.668, .274], { r: [0, x * 2.6, 0] });
    k.N(body, box(.145, .082, .012, .03), GLASS, [x * 1.04, 3.668, .299], { r: [0, x * 2.6, 0] });
    k.N(body, box(.06, .016, .01, .004), REFLECT, [x - .02, 3.69, .31], { r: [0, x * 2.6, .5] });
  }

  const from = V(-.74, 1.7, -.7), to = V(.8, 3.54, -.7), u = to.clone().sub(from).normalize();
  k.A(gear, tube([from, to], .072, { n: 10, seg: 2 }), WOOD);
  aim(k.A(gear, cyl(.07, .07, .34, 10), WEB, from.toArray()), V(u.y, -u.x, 0));
  const blade = aim(k.grp(gear, to.toArray()), u);
  k.A(blade, slab([[-.09, -.04], [.09, -.04], [.28, .36], [.3, .98], [.18, 1.14], [-.18, 1.14], [-.3, .98], [-.28, .36]], .09, .02), 0xc29a5c);
  for (const z of [-.062, .062]) {
    k.F(blade, box(.54, .17, .02, .006), c.lite, [0, .83, z]);
    k.F(blade, box(.05, .5, .03, .008), WOOD, [0, .28, z]);
  }

  const mid = V(-1.12, 1.56, .34), n = V(-.45, 0, .9).normalize();
  for (let i = 0; i < 4; i++) {
    const ring = aim(k.grp(body, mid.clone().addScaledVector(n, (i - 1.5) * .06).toArray()), n, V(0, 0, 1));
    k.A(ring, torus(.37 - (i % 2) * .035, .042, 36), ROPE);
  }
  for (const y of [.3, -.3]) k.F(body, box(.17, .08, .3, .025), WEB, [mid.x, mid.y + y * 1.18, mid.z], { r: [0, -.46, 0] });
  k.A(body, tube([V(mid.x - .03, 1.2, mid.z), V(mid.x - .1, .95, mid.z + .06), V(mid.x - .06, .72, mid.z + .08)], .042, { n: 8, seg: 10 }), ROPE);
  k.A(body, ball(.085), ROPE, [mid.x - .06, .68, mid.z + .08]);
};

const rounds = (k, g, way, step = .088) => {
  const curve = new T.CatmullRomCurve3(way), count = Math.floor(curve.getLength() / step);
  k.A(g, tube(way, .028, { n: 6, seg: count * 2, flat: .5 }), SOLE);
  for (let i = 0; i <= count; i++) {
    const t = i / count, p = curve.getPointAt(t), along = curve.getTangentAt(t);
    const out = V(p.x, 0, p.z).normalize();
    const axis = along.clone().cross(out).normalize();
    aim(k.F(g, cyl(.037, .037, .19, 8), BRASS, p.toArray()), axis);
    aim(k.N(g, new T.ConeGeometry(.033, .075, 8), STEEL_D, p.clone().addScaledVector(axis, .128).toArray()), axis);
  }
};

const gunner = (k, body, gear, c) => {
  for (const s of [-1, 1]) {
    k.A(body, slab([[s * .05, 2.46], [s * .46, 2.46], [s * .5, 3.02], [s * .4, 3.32], [s * .2, 3.32], [s * .05, 3.04]], .06, .025), c.lite, [0, 0, .515]);
    k.N(body, box(.3, .05, .02, .006), REFLECT, [s * .27, 2.58, .575]);
  }
  k.A(body, slab([[-.46, 2.46], [.46, 2.46], [.5, 3.02], [.4, 3.34], [-.4, 3.34], [-.5, 3.02]], .06, .025), c.lite, [0, 0, -.5]);
  for (const y of [2.66, 2.98]) k.F(body, box(.92, .06, .03, .01), WEB, [0, y, -.555]);

  const R = V(.9, 2.12, .66), M = V(-1.86, 2.66, .98), u = M.clone().sub(R).normalize();
  const up = V(0, 1, 0).addScaledVector(u, -u.y).normalize(), side = u.clone().cross(up);
  const gun = k.grp(gear, R.toArray());
  gun.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(side, u, up));
  k.A(gun, cyl(.145, .16, .14, 8), WEB, [0, -.02, 0]);
  k.A(gun, cyl(.075, .075, .16, 8), STEEL_D, [0, .12, 0]);
  k.A(gun, cyl(.13, .135, .92, 6), STEEL_D, [0, .66, 0]);
  for (const y of [.3, .64, .98]) k.F(gun, torus(.137, .024, 6, 6), STEEL, [0, y, 0], { r: [PI / 2, 0, 0] });
  k.A(gun, cyl(.062, .062, 1.5, 14), STEEL, [0, 1.86, 0]);
  for (let i = 0; i < 6; i++) k.A(gun, cyl(.125, .125, .06, 16), STEEL_D, [0, 1.32 + i * .17, 0]);
  k.A(gun, cyl(.12, .07, .2, 12), STEEL_D, [0, 2.66, 0]);
  k.F(gun, torus(.11, .025, 18), STEEL_L, [0, 2.77, 0], { r: [PI / 2, 0, 0] });
  k.A(gun, tube([V(0, .86, .11), V(0, .9, .29), V(0, 1.28, .29), V(0, 1.32, .11)], .035, { n: 8, seg: 20, tension: .1 }), STEEL_L);
  k.A(gun, box(.09, .1, .25, .03), WEB, [0, .4, -.2], { r: [.25, 0, 0] });
  k.F(gun, torus(.09, .018, 18), STEEL_D, [0, .6, -.15], { r: [0, PI / 2, 0] });
  k.A(gun, box(.3, .34, .28, .06), c.dark, [0, .92, -.24]);
  k.F(gun, box(.32, .05, .3, .012), STEEL_L, [0, .92, -.24]);
  k.F(gun, torus(.075, .02, 18), STEEL_L, [0, 1.14, .2], { r: [PI / 2, 0, 0] });

  rounds(k, gear, [V(.02, 2.14, .8), V(.3, 2.5, .72), V(.46, 3.0, .56), V(.5, 3.42, .26), V(.46, 3.47, -.14), V(.24, 3.05, -.48), V(-.14, 2.66, -.5), V(-.42, 2.3, -.45)]);
  rounds(k, gear, [V(-.3, 2.98, -.48), V(-.48, 3.42, -.18), V(-.48, 3.47, .18), V(-.45, 3.08, .56), V(-.34, 2.66, .62), V(-.16, 2.4, .66)]);
  rounds(k, gear, [V(.0, 2.02, .86), V(.16, 1.62, .82), V(.32, 1.34, .7), V(.5, 1.5, .5), V(.55, 1.96, .42)]);
};

const climber = (k, body, gear, c, { limb }) => {
  k.A(body, loft([[2.06, .5, .34, 0, 0, 2.8], [2.2, .52, .36, 0, 0, 2.8]], 40), c.dark);
  for (const s of [-1, 1]) {
    k.A(limb(s).thigh, torus(.262, .05, 30), WEB, [s * .305, 1.72, .025], { r: [PI / 2 - .08, -s * .1, 0] });
    k.A(body, tube([V(s * .2, 2.1, .36), V(s * .3, 1.92, .34), V(s * .33, 1.74, .29)], .04, { n: 8, seg: 8, flat: .5 }), WEB);
    k.F(body, torus(.055, .019, 18), STEEL, [s * .36, 2.05, .39], { r: [0, 0, s * .4] });
  }
  k.F(body, torus(.075, .026, 20), STEEL_L, [0, 2.02, .41]);
  for (const x of [-.56, -.66]) k.F(body, torus(.085, .024, 18), STEEL, [x, 2.0, .12], { r: [0, .9, 0] });

  const way = [V(-.54, 3.5, .06), V(-.34, 3.12, .56), V(.08, 2.66, .66), V(.5, 2.28, .52), V(.68, 2.1, .06), V(.46, 2.34, -.42), V(.02, 2.84, -.5), V(-.38, 3.26, -.42), V(-.54, 3.5, .06)];
  for (let i = 0; i < 5; i++) {
    const o = V(.7, .7, 0).multiplyScalar((i - 2) * .066);
    k.A(gear, tube(way.map((p, j) => p.clone().add(o).addScaledVector(V(p.x * .3, 0, p.z), (i % 2) * .09 + (j % 2) * .015)), .043, { n: 8, seg: 56 }), ROPE);
  }
  for (const [p, q] of [[way[2], way[1]], [way[3], way[2]]]) {
    const at = p.clone().lerp(q, .45), along = q.clone().sub(p).normalize();
    aim(k.A(gear, torus(.19, .035, 24), c.dark, at.clone().add(V(0, 0, .02)).toArray()), along, V(0, 0, 1));
  }

  const x = 1.27, z = .4;
  k.A(gear, tube([V(x, 2.72, z), V(x, 4.08, z)], .055, { n: 10, seg: 2 }), STEEL_L);
  k.A(gear, torus(.11, .035, 22), STEEL_L, [x, 2.62, z]);
  k.A(gear, cyl(.1, .075, .2, 12), STEEL_D, [x, 4.08, z]);
  for (const a of [-.15, 1.95, PI + .15]) {
    const at = (r, y) => V(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    k.A(gear, tube([at(0, 4.08), at(.2, 4.22), at(.42, 4.14), at(.5, 3.9), at(.46, 3.7)], prof([[0, .072], [.6, .058], [1, .006]]), { n: 10, seg: 22 }), STEEL_L);
  }
  k.A(gear, tube([V(x, 2.52, z), V(1.34, 2.12, .34), V(1.16, 1.78, .16), V(.9, 1.9, -.12), V(.68, 2.1, .04)], .036, { n: 8, seg: 30 }), ROPE);

  const holster = k.grp(limb(1).thigh, [.62, 1.6, .25], [0, .25, .1], 1.25);
  k.A(holster, loft([[-.3, .075, .09, .02, 0, 3], [.0, .11, .11, 0, 0, 3], [.16, .12, .12, 0, 0, 3]], 20), WEB);
  k.A(holster, box(.1, .2, .13, .03), STEEL, [.01, .25, -.01], { r: [-.3, 0, 0] });
  k.F(holster, box(.11, .08, .2, .02), STEEL_L, [.01, .17, .02]);
  for (const y of [1.74, 1.47]) k.F(limb(1).thigh, torus(.235, .028, 28), WEB, [.335, y, .02], { r: [PI / 2, .08, 0] });
};

const medic = (k, body, gear, c) => {
  const z = -.74;
  k.A(gear, box(1.38, 1.46, .58, .09), c.vest, [0, 3.06, z]);
  k.A(gear, box(1.43, .28, .63, .08), c.lite, [0, 3.72, z]);
  for (const y of [2.72, 3.2]) k.F(gear, box(1.4, .085, .6, .02), REFLECT, [0, y, z]);
  for (const s of [-1, 1]) {
    k.A(gear, box(.18, .62, .42, .06), c.dark, [s * .76, 2.76, z]);
    k.F(gear, box(.2, .12, .44, .035), c.lite, [s * .765, 3.06, z]);
    k.A(body, tube([V(s * .36, 3.34, -.42), V(s * .4, 3.5, -.08), V(s * .42, 3.36, .26), V(s * .42, 2.9, .5), V(s * .46, 2.38, .36)], .068, { n: 10, seg: 30, flat: .5 }), WEB);
  }
  k.F(body, box(.86, .07, .04, .012), WEB, [0, 2.9, .57]);
  k.F(body, box(.14, .11, .05, .015), STEEL_L, [0, 2.9, .595]);

  const roll = V(0, 3.99, -.8);
  k.A(gear, cyl(.19, .19, 2.02, 18), CANVAS, roll.toArray(), { r: [0, 0, PI / 2] });
  for (const s of [-1, 1]) {
    for (const [dy, dz] of [[.13, .1], [-.11, -.13]]) {
      k.A(gear, tube([V(s * .3, roll.y + dy, roll.z + dz), V(s * 1.46, roll.y + dy, roll.z + dz)], .05, { n: 8, seg: 2 }), STEEL_L);
      k.A(gear, cyl(.074, .074, .24, 10), WEB, [s * 1.42, roll.y + dy, roll.z + dz], { r: [0, 0, PI / 2] });
    }
    k.F(gear, torus(.2, .035, 24), c.dark, [s * .62, roll.y, roll.z], { r: [0, PI / 2, 0] });
    k.N(gear, torus(.1, .016, 18), c.dark, [s * 1.015, roll.y, roll.z], { r: [0, PI / 2, 0] });
  }

  const bag = k.grp(body, [-1.13, 1.17, .28], [0, .28, 0]);
  k.A(bag, slab([[-.3, 0], [.3, 0], [.36, .08], [.36, .38], [.24, .5], [-.24, .5], [-.36, .38], [-.36, .08]], .32, .05), CANVAS);
  k.A(bag, box(.66, .07, .42, .02), c.dark, [0, .035, 0]);
  for (const x of [-.19, .19]) {
    k.F(bag, box(.07, .5, .43, .015), c.vest, [x, .26, 0]);
    k.F(bag, box(.09, .07, .06, .012), STEEL_L, [x, .34, .22]);
  }
  k.A(bag, tube([V(-.19, .52, 0), V(-.12, .66, 0), V(.12, .66, 0), V(.19, .52, 0)], .038, { n: 8, seg: 14 }), WEB);
};

const HELD = {
  nhai: { [-1]: p => [p, V(0, 1, 0)] },
  min: { [-1]: p => [p, V(0, 1, -.2)] },
  lai: { [-1]: () => [V(-1.11, 1.96, .33), V(.9, 0, .45)] },
  sung: { [-1]: () => [V(-.19, 2.6, .76), V(-.97, .2, .12)], 1: () => [V(.52, 2.02, .72), V(-.25, 1, 0)] },
  day: { 1: () => [V(1.27, 3.13, .4), V(0, 1, 0)] },
  y: { [-1]: () => [V(-1.12, 1.83, .28), V(.96, 0, -.28)] },
};

const POSE = {
  lai: s => s < 0 ? [V(-1.02, 2.52, -.02), V(-1.12, 2.14, .28)] : POSE.rest(s),
  sung: s => s < 0 ? [V(-1.02, 2.54, .06), V(-.42, 2.68, .64)] : [V(1.1, 2.46, -.12), V(.66, 2.12, .56)],
  day: s => s < 0 ? POSE.rest(s) : [V(1.14, 2.54, .02), V(1.24, 2.98, .36)],
  y: s => s < 0 ? [V(-1.0, 2.5, -.02), V(-1.1, 2.04, .24)] : POSE.rest(s),
  rest: s => [V(s * .9, 2.46, -.04), V(s * .97, 1.88, .07)],
  nhai: s => s < 0 ? [V(-.98, 2.5, -.04), V(-1.06, 2.2, .26)] : [V(.9, 2.46, -.04), V(.97, 1.88, .07)],
  min: s => s < 0 ? [V(-1.0, 2.54, -.06), V(-1.05, 2.2, .3)] : [V(.98, 2.48, -.04), V(1.07, 1.88, .07)],
  pha: s => s < 0 ? [V(-.9, 2.46, -.04), V(-.97, 1.88, .07)] : [V(.94, 2.5, .02), V(.94, 2.14, .38)],
  tia: s => POSE.rest(s),
};

const HIP = [.25, 2.22, -.02], KNEE = [.34, 1.25, .04], FOOT = [.39, .42, .01], SHOULDER = [.5, 3.15, -.02], APRON = [0, 2.2, .34];
const STILL = { nhai: [-1], min: [-1], pha: [1], tia: [], lai: [-1], sung: [-1, 1], day: [1], y: [-1] };

export function operator(unit, px = 5) {
  const root = new T.Group(), k = kit(px), c = PAL[unit], torsoGroup = k.grp(root), apron = k.grp(torsoGroup);
  const b = { torso: torsoGroup, apron, arm: [-1, 1].map(() => k.grp(torsoGroup)), leg: [-1, 1].map(() => ({ thigh: k.grp(root), shin: k.grp(root), foot: k.grp(root) })) };
  const side = s => s < 0 ? 0 : 1, limb = s => b.leg[side(s)], armOf = s => STILL[unit].includes(s) ? torsoGroup : b.arm[side(s)];
  legs(k, limb, c, unit == 'min' ? 1.24 : 1);
  torso(k, torsoGroup, c, unit);
  head(k, torsoGroup, c, unit);
  for (const s of [-1, 1]) {
    const [elbow, wrist] = POSE[unit](s), g = armOf(s);
    arm(k, g, c, s, elbow, wrist, unit);
    const down = wrist.clone().sub(elbow).normalize();
    const held = HELD[unit]?.[s];
    if (held) grip(k, g, ...held(wrist.clone().addScaledVector(down, .14)), s, 1.1);
    else hand(k, g, wrist.clone().addScaledVector(down, .2), down, unit == 'min' ? 1.18 : 1.08, s);
  }
  ({ nhai: frog, min: eod, pha: breach, tia: sniper, lai: driver, sung: gunner, day: climber, y: medic })[unit](k, torsoGroup, torsoGroup, c, { limb, apron, arm: armOf });
  root.userData.joints = { b, HIP, KNEE, FOOT, ARM: SHOULDER, APRON, hip: HIP[1], size: 1, reach: .6, top: 4.95, tall: 4.6, look: 3.12 };
  return root;
}
