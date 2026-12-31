import { S2, PI, ball, box, cyl, ext, gwin } from '../../shared/client/parts.js';

export const LAMP = 0xffd98a, WOOD = 0x9a6a3e, CREAM = 0xfbf1dc;

export const roof = (k, g, y, w, d, h, c, trim = CREAM) => {
  const r = w * .62;
  k.A(g, ext(`gable${w.toFixed(2)}/${d.toFixed(2)}/${h}`, [[-r, 0], [r, 0], [r * .16, h], [-r * .16, h]], d + .24, .04), c, [0, y, 0]);
  k.F(g, box(w * .28, .1, d + .36, .04), trim, [0, y + h + .03, 0]);
};
export const lights = (k, g, y, w, z) => {
  for (const s of S2) {
    k.F(g, box(.36, .42, .06, .03), WOOD, [s * w * .24, y, z]);
    k.N(g, box(.27, .33, .08, .02), LAMP, [s * w * .24, y, z], { e: 1 });
  }
};
export const door = (k, g, y, z, c) => gwin(k, g, .66, .74, [0, y, z], { c, glow: LAMP, t: .07 });
export const cloth = (k, g, [x, y, z], w, h, c) => {
  for (let i = 0; i < 5; i++) k.F(g, box(w / 5 + .01, h - (i % 2) * .05, .05, .01), c, [x + (i - 2) * w / 5, y - h / 2, z + (i % 2) * .05]);
};
export const palm = (k, g, [x, y, z], h, turn = .12) => {
  const q = k.grp(g, [x, y, z], [0, 0, turn]);
  k.F(q, cyl(.06, .1, h, 8), WOOD, [0, h / 2, 0]);
  for (let i = 0; i < 6; i++) k.F(q, ball(.42, 10), i % 2 ? 0x5aa85a : 0x79c06a, [Math.cos(i / 3 * PI) * .36, h, Math.sin(i / 3 * PI) * .36], { s: [1, .18, .38], r: [0, -i / 3 * PI, 0] });
};
