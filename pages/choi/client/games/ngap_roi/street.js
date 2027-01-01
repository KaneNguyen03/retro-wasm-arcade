import { C, PI, S2, T, ball, cyl, dome, ext, kit, tor } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';
import { bake } from '../../../../shared/client/bake.js';
import { mat } from '../../../../shared/client/kit.js';
import { CELL, CELLS, METRE, STREET, depthAt } from './rules.js';
import { RISE, SHADES, along, roadY, shade, waterY } from './view.js';

const ROAD = 0x7d7a86, LINE = 0xfbf1dc, KERB = 0xd9c9ae, PAVING = [0xe7b58c, 0xdba47a];
const WALLS = [0xf7d98b, 0xf3a683, 0x9fd3c7, 0xf7b7c5, 0xb9c7ee, 0xd7e3a1], TRIM = 0xfff7e6, SHUTTER = [0x5a8fb0, 0x6d9a72, 0xb0705a], GLASS = 0x8fc7dc, TILE = 0xc9573f;
const AWNINGS = [[0xe2574c, 0xfff7e6], [0x3f97d6, 0xfff7e6], [0x4fa35a, 0xf7e08b]], POLE = 0xb8b2aa, WIRE = 0x2b2431, LAMP = 0xffe9a0, POT = 0xc9704a, LEAF = 0x6fae5a, FLOWER = 0xf25f8a, GAUGE = [0xfff7e6, 0xe2574c];
const WATER = [0x9fdcd4, 0x6cc0c0, 0x3f9dad, 0x2b7695, 0x1f4f78], FOAM = 0xe9fbff;
const ROAD_WIDE = 4.4, WALK_WIDE = 1.3, LOT = 4, BITS = 2;

export const LANE = { rider: .8, truck: -1.15, walker: 2, hole: .8 };
export const STREET_LONG = STREET / METRE;

const slab = (w, h, d) => C(`nr-slab${[w, h, d]}`, () => new T.BoxGeometry(w, h, d));

function house(k, parent, x, z, side, n) {
  const g = k.grp(parent, [x, 0, z], [0, -side * PI / 2, 0]), floors = 2 + n % 3, high = 1.9, wall = WALLS[n * 5 % WALLS.length], [stripe, pale] = AWNINGS[n % 3];
  k.A(g, slab(LOT - .12, floors * high + .3, 3), wall, [0, floors * high / 2, -1.5]);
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
      k.N(g, cyl(.2, .14, .24, 10), POT, [1.35, y + .32, .3]);
      k.N(g, ball(.26, 8), LEAF, [1.35, y + .58, .3]);
      k.N(g, slab(.13, .13, .13), FLOWER, [1.25, y + .72, .5]);
    }
  }
  if (n % 2) k.A(g, ext('nr-roof', [[-2.05, 0], [2.05, 0], [0, 1]], 3.2), TILE, [0, floors * high + .12, -1.45]);
  else {
    k.N(g, slab(LOT, .28, .2), TRIM, [0, floors * high + .2, -.02]);
    k.F(g, cyl(.45, .45, .9, 14), POLE, [.8, floors * high + .7, -1.3], { r: [0, 0, PI / 2] });
  }
}

function pole(k, parent, x, z) {
  const g = k.grp(parent, [x, 0, z]), side = Math.sign(x);
  k.F(g, cyl(.09, .13, 5.4, 10), POLE, [0, 2.3, 0]);
  k.F(g, slab(1.1, .09, .09), POLE, [0, 4.5, 0]);
  for (const r of [.24, .32]) k.N(g, tor(r, .03), WIRE, [-.16 * side, 4.1, .1]);
  k.F(g, slab(.9, .06, .1), POLE, [-.5 * side, 4.95, 0]);
  k.F(g, dome(.2), TRIM, [-.95 * side, 4.86, 0]);
  k.N(g, ball(.12, 10), LAMP, [-.95 * side, 4.85, 0], { e: 1 });
  for (let i = 0; i < 6; i++) k.N(g, slab(.2, .16, .04), GAUGE[i % 2], [0, -.3 + i * .16, .13]);
}

