import { PI, S2, T, ball, box, cyl, kit, tor } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';
import { follow } from '../../ease.js';
import { settle } from '../../settle.js';
import { COLS, flow } from './rules.js';
import { roofCat, sleeper } from './people.js';
import { EAVE, JAR, SPAN, columnX, drips, fallen, fill, shake, soaked, trip } from './view.js';
import { jar, vessel } from './vessels.js';

const PLASTER = 0xe9c489, DADO = 0x7fa88f, FLOOR = 0xb5653f, SEAM = 0x8f4b2e, WOOD = 0x8a5a35, DARK = 0x4a3040, ATTIC = 0x332a44;
const TILE = 0xc65f3f, TILE_LIGHT = 0xdd7b55, YARD = 0x6f7f74, STEP = 0xa9a39a, NIGHT = 0x2c3a5e, DROP = 0xa9dcff, LAMP = 0xffdf8a, CLOUD = 0x46557d;
const HALF = COLS * SPAN / 2, LIP = HALF + .12, BACK = -1.5, FRONT = 1.15, SLOPE = .55, STREAKS = 70, DROPS = 3;
const ROOF_Z = .1;

const roofTile = (k, parent, at) => {
  const g = k.grp(parent, at), slab = k.grp(g, [0, 0, 0], [SLOPE, 0, 0]);
  k.F(slab, box(SPAN - .05, .07, 1.25, .02), TILE);
  for (const x of [-.28, 0, .28]) {
    k.F(slab, cyl(.1, .1, 1.27, 10), TILE_LIGHT, [x, .05, 0], { r: [PI / 2, 0, 0] });
    k.N(slab, cyl(.055, .055, .02, 8), TILE, [x, .05, .64], { r: [PI / 2, 0, 0] });
  }
  return { g, slab };
};

function room(k, g) {
  k.F(g, box(2 * LIP, .2, FRONT - BACK, .03), FLOOR, [0, -.1, (FRONT + BACK) / 2]);
  for (let i = 1; i < COLS; i++) k.N(g, box(.02, .006, FRONT - BACK, .002), SEAM, [columnX(i) - SPAN / 2, .003, (FRONT + BACK) / 2]);
  for (const z of [-.7, .2]) k.N(g, box(2 * HALF, .006, .02, .002), SEAM, [0, .003, z]);
  k.N(g, box(2 * LIP, 3.3, .1, .02), PLASTER, [0, 1.65, BACK - .05]);
  k.N(g, box(2 * LIP, 1.4, .1, .02), ATTIC, [0, 4, BACK - .05]);
  k.N(g, box(2 * LIP, .8, .03, .01), DADO, [0, .4, BACK + .02]);
  for (const s of S2) {
    k.F(g, box(.16, 3.5, .16, .03), WOOD, [s * LIP, 1.75, FRONT - .2]);
    k.N(g, box(.1, 3.4, FRONT - BACK - .3, .02), PLASTER, [s * LIP, 1.7, (FRONT + BACK) / 2 - .2]);
  }
  k.F(g, box(2 * LIP + .2, .16, .16, .03), WOOD, [0, 3.34, FRONT - .2]);
  k.N(g, box(40, .1, 9, .01), YARD, [0, -1.25, 3.5]);
  k.F(g, box(2 * LIP + .3, .5, .7, .04), STEP, [0, -.48, FRONT + .25]);
  k.F(g, box(2 * LIP + .7, .45, .8, .04), STEP, [0, -.98, FRONT + .7]);
}

