import { PI, S2, ball, box, cyl, ext, kit, lathe, tor } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';
import { TRAYS } from './rules.js';
import { pile, steam } from './food.js';
import { BIN_AT, COUNTER, POT_AT, TRAY_AT } from './view.js';

const WOOD = 0xb9774f, TOP = 0xe8c48c, EDGE = 0x8a5638, STEEL = 0xc9d2da, DARK = 0x6e7a86, LID = 0x9aa5b0;
const RED = 0xd8503f, CREAM = 0xfff3d6, NIGHT = 0x35436e, PAVE = 0x59668f, LAMP = 0xffdf8a, CORD = 0x2b2431;
const BUCKET = 0x3f97d6, HANDLE = 0xf2f5f7, SOUP = 0xd98b3a, FIRE = 0xff8a3a, STICK = 0xd9a15c, CUP = 0x4fa35a;

function tray(k, g, kind) {
  const [x, z] = TRAY_AT[kind], full = k.grp(g, [x, COUNTER, z]), loose = k.grp(full);
  k.F(loose, box(.98, .07, .86, .03), STEEL, [0, .04, 0]);
  for (const s of S2) {
    k.F(loose, box(.98, .13, .05, .02), STEEL, [0, .09, s * .41]);
    k.F(loose, box(.05, .13, .86, .02), STEEL, [s * .47, .09, 0]);
  }
  pile(k, k.grp(loose, [0, .08, 0]), kind);
  full.remove(loose);
  full.add(...bake(loose).children);
  const lid = k.grp(g, [x, COUNTER, z]), cover = k.grp(lid);
  k.F(cover, box(.98, .16, .86, .05), LID, [0, .09, 0]);
  k.F(cover, cyl(.07, .09, .08, 12), DARK, [0, .2, 0]);
  lid.remove(cover);
  lid.add(...bake(cover).children);
  return { full, lid };
}

function pot(k, still, g) {
  const at = k.grp(still, [POT_AT[0], COUNTER, POT_AT[1]]);
  k.F(at, cyl(.36, .4, .16, 20), DARK, [0, .08, 0]);
  k.N(at, cyl(.38, .38, .05, 20), FIRE, [0, .15, 0], { e: 1 });
  k.A(at, lathe('qm-pot', [[.36, .18], [.43, .24], [.43, .74], [.46, .78], [.4, .78], [.38, .7], [0, .7]], 28), STEEL);
  for (const s of S2) k.F(at, tor(.09, .025), DARK, [s * .46, .58, 0], { r: [0, PI / 2, 0] });
  k.N(at, cyl(.38, .38, .02, 24), SOUP, [0, .72, 0]);
  return steam(g, [POT_AT[0], COUNTER + .85, POT_AT[1]], 4, .16);
}

function bucket(k, still) {
  const at = k.grp(still, [BIN_AT[0], COUNTER, BIN_AT[1]]);
  k.A(at, lathe('qm-bucket', [[.28, 0], [.38, .56], [.41, .6], [.35, .6], [.27, .08], [0, .06]], 24), BUCKET);
  k.F(at, tor(.37, .018, PI), HANDLE, [0, .56, 0], { r: [-.9, 0, 0] });
}

function awning(k, still) {
  const wide = 4.6, n = 10;
  for (const s of S2) k.F(still, cyl(.06, .06, 3.3, 10), EDGE, [s * 2.05, 1.65, -1.2]);
  for (let i = 0; i < n; i++) {
    const x = -wide / 2 + (i + .5) * wide / n, c = i % 2 ? CREAM : RED;
    k.F(still, box(wide / n, .05, 1.3, .01), c, [x, 3.55, -1.75], { r: [.28, 0, 0] }).castShadow = false;
    k.F(still, ext('qm-flap', [[-.23, 0], [.23, 0], [.23, -.16], [.1, -.27], [-.1, -.27], [-.23, -.16]], .03, .005), c, [x, 3.37, -1.1]).castShadow = false;
  }
  k.N(still, cyl(.012, .012, .5, 6), CORD, [1.45, 3.05, -1.25]);
  k.F(still, ball(.13, 14), LAMP, [1.45, 2.74, -1.25], { e: 1 });
  k.F(still, cyl(.06, .15, .1, 14), CORD, [1.45, 2.88, -1.25]);
}

export function stall(parent) {
  const k = kit(2.6), g = k.grp(parent), still = k.grp(g);
  k.A(still, box(4, .14, 3.4, .04), TOP, [0, COUNTER - .07, .5]);
  k.F(still, box(3.9, .9, .12, .03), WOOD, [0, .45, -1.1]);
  for (let i = 0; i < 9; i++) k.N(still, box(.03, .86, .02, .005), EDGE, [-1.6 + i * .4, .45, -1.17]);
  k.N(still, box(30, .04, 30, .01), PAVE, [0, -.02, -4]);
  k.N(still, box(40, 16, .1, .01), NIGHT, [0, 6, -9], { e: 1 });
  const cup = k.grp(still, [.68, COUNTER, -.98]);
  k.F(cup, cyl(.12, .1, .26, 14), CUP, [0, .13, 0]);
  for (let i = 0; i < 5; i++) k.N(cup, cyl(.014, .014, .42, 6), STICK, [.05 * Math.cos(i * 1.3), .32, .05 * Math.sin(i * 1.3)], { r: [.1 * Math.sin(i), 0, .12 * Math.cos(i * 2)] });
  awning(k, still);
  bucket(k, still);
  const cloud = pot(k, still, g);
  const trays = Object.fromEntries(TRAYS.map(kind => [kind, tray(k, g, kind)]));
  g.remove(still);
  g.add(...bake(still).children);
  return {
    root: g,
    apply({ open, broth, pressed, stared }, time, calm) {
      for (const kind of TRAYS) {
        const out = kind == 'noodle' || open.includes(kind), { full, lid } = trays[kind];
        full.visible = out;
        lid.visible = !out;
        full.position.y = COUNTER + (stared == kind ? .05 : 0) - (pressed == kind ? .04 : 0);
        full.rotation.z = stared == kind && !calm ? .03 * Math.sin(time * 22) : 0;
      }
      cloud.apply(.25 + .75 * broth * broth, time, calm);
    },
  };
}
