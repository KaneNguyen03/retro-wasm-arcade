import { C, S2, T, cyl } from '../../../../shared/client/parts.js';
import { copies, slab, solid } from './shapes.js';
import { RAMP } from './view.js';

export const LONG = 9.2;
export const BLOCKS = 6;
const LANE = 0xe7bd85, SIDE = 0xd2a068, LINE = 0xc78f58, WOOD = 0xa9683f, POST = 0x7d4e33, CREAM = 0xfff3dc, PLANK = 0xc07a45, BEAM = 0x7d4e33, EDGE = 0xffd24a;
const AWNINGS = [[0xd8503f, 0x4fa35a], [0x3f97d6, 0xf2a33a]];
const WALLS = [[0xf7cf6b, 0xf4b58a], [0xa9d3c0, 0xf0d9a8]], ROOFS = [[0xb55a3c, 0x9c4b36], [0x9c4b36, 0xb55a3c]];
const HEAPS = [[0xe2503f, 0x8fc25c, 0xf7b32b, 0xb06bc0], [0xf2883a, 0x4fa35a, 0xfff3dc, 0xe2503f]];

const heap = () => C('gh-heap', () => new T.IcosahedronGeometry(.15, 1));

function stall(k, still, s, z, awning, heaps) {
  const at = k.grp(still, [s * 3.15, 0, z]);
  k.F(at, slab(1.3, .1, 2.5), WOOD, [0, .72, 0]);
  k.N(at, slab(1.1, .68, 2.3), POST, [s * .05, .34, 0]);
  for (const [i, c] of heaps.entries()) {
    const spot = [-s * (i % 2 ? .1 : .2), .8, -.85 + i * .56];
    k.N(at, slab(.9, .1, .5), CREAM, [0, .8, spot[2]]);
    for (const [x, y, d] of [[-.2, .1, -.1], [.12, .1, .1], [-.05, .24, 0], [.3, .09, -.08]]) k.N(at, heap(), c, [spot[0] + x, spot[1] + y, spot[2] + d]).castShadow = false;
  }
  for (const d of S2) k.N(at, cyl(.045, .045, 2.3, 6), POST, [-s * .6, 1.15, d * 1.2]);
  for (let i = 0; i < 6; i++) k.N(at, slab(1.7, .06, .46), i % 2 ? CREAM : awning, [s * .05, 2.3, -1.15 + i * .46], { r: [0, 0, s * .2] });
}

const block = i => solid((k, g) => {
  const flat = mesh => { mesh.castShadow = false; };
  flat(k.N(g, slab(5, .1, LONG), LANE, [0, -.05, 0]));
  for (const s of S2) {
    flat(k.N(g, slab(12, .1, LONG), SIDE, [s * 8.5, -.04, 0]));
    for (let n = 0; n < 2; n++) {
      const z = (n - .5) * LONG / 2, c = (n + (s > 0 ? 1 : 0)) % 2;
      stall(k, g, s, z, AWNINGS[i][c], HEAPS[c]);
      flat(k.N(g, slab(3, 2.5 + .5 * c, LONG / 2 - .1), WALLS[i][c], [s * 6.2, 1.25, z]));
      flat(k.N(g, slab(3.5, .2, LONG / 2), ROOFS[i][c], [s * 6.1, 2.65 + .5 * c, z], { r: [0, 0, s * .22] }));
      flat(k.N(g, slab(.06, 1.4, .9), POST, [s * 4.69, .7, z + 1]));
      flat(k.N(g, slab(.06, .7, .8), CREAM, [s * 4.69, 1.5, z - .9]));
    }
  }
  for (const [x, z] of [[-.9, -3.4], [.6, -1.2], [-.4, 1.4], [1.3, 3.3]]) flat(k.N(g, slab(.7, .012, .1), LINE, [x, .005, z]));
}, true, 1.8);

const wedge = (high, deep) => new T.ExtrudeGeometry(new T.Shape([[-1.5, 0], [1.5, 0], [-1.5, high]].map(a => new T.Vector2(...a))), { depth: deep, bevelEnabled: false }).translate(0, 0, -deep / 2);

export const ramps = n => copies(solid((k, g) => {
  k.N(g, wedge(2 * RAMP, 1.5), PLANK);
  k.N(g, wedge(2 * RAMP - .03, 1.56), BEAM);
  for (const x of [-1, -.35, .3, .95]) k.N(g, slab(.09, .03, 1.52), EDGE, [x, RAMP - x * RAMP / 1.5 + .008, 0], { r: [0, 0, -Math.atan(RAMP / 1.5)] });
}), n);

export function market(scene) {
  const two = [0, 1].map(i => copies(block(i), BLOCKS / 2));
  const row = Array.from({ length: BLOCKS }, (_, i) => two[i % 2][(i - i % 2) / 2]);
  scene.add(...row);
  return far => {
    const first = Math.floor((far - 9) / LONG);
    for (let n = first; n < first + BLOCKS; n++) row[((n % BLOCKS) + BLOCKS) % BLOCKS].position.z = far - n * LONG;
  };
}
