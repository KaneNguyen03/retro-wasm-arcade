import { T } from '../../../../shared/client/kit.js';
import { PI, S2, arch, box, cyl, holes, kit, tor } from '../../../../shared/client/parts.js';
import { DEPTH } from './view.js';
import { curtain, fan, motorbike, sunPatch, teaSet, tree } from './covers.js';
import { cat, grandmother, mynah, rod } from './people.js';

const WALL = 0xf3bd90, DADO = 0xe0a077, SKIRT = 0xb9774f, WOOD = 0x9a6a3e, WOOD_LIGHT = 0xc08d57, DOOR = 0x6b4430;
const GATE = 0x3f8055, DAY = 0xfffbe2, YARD = 0xf3e7b9, LOOSE = 0xf2d7a0, CRACK = 0x5b4436, IRON = 0xaab4bf;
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

const SHADE = new T.MeshBasicMaterial({ color: 0x51617f, transparent: true, opacity: .3, depthWrite: false });
const SQUARE = new T.PlaneGeometry(.94, DEPTH - .04);

function gate(k, g, z) {
  const wall = k.grp(g, [0, 0, z]);
  k.F(wall, holes('tnt-end', [[-HALF - .2, 0], [HALF + .2, 0], [HALF + .2, TALL + .5], [-HALF - .2, TALL + .5]], [arch(1.8, 2.7, 0, .03)], .24, .02), WALL);
  k.N(g, box(90, 14, .05, .01), DAY, [0, 7, z - 4], { e: 1 });
  k.N(g, box(90, .05, 4.2, .01), YARD, [0, -.02, z - 2], { e: 1 });
  for (const s of S2) {
    const leaf = k.grp(g, [s * .45, 0, z + .16]);
    for (const [w, h, x, y] of [[.86, .08, 0, .06], [.86, .08, 0, .78], [.86, .08, 0, 1.86], [.08, 1.9, -.39, .95], [.08, 1.9, .39, .95]]) k.F(leaf, box(w, h, .06, .02), GATE, [x, y, 0]);
    k.F(leaf, box(.7, .64, .03, .01), GATE, [0, .42, 0]);
    for (let i = 0; i < 4; i++) k.N(leaf, cyl(.018, .018, 1.04, 6), GATE, [-.27 + i * .18, 1.32, 0]);
    k.F(leaf, tor(.09, .018), GATE, [0, 1.98, 0]);
  }
}

function table(k, g, at) {
  const t = k.grp(g, at);
  k.F(t, box(.62, .06, .95, .02), WOOD_LIGHT, [0, .62, 0]);
  for (const x of S2) for (const z of S2) k.F(t, box(.06, .6, .06, .02), WOOD, [x * .25, .3, z * .4]);
  const chair = k.grp(g, [at[0] - .02, 0, at[2] + 1.05]);
  k.F(chair, box(.46, .05, .46, .02), WOOD_LIGHT, [0, .36, 0]);
  k.F(chair, box(.05, .5, .46, .02), WOOD, [.22, .64, 0]);
  for (const x of S2) for (const z of S2) k.F(chair, box(.05, .36, .05, .02), WOOD, [x * .18, .18, z * .18]);
  return teaSet(t, [0, .65, -.1]);
}

function shutter(k, g, z) {
  const s = k.grp(g, [HALF - .03, 1.55, z]);
  k.F(s, box(.06, 1.15, .84, .02), WOOD);
  for (let i = 0; i < 7; i++) k.N(s, box(.03, .07, .7, .01), WOOD_LIGHT, [-.03, -.45 + i * .15, 0], { r: [0, 0, .5] });
  return sunPatch(g, [.42, .012, z + .1]);
}

function door(k, g, z) {
  k.N(g, box(.04, 2.1, .9, .01), DOOR, [-HALF + .02, 1.05, z]);
  k.F(g, box(.06, 2.2, .08, .02), WOOD, [-HALF + .03, 1.1, z - .5]);
  k.F(g, box(.06, 2.2, .08, .02), WOOD, [-HALF + .03, 1.1, z + .5]);
  return curtain(g, [-HALF + .1, 2.1, z]);
}

export function house(parent, tiles) {
  const k = kit(2.6), g = k.grp(parent), n = tiles.length, far = -(n * DEPTH + 1), long = BEHIND - far, mid = (BEHIND + far) / 2;
  const map = floorMap().clone();
  map.needsUpdate = true;
  map.repeat.set(HALF * 2, long);
  const floor = new T.Mesh(new T.PlaneGeometry(HALF * 2, long), new T.MeshLambertMaterial({ map }));
  floor.rotation.x = -PI / 2;
  floor.position.z = mid;
  floor.receiveShadow = true;
  g.add(floor);
  for (const s of S2) {
    k.N(g, box(THICK, TALL, long, .02), WALL, [s * (HALF + THICK / 2), TALL / 2, mid]).castShadow = false;
    k.N(g, box(.03, .9, long, .01), DADO, [s * (HALF - .01), .45, mid]);
    k.N(g, box(.05, .12, long, .01), SKIRT, [s * (HALF - .02), .06, mid]);
  }
  gate(k, g, far);

  const shown = { fan: [], cicadas: [], bike: [] };
  for (let z = -1.5; z > far + 1.6; z -= 2.6) shown.cicadas.push(shutter(k, g, z));
  for (let z = -3.2; z > far + 4.4; z -= 4) shown.fan.push(door(k, g, z));
  shown.fan.push(fan(g, [1.05, 0, far + 2.9]));
  shown.cicadas.push(tree(g, [.95, 0, far - 2.4]));
  shown.bike.push(motorbike(g, [0, 0, far - 1.2]), table(k, g, [1.12, 0, -Math.round(n * .36) * DEPTH - .2]));

  const granny = grandmother(g, [-.9, 1.72, far + 2.35]);
  let bird = null;
  tiles.forEach((kind, i) => {
    const z = -(i + .5) * DEPTH;
    if (kind == 'creak') {
      const slab = k.grp(g, [0, .03, z], [.03, .1 * (i % 3 - 1), .05]);
      k.F(slab, box(.93, .06, DEPTH - .05, .02), LOOSE);
      k.N(slab, box(.5, .02, .025, .005), CRACK, [.08, .035, -.04], { r: [0, .3, 0] });
      k.N(slab, box(.3, .02, .025, .005), CRACK, [-.14, .035, .08], { r: [0, -.4, 0] });
    }
    if (kind == 'cat') cat(g, [.2, .02, z]);
    if (kind == 'bird') {
      const mark = new T.Mesh(SQUARE, SHADE);
      mark.rotation.x = -PI / 2;
      mark.position.set(0, .014, z);
      g.add(mark);
      if (tiles[i - 1] == 'bird') {
        k.F(g, box(.9, .05, .05, .02), IRON, [HALF - .45, 2.2, z + DEPTH / 2]);
        rod(k, g, [.62, 2.2, z + DEPTH / 2], [.62, 1.98, z + DEPTH / 2], .012, IRON);
        bird = mynah(g, [.62, 1.55, z + DEPTH / 2]);
      }
    }
  });
  return { group: g, floor, shown, granny, bird, mid };
}
