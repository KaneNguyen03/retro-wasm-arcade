import { PI, S2, T, cyl, ext, kit } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';
import { mat } from '../../../../shared/client/kit.js';
import { METRE, depthAt } from './rules.js';
import { ball, slab, tor } from './shapes.js';
import { RISE, ridgeAhead, shade, swellAhead, waterY } from './view.js';

const KERB = 0xd9c9ae, PAVING = [0xe7b58c, 0xdba47a];
const WALLS = [0xf7d98b, 0xf3a683, 0x9fd3c7, 0xf7b7c5, 0xb9c7ee, 0xd7e3a1], TRIM = 0xfff7e6, SHUTTER = [0x5a8fb0, 0x6d9a72, 0xb0705a], GLASS = 0x8fc7dc, TILE = 0xc9573f;
const AWNINGS = [[0xe2574c, 0xfff7e6], [0x3f97d6, 0xfff7e6], [0x4fa35a, 0xf7e08b]], POLE = 0xb8b2aa, WIRE = 0x2b2431, LAMP = 0xffe9a0, POT = 0xc9704a, LEAF = 0x6fae5a, FLOWER = 0xf25f8a, GAUGE = [0xfff7e6, 0xe2574c];
const WATER = [0x9fdcd4, 0x6cc0c0, 0x3f9dad, 0x2b7695, 0x1f4f78], FOAM = 0xe9fbff;
const ROAD_WIDE = 4.4, WALK_WIDE = 1.3, LOT = 4;

export const LANE = { rider: .8, truck: -1.15, walker: 2, hole: .8 };
export const ROW_LONG = 32;

function house(k, parent, x, z, side, n) {
  const g = k.grp(parent, [x, 0, z], [0, -side * PI / 2, 0]), floors = 2 + n % 3, high = 1.9, wall = WALLS[n * 5 % WALLS.length], [stripe, pale] = AWNINGS[n % 3];
  caster(k.A(g, slab(LOT - .12, floors * high + .3, 3), wall, [0, floors * high / 2, -1.5]));
  k.F(g, slab(2.5, 1.5, .08), SHUTTER[n % 3], [-.3, .85, .02]);
  for (let i = 0; i < 4; i++) k.N(g, slab(2.46, .03, .03), TRIM, [-.3, .4 + i * .32, .07]);
  for (let i = 0; i < 6; i++) k.N(g, slab(.52, .05, .95), i % 2 ? pale : stripe, [-1.6 + i * .52, 1.82, .42], { r: [.32, 0, 0] });
  for (let floor = 1; floor < floors; floor++) {
    const y = floor * high;
    k.N(g, slab(LOT - .1, .12, .7), TRIM, [0, y + .14, .25]);
    for (const s of S2) {
      k.N(g, slab(.8, 1.05, .06), GLASS, [s * .85, y + 1, .03]);
      k.N(g, slab(.05, 1.05, .09), TRIM, [s * .85, y + 1, .04]);
    }
    k.N(g, slab(LOT - .3, .05, .05), SHUTTER[n % 3], [0, y + .62, .56]);
    for (let i = 0; i < 7; i++) k.N(g, slab(.04, .44, .04), SHUTTER[n % 3], [-1.74 + i * .58, y + .42, .56]);
    if ((n + floor) % 2) {
      k.N(g, cyl(.2, .14, .24, 7), POT, [1.35, y + .32, .3]);
      k.N(g, ball(.2), LEAF, [1.35, y + .58, .3]);
      k.N(g, slab(.13, .13, .13), FLOWER, [1.25, y + .72, .5]);
    }
  }
  if (n % 2) caster(k.A(g, ext('nr-roof', [[-2.05, 0], [2.05, 0], [0, 1]], 3.2), TILE, [0, floors * high + .12, -1.45]));
  else {
    k.N(g, slab(LOT, .28, .2), TRIM, [0, floors * high + .2, -.02]);
    k.F(g, cyl(.45, .45, .9, 8), POLE, [.8, floors * high + .7, -1.3], { r: [0, 0, PI / 2] });
  }
}

function pole(k, parent, x, z) {
  const g = k.grp(parent, [x, 0, z]), side = Math.sign(x);
  caster(k.F(g, cyl(.09, .13, 5.4, 7), POLE, [0, 2.3, 0]));
  k.F(g, slab(1.1, .09, .09), POLE, [0, 4.5, 0]);
  for (const r of [.24, .32]) k.N(g, tor(r, .03), WIRE, [-.16 * side, 4.1, .1]);
  k.F(g, slab(.9, .06, .1), POLE, [-.5 * side, 4.95, 0]);
  k.F(g, cyl(.05, .22, .18, 8), TRIM, [-.95 * side, 4.86, 0]);
  k.N(g, ball(.1), LAMP, [-.95 * side, 4.85, 0], { e: 1 });
  for (let i = 0; i < 6; i++) k.N(g, slab(.2, .16, .04), GAUGE[i % 2], [0, -.3 + i * .16, .13]);
}

