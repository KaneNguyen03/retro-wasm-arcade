import { T, C, S2, PI, V, ball, box, cap, cyl, dome, ext, kit, lathe, loft, tor } from './parts.js';
import { craftColors, craftOf } from './names.js';

const HIP = [.26, 1.30, 0], KNEE = [.29, .80, .05], FOOT = [.31, .18, 0], ARM = [.52, 2.20, 0], HAND = [.86, 1.52, .16];
const SKIN = [0xf6cfa4, 0xe8b384, 0xc98d5e], HAIR = { black: 0x2b2431, brown: 0x6b4430, grey: 0xb9b6bd };
const EYE = 0x2b2431, BLUSH = 0xf2938c, SHOE = 0x5b4436, STRAW = 0xe6c983, WOOD = 0x9a6a3e, CREAM = 0xfbf1dc, IRON = 0xaab4bf;

const LOOKS = {
  'bake.nep': { hair: 'bun', tint: 'black', hat: 'puff', hold: 'pin' },
  'bake.me': { hair: 'short', tint: 'brown', hat: 'puff', hold: 'tray', moustache: 1, size: 1.06 },
  'bake.su': { hair: 'tails', tint: 'black', hat: 'none', hold: 'pin', size: .84 },
  'garden.la': { hair: 'bun', tint: 'grey', hat: 'cone', hold: 'can', size: .95 },
  'garden.cai': { hair: 'short', tint: 'black', hat: 'cone', hold: 'spade', skin: 1 },
  'garden.dau': { hair: 'short', tint: 'brown', hat: 'sprout', hold: 'can', size: .84 },
  'kite.may': { hair: 'long', tint: 'brown', hat: 'band', hold: 'kite' },
  'kite.tre': { hair: 'bald', tint: 'grey', hat: 'cone', hold: 'reel', moustache: 1, size: .97 },
  'kite.gio': { hair: 'short', tint: 'black', hat: 'band', hold: 'kite', size: .84, skin: 1 },
  'pot.men': { hair: 'long', tint: 'black', hat: 'scarf', hold: 'jar' },
  'pot.gom': { hair: 'bald', tint: 'grey', hat: 'scarf', hold: 'bowl', moustache: 1, size: 1.06, skin: 1 },
  'pot.dat': { hair: 'tails', tint: 'brown', hat: 'none', hold: 'jar', size: .84 },
  'boat.cheo': { hair: 'short', tint: 'black', hat: 'brim', hold: 'oar', moustache: 1, skin: 2, size: 1.05 },
  'boat.buom': { hair: 'tails', tint: 'black', hat: 'scarf', hold: 'rope', skin: 1 },
  'boat.song': { hair: 'short', tint: 'brown', hat: 'brim', hold: 'oar', size: .84, skin: 1 },
  'lamp.dom': { hair: 'bun', tint: 'grey', hat: 'none', hold: 'lantern', size: .94 },
  'lamp.nen': { hair: 'short', tint: 'brown', hat: 'flat', hold: 'lantern' },
  'lamp.sao': { hair: 'tails', tint: 'black', hat: 'star', hold: 'lantern', size: .84 },
  'wood.muc': { hair: 'short', tint: 'grey', hat: 'flat', hold: 'mallet', moustache: 1, size: 1.05, skin: 1 },
  'wood.bao': { hair: 'bun', tint: 'brown', hat: 'scarf', hold: 'saw' },
  'wood.dinh': { hair: 'short', tint: 'black', hat: 'flat', hold: 'mallet', size: .84 },
  'music.sao': { hair: 'long', tint: 'black', hat: 'flat', hold: 'flute' },
  'music.trong': { hair: 'bald', tint: 'black', hat: 'band', hold: 'drum', size: 1.06, skin: 2 },
  'music.dan': { hair: 'long', tint: 'brown', hat: 'star', hold: 'lute' },
};

