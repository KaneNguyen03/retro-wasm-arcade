import { T } from '../../../../shared/client/kit.js';
import { PI, S2, arch, box, cyl, holes, kit, tor } from '../../../../shared/client/parts.js';
import { DEPTH } from './view.js';
import { curtain, fan, motorbike, sunPatch, teaSet, tree } from './covers.js';
import { cat, grandmother, mynah, rod } from './people.js';
import { bake } from '../../../../shared/client/bake.js';

const WALL = 0xf3bd90, DADO = 0xe0a077, SKIRT = 0xb9774f, WOOD = 0x9a6a3e, WOOD_LIGHT = 0xc08d57, DOOR = 0x6b4430;
const GATE = 0x3f8055, DAY = 0xcfeafa, YARD = 0xf3e7b9, GAP = 0x3a241c, UNDER = 0xa6614c, IRON = 0xaab4bf;
const BEAM = 0x6b4430, ROOF = 0xc8674a, PAPER = 0xfffdf4, RED = 0xd8503f, INK = 0x2b2431, BRASS = 0xe2b063;
const HALF = 1.5, TALL = 3, BEHIND = 3, THICK = 30;

let floorTexture = null;
const floorMap = () => {
  if (floorTexture) return floorTexture;
  const size = 128, canvas = document.createElement('canvas'), c = canvas.getContext('2d');
  canvas.width = canvas.height = size;
  c.fillStyle = '#f4e7cf';
  c.fillRect(0, 0, size, size);
  const half = size / 2;
  for (const [x, y, dark] of [[0, 0, 1], [half, half, 1], [half, 0, 0], [0, half, 0]]) {
    c.fillStyle = dark ? '#a6614c' : '#f4e7cf';
    c.fillRect(x, y, half, half);
    c.fillStyle = dark ? '#f4e7cf' : '#c98b6f';
    c.beginPath();
    c.moveTo(x + half / 2, y + 12);
    c.lineTo(x + half - 12, y + half / 2);
    c.lineTo(x + half / 2, y + half - 12);
    c.lineTo(x + 12, y + half / 2);
    c.fill();
    c.fillStyle = dark ? '#a6614c' : '#f4e7cf';
    c.beginPath();
    c.arc(x + half / 2, y + half / 2, 7, 0, 7);
    c.fill();
  }
  c.strokeStyle = '#8d5544';
  c.lineWidth = 2;
  c.strokeRect(0, 0, size, size);
  c.strokeRect(0, 0, half, half);
  c.strokeRect(half, half, half, half);
  floorTexture = new T.CanvasTexture(canvas);
  floorTexture.colorSpace = T.SRGBColorSpace;
  floorTexture.wrapS = floorTexture.wrapT = T.RepeatWrapping;
  floorTexture.anisotropy = 4;
  return floorTexture;
};

const lifted = [];
const liftedTile = odd => (lifted[odd] ??= new T.MeshLambertMaterial({ map: Object.assign(floorMap().clone(), { needsUpdate: true, repeat: new T.Vector2(1, DEPTH), offset: new T.Vector2(0, odd * DEPTH) }) }));
const TOP = new T.PlaneGeometry(.96, DEPTH - .04);

const SEED = 0xe2b063, HUSK = 0x6b4430, CUP = 0x7fb0c4;
let floorMaterial = null;
const floors = {};

