import { C, S2, PI, ball, box, cyl, ext, loft, tor } from '../../parts.js';
import { body, jointed, link, side } from '../../body.js';
import { craftColors, craftOf } from '../../names.js';

export const LAMP = 0xffd98a;
const HIP = [.36, 1.62, 0], KNEE = [.44, .96, .10], FOOT = [.48, .24, 0], ARM = [.92, 2.74, 0], HAND = [1.22, 1.72, .34];
export const SUIT = 0x272c38, STEEL = 0x4a5263, PLATE = 0x363d4c, DARK = 0x14161d;

const LOOKS = {
  'lamp.bac': { cap: 'shade', hold: 'lance' },
  'lamp.kheu': { cap: 'brow', hold: 'lance', size: .94 },
  'bore.de': { cap: 'brow', hold: 'drill', size: 1.0 },
  'bore.choong': { cap: 'plate', hold: 'drill' },
  'drop.en': { cap: 'fin', hold: 'carbine' },
  'drop.vac': { cap: 'plate', hold: 'carbine', size: .97 },
  'wall.lim': { cap: 'brow', hold: 'shield', size: 1.0 },
  'wall.gach': { cap: 'shade', hold: 'shield' },
  'wire.re': { cap: 'horns', hold: 'dish' },
  'wire.vang': { cap: 'fin', hold: 'dish', size: .94 },
  'haul.trau': { cap: 'plate', hold: 'hook', size: 1.0 },
  'haul.moc': { cap: 'brow', hold: 'hook' },
  'mend.chi': { cap: 'fin', hold: 'torch', size: .94 },
  'mend.keo': { cap: 'shade', hold: 'torch' },
  'scout.cu': { cap: 'horns', hold: 'longarm' },
  'scout.meo': { cap: 'plate', hold: 'longarm', size: .94 },
};