const link = (k, g, a, b, r, c) => {
  const from = V(...a), way = V(...b).sub(from), m = k.A(g, cap(r, +way.length().toFixed(3)), c, from.clone().addScaledVector(way, .5).toArray());
  m.quaternion.setFromUnitVectors(V(0, 1, 0), way.normalize());
};
const side = (s, [x, y, z]) => [s * x, y, z];

const HAIRS = {
  bald() {},
  short(k, g, c) { k.A(g, dome(.79), c, [0, .06, -.05], { r: [-.34, 0, 0] }); },
  bun(k, g, c) { HAIRS.short(k, g, c); k.A(g, ball(.27, 16), c, [0, .74, -.38]); },
  tails(k, g, c) { HAIRS.short(k, g, c); for (const s of S2) k.A(g, ball(.25, 14), c, [s * .80, -.10, -.16], { s: [.8, 1.25, .8] }); },
  long(k, g, c) { HAIRS.short(k, g, c); k.A(g, C('mane', () => loft([[-.95, .42, .16, -.46], [-.5, .64, .28, -.40], [.1, .74, .40, -.30], [.4, .55, .35, -.25]].map(r => [...r, 0, 2.2]), 24)), c); },
};
const HATS = {
  none() {},
  puff(k, g) { k.F(g, cyl(.56, .54, .24, 22), CREAM, [0, .66, -.08]); k.A(g, ball(.66, 20), CREAM, [0, .98, -.08], { s: [1, .56, 1] }); },
  cone(k, g) { k.A(g, cyl(.03, 1.14, .66, 28), STRAW, [0, .84, -.04]); k.F(g, tor(1.12, .035), WOOD, [0, .52, -.04], { r: [PI / 2, 0, 0] }); },
  sprout(k, g) { k.F(g, cyl(.04, .05, .34, 8), 0x5a9a4a, [0, .92, 0]); for (const s of S2) k.F(g, ball(.2, 12), 0x7cc25a, [s * .2, 1.12, 0], { s: [1.2, .35, .7], r: [0, 0, s * .4] }); },
  band(k, g, c) { k.F(g, tor(.77, .07), c, [0, .28, -.02], { r: [PI / 2 - .12, 0, 0] }); for (const s of S2) k.F(g, box(.14, .42, .05, .02), c, [s * .12, .08, -.84], { r: [.4, 0, s * .3] }); },
  scarf(k, g, c) { k.A(g, dome(.84), c, [0, .16, -.06], { r: [-.30, 0, 0] }); k.F(g, ball(.14, 12), c, [0, .06, -.88]); for (const s of S2) k.F(g, box(.16, .34, .05, .02), c, [s * .14, -.16, -.90], { r: [.2, 0, s * .4] }); },
  brim(k, g, c) { k.A(g, cyl(.95, 1.0, .07, 26), CREAM, [0, .48, -.04]); k.A(g, cyl(.52, .60, .38, 22), CREAM, [0, .68, -.04]); k.F(g, cyl(.61, .62, .12, 22), c, [0, .57, -.04]); },
  flat(k, g, c) { k.A(g, ball(.80, 20), c, [0, .54, -.04], { s: [1, .38, 1] }); k.F(g, box(.8, .07, .42, .03), c, [0, .46, .68], { r: [.16, 0, 0] }); },
  star(k, g) { k.F(g, tor(.77, .04), CREAM, [0, .30, -.02], { r: [PI / 2 - .12, 0, 0] }); k.F(g, ext('star5', Array.from({ length: 10 }, (_, i) => { const a = i / 10 * 2 * PI + PI / 2, r = i % 2 ? .11 : .25; return [Math.cos(a) * r, Math.sin(a) * r]; }), .06, .02), 0xffd166, [.42, .48, .62], { r: [0, .5, 0] }); },
};
const TOOLS = {
  pin(k, g) { k.A(g, cyl(.13, .13, .9, 14), STRAW, [0, .1, .1], { r: [0, 0, PI / 2] }); for (const s of S2) k.F(g, cyl(.06, .06, .24, 10), WOOD, [s * .56, .1, .1], { r: [0, 0, PI / 2] }); },
  tray(k, g) { k.F(g, cyl(.46, .42, .07, 22), WOOD, [.12, .14, .26]); for (const [x, z] of [[-.08, .2], [.24, .14], [.16, .42]]) k.F(g, ball(.15, 12), 0xe7a04b, [x, .26, z], { s: [1, .7, 1] }); },
  can(k, g) { k.A(g, cyl(.24, .28, .44, 16), 0x6fb7c9, [0, -.26, .08]); k.F(g, cyl(.05, .07, .48, 10), 0x6fb7c9, [.36, -.18, .08], { r: [0, 0, -.9] }); k.F(g, tor(.2, .04, PI), 0x6fb7c9, [0, -.04, .08]); },
  spade(k, g) { k.F(g, cyl(.05, .05, 1.7, 10), WOOD, [0, .1, .1]); k.A(g, ext('spade', [[-.2, 0], [.2, 0], [.18, -.3], [0, -.46], [-.18, -.3]], .05, .02), IRON, [0, -.72, .1]); },
  kite(k, g, c, d) { const q = k.grp(g, [.16, .66, -.06], [-.1, 0, -.35]); k.A(q, ext('toykite', [[0, .62], [.44, .1], [0, -.62], [-.44, .1]], .05, .02), d); k.F(q, box(.04, 1.2, .04, .01), WOOD, [0, 0, .05]); k.F(q, box(.86, .04, .04, .01), WOOD, [0, .1, .05]); },
  reel(k, g, c, d) { for (const s of S2) k.F(g, cyl(.22, .22, .05, 16), WOOD, [s * .14, .02, .12], { r: [0, 0, PI / 2] }); k.F(g, cyl(.15, .15, .24, 14), d, [0, .02, .12], { r: [0, 0, PI / 2] }); },
  jar(k, g) { k.A(g, lathe('hjar', [[0, 0], [.17, 0], [.28, .24], [.2, .46], [.14, .52], [.19, .6], [0, .6]], 18), 0x5b9fc0, [0, -.06, .16]); },
  bowl(k, g) { k.A(g, lathe('hbowl', [[0, 0], [.14, 0], [.34, .26], [.30, .26], [0, .08]], 20), 0x8fc6bd, [.04, .02, .2]); },
  oar(k, g) { k.F(g, cyl(.05, .05, 2.4, 10), WOOD, [0, .5, .1]); k.A(g, box(.3, .72, .06, .1), STRAW, [0, 1.84, .1]); },
  rope(k, g) { for (const y of [-.1, 0, .1]) k.F(g, tor(.24, .05), STRAW, [.04, y - .1, .1], { r: [PI / 2, 0, 0] }); },
  lantern(k, g, c) { k.F(g, cyl(.035, .035, 1.0, 8), WOOD, [.1, .24, .16], { r: [0, 0, -.5] }); k.A(g, ball(.27, 16), c, [.36, .26, .16], { s: [1, 1.1, 1] }); k.N(g, ball(.2, 14), 0xffe08a, [.36, .26, .27], { e: 1 }); for (const y of [.55, -.03]) k.F(g, cyl(.13, .13, .06, 12), WOOD, [.36, y, .16]); },
  mallet(k, g) { k.F(g, cyl(.05, .05, .9, 10), WOOD, [0, .22, .1]); k.A(g, box(.56, .28, .3, .06), STRAW, [0, .74, .1]); },
  saw(k, g) { k.A(g, box(.18, .3, .1, .04), WOOD, [0, .02, .1]); k.F(g, ext('saw', [[-.1, 0], [.12, 0], [.04, 1.0], [-.1, 1.0]], .03, .01), IRON, [0, .16, .1]); },
  flute(k, g) { k.F(g, cyl(.055, .055, 1.0, 12), 0xc9a24f, [-.2, .16, .22], { r: [0, 0, 1.2] }); },
  drum(k, g, c) { k.A(g, cyl(.36, .36, .4, 20), c, [-.1, -.06, .3]); for (const y of [-.25, .15]) k.F(g, cyl(.38, .38, .06, 20), CREAM, [-.1, y, .3]); },
  lute(k, g) { k.A(g, ball(.34, 18), WOOD, [-.08, -.16, .2], { s: [1, 1.1, .4] }); k.F(g, box(.1, 1.0, .07, .02), 0x6b4430, [.12, .5, .18], { r: [0, 0, -.24] }); k.N(g, cyl(.1, .1, .02, 14), EYE, [-.08, -.12, .35], { r: [PI / 2, 0, 0] }); },
};