function gate(k, g, z) {
  const wall = k.grp(g, [0, 0, z]);
  k.F(wall, holes('tnt-end', [[-HALF - .2, 0], [HALF + .2, 0], [HALF + .2, TALL + .5], [-HALF - .2, TALL + .5]], [arch(1.8, 2.7, 0, .03)], .24, .02), WALL);
  k.N(g, box(90, 14, .05, .01), DAY, [0, 7, z - 4], { e: 1 });
  k.N(g, box(90, .05, 4.2, .01), YARD, [0, -.02, z - 2], { e: 1 });
  k.F(g, box(2 * HALF + .7, .24, .34, .03), BEAM, [0, TALL + .62, z + .05]);
  for (let x = -HALF - .1; x <= HALF + .11; x += .32) k.F(g, cyl(.17, .17, .6, 10), ROOF, [x, TALL + .84, z + .2], { r: [PI / 2 - .35, 0, 0] });
  for (const s of S2) {
    const leaf = k.grp(g, [s * .45, 0, z + .16]);
    for (const [w, h, x, y] of [[.86, .08, 0, .06], [.86, .08, 0, .78], [.86, .08, 0, 1.86], [.08, 1.9, -.39, .95], [.08, 1.9, .39, .95]]) k.F(leaf, box(w, h, .06, .02), GATE, [x, y, 0]);
    k.F(leaf, box(.7, .64, .03, .01), GATE, [0, .42, 0]);
    for (let i = 0; i < 4; i++) k.N(leaf, cyl(.018, .018, 1.04, 6), GATE, [-.27 + i * .18, 1.32, 0]);
    k.F(leaf, tor(.09, .018), GATE, [0, 1.98, 0]);
  }
}

function table(k, g, live, at) {
  const t = k.grp(g, at);
  k.F(t, box(.62, .06, .95, .02), WOOD_LIGHT, [0, .62, 0]);
  for (const x of S2) for (const z of S2) k.F(t, box(.06, .6, .06, .02), WOOD, [x * .25, .3, z * .4]);
  const chair = k.grp(g, [at[0] - .02, 0, at[2] + 1.05]);
  k.F(chair, box(.46, .05, .46, .02), WOOD_LIGHT, [0, .36, 0]);
  k.F(chair, box(.05, .5, .46, .02), WOOD, [.22, .64, 0]);
  for (const x of S2) for (const z of S2) k.F(chair, box(.05, .36, .05, .02), WOOD, [x * .18, .18, z * .18]);
  return teaSet(live, [at[0], .65, at[2] - .1]);
}

function shutter(k, g, live, z) {
  const s = k.grp(g, [HALF - .03, 1.55, z]);
  k.F(s, box(.06, 1.15, .84, .02), WOOD);
  for (let i = 0; i < 7; i++) k.N(s, box(.03, .07, .7, .01), WOOD_LIGHT, [-.03, -.45 + i * .15, 0], { r: [0, 0, .5] });
  return sunPatch(live, [.42, .012, z + .1]);
}

function door(k, g, live, z) {
  k.N(g, box(.04, 2.1, .9, .01), DOOR, [-HALF + .02, 1.05, z]);
  k.F(g, box(.06, 2.2, .08, .02), WOOD, [-HALF + .03, 1.1, z - .5]);
  k.F(g, box(.06, 2.2, .08, .02), WOOD, [-HALF + .03, 1.1, z + .5]);
  return curtain(live, [-HALF + .1, 2.1, z]);
}

function wallThings(k, g, far) {
  const left = -HALF + .03, calendar = k.grp(g, [left, 1.7, -1.1]);
  k.F(calendar, box(.03, .5, .36, .01), PAPER);
  k.N(calendar, box(.034, .14, .36, .01), RED, [0, .18, 0]);
  k.N(calendar, box(.034, .16, .14, .01), INK, [.002, -.06, 0]);
  const clock = k.grp(g, [left, 2.25, -2.2]);
  k.F(clock, cyl(.2, .2, .04, 20), PAPER, [0, 0, 0], { r: [0, 0, PI / 2] });
  k.N(clock, box(.03, .13, .02, .005), INK, [.024, .05, 0]);
  k.N(clock, box(.03, .02, .1, .005), INK, [.024, 0, .04]);
  const frame = k.grp(g, [HALF - .03, 2.1, Math.min(-2.8, far + 4.2)]);
  k.F(frame, box(.04, .42, .54, .01), BRASS);
  k.N(frame, box(.044, .32, .44, .01), PAPER);
  for (const [z, tall] of [[-.1, .2], [.06, .16]]) k.N(frame, box(.048, tall, .1, .02), INK, [0, -.16 + tall / 2, z]);
}