const CAPS = {
  brow(k, g, c) { k.A(g, box(1.22, .20, .62, .05), c, [0, .30, .30], { r: [.16, 0, 0] }); },
  plate(k, g, c, d) { k.A(g, box(.86, .16, 1.1, .05), c, [0, .52, -.06], { r: [.10, 0, 0] }); k.F(g, box(.22, .12, 1.0, .03), d, [0, .64, -.08], { r: [.10, 0, 0] }); },
  shade(k, g, c, d) { k.A(g, cyl(.42, 1.02, .36, 8), c, [0, .50, -.02]); k.F(g, cyl(.30, .40, .16, 8), d, [0, .75, -.02]); },
  fin(k, g, c, d) { for (const s of S2) k.F(g, ext('capfin', [[0, 0], [.52, .12], [.66, .46], [.16, .30]], .08, .02), s < 0 ? c : d, [s * .52, .10, -.02], { r: [0, PI / 2, 0] }); k.A(g, box(.5, .14, .9, .05), c, [0, .52, -.06], { r: [.12, 0, 0] }); },
  horns(k, g, c, d) { k.A(g, box(.92, .16, .8, .05), c, [0, .50, -.04], { r: [.08, 0, 0] }); for (const s of S2) { k.F(g, cyl(.03, .045, .95 - (s < 0) * .3, 6), STEEL, [s * .50, .90 - (s < 0) * .15, -.30], { r: [-.18, 0, 0] }); k.N(g, ball(.075, 10), d, [s * .50, 1.38 - (s < 0) * .30, -.38], { e: 1 }); } },
};
const HOLDS = {
  lance(k, g, c) { k.A(g, cyl(.07, .07, 3.3, 8), STEEL, [0, .55, .10]); for (const y of [2.02, 2.72]) k.F(g, box(.44, .10, .30, .03), c, [0, y, .10]); for (const x of [-.14, 0, .14]) k.N(g, box(.08, .60, .20, .02), LAMP, [x, 2.37, .10], { e: 1 }); k.F(g, cyl(.02, .09, .30, 6), STEEL, [0, 2.92, .10]); },
  drill(k, g, c) { k.A(g, box(.52, .56, .80, .08), c, [0, .02, .10]); k.F(g, cyl(.30, .30, .16, 12), STEEL, [0, .02, .56], { r: [PI / 2, 0, 0] }); for (let i = 0; i < 4; i++) k.F(g, cyl(.26 - i * .06, .20 - i * .06, .22, 8), i % 2 ? STEEL : 0x9aa3ad, [0, .02, .74 + i * .20], { r: [-PI / 2, i * .5, 0] }); k.F(g, tor(.22, .05, PI), STEEL, [0, .30, .10], { r: [0, PI / 2, 0] }); },
  carbine(k, g, c) { const q = k.grp(g, [-.10, .08, .26], [.10, -.55, 0]); k.A(q, box(.24, .34, .95, .05), STEEL, [0, 0, 0]); k.F(q, box(.30, .14, .60, .04), c, [0, .20, -.05]); k.F(q, box(.14, .16, .60, .03), DARK, [0, .02, .72]); k.F(q, box(.18, .30, .20, .03), DARK, [0, -.28, -.10]); k.N(q, box(.05, .05, .40, .01), LAMP, [.14, .04, .20], { e: 1 }); },
  shield(k, g, c, d) { const q = k.grp(g, [.10, .10, .46], [0, .10, 0]); k.A(q, ext('wallshield', [[-.72, 1.18], [.72, 1.18], [.86, .90], [.86, -1.10], [.60, -1.42], [-.60, -1.42], [-.86, -1.10], [-.86, .90]], .14, .03), c); k.F(q, box(1.42, .20, .10, .03), STEEL, [0, -.94, .12]); k.F(q, box(.98, .72, .08, .03), DARK, [0, .52, .10]); for (const x of [-.28, 0, .28]) k.N(q, box(.14, .56, .10, .02), LAMP, [x, .52, .13], { e: 1 }); k.F(q, box(.22, .9, .10, .03), d, [0, -.36, .12]); },
  dish(k, g, c, d) { k.A(g, box(.30, .46, .34, .05), STEEL, [0, .02, .10]); const q = k.grp(g, [0, .56, .20], [.55, 0, 0]); k.A(q, cyl(.62, .20, .22, 10), c, [0, .12, 0]); k.F(q, cyl(.03, .03, .42, 6), STEEL, [0, .36, 0]); k.N(q, ball(.08, 10), d, [0, .58, 0], { e: 1 }); },
  hook(k, g, c) { for (let i = 0; i < 3; i++) k.F(g, tor(.13, .045), STEEL, [0, -.16 - i * .20, .12], { r: [0, i % 2 * PI / 2, 0] }); k.A(g, box(.34, .22, .26, .05), c, [0, -.82, .12]); k.A(g, tor(.26, .085, 4.2), STEEL, [0, -1.10, .12], { r: [0, 0, 2.4] }); },
  torch(k, g, c, d) { k.A(g, cyl(.15, .15, .62, 10), c, [0, .06, .12]); k.F(g, cyl(.07, .12, .30, 8), STEEL, [0, .50, .12]); k.N(g, cyl(.0, .09, .42, 8), 0x8fe6ff, [0, .86, .12], { e: 1 }); k.F(g, tor(.30, .04, 4), d, [.10, -.30, .02]); },
  longarm(k, g, c) { const q = k.grp(g, [0, .10, .10], [-.24, 0, -.12]); k.A(q, box(.20, .84, .28, .04), c, [0, -.10, 0]); k.F(q, cyl(.065, .065, 2.0, 8), STEEL, [0, 1.20, .02]); for (const y of [.70, 1.30, 1.90]) k.F(q, box(.19, .10, .19, .02), DARK, [0, y, .02]); k.F(q, cyl(.09, .09, .60, 10), DARK, [0, .34, .24]); k.N(q, cyl(.065, .065, .62, 10), LAMP, [0, .34, .24], { e: 1 }); },
};
const PACKS = {
  lamp(k, g, c) { for (const s of S2) { k.F(g, cyl(.13, .13, .8, 8), DARK, [s * .36, .50, -.20]); k.N(g, cyl(.09, .09, .60, 8), LAMP, [s * .36, .54, -.26], { e: 1 }); } },
  bore(k, g, c, d) { for (const s of S2) k.A(g, cyl(.24, .24, 1.0, 10), d, [s * .34, .10, -.28]); },
  drop(k, g, c) { for (const s of S2) { k.A(g, ext('packwing', [[0, .62], [.72, .30], [.62, -.30], [0, -.52]], .12, .03), c, [s * .30, .16, -.24], { r: [0, s < 0 ? PI - .3 : .3, 0] }); k.N(g, cyl(.13, .08, .16, 8), 0x8fe6ff, [s * .32, -.60, -.22], { e: 1 }); } },
  wall(k, g, c) { k.A(g, box(1.24, .30, .36, .04), c, [0, .58, -.16]); k.F(g, box(1.0, .22, .3, .04), STEEL, [0, .22, -.30]); },
  wire(k, g, c, d) { k.F(g, cyl(.035, .05, 1.7, 6), STEEL, [.40, 1.0, -.20]); for (const y of [1.2, 1.5, 1.8]) k.F(g, box(.44, .05, .05, .01), STEEL, [.40, y, -.20]); k.N(g, ball(.09, 10), d, [.40, 1.92, -.20], { e: 1 }); },
  haul(k, g, c, d) { k.A(g, box(1.30, .50, .60, .06), d, [0, .62, -.30]); k.F(g, box(1.34, .10, .64, .02), DARK, [0, .62, -.30]); },
  mend(k, g, c, d) { k.A(g, box(.84, .70, .44, .06), c, [0, .16, -.26]); k.N(g, box(.46, .14, .06, .02), d, [0, .16, -.50], { e: 1 }); },
  scout(k, g, c) { k.A(g, C('cape', () => loft([[-1.35, .80, .10, -.30], [-.4, .70, .12, -.22], [.52, .56, .12, -.06]].map(r => [...r, 0, 3]), 20)), c); },
};

