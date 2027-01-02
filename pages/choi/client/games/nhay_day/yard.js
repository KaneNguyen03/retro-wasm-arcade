import { bake } from '../../../../shared/client/bake.js';
import { PI, S2, T, cyl, ext, kit } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';
import { hoop, orb, pill, slab } from './shapes.js';

const TILE = 0xd9795b, JOINT = 0xc4674b, GRASS = 0x8cc26a, CHALK = 0xfff6e6, WOOD = 0x9a6238, DARK = 0x6e4428;
const LEAF = [0x4f9a4c, 0x63ad52, 0x7fbf55], RUST = 0xd9683a, WALL = 0xfbe6a2, BASE = 0x6fa8a0, ROOF = 0xb9503c, SHUTTER = 0x3c8c86, DIM = 0x4b6a78;
const k = kit(3);

function almond(parent, x, z, size) {
  const g = k.grp(parent, [x, 0, z], [0, 0, 0], size);
  k.A(g, cyl(.13, .24, 4.4, 10), WOOD, [0, 2.2, 0]);
  for (const [i, [y, r]] of [[1.95, 1.75], [3.05, 1.35], [4.1, .9]].entries()) {
    k.A(g, cyl(r * .72, r, .3, 11), LEAF[i], [0, y, 0]);
    for (let n = 0; n < 7; n++) {
      const a = n * .898 + i;
      k.F(g, orb(r * .34, 9), LEAF[(i + n) % 3], [Math.cos(a) * r * .82, y + .1, Math.sin(a) * r * .82], { s: [1, .5, 1] });
      if (n % 3 == 0) k.N(g, orb(.1, 6), RUST, [Math.cos(a + .4) * r * .9, y + .2, Math.sin(a + .4) * r * .9], { s: [1.4, .35, 1] });
    }
  }
  k.F(g, hoop(.55, .09), CHALK, [0, .08, 0], { r: [PI / 2, 0, 0] });
}

function school(parent) {
  const g = k.grp(parent, [-1, 0, -8.6]);
  k.A(g, slab(19, 3.4, 1), WALL, [0, 1.7, 0]);
  k.F(g, slab(19.1, .7, 1.1), BASE, [0, .35, 0]);
  k.A(g, ext('nd-roof', [[-10, 0], [10, 0], [9, 1.25], [-9, 1.25]], 1.9, .03), ROOF, [0, 3.4, .1]);
  for (let x = -8; x <= 8; x += 2) {
    k.F(g, slab(1.06, 1.3, .1), DIM, [x, 1.95, .5]);
    for (const s of S2) k.F(g, slab(.5, 1.34, .06), SHUTTER, [x + s * .76, 1.95, .56], { r: [0, -s * .3, 0] });
  }
}

function ground(parent) {
  k.N(parent, slab(60, .1, 50), GRASS, [0, -.11, 0]);
  k.N(parent, slab(13, .1, 12.5), TILE, [0, -.05, .6]);
  for (let i = -5; i <= 5; i++) {
    k.N(parent, slab(.035, .012, 12.4), JOINT, [i * 1.15, .004, .6]);
    k.N(parent, slab(12.9, .012, .035), JOINT, [0, .004, .6 + i * 1.15]);
  }
  const hop = k.grp(parent, [1.5, .012, 4.5], [0, .5, 0]);
  for (const [x, z] of [[0, 0], [0, -.55], [-.28, -1.1], [.28, -1.1], [0, -1.65]]) for (const s of S2) {
    k.N(hop, slab(.56, .014, .045), CHALK, [x, 0, z + s * .275]);
    k.N(hop, slab(.045, .014, .56), CHALK, [x + s * .28, 0, z]);
  }
  for (const [x, z, c, a] of [[-1.5, 2.5, 0xffc93c, .3], [-1.25, 2.6, 0xffc93c, .1], [3.3, 1.7, 0x4a8fd0, -.5], [3.52, 1.62, 0x4a8fd0, -.7]]) {
    k.F(parent, pill(.07, .16), c, [x, .03, z], { r: [PI / 2, 0, a], s: [1, 1, .35] });
  }
}

function bench(parent) {
  const g = k.grp(parent, [-3.7, 0, -2.7], [0, .5, 0]);
  k.F(g, slab(1.7, .09, .46), 0xd8d0c0, [0, .42, 0]);
  for (const s of S2) k.F(g, slab(.14, .4, .38), 0xbfb6a5, [s * .62, .2, 0]);
  for (const [i, c] of [0x3f7fc4, 0xe58a2f, 0x9a5cb5].entries()) {
    k.F(g, slab(.36, .42, .2), c, [-.5 + .5 * i, .67, 0], { r: [0, .2 * (i - 1), 0] });
    k.N(g, slab(.24, .15, .04), CHALK, [-.5 + .5 * i, .6, .11], { r: [0, .2 * (i - 1), 0] });
  }
}

export function yard(scene) {
  const root = new T.Group();
  ground(root);
  school(root);
  almond(root, -4.9, -4.3, 1);
  almond(root, 3.2, -6.3, .92);
  bench(root);
  const at = [1.5, 0, -3.7], turn = [0, .35, 0], stand = k.grp(root, at, turn);
  for (const s of S2) {
    k.F(stand, slab(.13, 1.75, .13), DARK, [s * .78, .87, 0]);
    k.F(stand, slab(.13, .1, .85), DARK, [s * .78, .05, 0]);
  }
  k.F(stand, slab(1.85, .13, .15), DARK, [0, 1.72, 0]);
  scene.add(bake(root));
  const drum = k.grp(k.grp(scene, at, turn), [0, 1.68, 0]);
  const shell = [0, -.72, 0], flat = [PI / 2, 0, 0];
  k.A(drum, cyl(.46, .5, .4, 22), 0xc53a2b, [0, shell[1], .18], { r: flat });
  k.A(drum, cyl(.5, .46, .4, 22), 0xc53a2b, [0, shell[1], -.2], { r: flat });
  for (const s of S2) {
    k.F(drum, cyl(.45, .45, .05, 22), 0xf3dfb4, [0, shell[1], s * .39], { r: flat });
    k.F(drum, hoop(.455, .035), DARK, [0, shell[1], s * .37]);
    k.F(drum, cyl(.018, .018, .32, 6), DARK, [s * .3, -.17, 0]);
  }
  k.N(drum, hoop(.17, .022), 0xc53a2b, [0, shell[1], .42]);
  settle(drum);
  return { drum };
}