function things(k, g) {
  const shutter = k.grp(g, [-1.15, 2, BACK + .03]);
  k.F(shutter, box(1, 1.1, .06, .02), WOOD);
  for (const s of S2) for (let i = 0; i < 6; i++) k.N(shutter, box(.4, .07, .04, .01), TILE_LIGHT, [s * .23, -.4 + i * .16, .04], { r: [.5, 0, 0] });
  const shelf = k.grp(g, [1.15, 1.7, BACK + .2]);
  k.F(shelf, box(1.1, .07, .34, .02), WOOD);
  k.F(shelf, box(.42, .28, .2, .04), 0x3f78b5, [-.2, .18, 0]);
  k.N(shelf, cyl(.08, .08, .02, 14), 0xfff3c9, [-.28, .18, .11], { r: [PI / 2, 0, 0] });
  k.F(shelf, cyl(.07, .09, .24, 12), 0xfff6e6, [.28, .16, 0]);
  k.N(shelf, ball(.07, 8), 0xe86f7c, [.28, .34, 0]);
}

function upper(k, g) {
  for (let i = 0; i < COLS; i++) roofTile(k, g, [columnX(i), EAVE + .62, ROOF_Z - 1.02]);
  k.F(g, cyl(.13, .13, 2 * LIP + .2, 12), TILE, [0, EAVE + 1.06, ROOF_Z - 1.62], { r: [0, 0, PI / 2] });
  for (const z of [-.42, .42]) k.F(g, box(2 * LIP, .07, .09, .02), DARK, [0, EAVE - .12 - z * Math.sin(SLOPE), ROOF_Z + z * Math.cos(SLOPE)]);
  for (let i = 0; i <= COLS; i++) k.N(g, box(.05, .06, 1.2, .02), DARK, [columnX(i) - SPAN / 2, EAVE - .1, ROOF_Z], { r: [SLOPE, 0, 0] });
  for (const [x, y, s] of [[-2, 7.2, 1], [.3, 7.8, 1.3], [2.3, 7, .9]]) for (const [dx, r] of [[-.6, .4], [0, .55], [.6, .42]]) k.N(g, ball(r, 12), CLOUD, [x + dx * s, y, -4], { s: [s * 1.3, s * .7, .4], e: 1 });
}