export const build = (id, px) => {
  const look = LOOKS[id], crew = craftOf(id), [main, second] = craftColors(id), { k, root, torso, b } = body(px);
  k.A(torso, C('vdsuit', () => loft([[1.50, .50, .38], [1.78, .56, .42], [2.10, .62, .46], [2.70, .80, .50], [2.98, .56, .44]].map(r => [...r, 0, 0, 3]), 28)), SUIT);
  k.A(torso, C('vdchest', () => loft([[1.98, .58, .22, .36], [2.20, .82, .30, .40], [2.74, .94, .28, .36], [2.98, .74, .18, .30]].map(r => [...r, 0, 5]), 28)), main);
  for (const x of [-.17, 0, .17]) k.N(torso, box(.09, x ? .24 : .34, .06, .02), LAMP, [x, 2.50, .66], { e: 1 });
  k.F(torso, box(1.24, .22, .96, .06), STEEL, [0, 1.74, 0]);
  for (const s of S2) k.F(torso, box(.26, .30, .22, .04), second, [s * .42, 1.72, .50]);
  k.A(torso, C('vdyoke', () => loft([[2.80, .74, .56, -.04], [3.10, .84, .66, -.06], [3.22, .76, .58, -.06]].map(r => [...r, 0, 4]), 28)), STEEL);
  const pack = k.grp(torso, [0, 2.42, -.62]);
  k.A(pack, box(1.10, 1.05, .40, .07), STEEL);
  PACKS[crew](k, pack, main, second);
  k.A(b.apron, ext('vdtasset', [[-.34, 0], [.34, 0], [.26, -.62], [0, -.76], [-.26, -.62]], .10, .03), main, [0, 1.70, .52]);
  k.F(b.apron, box(.10, .46, .06, .02), second, [0, 1.38, .60]);
  S2.forEach((s, i) => {
    link(k, b.arm[i], side(s, ARM), side(s, [1.20, 2.12, .02]), .21, SUIT);
    link(k, b.arm[i], side(s, [1.20, 2.12, .02]), side(s, HAND), .19, SUIT);
    k.A(b.arm[i], box(.98, .20, 1.10, .04), main, [s * 1.06, 3.04, 0], { r: [0, 0, s * -.30] });
    k.A(b.arm[i], box(.72, .20, 1.02, .04), PLATE, [s * 1.26, 2.78, 0], { r: [0, 0, s * -.62] });
    k.A(b.arm[i], box(.56, .18, .92, .04), STEEL, [s * 1.32, 2.52, 0], { r: [0, 0, s * -.92] });
    k.F(b.arm[i], box(.94, .06, .16, .02), second, [s * 1.09, 3.13, .40], { r: [0, 0, s * -.30] });
    k.A(b.arm[i], box(.50, .66, .54, .06), PLATE, [s * 1.24, 1.98, .20], { r: [-.45, 0, 0] });
    k.F(b.arm[i], box(.54, .16, .58, .03), main, [s * 1.24, 2.10, .15], { r: [-.45, 0, 0] });
    k.A(b.arm[i], box(.34, .32, .36, .08), DARK, side(s, HAND));
    const { thigh, shin, foot } = b.leg[i];
    link(k, thigh, side(s, HIP), side(s, KNEE), .27, SUIT);
    k.A(thigh, box(.58, .54, .54, .06), PLATE, [s * .46, 1.30, .14], { r: [-.12, 0, 0] });
    link(k, shin, side(s, KNEE), side(s, FOOT), .24, SUIT);
    k.A(shin, box(.66, .62, .70, .08), PLATE, [s * .48, .58, .06]);
    k.F(shin, box(.46, .34, .24, .05), main, [s * .46, .94, .38]);
    k.A(foot, box(.70, .32, 1.06, .08), DARK, [s * .49, .16, .12]);
    k.F(foot, box(.72, .12, .36, .03), STEEL, [s * .49, .30, .44]);
  });
  const head = k.grp(torso, [0, 3.56, .04]);
  k.A(head, C('vdhelm', () => loft([[-.46, .42, .44, .04], [-.18, .54, .56, .02], [.24, .58, .60, -.02], [.46, .46, .48, -.08], [.54, .30, .32, -.10]].map(r => [...r, 0, 4]), 28)), PLATE);
  k.F(head, box(.92, .42, .16, .05), DARK, [0, .02, .54]);
  for (const x of [-.27, 0, .27]) k.N(head, box(.12, .26, .08, .02), LAMP, [x, .02, .62], { e: 1 });
  k.F(head, box(.60, .26, .26, .05), STEEL, [0, -.34, .48]);
  for (const s of S2) k.F(head, cyl(.17, .17, .14, 8), STEEL, [s * .60, -.06, 0], { r: [0, 0, PI / 2] });
  CAPS[look.cap](k, head, main, second);
  HOLDS[look.hold](k, k.grp(b.arm[1], HAND), main, second);
  return jointed(root, b, { HIP, KNEE, FOOT, ARM, APRON: [0, 1.70, .52], hip: 1.62, size: look.size ?? .97, reach: .50, top: 5.3, tall: 4.7, eye: 3.42 });
};
