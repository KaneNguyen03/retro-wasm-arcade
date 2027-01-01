import { PI, S2, T, ball, box, cyl, kit, tor } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';
import { FAN, WALL, place } from './view.js';

const PLASTER = 0x8fb0c4, DADO = 0x5f86a0, WOOD = 0xa8693c, DARK = 0x6b4128, FLOOR = 0xb0603f, SEAM = 0x8a4630;
const CREAM = 0xfff3d6, RED = 0xd9574a, GREEN = 0x5fa06a, CLOTH = 0xe7a64a, BAMBOO = 0xd8b266, TIN = 0xb9c4cc, MOON = 0xfff2c4;
const LOW = -1.3, TOP = 7.7, LONG = 20;
export const NIGHT = 0x131a33, DAWN = 0xf6b98a;

function shell(k, g) {
  k.N(g, box(LONG, TOP - LOW, .2, .01), PLASTER, [0, (TOP + LOW) / 2, WALL - .1]);
  k.N(g, box(LONG, 1.5, .06, .01), DADO, [0, LOW + .75, WALL + .02]);
  k.F(g, box(LONG, .1, .12, .02), WOOD, [0, LOW + 1.55, WALL + .04]);
  k.N(g, box(LONG, .2, 9, .01), FLOOR, [0, LOW - .1, WALL + 4.5]);
  for (let z = 0; z < 7; z++) k.N(g, box(LONG, .008, .03, .002), SEAM, [0, LOW + .004, WALL + .9 + z]);
  for (let x = -9; x <= 9; x++) k.N(g, box(.03, .008, 8, .002), SEAM, [x + .5, LOW + .004, WALL + 4]);
  k.F(g, box(LONG, .34, .5, .04), DARK, [0, TOP, WALL + .2]);
  k.N(g, box(LONG, 5, .1, .01), DARK, [0, TOP + 2.6, WALL - .1]);
  for (let x = -9; x <= 9; x += 1.5) k.F(g, box(.2, 4.6, .24, .03), WOOD, [x, TOP + 2.4, WALL + .1]);
  for (const s of S2) k.F(g, box(.3, TOP - LOW, .3, .04), DARK, [s * 3.35, (TOP + LOW) / 2, WALL + .1]);
}

function frame(k, g) {
  const q = k.grp(g, [-.92, 4.58, WALL]);
  for (const s of S2) {
    k.F(q, box(.12, 1.5, .16, .02), WOOD, [s * .62, 0, .06]);
    k.F(q, box(1.36, .12, .16, .02), WOOD, [0, s * .72, .06]);
  }
  for (const x of [-.3, 0, .3]) k.F(q, cyl(.025, .025, 1.4, 8), DARK, [x, 0, .08]);
  k.F(q, box(1.5, .08, .3, .02), WOOD, [0, -.8, .14]);
}

function things(k, g) {
  const calendar = k.grp(g, [.95, 5.05, WALL + .03]);
  k.F(calendar, box(.56, .78, .04, .02), CREAM);
  k.N(calendar, box(.56, .2, .05, .02), RED, [0, .29, .005]);
  for (let i = 0; i < 9; i++) k.N(calendar, box(.09, .07, .02, .01), i == 4 ? RED : DADO, [(i % 3 - 1) * .16, .08 - (i - i % 3) / 3 * .14, .025]);
  const clock = k.grp(g, [2.3, 4.45, WALL + .05]);
  k.F(clock, cyl(.34, .34, .08, 24), RED, [0, 0, 0], { r: [PI / 2, 0, 0] });
  k.N(clock, cyl(.27, .27, .1, 24), CREAM, [0, 0, 0], { r: [PI / 2, 0, 0] });
  k.N(clock, box(.03, .2, .02, .005), DARK, [0, .08, .06]);
  k.N(clock, box(.14, .03, .02, .005), DARK, [.06, 0, .06]);
  const shirt = k.grp(g, [-2.2, 2.75, WALL + .12]);
  k.F(shirt, cyl(.04, .04, .2, 8), DARK, [0, .52, -.02], { r: [PI / 2, 0, 0] });
  k.F(shirt, box(.56, .74, .1, .05), CREAM, [0, .05, 0]);
  for (const s of S2) k.F(shirt, box(.2, .36, .09, .04), CREAM, [s * .34, .24, 0], { r: [0, 0, s * .5] });
  k.N(shirt, box(.08, .34, .03, .01), RED, [0, .16, .06]);

  const chest = k.grp(g, [5.2, LOW, WALL + .6]);
  k.F(chest, box(2.4, 3.9, 1, .05), WOOD, [0, 1.95, 0]);
  for (const s of S2) {
    k.F(chest, box(1.06, 3.5, .06, .03), DARK, [s * .56, 1.95, .52]);
    k.F(chest, ball(.07, 10), BAMBOO, [s * .14, 1.95, .6]);
  }
  k.F(chest, box(1.3, .5, .7, .08), RED, [0, 4.15, 0]);
  const desk = k.grp(g, [-5.3, LOW, WALL + .7]);
  k.F(desk, box(2.5, .14, 1.1, .03), WOOD, [0, 1.75, 0]);
  for (const s of S2) for (const z of S2) k.F(desk, box(.14, 1.7, .14, .02), DARK, [s * 1.1, .85, z * .42]);
  for (const [i, c] of [RED, GREEN, CLOTH].entries()) k.F(desk, box(.9 - i * .08, .14, .6, .02), c, [-.5, 1.9 + i * .15, 0], { r: [0, i * .15, 0] });
  k.F(desk, cyl(.16, .2, .5, 12), TIN, [.6, 2.08, 0]);
  const map = k.grp(g, [-5.3, 4.2, WALL + .04]);
  k.F(map, box(1.9, 1.3, .05, .02), CREAM);
  k.F(map, box(1.5, .12, .05, .02), GREEN, [0, .36, .02]);
  for (let i = 0; i < 3; i++) k.N(map, box(1.3 - i * .25, .08, .03, .01), DADO, [0, .08 - i * .24, .03]);
}