const streaks = parent => {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(.018, .5, .018), new T.MeshBasicMaterial({ color: 0x8fb4de }), STREAKS), at = new T.Matrix4();
  mesh.frustumCulled = false;
  parent.add(mesh);
  let gone = 0;
  return (falling, run) => {
    mesh.visible = falling;
    gone += run;
    for (let i = 0; i < STREAKS; i++) {
      const drop = (gone + i * .618) % 1;
      at.makeTranslation(((i * 2.39) % 9) - 4.5, 10 - 12 * drop, -2.4 - i % 5 * .4);
      mesh.setMatrixAt(i, at);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
};

export const SKY = NIGHT;

export function house(parent) {
  const k = kit(2.6), g = k.grp(parent), still = new T.Group();
  room(k, still);
  things(k, still);
  upper(k, still);
  jar(still, [JAR[0], -1.2, JAR[2]]);
  g.add(...bake(still).children);

  const tiles = Array.from({ length: COLS }, (_, i) => roofTile(k, g, [columnX(i), EAVE, ROOF_Z]));
  const blown = roofTile(k, g, [0, 0, 0]);
  const floor = Object.fromEntries(['bowl', 'pot', 'bucket', 'basin'].map(kind => [kind, vessel(g, kind)]));
  const kid = sleeper(g), cat = roofCat(g), rain = streaks(g);
  const falls = Array.from({ length: COLS }, () => Array.from({ length: DROPS }, () => k.N(g, ball(.05, 8), DROP, [0, 0, 0], { e: 1, s: [.8, 1.7, .8] })));
  const rings = Array.from({ length: COLS }, () => k.N(g, tor(.12, .012), DROP, [0, 0, 0], { e: 1, r: [PI / 2, 0, 0] }));
  const sheet = new T.Mesh(new T.PlaneGeometry(2 * LIP, FRONT - BACK), new T.MeshBasicMaterial({ color: 0x5fa8dc, transparent: true, opacity: 0, depthWrite: false }));
  sheet.rotation.x = -PI / 2;
  g.add(sheet);
  const lamp = k.grp(g, [.2, 3.3, -.8]);
  k.N(lamp, cyl(.012, .012, .5, 6), DARK, [0, -.25, 0]);
  k.N(lamp, ball(.11, 12), LAMP, [0, -.56, 0], { e: 1 });

  const pointer = k.grp(g);
  k.F(pointer, cyl(.16, 0, .3, 4), LAMP);
  for (const part of [...tiles.map(tile => tile.g), blown.g, ...Object.values(floor).map(pot => pot.root), kid.root, cat.root, lamp, pointer]) settle(part);

  const placed = {};
  let before = null, flying = null;
  return {
    group: g,
    apply(state, finger, cursor, part, time, calm, seconds) {
      const fresh = before?.floor != state.floor, tilesLeft = state.roof.filter(Boolean).length;
      if (fresh) flying = null;
      else if (tilesLeft < before.tilesLeft) flying = { from: before.roof.findIndex((tile, i) => tile && !state.roof[i]), age: 0 };
      before = { floor: state.floor, roof: [...state.roof], tilesLeft };
      pointer.visible = cursor >= 0 && !state.ended;
      pointer.position.set(columnX(Math.max(cursor, 0)), EAVE + 1.55, ROOF_Z + .3);

      tiles.forEach(({ g: tile, slab }, i) => {
        const held = state.held == i, warned = state.gust.at == i, rattle = warned && !calm ? .07 * shake(state.gust.left) * Math.sin(time * 48) : 0;
        tile.visible = state.roof[i];
        tile.position.set(held ? finger : columnX(i), EAVE + (held ? .5 : 0) + (warned && calm ? .18 : Math.abs(rattle)), ROOF_Z + (held ? .25 : 0));
        slab.rotation.z = rattle;
      });

      blown.g.visible = !!flying;
      if (flying) {
        flying.age += seconds;
        blown.g.position.set(columnX(flying.from) + 5 * flying.age, EAVE + 4 * flying.age, ROOF_Z - 2 * flying.age);
        blown.g.rotation.set(0, 0, calm ? 0 : -7 * flying.age);
        if (flying.age > .9) flying = null;
      }

      state.floor.forEach((thing, i) => {
        const x = placed[thing.kind] = fresh ? columnX(i) : follow(placed[thing.kind], columnX(i), seconds, calm);
        if (thing.kind == 'mat') {
          kid.root.position.set(x, 0, .05);
          return;
        }
        const pot = floor[thing.kind], { there, lift, tilt } = trip(thing.away);
        pot.root.position.set(x + (JAR[0] - .45 - x) * there, JAR[1] * there + lift, .25 + (JAR[2] - .25) * there);
        pot.apply(fill(thing), tilt);
      });
      kid.apply(shake(state.roll.left), time, calm);

      cat.root.visible = state.cat.at >= 0;
      if (cat.root.visible) cat.root.position.set(columnX(state.cat.at), EAVE + .12, ROOF_Z + .05);
      cat.apply(time, calm);

      const leaking = state.ended ? [] : drips(state);
      falls.forEach((drops, i) => {
        const leak = leaking.includes(i), thing = state.floor[i];
        const ground = thing.kind == 'mat' ? .3 : thing.away ? .03 : .05 + (floor[thing.kind].top - .08) * fill(thing);
        drops.forEach((drop, n) => {
          const down = fallen(state.tick + n * 7, i, part);
          drop.visible = leak;
          drop.position.set(columnX(i), EAVE - .2 - (EAVE - .2 - ground) * down, .25);
        });
        const spread = 1 - fallen(state.tick, i, part);
        rings[i].visible = leak;
        rings[i].position.set(columnX(i), ground + .03, .25);
        rings[i].scale.setScalar(.5 + .9 * (1 - spread));
      });

      const wet = soaked(state);
      sheet.visible = wet > .005;
      sheet.position.set(0, .012 + .2 * wet, (FRONT + BACK) / 2);
      sheet.material.opacity = .15 + .5 * wet;
      lamp.rotation.z = calm ? 0 : .08 * Math.sin(time * 1.7);
      rain(state.ended != 'dawn', calm ? 0 : seconds * (.9 + .05 * flow(state.tick)));
    },
  };
}
