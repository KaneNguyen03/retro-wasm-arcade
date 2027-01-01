import { C, PI, S2, ball, box, cap, cyl, dome, kit, loft, tor } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';

const PAINT = 0x37a6a0, CREAM = 0xfbf1dc, TYRE = 0x2b2431, STEEL = 0xaab4bf, SEAT = 0x5b3a2c, LAMP = 0xffe9a0, TAIL = 0xd8503f;
const COAT = 0xf6c52e, COAT_DARK = 0xe0a51f, HELMET = 0xe2574c, SKIN = 0xf6cfa4, EYE = 0x2b2431, BLUSH = 0xf2938c, SANDAL = 0x3b5b8c;
const SPRAY = 0xe9fbff, STEAM = 0xf4f4f8;

const wheel = (k, g, z) => {
  const turning = k.grp(g, [0, .3, z]);
  k.F(turning, tor(.22, .08), TYRE, [0, 0, 0], { r: [0, PI / 2, 0] });
  k.N(turning, cyl(.15, .15, .07, 14), STEEL, [0, 0, 0], { r: [0, 0, PI / 2] });
  for (let i = 0; i < 3; i++) k.N(turning, box(.09, .28, .03, .01), CREAM, [0, 0, 0], { r: [i * PI / 3, 0, 0] });
  return turning;
};

const coat = () => C('nr-coat', () => loft([[0, .46, .5, .1], [.22, .42, .42, .06], [.48, .32, .3, 0], [.66, .2, .2, 0], [.74, .12, .12, 0]], 24));
const apron = () => C('nr-apron', () => loft([[0, .34, .03, .1], [.3, .36, .05, .05], [.52, .3, .06, -.1]], 20));

export function rider(parent) {
  const k = kit(3), root = k.grp(parent), g = k.grp(root, [0, 0, 0], [0, PI, 0]);
  const wheels = [wheel(k, g, .62), wheel(k, g, -.58)];
  k.F(g, box(.3, .1, .62, .04), PAINT, [0, .34, .08]);
  k.A(g, ball(.3, 16), PAINT, [0, .5, -.5], { s: [.8, .85, 1.35] });
  k.F(g, box(.34, .11, .72, .05), SEAT, [0, .76, -.42]);
  k.F(g, box(.16, .1, .06, .02), TAIL, [0, .58, -.9]);
  k.F(g, box(.22, .15, .02, .01), CREAM, [0, .42, -.93]);
  k.F(g, cyl(.05, .06, .5, 10), STEEL, [.24, .3, -.66], { r: [PI / 2 + .15, 0, 0] });
  const front = k.grp(g, [0, 0, .62]);
  k.A(front, box(.42, .6, .08, .04), PAINT, [0, .66, -.14], { r: [-.22, 0, 0] });
  k.F(front, ball(.24, 14), PAINT, [0, .46, .02], { s: [.55, .6, 1.25] });
  k.F(front, box(.3, .2, .2, .08), PAINT, [0, 1.06, -.18]);
  k.F(front, cyl(.085, .085, .05, 14), LAMP, [0, 1.07, -.06], { r: [PI / 2, 0, 0], e: 1 });
  k.F(front, cyl(.022, .022, .72, 8), STEEL, [0, 1.14, -.24], { r: [0, 0, PI / 2] });
  for (const s of S2) {
    k.F(front, cap(.035, .1), TYRE, [s * .36, 1.14, -.25], { r: [0, 0, PI / 2] });
    k.N(front, cyl(.01, .01, .2, 6), STEEL, [s * .24, 1.25, -.24], { r: [0, 0, -.3 * s] });
    k.F(front, ball(.07, 10), STEEL, [s * .28, 1.36, -.24], { s: [1, .8, .35] });
  }
  const body = k.grp(g, [0, .8, -.34]);
  k.A(body, coat(), COAT);
  k.F(body, apron(), COAT_DARK, [0, .02, .5], { r: [-.3, 0, 0] });
  for (const s of S2) {
    k.F(body, cap(.085, .44), COAT, [s * .31, .44, .34], { r: [1.25, 0, -.12 * s] });
    k.F(body, ball(.075, 10), SKIN, [s * .34, .36, .66]);
  }
  const head = k.grp(body, [0, .98, .02]);
  k.A(head, ball(.29), SKIN);
  k.A(head, dome(.335), HELMET, [0, .03, -.02], { r: [-.16, 0, 0] });
  k.F(head, tor(.325, .025), CREAM, [0, .04, -.02], { r: [PI / 2 - .16, 0, 0] });
  for (const s of S2) {
    k.N(head, ball(.035, 8), EYE, [s * .1, -.04, .272]);
    k.N(head, ball(.045, 8), BLUSH, [s * .17, -.11, .22], { s: [1, .6, .5] });
  }
  const legs = S2.map(s => {
    const leg = k.grp(g, [s * .17, .72, -.02]);
    k.F(leg, cap(.075, .2), SKIN, [0, -.18, .12], { r: [-.35, 0, 0] });
    k.F(leg, ball(.09, 10), SKIN, [0, -.32, .2], { s: [.8, .6, 1.4] });
    k.N(leg, box(.14, .035, .28, .015), SANDAL, [0, -.37, .2]);
    return leg;
  });
  const wings = S2.map(s => {
    const wing = k.grp(g, [s * .16, 0, .7]);
    for (let i = 0; i < 4; i++) k.N(wing, ball(.15 - .02 * i, 10), SPRAY, [s * (.1 + .17 * i), .1 + .09 * i, -.14 - .3 * i], { s: [1, .8 + .25 * i, 1.5] });
    return wing;
  });
  const puffs = [0, 1, 2].map(i => {
    const puff = k.grp(g, [.1 * (i - 1), .8, -.8]);
    k.N(puff, ball(.13, 10), STEAM);
    return puff;
  });
  settle(root);
  let spin = 0;
  return {
    root,
    apply({ fast, feet, shake, spray, steam, droop }, water, time, calm, seconds) {
      const buzz = calm ? 0 : Math.sin(time * 47);
      spin += fast * seconds * 24;
      for (const one of wheels) one.rotation.x = spin;
      g.rotation.z = .05 * shake * buzz + .09 * droop;
      body.rotation.x = .14 * fast + .1 * droop;
      head.rotation.x = .5 * droop - .1 * fast;
      legs.forEach((leg, i) => {
        leg.rotation.x = -1.15 * feet * (1 - droop);
        leg.rotation.z = S2[i] * .5 * feet * (1 - droop);
      });
      wings.forEach((wing, i) => {
        wing.visible = spray > .04;
        wing.position.y = water;
        wing.scale.setScalar(.4 + 1.1 * spray + (calm ? 0 : .07 * Math.sin(time * 21 + i)));
      });
      puffs.forEach((puff, i) => {
        const at = calm ? (i + 1) / 4 : (time * .9 + i / 3) % 1;
        puff.visible = steam > .05;
        puff.position.y = .75 + .9 * at;
        puff.scale.setScalar((.5 + at) * (.4 + .9 * steam));
      });
    },
  };
}