function bed(k, g) {
  k.F(g, box(5.3, .22, 2.1, .05), WOOD, [0, -.22, 0]);
  for (let i = 0; i < 9; i++) k.N(g, box(.52, .03, 2, .01), BAMBOO, [-2.28 + i * .57, -.09, 0]);
  for (const x of S2) for (const z of S2) k.F(g, box(.2, 1.1, .2, .04), DARK, [x * 2.5, -.8, z * .9]);
  for (const s of S2) k.F(g, box(.16, .9, 2.1, .05), WOOD, [s * 2.66, .15, 0]);
  const coil = k.grp(g, [1.9, LOW, 2.1]);
  k.F(coil, cyl(.42, .36, .08, 20), TIN, [0, .05, 0]);
  for (const r of [.26, .15]) k.N(coil, tor(r, .035), GREEN, [0, .16, 0], { r: [PI / 2, 0, 0] });
  for (const s of S2) k.F(g, box(.26, .08, .56, .04), RED, [-1.7 + s * .18, LOW + .05, 2], { r: [0, s * .12, 0] });
}

export function room(parent) {
  const k = kit(2.4), still = new T.Group(), g = k.grp(parent);
  shell(k, still);
  frame(k, still);
  things(k, still);
  bed(k, still);
  g.add(...bake(still).children);
  const glass = new T.Mesh(new T.PlaneGeometry(1.2, 1.4), new T.MeshBasicMaterial({ color: 0x35477d }));
  glass.position.set(-.92, 4.58, WALL + .02);
  const moon = k.N(g, ball(.2, 16), MOON, [-1.12, 4.85, WALL + .03], { e: 1, s: [1, 1, .1] });
  g.add(glass);
  const night = new T.Color(0x35477d), day = new T.Color(0xffd9a0);
  return late => {
    glass.material.color.lerpColors(night, day, late);
    moon.visible = late < .5;
  };
}

export function fan(parent) {
  const k = kit(2.2), [x, y] = place(FAN), g = k.grp(parent, [x, LOW, -.75]);
  k.F(g, cyl(.4, .46, .12, 20), GREEN, [0, .06, 0]);
  k.F(g, cyl(.05, .05, 4.1, 10), TIN, [0, 2.1, 0]);
  const head = k.grp(g, [0, y - LOW, 0], [0, -.9, 0]);
  k.F(head, cyl(.16, .2, .34, 14), GREEN, [0, 0, -.2], { r: [PI / 2, 0, 0] });
  for (const r of [.46, .24]) k.N(head, tor(r, .018), TIN, [0, 0, .12]);
  for (let i = 0; i < 4; i++) k.N(head, box(.92, .02, .02, .004), TIN, [0, 0, .12], { r: [0, 0, i * PI / 4] });
  const blades = k.grp(head);
  for (let i = 0; i < 3; i++) k.F(blades, ball(.2, 10), CREAM, [.22 * Math.cos(i * PI / 1.5), .22 * Math.sin(i * PI / 1.5), 0], { s: [1, 1, .14] });
  k.N(blades, ball(.08, 10), RED, [0, 0, .03]);
  return { root: g, blades };
}

export function torchlight(parent) {
  const k = kit(2.4), g = k.grp(parent), hold = k.grp(g);
  k.F(hold, cyl(.13, .13, .95, 16), RED, [0, 0, -.35], { r: [PI / 2, 0, 0] });
  k.F(hold, cyl(.24, .13, .34, 18), TIN, [0, 0, .28], { r: [PI / 2, 0, 0] });
  k.N(hold, box(.07, .05, .18, .02), CREAM, [0, .14, -.15]);
  const glow = k.grp(hold, [0, 0, .46]);
  k.N(glow, cyl(.2, .2, .02, 18), 0xffefb0, [0, 0, 0], { r: [PI / 2, 0, 0], e: 1 });
  const cone = new T.CylinderGeometry(1, .24, 1, 28, 1, true);
  cone.translate(0, .5, 0);
  cone.rotateX(PI / 2);
  const ray = new T.Mesh(cone, new T.MeshBasicMaterial({ color: 0xffe6a8, transparent: true, opacity: .09, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }));
  g.add(ray);
  return { root: g, hold, glow, ray };
}