export function house(parent, tiles) {
  const k = kit(2.6), g = k.grp(parent), still = new T.Group(), n = tiles.length, far = -(n * DEPTH + .3), long = BEHIND - far, mid = (BEHIND + far) / 2;
  floorMaterial ??= new T.MeshLambertMaterial({ map: Object.assign(floorMap().clone(), { needsUpdate: true }) });
  floorMaterial.map.repeat.set(HALF * 2, long);
  const floor = new T.Mesh(floors[n] ??= new T.PlaneGeometry(HALF * 2, long), floorMaterial);
  floor.rotation.x = -PI / 2;
  floor.position.z = mid;
  floor.receiveShadow = true;
  g.add(floor);
  for (const s of S2) {
    k.N(still, box(THICK, TALL, long, .02), WALL, [s * (HALF + THICK / 2), TALL / 2, mid]).castShadow = false;
    k.N(still, box(.03, .9, long, .01), DADO, [s * (HALF - .01), .45, mid]);
    k.N(still, box(.05, .12, long, .01), SKIRT, [s * (HALF - .02), .06, mid]);
  }
  gate(k, still, far);
  wallThings(k, still, far);

  const shown = { fan: [], cicadas: [], bike: [] };
  for (let z = -1.5; z > far + 1.6; z -= 2.6) shown.cicadas.push(shutter(k, still, g, z));
  for (let z = -3.2; z > far + 4.4; z -= 4) shown.fan.push(door(k, still, g, z));
  shown.fan.push(fan(g, [1.05, 0, far + 2.9]));
  shown.cicadas.push(tree(g, [1.25, 0, far - 2.4]));
  shown.bike.push(motorbike(g, [0, 0, far - 1.2]), table(k, still, g, [1.12, 0, -Math.round(n * .36) * DEPTH - .2]));

  const granny = grandmother(g, [-1.1, 1.6, far + 2.2]);
  const heard = { fan: [1.05, 1.95, far + 2.9], cicadas: [.35, 2.55, far], bike: [-.35, 1.7, far + .3] };
  let bird = null, puss = null;
  tiles.forEach((kind, i) => {
    const z = -(i + .5) * DEPTH;
    if (kind == 'creak') {
      const side = i % 2 ? 1 : -1;
      k.N(still, box(.98, .01, DEPTH - .02, .004), GAP, [0, .006, z]);
      const slab = k.grp(still, [-side * .48, .02, z], [0, 0, side * .16]);
      k.F(slab, box(.96, .05, DEPTH - .04, .01), UNDER, [side * .48, .025, 0]);
      k.N(slab, box(.02, .012, DEPTH - .04, .004), GAP, [side * .44, .056, 0], { r: [0, .5, 0] });
      const lid = k.grp(g, [-side * .48, .02, z], [0, 0, side * .16]);
      const top = new T.Mesh(TOP, liftedTile(i % 2));
      top.rotation.x = -PI / 2;
      top.position.set(side * .48, .052, 0);
      top.receiveShadow = true;
      lid.add(top);
    }
    if (kind == 'cat') puss = cat(g, [.2, .02, z]);
    if (kind == 'bird') {
      for (let j = 0; j < 16; j++) k.N(still, box(.06, .022, .04, .01), j % 3 ? SEED : HUSK, [.44 * Math.sin(i * 7 + j * 2.4), .012, z + .21 * Math.cos(i * 5 + j * 1.7)], { r: [0, j, 0] });
      if (tiles[i - 1] != 'bird') k.F(still, cyl(.07, .05, .09, 10), CUP, [-.3, .05, z + .05], { r: [0, .6, 1.35] });
      if (tiles[i - 1] == 'bird') {
        k.F(still, box(.9, .05, .05, .02), IRON, [HALF - .45, 2.2, z + DEPTH / 2]);
        rod(k, still, [.62, 2.2, z + DEPTH / 2], [.62, 1.98, z + DEPTH / 2], .012, IRON);
        bird = mynah(g, [.62, 1.55, z + DEPTH / 2]);
      }
    }
  });
  g.add(...bake(still).children);
  return { group: g, shown, granny, bird, puss, mid, heard };
}