const span = (k, g, x, y, z) => {
  for (const [dx, drop] of [[-.45, .45], [0, .6], [.45, .4]]) {
    for (let i = 0; i < 6; i++) {
      const a = i / 6, b = (i + 1) / 6, low = t => y - drop * 4 * t * (1 - t), rise = low(b) - low(a), long = 16 / 6;
      k.N(g, cyl(.018, .018, Math.ceil(Math.hypot(long, rise) * 100) / 100, 4), WIRE, [x + dx, (low(a) + low(b)) / 2, z - 16 * (a + b) / 2], { r: [-PI / 2 + Math.atan2(rise, long), 0, 0] });
    }
  }
};

export function road(parent, state, index) {
  const k = kit(2.6), from = index * STREET, g = k.grp(parent, [0, 0, along(from)]), long = CELL / 2 / METRE;
  for (let i = 0; i < CELLS * 2; i++) {
    const near = from + i * CELL / 2, y = [near, near + CELL / 2].map(pos => roadY(state, pos)), tilt = Math.atan2(y[1] - y[0], long);
    k.N(g, slab(ROAD_WIDE, .2, 4.06), ROAD, [0, (y[0] + y[1]) / 2 - .1, -(i + .5) * long], { r: [tilt, 0, 0] });
    k.N(g, slab(.12, .02, 1.6), LINE, [-.15, (y[0] + y[1]) / 2 + .01, -(i + .5) * long], { r: [tilt, 0, 0] });
  }
  return settle(g);
}

export function row(parent, index) {
  const k = kit(2.6), g = k.grp(parent);
  for (const s of S2) {
    for (let i = 0; i < STREET_LONG / 4; i++) k.N(g, slab(WALK_WIDE, .9, 3.98), PAVING[i % 2], [s * (ROAD_WIDE + WALK_WIDE) / 2, -.37, -4 * i - 2]);
    k.N(g, slab(.16, .94, STREET_LONG), KERB, [s * ROAD_WIDE / 2, -.36, -STREET_LONG / 2]);
    for (let i = 0; i < STREET_LONG / LOT; i++) house(k, g, s * (ROAD_WIDE / 2 + WALK_WIDE), -LOT * (i + .5), s, index * 7 + i + (s > 0 ? 0 : 3));
  }
  for (let i = 0; i < STREET_LONG / 16; i++) {
    pole(k, g, 2.55, -16 * i - 4);
    span(k, g, 2.55, 4.55, -16 * i - 4);
  }
  const still = bake(g);
  parent.remove(g);
  parent.add(still);
  return still;
}

export function water(parent, long = 100) {
  const k = kit(0), g = k.grp(parent), strips = [], foams = [];
  for (let i = 0; i < long / BITS; i++) {
    const strip = k.N(g, slab(ROAD_WIDE + .02, .4, BITS), WATER[0]);
    strip.castShadow = false;
    strips.push(strip);
    const foam = k.grp(g);
    k.N(foam, slab(.5, .012, .05), FOAM);
    k.N(foam, slab(.3, .012, .05), FOAM, [.35, 0, .14]);
    foams.push(settle(foam));
  }
  return {
    root: g,
    apply(state, pos, time, calm) {
      const first = Math.floor(pos / METRE / BITS) - 3, y = waterY(state);
      strips.forEach((strip, i) => {
        const metre = Math.max(0, (first + i) * BITS), depth = depthAt(state, metre * METRE), at = first + i;
        const ahead = Math.abs(at * BITS - pos / METRE), swell = state.swell * RISE * Math.max(0, 1 - ahead / 7);
        strip.material = mat(WATER[Math.min(SHADES - 1, shade(depth))]);
        strip.position.set(0, y + swell - .2, -(at + .5) * BITS);
        foams[i].visible = depth > 60;
        foams[i].position.set(((at * 37 % 30) - 15) / 10 + (calm ? 0 : .12 * Math.sin(time * 1.3 + at)), y + swell + .012, -(at + .5) * BITS);
      });
    },
  };
}