export const build = (id, px) => {
  const look = LOOKS[id], [main, second] = craftColors(id), skin = SKIN[look.skin ?? 0];
  const k = kit(px), root = new T.Group(), torso = k.grp(root);
  const b = { torso, arm: S2.map(() => k.grp(torso)), apron: k.grp(torso), cape: k.grp(torso), leg: S2.map(() => ({ thigh: k.grp(root), shin: k.grp(root), foot: k.grp(root) })) };
  k.A(torso, C('coat', () => loft([[1.12, .52, .42], [1.24, .60, .50], [1.62, .61, .51], [2.02, .52, .43], [2.34, .30, .28]].map(r => [...r, 0, 0, 2.2]), 30)), main);
  k.F(torso, tor(.30, .08), second, [0, 2.32, .02], { r: [PI / 2, 0, 0] });
  k.A(b.apron, C('apron', () => loft([[1.02, .36, .05, .50], [1.5, .40, .06, .55], [2.0, .30, .05, .47]].map(r => [...r, 0, 3.4]), 24)), craftOf(id) == 'bake' ? CREAM : second);
  k.F(b.apron, box(.34, .2, .05, .04), main, [0, 1.42, .62]);
  S2.forEach((s, i) => {
    link(k, b.arm[i], side(s, ARM), side(s, [.76, 1.76, .06]), .18, main);
    k.A(b.arm[i], ball(.17, 14), skin, side(s, HAND));
    link(k, b.leg[i].thigh, side(s, HIP), side(s, KNEE), .20, SHOE);
    link(k, b.leg[i].shin, side(s, KNEE), side(s, FOOT), .17, SHOE);
    k.A(b.leg[i].foot, ball(.25, 16), second, [s * FOOT[0], .16, .10], { s: [.9, .62, 1.3] });
  });
  const head = k.grp(torso, [0, 3.02, 0]), face = k.grp(head);
  k.A(face, ball(.76, 28), skin, [0, 0, 0], { s: [1, .94, .95] });
  for (const s of S2) {
    k.F(face, ball(.13, 12), skin, [s * .75, -.04, -.02]);
    k.N(face, ball(.078, 12), EYE, [s * .25, .02, .69], { s: [1, 1.25, .5] });
    k.N(face, ball(.026, 8), 0xffffff, [s * .25 + .025, .06, .735], { e: 1 });
    k.N(face, ball(.10, 12), BLUSH, [s * .42, -.18, .60], { s: [1.1, .65, .35] });
  }
  k.N(face, tor(.12, .024, PI), EYE, [0, -.17, .695], { r: [.2, 0, PI] });
  k.F(face, ball(.07, 10), skin, [0, -.06, .73]);
  if (look.moustache) for (const s of S2) k.F(face, ball(.14, 12), HAIR[look.tint], [s * .13, -.17, .71], { s: [1.1, .45, .4], r: [0, 0, s * -.25] });
  HAIRS[look.hair](k, head, HAIR[look.tint]);
  HATS[look.hat](k, head, second);
  TOOLS[look.hold](k, k.grp(b.arm[1], HAND), main, second);
  root.userData.joints = { b, HIP, KNEE, FOOT, ARM, APRON: [0, 1.9, .46], CAPE: [0, 2.3, -.4], hip: 1.3, size: look.size ?? 1, reach: .46, top: 4.7, tall: 4.5, look: 3.12 };
  return root;
};
