import { PI, S2, T, cyl, lathe } from '../../../../shared/client/parts.js';
import { ball, cap, slab, solid, tor } from './shapes.js';
import { ARM, DROP, SHOULDER } from './view.js';

const SKIN = 0xf6cfa4, SHIRT = 0xb9473f, PANTS = 0x2b2f45, HAIR = 0x2b2431, STRAW = 0xf2dc9b, RIM = 0xd9b25e, SCARF = 0xfff3dc, CHECK = 0x3f97d6, BAMBOO = 0xd9a14a, CORD = 0x7a5230, WEAVE = 0xd6a05a, DARK = 0xa9743a, SOLE = 0x6e4a34;

const group = (parent, at, ...parts) => {
  const g = new T.Group();
  g.position.set(...at);
  if (parts.length) g.add(...parts);
  parent.add(g);
  return g;
};

const body = () => solid((k, g) => {
  k.A(g, lathe('gh-vendor', [[.15, 1.52], [.28, 1.4], [.31, 1], [.33, .7], [0, .7]], 16), SHIRT);
  k.F(g, tor(.19, .055), SCARF, [0, 1.5, 0], { r: [PI / 2, 0, 0] });
  k.F(g, slab(.2, .34, .04), SCARF, [-.1, 1.33, .27], { r: [-.12, 0, .1] });
  for (const y of [1.24, 1.34, 1.44]) k.N(g, slab(.21, .03, .045), CHECK, [-.1, y, .272 - (y - 1.33) * .12], { r: [-.12, 0, .1] });
  k.F(g, cap(.08, .32), SHIRT, [.36, 1.3, -.1], { r: [-.5, 0, -2.5] });
  k.F(g, ball(.085), SKIN, [.47, 1.52, -.06]);
  k.F(g, cap(.08, .34), SHIRT, [-.38, 1.12, 0], { r: [.1, 0, -.35] });
  k.F(g, ball(.085), SKIN, [-.46, .88, .02]);
  k.A(g, ball(.27), SKIN, [0, 1.8, 0]);
  k.F(g, ball(.28), HAIR, [0, 1.82, .05]);
  k.F(g, ball(.12), HAIR, [0, 1.66, .25]);
  k.A(g, lathe('gh-vendor-hat', [[.54, 0], [.52, .03], [0, .42], [0, .38], [.5, -.02]], 22), STRAW, [0, 1.93, 0]);
  for (const [r, y] of [[.4, .13], [.25, .24], [.12, .34]]) k.N(g, tor(r, .012), RIM, [0, 1.93 + y, 0], { r: [PI / 2, 0, 0] });
});

const leg = () => solid((k, g) => {
  k.F(g, cap(.12, .44), PANTS, [0, -.32, 0]);
  k.F(g, ball(.11), SOLE, [0, -.66, -.05], { s: [1, .55, 1.5] });
});

const pole = () => solid((k, g) => {
  for (const s of S2) k.A(g, cyl(.045, .035, ARM + .12, 8), BAMBOO, [s * (ARM + .1) / 2, .07, 0], { r: [0, 0, PI / 2 - s * .05] });
});

const basket = () => solid((k, g) => {
  k.A(g, lathe('gh-basket', [[.33, 0], [.44, .2], [.47, .27], [.42, .27], [.31, .05], [0, .05]], 18), WEAVE, [0, -DROP, 0]);
  k.F(g, tor(.45, .035), DARK, [0, -DROP + .27, 0], { r: [PI / 2, 0, 0] });
  k.N(g, tor(.4, .02), DARK, [0, -DROP + .13, 0], { r: [PI / 2, 0, 0] });
  for (let i = 0; i < 4; i++) {
    const a = PI / 4 + i * PI / 2, long = Math.hypot(DROP - .27, .45);
    const cord = k.grp(g, [.225 * Math.cos(a), -(DROP - .27) / 2, .225 * Math.sin(a)], [0, -a, 0]);
    k.F(cord, cyl(.016, .016, long, 5), CORD, [0, 0, 0], { r: [0, 0, Math.atan(.45 / (DROP - .27))] });
  }
});

export function vendor(parent) {
  const root = group(parent, [0, 0, 0]), trunk = group(root, [0, 0, 0], body());
  const step = leg(), legs = S2.map((s, i) => group(trunk, [s * .15, .76, 0], i ? step.clone() : step));
  const bar = group(root, [0, SHOULDER, 0], pole()), pan = basket();
  const pans = S2.map((s, i) => group(bar, [s * ARM, .02, 0], i ? pan.clone() : pan));
  return {
    pans,
    apply({ angle, roll, stride, lift, shake, swing }) {
      root.position.y = lift;
      trunk.rotation.z = roll;
      bar.rotation.z = angle + shake;
      bar.position.x = -Math.sin(roll) * SHOULDER;
      for (const [i, one] of pans.entries()) one.rotation.set(swing * (i ? 1 : -1), 0, -angle - shake);
      for (const [i, one] of legs.entries()) one.rotation.x = stride * S2[i];
    },
  };
}