const span = (k, g, x, y, z) => {
  for (const [dx, drop] of [[-.45, .45], [0, .6], [.45, .4]]) {
    for (let i = 0; i < 5; i++) {
      const a = i / 5, b = (i + 1) / 5, low = t => y - drop * 4 * t * (1 - t), rise = low(b) - low(a), long = 16 / 5;
      k.N(g, cyl(.018, .018, Math.ceil(Math.hypot(long, rise) * 100) / 100, 3), WIRE, [x + dx, (low(a) + low(b)) / 2, z - 16 * (a + b) / 2], { r: [-PI / 2 + Math.atan2(rise, long), 0, 0] });
    }
  }
};

const caster = mesh => { mesh.userData.casts = true; };

export function row(parent, index) {
  const k = kit(2.6), g = k.grp(parent);
  for (const s of S2) {
    for (let i = 0; i < ROW_LONG / 4; i++) k.N(g, slab(WALK_WIDE, .9, 3.98), PAVING[i % 2], [s * (ROAD_WIDE + WALK_WIDE) / 2, -.37, -4 * i - 2]);
    k.N(g, slab(.16, .94, ROW_LONG), KERB, [s * ROAD_WIDE / 2, -.36, -ROW_LONG / 2]);
    for (let i = 0; i < ROW_LONG / LOT; i++) house(k, g, s * (ROAD_WIDE / 2 + WALK_WIDE), -LOT * (i + .5), s, index * 8 + i + (s > 0 ? 0 : 3));
  }
  for (let i = 0; i < ROW_LONG / 16; i++) {
    pole(k, g, 2.55, -16 * i - 4);
    span(k, g, 2.55, 4.55, -16 * i - 4);
  }
  g.traverse(mesh => { mesh.castShadow = !!mesh.userData.casts; });
  const root = bake(g);
  parent.remove(g);
  parent.add(root);
  const lines = root.children.filter(mesh => mesh.material.isShaderMaterial), shades = root.children.filter(mesh => mesh.castShadow);
  return {
    root,
    near(close) {
      for (const mesh of lines) mesh.visible = close;
      for (const mesh of shades) mesh.castShadow = close;
    },
  };
}

const BITS = 2, STRIPS = 44, RIDGES = [80, 62, 45, 28];

export function water(parent) {
  const quads = STRIPS * 3 + RIDGES.length, geometry = new T.BufferGeometry();
  const [spots, ups, tints] = ['position', 'normal', 'color'].map(name => {
    const list = new Float32Array(quads * 12);
    geometry.setAttribute(name, new T.BufferAttribute(list, 3));
    return list;
  });
  for (let i = 1; i < ups.length; i += 3) ups[i] = 1;
  geometry.setIndex(Array.from({ length: quads }, (_, i) => [0, 1, 2, 2, 1, 3].map(corner => 4 * i + corner)).flat());
  const sheet = new T.Mesh(geometry, new T.MeshToonMaterial({ vertexColors: true, gradientMap: mat(FOAM).gradientMap }));
  sheet.receiveShadow = true;
  sheet.frustumCulled = false;
  parent.add(sheet);
  const shades = WATER.map(color => new T.Color(color).toArray()), foam = new T.Color(FOAM).toArray();
  let quad = 0;
  const lay = (x, wide, near, far, low, high, tint) => {
    for (const [i, [side, metre, y]] of [[-1, near, low], [1, near, low], [-1, far, high], [1, far, high]].entries()) {
      spots.set([x + side * wide / 2, y, -metre], quad * 12 + i * 3);
      tints.set(tint, quad * 12 + i * 3);
    }
    quad += 1;
  };
  return {
    apply(state, pos, part, time, calm) {
      const here = pos / METRE, first = Math.floor(here / BITS) - 3, level = waterY(state) + .0007;
      const height = metre => level + swellAhead(state, part, metre - here) * RISE;
      quad = 0;
      for (let at = first; at < first + STRIPS; at++) {
        const near = at * BITS, low = height(near), high = height(near + BITS), y = (low + high) / 2 + .012;
        lay(0, ROAD_WIDE + 2 * WALK_WIDE, near, near + BITS, low, high, shades[shade(depthAt(state, Math.max(near, 0) * METRE))]);
        const x = ((at * 37 % 30) - 15) / 10 + (calm ? 0 : .12 * Math.sin(time * 1.3 + at));
        lay(x, .5, near + .97, near + 1.03, y, y, foam);
        lay(x + .35, .3, near + .83, near + .89, y, y, foam);
      }
      for (const phase of RIDGES) {
        const ahead = ridgeAhead(state, part, phase), y = height(here + ahead) + .02, thick = swellAhead(state, part, ahead) > 0 ? .11 : 0;
        lay(0, ROAD_WIDE - .3, here + ahead - thick, here + ahead + thick, y, y, foam);
      }
      geometry.attributes.position.needsUpdate = geometry.attributes.color.needsUpdate = true;
    },
  };
}
