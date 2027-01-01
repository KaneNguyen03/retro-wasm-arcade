import { C, T, mat } from '../../../../shared/client/kit.js';
import { PI, box, cyl, dome, kit, rng, tor } from '../../../../shared/client/parts.js';
import { child } from '../../child.js';
import { follow } from '../../ease.js';
import { settle } from '../../settle.js';
import { HEN, ROOSTER, fowl, nestling, scarecrow } from './birds.js';
import { PLOTS, owner } from './rules.js';
import { LAYOUT, PLOT, bird, centre, chick, foe, grains } from './view.js';

const GRASS = 0x9acb6a, TUFT = 0x6fae5a, BUND = 0xb98a55, SOIL = [0x7a5334, 0x6a5560], LIP = [0xf2b632, 0x6fb3b8];
const STRAW = 0xe9c46a, STRAW_DARK = 0xcf9f45, POLE = 0x8a5a3a, WEAVE = 0xc9a066, RIM = 0x9a6a3e, RICE = 0xffd35c;
const TEAL = [0x3f8fa0, 0xf6efe0, 0x3f8fa0, 0xf6efe0, 0x3f8fa0];
const TUFT_SHAPE = () => C('rt-tuft', () => new T.SphereGeometry(.1, 7, 5));
export const MOST = 64;

function field(k, still) {
  k.N(still, box(60, .4, 60, .02), GRASS, [0, -.26, 0]);
  k.A(still, box(5 * PLOT.wide + .34, .16, 2 * PLOT.deep + .34, .06), BUND, [0, -.02, 0]);
  for (let plot = 0; plot < PLOTS; plot++) {
    const [x, , z] = centre(plot), seat = owner(plot);
    k.F(still, box(PLOT.wide - .08, .08, PLOT.deep - .1, .05), LIP[seat], [x, .05, z]);
    k.N(still, box(PLOT.wide - .2, .05, PLOT.deep - .22, .04), SOIL[seat], [x, .08, z]);
  }
}

function basket(k, parent, seat) {
  const g = k.grp(parent);
  k.A(g, cyl(.62, .46, .34, 24), WEAVE, [0, .17, 0]);
  k.F(g, tor(.62, .05), LIP[seat], [0, .34, 0], { r: [PI / 2, 0, 0] });
  k.N(g, cyl(.56, .56, .02, 24), RIM, [0, .345, 0]);
  return settle(g);
}

function stack(k, still, [x, z], size) {
  const g = k.grp(still, [x, -.05, z], [0, 0, 0], size);
  k.A(g, cyl(.75, .85, .8, 18), STRAW, [0, .4, 0]);
  k.A(g, dome(.82), STRAW, [0, .78, 0], { s: [1, 1.05, 1] });
  k.F(g, tor(.84, .04), STRAW_DARK, [0, .5, 0], { r: [PI / 2, 0, 0] });
  k.F(g, cyl(.04, .04, .5, 8), POLE, [0, 1.75, 0]);
}

function fence(k, still, z) {
  for (let x = -6.5; x <= 6.5; x += .65) k.F(still, cyl(.05, .05, .7, 7), POLE, [x, .3, z]);
  for (const y of [.25, .5]) k.F(still, cyl(.03, .03, 13.4, 8), POLE, [0, y, z + .05], { r: [0, 0, PI / 2] });
}

function tufts(k, still) {
  const next = rng(31);
  for (let i = 0; i < 46; i++) {
    const x = (next() - .5) * 13, z = (next() - .5) * 11;
    if (Math.abs(x) < 3.1 && Math.abs(z) < 2.1) continue;
    if (Object.values(LAYOUT).flatMap(({ barns, foe: at }) => [...barns, at]).some(([bx, , bz]) => Math.hypot(x - bx, z - bz) < 1)) continue;
    k.N(still, TUFT_SHAPE(), TUFT, [x, -.03, z], { s: [1, .7 + next() * .7, 1] });
  }
}

function rice(parent) {
  const shape = C('rt-grain', () => new T.CapsuleGeometry(.068, .1, 2, 8)), ink = new T.InstancedMesh(shape, new T.MeshBasicMaterial({ color: 0x3a2413, side: T.BackSide }), MOST), gold = new T.InstancedMesh(shape, mat(RICE), MOST);
  const still = new T.Matrix4(), place = new T.Vector3(), size = new T.Vector3(), turn = new T.Quaternion(), lie = new T.Euler();
  for (const mesh of [ink, gold]) {
    mesh.frustumCulled = false;
    parent.add(mesh);
  }
  gold.castShadow = true;
  return list => {
    const count = Math.min(list.length, MOST);
    for (let i = 0; i < count; i++) {
      const one = list[i];
      place.set(...one.place);
      turn.setFromEuler(lie.set(PI / 2, 0, one.turn));
      gold.setMatrixAt(i, still.compose(place, turn, size.setScalar(one.size)));
      ink.setMatrixAt(i, still.compose(place, turn, size.multiplyScalar(1.22)));
    }
    for (const mesh of [ink, gold]) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
}

export function yard(parent) {
  const k = kit(2.6), g = k.grp(parent), still = k.grp(g);
  field(k, still);
  stack(k, still, [-3.5, -3.9], 1);
  stack(k, still, [4.1, -4.4], .8);
  fence(k, still, -5.2);
  tufts(k, still);
  settle(still);
  const baskets = [0, 1].map(seat => basket(k, g, seat));
  const birds = [fowl(g, HEN), fowl(g, ROOSTER)], small = nestling(g), straw = scarecrow(g), lay = rice(g);
  const kid = child(g, { stripes: TEAL, shorts: 0x6b4430 }), held = foe({ turn: 0 });
  return {
    apply(state, { barns, foe: at, turn }, time, calm, seconds, paused) {
      const want = foe(state);
      for (const key in held) held[key] = follow(held[key], want[key], seconds, calm);
      kid.root.position.set(...at);
      kid.root.rotation.y = turn;
      kid.apply(held);
      baskets.forEach((one, seat) => one.position.set(...barns[seat]));
      birds.forEach((one, i) => {
        one.root.visible = i < state.birds.length;
        if (one.root.visible) one.apply(bird(state, i), time + i, calm);
      });
      small.root.visible = state.chick;
      if (state.chick) small.apply(chick(state));
      straw.root.visible = state.scare >= 0;
      if (state.scare >= 0) straw.put(centre(state.scare));
      straw.apply(time, calm);
      lay(paused ? [] : grains(state, barns));
    },
  };
}
