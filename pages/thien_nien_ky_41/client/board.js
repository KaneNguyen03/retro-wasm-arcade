import { T, RES } from './kit4.js';
import { kit, lit, tile, flag, V, cyl, box, oct, beacon, rng, PI, ext, key, plateTex, hexa, holes, ringPts } from './parts.js';
import { props } from './props.js';
import { build } from './cast.js';
import { seatColors } from './names.js';
import { rig } from './walk.js';
import { bake } from './bake.js';
import { effects } from './effects.js';
import { minis } from './minis.js';
import { motion } from './motion.js';
import { forge } from './w1.js';
import { shrine } from './w2.js';
import { ice } from './w3.js';
import { hive } from './w4.js';
import { storm } from './w5.js';
import { ash } from './w6.js';
import { jungle } from './w7.js';
import { wreck } from './w8.js';

export const WORLD = {
  forge: ['The Forge', ['Coal', 'Iron', 'Smoke', 'Steel', 'Furnace'], 0xee6a1f],
  shrine: ['Sanctum', ['Bells', 'Incense', 'Scripture', 'Vault', 'Cathedral'], 0xd9b65c],
  ice: ['Frostlands', ['Snow', 'Salt', 'Rime', 'Mist', 'Citadel'], 0x6cc4e6],
  hive: ['Undercity', ['Pipes', 'Rust', 'Sewer', 'Valve', 'Spire'], 0x4c9179],
  storm: ['Storm Sea', ['Waves', 'Gale', 'Mooring', 'Buoy', 'Rig'], 0xc23c50],
  ash: ['Ash Wastes', ['Dust', 'Mine', 'Barrow', 'Outpost', 'Tower'], 0xe3b32f],
  jungle: ['Hungry Jungle', ['Roots', 'Moss', 'Fungus', 'Thorns', 'Queen Bloom'], 0x7fae35],
  wreck: ['Ship Graveyard', ['Chains', 'Hold', 'Mast', 'Cabin', 'Prow'], 0x1f9c9a],
};
const MAPS = { inner: [forge, shrine, ice, hive], outer: [storm, ash, jungle, wreck] };
const VI = { Start: 'Khởi hành', Isle: 'Đảo', 'World Arena': 'Đấu Trường', Flight: 'Bay', Chance: 'Cơ hội', Tax: 'Thuế', Beach: 'Biển' };
const SPECIAL = { 0: 'Start', 8: 'Isle', 16: 'World Arena', 24: 'Flight', 7: 'Chance', 13: 'Chance', 19: 'Chance', 26: 'Chance', 10: 'Tax', 30: 'Tax' };
const BEACHES = [4, 12, 20, 28];
const SAMPLE = {
  at: [2, 11, 18, 27],
  own: { 1: [1, 2], 2: [1, 3], 3: [1, 4], 5: [0, 1], 6: [0, 2], 4: [0, 0], 9: [2, 2], 11: [2, 1], 14: [0, 3], 15: [0, 4], 12: [0, 0], 17: [3, 1], 18: [3, 2], 21: [2, 3], 22: [2, 1], 23: [2, 4], 20: [0, 0], 25: [3, 4], 27: [3, 2], 29: [0, 2], 31: [0, 1] },
};

const HOTEL = 4;
const SIDE = 8, COUNT = SIDE * 4;
const W = 3.2, D = 4.8, GAP = .10;
const EDGE = ((SIDE - 1) * (W + GAP) - GAP) / 2 + GAP + D / 2;
const SWING = 1.05;
const PIECE = .77;
const CLOSE = 1.32;
const RIM = EDGE + D / 2 + .18;
const SHELF = [{ y: -2.10, out: .74, size: .49 }, { y: -.45, out: .92, size: .58 }, { y: .30, out: .74, size: .58 }, { y: -.45, out: .92, size: .58 }];
const mix = (a, b, u) => a + (b - a) * u;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const near = (a, b) => b + Math.round((a - b) / (2 * PI)) * 2 * PI;

const SQUARES = Array.from({ length: COUNT }, (_, i) => {
  const s = i / SIDE | 0, j = i % SIDE, corner = !j, wide = !corner && s % 2 === 1;
  const along = corner ? EDGE : EDGE - D / 2 - GAP - W / 2 - (j - 1) * (W + GAP);
  const [x, z] = [[along, EDGE], [-EDGE, along], [-along, -EDGE], [EDGE, -along]][s];
  const out = Math.sign(x);
  return {
    i, s, x, z, corner, wide,
    w: corner || wide ? D : W,
    d: corner || !wide ? D : W,
    plot: corner ? [-out * .72, z > 0 ? -.22 : -.62] : wide ? [-out * 1.05, -.18] : [.24, -1.18],
    lane: corner ? [out * 1.40, .22] : wide ? [out * 1.24, -.30] : [-.52, .34],
  };
});
const STANDS = SQUARES.map(({ i, s, x, z }) => {
  if (SPECIAL[i]) return null;
  const { y, out, size } = SHELF[s], far = RIM + out, p = s % 2 ? V(Math.sign(x) * far, 0, z + .25) : V(x, 0, Math.sign(z) * far);
  return { at: p.setY(y + .30 * size + .02), size };
});
const HUDDLE = [[], [[0, 0, 1]], [[-.68, .1, .72], [.68, .1, .72]], [[-.68, .34, .70], [.68, .34, .70], [0, -.62, .70]], [[-.68, .40, .68], [.68, .40, .68], [-.68, -.66, .68], [.68, -.66, .68]]];

export async function start({ canvas, map = 'inner', team = ['chu', 'neo', 'sun', 'den'], colors = seatColors(team), w, h, dpr = 2, live = false, lang = 'en' }) {
  await document.fonts.load('600 20px BV');
  const worlds = MAPS[map], seatColor = colors;
  const names = [], info = [], tops = [], cells = [];

  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.BasicShadowMap;
  renderer.setClearColor(0, 0);
  const scene = new T.Scene();
  const sun = lit(scene, 26, { a: 0x9a96b8, ai: 1.05, c: 0xfff2de, ci: 3.0, r: 0xff9a5a, ri: .8, p: [-4.6, 9.6, 6.2] });
  sun.shadow.normalBias = .06;
  const sunAt = sun.position.clone();
  const camera = new T.PerspectiveCamera(30, 1, 10, 560);
  const fx = effects({ scene, bake });
  let owners = null;
  const k = kit(3.0), { A, F, N } = k;

  const bounds = (parent, o) => {
    parent.updateWorldMatrix(true, true);
    const inverse = parent.matrixWorld.clone().invert(), all = new T.Box3(), one = new T.Box3(), m = new T.Matrix4();
    o.traverseVisible(q => {
      if (!q.isMesh) return;
      q.geometry.computeBoundingBox();
      all.union(one.copy(q.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inverse, q.matrixWorld)));
    });
    return all;
  };
  const fit = (parent, o, [w, d, h], [x, z], cap = 1.15) => {
    const b = bounds(parent, o), e = Math.min(cap, w / (b.max.x - b.min.x), d / (b.max.z - b.min.z), h / b.max.y);
    o.scale.setScalar(e);
    o.position.set(x - e * (b.min.x + b.max.x) / 2, .08, z - e * (b.min.z + b.max.z) / 2);
    return .08 + e * b.max.y;
  };
  const slab = sq => {
    const half = sq.wide || sq.corner && sq.z < 0, L = half ? (sq.corner ? 3.1 : 2.55) : sq.w - .30;
    const priced = !SPECIAL[sq.i], name = priced ? sq.wide ? .58 : .66 : sq.wide ? .72 : .76, cost = priced ? sq.wide ? .56 : .62 : 0;
    const H = name + cost, tilt = priced ? .32 : .42;
    const x = half ? Math.sign(sq.x) * (sq.w - .30 - L) / 2 : 0;
    const z = sq.d / 2 - .16 - H / 2 * Math.cos(tilt);
    const y = .10 + H / 2 * Math.sin(tilt);
    const lay = (o, up) => {
      o.position.set(x, y + .05 + up * Math.sin(tilt), z + .022 - up * Math.cos(tilt));
      o.rotation.x = tilt - PI / 2;
      return o;
    };
    return { L, H, x, y, z, tilt, name, cost, lay };
  };
  const plate = (q, sq, text, color, ink) => {
    const { L, H, x, y, z, tilt, name, cost, lay } = slab(sq), px = 260;
    const map = plateTex(text, color, ink, Math.round(px * L), Math.round(px * name), Math.min(px * name * .78, px * L / (text.length * .60)));
    F(q, box(L + .10, H + .10, .08, .03), 0x15131c, [x, y, z], { r: [tilt - PI / 2, 0, 0] });
    q.add(lay(new T.Mesh(new T.PlaneGeometry(L, name), new T.MeshBasicMaterial({ map })), cost / 2));
  };
  const cityOf = i => worlds[SQUARES[i].s];
  const nameOf = i => {
    const sq = SQUARES[i];
    let raw = SPECIAL[i] || (BEACHES.includes(i) && 'Beach');
    if (!raw) {
      const before = Array.from({ length: i - sq.s * SIDE }, (_, j) => sq.s * SIDE + j).filter(j => !SPECIAL[j] && !BEACHES.includes(j)).length;
      raw = (lang == 'vi' ? cityOf(i).city : WORLD[cityOf(i).id][1])[before];
    }
    return lang == 'vi' ? VI[raw] || raw : raw;
  };
  const draw = (parent, i, owner) => {
    const sq = SQUARES[i], U = cityOf(i), special = SPECIAL[i], sea = BEACHES.includes(i);
    const color = owner ? seatColor[owner[0]] : undefined;
    const look = { ...U, sea(k, q, w, d) {
      const turn = k.grp(q, [0, 0, 0]), o = k.grp(turn, [0, 0, 0], [0, sq.wide ? PI / 2 : 0, 0]);
      U.sea(k, o, 2.46, 3.44);
      const b = bounds(q, turn), ex = w / (b.max.x - b.min.x), ez = (d - .66) / (b.max.z - b.min.z);
      turn.scale.set(ex, 1, ez);
      turn.position.set(-ex * (b.min.x + b.max.x) / 2, 0, -.33 - ez * (b.min.z + b.max.z) / 2);
    } };
    if (special) Object.assign(look, { body: 0x3a3648, rim: sq.corner || special == 'Chance' ? 0xe2b063 : 0x8d97a4, deck: 0x5a566c, floor: null });
    const q = tile(k, parent, sq.x, sq.z, sq.w, sq.d, look, { own: color, sea });
    if (!sea) {
      if (sq.wide) N(q, box(sq.w / 2 - .30, .03, sq.d - .26, .01), look.deck, [Math.sign(sq.x) * (sq.w / 4 + .02), .085, 0]);
      else N(q, box(sq.w - .26, .03, sq.d / 2 - .02, .01), look.deck, [0, .085, sq.d / 4 - .08]);
    }
    const light = color != null && (color >> 16) * .3 + (color >> 8 & 255) * .6 + (color & 255) * .1 > 150;
    plate(q, sq, names[i], color != null ? hexa(color) : sea ? hexa(U.seaTag) : '#15131c', color != null ? (light ? '#15131c' : '#fff4dc') : sea && U.seaInk || '#fff4dc');
    const o = k.grp(q, [0, 0, 0]);
    if (special) {
      props(k, o, special);
      fit(q, o, special == 'World Arena' ? [3.1, 3.0, 2.8] : sq.corner ? [2.7, 2.6, 2.6] : [2.4, 2.1, 2.3], sq.plot);
    } else if (owner?.[1]) {
      if (owner[1] < HOTEL) {
        U.house(k, o, owner[1], color);
        tops[i] = fit(q, o, [2.5, 2.2, [0, 2.1, 2.8, 3.4][owner[1]]], sq.plot, 1.3);
      } else {
        U.hotel(k, o, color);
        tops[i] = fit(q, o, [2.95, 2.3, 3.8], sq.plot);
      }
    } else if (owner) {
      flag(k, o, [0, 0, 0], color, 1.7);
      tops[i] = fit(q, o, [1.3, 1.3, 1.7], sq.plot);
    }
    return o;
  };

  const still = new T.Group(), hub = EDGE - D / 2 - .12;
  A(still, box(2 * EDGE + D + .36, .8, 2 * EDGE + D + .36, .1), 0x2a2734, [0, -1.1, 0]);
  for (const a of [PI / 4, -PI / 4]) A(still, box(hub * 2.83, .22, .34, .04), 0x2a2734, [0, -.30, 0], { r: [0, a, 0] });
  worlds.forEach((U, s) => {
    const g = k.grp(still, [0, 0, 0], [0, -s * PI / 2, 0]), rand = rng(s * 31 + 7);
    N(g, ext(key('wq', s), [[-hub, -hub], [hub, -hub], [0, 0]], .3, .001), U.ground, [0, -.52, 0], { r: [-PI / 2, 0, 0] });
    for (let i = 0; i < 16; i++) {
      const u = .25 + rand() * .62, x = (rand() * 2 - 1) * hub * u * .86, m = .4 + rand() * .9;
      N(g, cyl(m, m, .02, 12), U.spot, [x, -.35 + i * .0008, hub * u], { s: [1.5, 1, .6] });
    }
    U.mini(k, k.grp(g, [0, -.35, hub * .62], [0, s == 2 ? PI : 0, 0], .70));
  });
  {
    const q = k.grp(still, [0, -.35, 0], [0, 0, 0], .82);
    A(q, oct(2.0, .5), 0x4a4658, [0, .25, 0]);
    A(q, oct(1.5, .5), 0x5d586c, [0, .7, 0]);
    A(q, oct(.92, 4.2, .66), 0xe9dcc0, [0, 2.9, 0]);
    for (const y of [1.9, 3.5]) F(q, oct(1.0 - (y - 1.9) * .09, .5), 0xc2452f, [0, y, 0]);
    A(q, oct(1.1, .26), 0x3a3648, [0, 5.1, 0]);
    beacon(k, q, [0, 5.2, 0], 2.3, 0x3a3648, 0xffd86a);
  }
  SHELF.forEach(({ y, out, size }, s) => {
    const list = STANDS.filter((q, i) => q && SQUARES[i].s == s), side = s % 2, long = 7 * (W + GAP) - .3, deep = 2 * out + .06, x = [0, -1, 0, 1][s], z = [1, 0, -1, 0][s], far = RIM + deep / 2 - .06;
    A(still, side ? box(deep, .34, long, .08) : box(long, .34, deep, .08), 0x3a3648, [x * far, y - .17, z * far]);
    for (const { at } of list) F(still, holes('std', ringPts(1.36, 26), [ringPts(1.05, 26)], .05, .01), 0x6a6580, [at.x, y + .02, at.z], { r: [-PI / 2, 0, 0], s: size, px: 1.4 });
  });
  SQUARES.forEach(({ i, s }) => {
    const owner = live ? undefined : SAMPLE.own[i], sea = BEACHES.includes(i);
    names[i] = nameOf(i);
    info[i] = { name: names[i], world: lang == 'vi' ? worlds[s].name : WORLD[worlds[s].id][0], seat: owner?.[0] ?? -1, level: owner?.[1] ?? 0, kind: SPECIAL[i] ? 'special' : sea ? 'beach' : 'land' };
    if (!live || SPECIAL[i]) draw(still, i, owner);
  });
  scene.add(bake(still));

  const drop = o => {
    if (!o) return;
    scene.remove(o);
    o.traverse(m => {
      if (!m.isMesh) return;
      m.geometry.dispose();
      if (m.material.map?.isCanvasTexture) m.material.map.dispose();
    });
  };
  const rebuild = (i, owner, quiet) => {
    const old = cells[i], g = new T.Group();
    tops[i] = undefined;
    const o = draw(g, i, owner), at = new T.Matrix4();
    g.updateMatrixWorld(true);
    at.copy(o.matrixWorld);
    const house = bake(o);
    o.removeFromParent();
    const ground = bake(g);
    at.decompose(house.position, house.quaternion, house.scale);
    drop(old?.ground);
    drop(old?.house);
    scene.add(ground, house);
    cells[i] = { ground, house, size: house.scale.x, y: house.position.y };
    info[i].seat = owner?.[0] ?? -1;
    info[i].level = owner?.[1] ?? 0;
    if (lifted.includes(i)) lift(i, 6);
    owners?.own(i, info[i].seat, quiet);
    dirty = true;
  };
  const lifted = [];
  const lift = (i, order) => {
    if (cells[i]) cells[i].ground.renderOrder = cells[i].house.renderOrder = order;
    if (tags[i]) tags[i].over.renderOrder = order;
  };
  const PRICE = { buy: ['#15131c', '#a9a4b8'], rent: ['#15131c', '#ffd23a'], up: ['#ffc83c', '#15131c'], none: ['#c9272b', '#ffffff'] };
  const tags = SQUARES.map(sq => {
    if (SPECIAL[sq.i]) return null;
    const { L, cost, name, lay } = slab(sq), canvas = document.createElement('canvas');
    canvas.width = Math.round(220 * L);
    canvas.height = Math.round(220 * cost);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 8;
    const sign = lay(new T.Mesh(new T.PlaneGeometry(L, cost), new T.MeshBasicMaterial({ map })), -name / 2);
    sign.position.x += sq.x;
    sign.position.z += sq.z;
    const over = new T.Group();
    over.add(sign);
    scene.add(over);
    return { sign, over, canvas, map, key: '', y: sign.position.y };
  });
  const write = (i, text, look) => {
    const { canvas, map } = tags[i], c = canvas.getContext('2d'), { width: w, height: h } = canvas, [ground, ink] = PRICE[look];
    c.fillStyle = ground;
    c.fillRect(0, 0, w, h);
    c.fillStyle = ink;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `600 ${h * (look == 'buy' ? .74 : .92)}px BV`;
    const arrow = look == 'up' ? h * .62 : 0;
    c.fillText(text, w / 2 + arrow / 2, h * .55, w * .94 - arrow);
    if (arrow) {
      const x = w / 2 - Math.min(c.measureText(text).width, w * .94 - arrow) / 2 - arrow * .36;
      c.beginPath();
      for (const [u, v] of [[0, -.42], [.42, .04], [.17, .04], [.17, .42], [-.17, .42], [-.17, .04], [-.42, .04]]) c.lineTo(x + u * arrow, h / 2 + v * arrow);
      c.fill();
    }
    map.needsUpdate = true;
  };
  const stretch = (i, tall, wide = 1) => {
    const c = cells[i];
    c.house.scale.set(c.size * wide, c.size * Math.max(.01, tall), c.size * wide);
  };

  const spot = i => V(SQUARES[i].x + SQUARES[i].lane[0], .045, SQUARES[i].z + SQUARES[i].lane[1]);
  const plot = (i, y = .1) => V(SQUARES[i].x + SQUARES[i].plot[0], y, SQUARES[i].z + SQUARES[i].plot[1]);
  const topOf = i => tops[i] ?? 1;

  const men = team.map((n, p) => {
    const m = rig(n, build(n, 2.4), seatColor[p], bake);
    Object.assign(m, { i: live ? 0 : SAMPLE.at[p], o: V(0, 0, 0), size: 1, fx: null, posed: false });
    m.at = spot(m.i);
    scene.add(m.g);
    return m;
  });
  const st = { turn: 0, yaw: 0, vy: 0, zoom: 0, vz: 0, focus: 0, f: V(0, 0, 0), run: null, look: -1, solo: null, aside: -1 };
  let dirty = true;
  owners = minis({ scene, fx, soldiers: men.map(m => m.q), colors: seatColor, stands: STANDS });
  if (!live) info.forEach((q, i) => owners.own(i, q.seat, true));
  if (live) SQUARES.forEach(({ i }) => { if (!SPECIAL[i]) rebuild(i); });

  const slot = o => {
    const mover = men[st.turn];
    if (st.solo === o || st.run && o === mover) return [V(0, 0, 0), 1];
    if (st.solo && st.solo.i === o.i) return [V(0, 0, 0), .001];
    if (st.aside === o.i && !SQUARES[o.i].wide) return [V(-.72, 0, .42), .82];
    const here = men.filter(q => q.i === o.i && !(st.run && q === mover)), [x, z, e] = HUDDLE[here.length][here.indexOf(o)];
    return [SQUARES[o.i].wide ? V(x * .78, 0, z * .80) : V(here.length > 1 && !SQUARES[o.i].corner ? x + .5 : x, 0, z), e];
  };
  const settle = (o, q = 1) => {
    if (o.i < 0) return false;
    const [v, e] = slot(o), moving = o.o.distanceToSquared(v) > 1e-5 || Math.abs(o.size - e) > .002;
    o.o.lerp(v, q);
    o.size += (e - o.size) * q;
    o.g.position.copy(o.at).add(o.o);
    if (o.fx) o.g.position.add(V(o.fx.x || 0, o.fx.y || 0, o.fx.z || 0).applyAxisAngle(V(0, 1, 0), o.fx.axis || 0));
    o.g.scale.setScalar(PIECE * o.size * (1.26 - .22 * Math.min(1, st.zoom)));
    return moving;
  };

  const glow = (color, more = {}) => new T.MeshBasicMaterial({ color, ...more });
  const frame = (material, e = 1) => {
    const f = new T.Group();
    for (const [x, z, a, b] of [[0, .5, 1, .07], [0, -.5, 1, .07], [.5, 0, .07, 1], [-.5, 0, .07, 1]]) {
      const m = new T.Mesh(new T.BoxGeometry(a < 1 ? a * e : a, .05, b < 1 ? b * e : b), material);
      m.position.set(x * .97, 0, z * .97);
      m.renderOrder = 7;
      f.add(m);
    }
    f.visible = false;
    scene.add(f);
    return f;
  };
  const cover = (f, i) => {
    f.position.set(SQUARES[i].x, .16, SQUARES[i].z);
    f.scale.set(SQUARES[i].w, 1, SQUARES[i].d);
    f.visible = true;
  };
  const border = (material, t) => {
    const f = new T.Group();
    for (const [x, z] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const m = new T.Mesh(new T.BoxGeometry(1, .07, 1), material);
      m.userData = { x, z, t };
      m.renderOrder = 7;
      f.add(m);
    }
    f.visible = false;
    scene.add(f);
    return f;
  };
  const surround = (f, i, y = .16) => {
    const { x, z, w, d } = SQUARES[i];
    f.position.set(x, y, z);
    for (const m of f.children) {
      const { x: a, z: b, t } = m.userData;
      m.position.set(a * (w / 2 + t / 2 - .04), 0, b * (d / 2 + t / 2 - .04));
      m.scale.set(a ? t : w + 2 * t - .08, 1, b ? t : d - .08);
    }
    f.visible = true;
  };
  const pin = border(glow(0xffffff, { depthTest: false, transparent: true }), .34);
  for (const m of pin.children) m.renderOrder = 13;
  const hostFrame = frame(glow(0xffc83c)), blockFrame = frame(glow(0xff3b30));

  const target = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 64;
    const c = canvas.getContext('2d'), shade = c.createLinearGradient(0, 0, 0, 64);
    shade.addColorStop(0, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(255,255,255,.60)');
    c.fillStyle = shade;
    c.fillRect(0, 0, 4, 64);
    const light = { transparent: true, depthWrite: false, side: T.DoubleSide };
    const floor = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-PI / 2), glow(0xffffff, { ...light, opacity: .5 }));
    const walls = new T.Group(), wall = glow(0xffffff, { ...light, map: new T.CanvasTexture(canvas) });
    for (const [x, z, turn] of [[0, .5, 0], [0, -.5, 0], [.5, 0, 1], [-.5, 0, 1]]) {
      const m = new T.Mesh(new T.PlaneGeometry(1, 1), wall);
      m.position.set(x, .5, z);
      m.rotation.y = turn * PI / 2;
      walls.add(m);
    }
    const edge = frame(glow(0xffd23a, { depthTest: false }), 2);
    const a = new T.Group();
    kit(3.2).A(a, new T.ConeGeometry(.75, 1.15, 4).rotateX(PI), 0xffd23a, [0, .6, 0]);
    kit(3.2).A(a, box(.42, .8, .42, .04), 0xffd23a, [0, 1.45, 0], { r: [0, PI / 4, 0] });
    const arrow = bake(a), g = new T.Group();
    g.add(floor, walls, arrow);
    g.visible = false;
    scene.add(g);
    return { g, floor, walls, wall, edge, arrow, age: 0 };
  })();

  const picks = [], chosen = [], offers = (() => {
    const badge = (color, draw) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 160;
      const c = canvas.getContext('2d');
      c.lineJoin = c.lineCap = 'round';
      draw(c, color);
      const map = new T.CanvasTexture(canvas);
      map.colorSpace = T.SRGBColorSpace;
      return new T.SpriteMaterial({ map, depthTest: false });
    };
    const curtain = [[-.5, -.5, .5, -.5], [-.5, .5, -.5, -.5], [.5, -.5, .5, .5]].flatMap(([a, b, c, d]) => [[a, 0, b], [c, 0, d], [c, 1, d], [a, 0, b], [c, 1, d], [a, 1, b]]);
    const walls = new T.BufferGeometry();
    walls.setAttribute('position', new T.Float32BufferAttribute(curtain.flat(), 3));
    walls.setAttribute('uv', new T.Float32BufferAttribute(curtain.flatMap(([, y]) => [.5, y]), 2));
    const kind = (color, draw) => ({
      frame: glow(color, { transparent: true }),
      wall: glow(color, { transparent: true, depthWrite: false, side: T.DoubleSide, map: target.wall.map }),
      badge: badge(color, draw),
    });
    const open = kind(0xffd23a, c => {
      c.beginPath();
      for (const [x, y] of [[52, 16], [108, 16], [108, 74], [146, 74], [80, 146], [14, 74], [52, 74]]) c.lineTo(x, y);
      c.closePath();
      c.lineWidth = 22;
      c.strokeStyle = '#07060c';
      c.stroke();
      c.fillStyle = '#ffd23a';
      c.fill();
    });
    const taken = kind(0x3fe07c, c => {
      for (const [r, f] of [[76, '#07060c'], [64, '#25b85c']]) {
        c.fillStyle = f;
        c.beginPath();
        c.arc(80, 80, r, 0, 7);
        c.fill();
      }
      for (const [w, f] of [[34, '#07060c'], [19, '#ffffff']]) {
        c.lineWidth = w;
        c.strokeStyle = f;
        c.beginPath();
        c.moveTo(48, 84);
        c.lineTo(71, 107);
        c.lineTo(114, 57);
        c.stroke();
      }
    });
    const veil = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
      uniforms: { a: { value: 0 } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: 'uniform float a; void main() { gl_FragColor = vec4(0., 0., 0., a); }',
      depthTest: false, depthWrite: false, blending: T.CustomBlending, blendSrc: T.ZeroFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor,
    }));
    veil.frustumCulled = false;
    const layer = new T.Group();
    layer.renderOrder = 5;
    layer.visible = false;
    layer.add(veil);
    scene.add(layer);
    const pool = [], marks = n => {
      while (pool.length < n) {
        const edge = border(open.frame, .20), wall = new T.Mesh(walls, open.wall), sign = new T.Sprite(open.badge);
        wall.renderOrder = 6;
        sign.renderOrder = 14;
        scene.add(wall, sign);
        pool.push({ edge, wall, sign, base: 0, big: 1 });
      }
      return pool;
    };
    return { open, taken, veil: veil.material.uniforms.a, layer, marks, age: 0, dark: 0, pinned: -1 };
  })();

  const crown = new T.Group();
  crown.age = 9;
  crown.base = 0;
  const signs = [2, 3, 4, 5].map(n => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 176;
    const c = canvas.getContext('2d');
    for (const [m, r, f] of [[4, 44, '#07060c'], [18, 32, '#ffc83c']]) {
      c.fillStyle = f;
      c.beginPath();
      c.roundRect(m, m, 256 - 2 * m, 176 - 2 * m, r);
      c.fill();
    }
    c.fillStyle = '#07060c';
    c.font = '600 124px BV';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('×' + n, 128, 94);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    const s = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false }));
    s.scale.set(1.75, 1.2, 1);
    s.position.y = 1.25;
    s.renderOrder = 12;
    return s;
  });
  {
    const z = kit(2.6), q = new T.Group();
    z.A(q, holes('crn', ringPts(1.30, 24), [ringPts(1.02, 24)], .22, .03), 0xffc83c, [0, 0, 0], { r: [-PI / 2, 0, 0] });
    for (let j = 0; j < 6; j++) {
      const a = j / 6 * 2 * PI;
      z.F(q, new T.ConeGeometry(.17, .5, 4), j % 2 ? 0xd8385a : 0xffe08a, [Math.sin(a) * 1.16, .46, Math.cos(a) * 1.16]);
    }
    crown.add(bake(q), ...signs);
    crown.visible = false;
    scene.add(crown);
  }
  const noRent = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 160;
    const c = canvas.getContext('2d');
    for (const [r, f] of [[78, '#07060c'], [64, '#d8262a']]) {
      c.fillStyle = f;
      c.beginPath();
      c.arc(80, 80, r, 0, 7);
      c.fill();
    }
    c.fillStyle = '#fff4dc';
    c.fillRect(34, 66, 92, 28);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    const s = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false }));
    s.scale.set(1.8, 1.8, 1);
    s.renderOrder = 12;
    s.visible = false;
    scene.add(s);
    return s;
  })();

  const cfg = { fov: 18, rest: 50, low: 40, near: .54, follow: .84, top: 0, bot: 0, left: 0, right: 0 };
  const corners = [];
  {
    const half = 3.5 * (W + GAP) - .2, [front, side, back] = SHELF;
    for (const a of [-half, half]) {
      corners.push([a, front.y - .2, RIM + 2 * front.out], [a, back.y + 4.6 * back.size, -RIM - back.out]);
      for (const x of [-1, 1]) corners.push([x * (RIM + 2 * side.out), side.y - .2, a]);
    }
  }
  for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [-1.1, 3.2]) corners.push([x * (EDGE + D / 2 + (y < 0 ? .18 : -.8)), y, z * (EDGE + D / 2 + (y < 0 ? .18 : -.8))]);
  const spring = (x, v, goal, o, dt) => {
    const d = x - goal, t = (v + o * d) * dt, e = 1 / (1 + o * dt + .48 * (o * dt) ** 2 + .235 * (o * dt) ** 3);
    return [goal + (d + t) * e, (v - o * t) * e];
  };
  const subject = () => st.look < 0 ? men[st.turn].g.position : V(SQUARES[st.look].x, 0, SQUARES[st.look].z);
  const lean = () => {
    if (st.focus < .9) return 0;
    const p = subject(), up = clamp((EDGE - p.z - 1) / 7, 0, 1);
    return SWING * clamp(p.x / EDGE, -1, 1) * up * up * (3 - 2 * up);
  };
  let W1 = w, H1 = h;
  const distance = (yaw, pitch) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), f = 1 / Math.tan(cfg.fov * PI / 360), aspect = W1 / H1;
    const pts = corners.map(([x, y, z]) => { const X = x * c - z * s, Z = x * s + z * c; return [X, y * cp - Z * sp, y * sp + Z * cp]; });
    const wx = 1 - (cfg.left + cfg.right) / W1, wy = 1 - (cfg.top + cfg.bot) / H1;
    let a = 30, b = 480, x0, x1, y0, y1;
    for (let n = 0; n < 20; n++) {
      const d = (a + b) / 2;
      x0 = y0 = 9;
      x1 = y1 = -9;
      for (const [X, Y, Z] of pts) {
        const q = f / (d - Z);
        x0 = Math.min(x0, X * q / aspect);
        x1 = Math.max(x1, X * q / aspect);
        y0 = Math.min(y0, Y * q);
        y1 = Math.max(y1, Y * q);
      }
      if ((x1 - x0) / 2 <= wx * .985 && (y1 - y0) / 2 <= wy) b = d; else a = d;
    }
    return [b, (cfg.left - cfg.right) / W1 - (x0 + x1) / 2, (cfg.bot - cfg.top) / H1 - (y0 + y1) / 2];
  };
  const view = () => {
    const e = st.zoom, e1 = Math.min(1, e), rest = cfg.rest * PI / 180, [far, sx, sy] = distance(0, rest);
    const pitch = mix(rest, cfg.low * PI / 180, e), d = far * mix(1, cfg.near, e), at = st.f.clone().multiplyScalar(Math.min(1, e * cfg.follow));
    at.y = .9 * e + st.f.y * .45 * e;
    camera.fov = cfg.fov;
    camera.aspect = W1 / H1;
    camera.updateProjectionMatrix();
    camera.position.set(at.x + Math.sin(st.yaw) * Math.cos(pitch) * d, at.y + Math.sin(pitch) * d, at.z + Math.cos(st.yaw) * Math.cos(pitch) * d);
    camera.lookAt(at);
    if (fx.shaking.size) camera.position.add(V(...[0, 0, 0].map(() => (Math.random() - .5) * 2 * fx.shaking.size)));
    camera.projectionMatrix.elements[8] -= mix(sx, (cfg.left - cfg.right) / W1, e1);
    camera.projectionMatrix.elements[9] -= mix(sy, (cfg.bot - cfg.top) / H1, e1);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    sun.position.copy(sunAt).applyAxisAngle(V(0, 1, 0), st.yaw);
    const o = 2 * (1.32 - .32 * e1);
    RES.value.set(W1 * o, H1 * o);
  };
  const size = (a, b, r = dpr) => {
    W1 = a;
    H1 = b;
    renderer.setPixelRatio(r);
    renderer.setSize(a, b, false);
    dirty = true;
  };
  size(w, h);

  const step = dt => {
    const m = men[st.turn], r = st.run;
    if (!r) {
      if (m.w <= .002) return false;
      m.w *= Math.exp(-dt * 11);
      return true;
    }
    r.t += dt;
    if (r.t <= r.wait) return true;
    const want = Math.min(r.speed, Math.sqrt(Math.max(0, r.length - r.d) * 2 * 13) + .35);
    r.v = Math.min(want, r.v + dt * 15);
    r.d = Math.min(r.length, r.d + r.v * dt);
    let i = 0;
    while (i < r.path.length - 2 && r.d > r.sums[i + 1]) i++;
    const a = r.path[i], b = r.path[i + 1];
    m.at.lerpVectors(a, b, (r.d - r.sums[i]) / (r.sums[i + 1] - r.sums[i]));
    r.face = Math.atan2(b.x - a.x, b.z - a.z);
    const before = Math.floor(m.ph * 2);
    m.ph += r.v * dt / (m.stride * m.g.scale.x);
    if (Math.floor(m.ph * 2) != before) api.cue('step');
    m.w += (Math.min(1, r.v / r.speed * 1.15) - m.w) * (1 - Math.exp(-dt * 14));
    if (r.d >= r.length - 1e-3) { st.run = null; r.done(); }
    return true;
  };
  const tick = (dt, blind) => {
    let live = fx.tick(dt);
    if (step(dt)) live = true;
    const m = men[st.turn], r = st.run;
    if (live) m.pose(m.ph, m.w, m.fx ?? undefined);
    for (const o of men) {
      if (o.fx) { o.pose(o.ph, o.w, o.fx); o.posed = true; } else if (o.posed) { o.pose(o.ph, o.w); o.posed = false; live = true; }
      if (o.fx?.yaw != null) o.yaw = o.fx.yaw + (o.fx.axis || 0);
      else {
        const walking = o === m && r && r.t > r.wait * .5;
        const goal = walking ? near(o.yaw, r.face + clamp(near(st.yaw, r.face) - r.face, -.34, .34)) : near(o.yaw, st.yaw);
        if (Math.abs(o.yaw - goal) > .004) { o.yaw += (goal - o.yaw) * (1 - Math.exp(-dt * (walking ? 13 : 9))); live = true; }
      }
      o.g.rotation.y = o.yaw;
      const c = o.fx || st.solo ? .001 : Math.max(.001, (o === m ? 1 : .62) * (1 - Math.min(1, st.zoom * 1.6))), now = o.mark.scale.x;
      if (Math.abs(now - c) > .004) { o.mark.scale.setScalar(now + (c - now) * (1 - Math.exp(-dt * 12))); o.mark.visible = o.mark.scale.x > .05; live = true; }
    }
    if (crown.visible && crown.age < 1.2) {
      crown.age += dt;
      const u = Math.min(1, crown.age / .55);
      crown.scale.setScalar(Math.max(.01, motion.calm ? 1 : fx.ease.back(u)));
      crown.position.y = crown.base + (1 - u) ** 2 * 5 * (motion.calm ? 0 : 1);
      live = true;
    }
    if (picks.length || offers.dark) {
      const goal = picks.length ? 1 : 0;
      offers.age += dt;
      offers.dark = motion.calm ? goal : goal ? Math.min(1, offers.dark + dt * 6) : Math.max(0, offers.dark - dt * 6);
      offers.veil.value = .62 * offers.dark;
      offers.layer.visible = offers.dark > 0;
      if (!goal && !offers.dark) for (const i of lifted.splice(0)) lift(i, 0);
      const beat = motion.calm ? .6 : .5 + .5 * Math.sin(offers.age * 6.5), pool = offers.marks(0);
      offers.open.frame.opacity = .72 + .28 * beat;
      offers.open.wall.opacity = .45 + .55 * beat;
      offers.taken.wall.opacity = .85;
      for (let j = 0; j < picks.length; j++) {
        const { sign, base, big } = pool[j], e = big * (picks[j] == offers.pinned ? 1.22 : 1) * (motion.calm ? 1 : fx.ease.back(Math.min(1, offers.age * 4 + .3)));
        sign.position.y = base + (chosen.includes(picks[j]) || motion.calm ? 0 : .42 * Math.abs(Math.sin(offers.age * 4)));
        sign.scale.set(e, e, 1);
      }
      if (!motion.calm) live = true;
    }
    if (target.g.visible) {
      target.age += dt;
      const beat = motion.calm ? 1 : Math.sin(target.age * 7);
      target.floor.material.opacity = .34 + .16 * beat;
      target.walls.scale.y = (3.1 + .5 * beat) * Math.min(1, target.age * 5);
      target.arrow.position.y = 3.3 + .45 * Math.abs(Math.sin(target.age * 4.2));
      live = true;
    }
    const goal = lean();
    [st.yaw, st.vy] = spring(st.yaw, st.vy, goal, 4.2, dt);
    [st.zoom, st.vz] = spring(st.zoom, st.vz, st.focus, 5.0, dt);
    if (motion.calm) Object.assign(st, { yaw: goal, vy: 0, zoom: st.focus, vz: 0 });
    if (Math.abs(st.yaw - goal) > .0006 || Math.abs(st.vy) > .002 || Math.abs(st.zoom - st.focus) > .001 || Math.abs(st.vz) > .002) live = true;
    for (const o of men) if (settle(o, 1 - Math.exp(-dt * 9))) live = true;
    if (st.focus || st.zoom > .01) st.f.lerp(subject(), 1 - Math.exp(-dt * 7));
    if (blind) dirty = true;
    else if (live || dirty) {
      view();
      renderer.render(scene, camera);
      dirty = false;
    }
    return live;
  };

  const look = (i, zoom = CLOSE) => { st.look = i; st.focus = i < 0 ? 0 : zoom; dirty = true; };
  const api = {
    st, cfg, men, team, size, tick, names, info, look, cue: () => {},
    draw() { dirty = true; tick(0); },
    world: i => { const [name, , color] = WORLD[cityOf(i).id]; return { name: lang == 'vi' ? cityOf(i).name : name, color }; },
    snap(turn, zoom = 0) {
      Object.assign(st, { turn, run: null, focus: zoom, zoom, vz: 0, vy: 0, look: -1 });
      for (const m of men) if (m.i >= 0) { m.at = spot(m.i); settle(m); }
      st.f.copy(men[turn].at);
      st.yaw = lean();
      for (const m of men) {
        m.mark.scale.setScalar((m === men[turn] ? 1 : .62) * (1 - Math.min(1, zoom * 1.6)) + .001);
        m.mark.visible = zoom < .5;
        m.yaw = st.yaw;
        m.w = 0;
        m.pose(0, 0);
      }
      api.draw();
    },
    turnTo(t) { st.turn = t; dirty = true; },
    out() { st.focus = 0; st.look = -1; },
    still: () => !st.run && !fx.busy() && Math.abs(st.yaw - lean()) < .09 && Math.abs(st.zoom - st.focus) < .07,

    walk: (n, wait = .35) => new Promise(done => {
      const m = men[st.turn], from = m.i, path = [m.at.clone()], sums = [0];
      for (let j = 1; j <= n; j++) {
        path.push(spot((from + j) % COUNT));
        sums.push(sums[j - 1] + path[j].distanceTo(path[j - 1]));
      }
      m.i = (from + n) % COUNT;
      st.f.copy(m.at);
      st.look = -1;
      st.focus = 1;
      st.run = { speed: (W + GAP) / (n < 5 ? .46 : n < 9 ? .38 : .33), path, sums, length: sums[n], d: 0, v: 0, t: 0, wait, face: m.yaw, done };
    }),
    async fly(p, i) {
      const m = men[p], from = m.at.clone();
      m.i = i;
      const turn = st.turn;
      st.turn = p;
      st.look = -1;
      st.f.copy(from);
      st.focus = .55;
      await fx.fly(m, from, spot(i), api.cue);
      st.turn = turn;
    },
    async arrive(i, p) {
      const { seat, kind } = info[i], at = plot(i), here = men[p].at.clone(), top = topOf(i), special = SPECIAL[i];
      const say = (word, fill, size = 2.2) => fx.bam(at.clone().add(V(0, top + .7, .6)), word, size, { d: .85, fill });
      if (seat >= 0) {
        const mine = seat == p;
        owners.hop(i);
        api.cue(mine ? 'home' : 'alert');
        fx.ring(at, seatColor[seat], 4);
        fx.ring(here, mine ? 0xffc83c : 0xe8342a, 2.6);
        fx.dust(at, 10, 1.1);
        if (mine) fx.debris(at.clone().setY(top), [seatColor[seat], 0xffc83c, 0xfff4dc], 9, .6);
        else { say('!', '#e8342a', 2.6); fx.shake(.12); }
        await fx.run(.62, u => stretch(i, 1 + .34 * Math.sin(u * PI * 3) * (1 - u), 1 - .15 * Math.sin(u * PI * 3) * (1 - u)));
        stretch(i, 1);
        return;
      }
      const middle = V(SQUARES[i].x, .2, SQUARES[i].z);
      if (special == 'Chance') { api.cue('card'); say('?', '#ff7a1a', 2.8); fx.ring(at, 0xffc83c, 3.4); }
      else if (special == 'Tax') { api.cue('coinOut'); fx.debris(at.clone().setY(1.2), [0xffc83c, 0xffe08a, 0xd8901a], 14, .8); fx.ring(at, 0xe8342a, 3.2); }
      else if (special == 'World Arena') { api.cue('cheer'); fx.debris(at.clone().setY(1.6), [0xe8342a, 0xffc83c, 0x6fd0f0, 0x8cf08c], 22, 1); fx.ring(at, 0xffc83c, 4.2); }
      else if (special == 'Flight') { api.cue('ignite'); fx.dust(at, 14, 1.5); fx.ring(at, 0x6fd0f0, 3.8); }
      else if (special == 'Isle') { api.cue('stop'); fx.debris(middle, [0x3d9bd0, 0x7fcbe8, 0xffffff], 14, .8); fx.ring(at, 0x6fd0f0, 4); }
      else if (special == 'Start') { api.cue('coinIn'); fx.debris(middle, [0xffc83c, 0xffe08a], 14, .9); fx.ring(middle, 0xffc83c, 4); }
      else if (kind == 'beach') { api.cue('home'); fx.debris(middle, [0x3d9bd0, 0x7fcbe8, 0xffffff], 12, .7); fx.ring(middle, 0x6fd0f0, 3.6); }
      else { fx.ring(middle, 0xfff4dc, 3.2); fx.dust(here, 6, .8); }
      await fx.run(.5);
    },
    async fight(p, rival, win, words, hurt) {
      const m = men[p];
      st.solo = m;
      look(m.i);
      await fx.run(.36);
      const sq = SQUARES[m.i], door = plot(m.i, SPECIAL[m.i] ? 1.6 : topOf(m.i) * .7);
      const axis = sq.wide ? Math.sign(sq.x) * PI / 2 : 0;
      await fx.fight(m, men[rival], { door, axis, win, words, cue: api.cue, hurt });
      st.solo = null;
      dirty = true;
    },
    async build(i, seat, level) {
      const t = info[i], old = t.seat === seat && t.level > 0 ? topOf(i) : 0, color = seatColor[seat];
      look(i);
      st.aside = i;
      await fx.run(.34);
      rebuild(i, [seat, level]);
      const top = topOf(i), at = plot(i);
      if (level == 0) {
        const c = cells[i];
        await fx.run(.36, u => { c.house.position.y = c.y + 7 * (1 - u * u); });
        api.cue('plant');
        fx.shake(.12);
      } else {
        let now = old ? Math.min(.85, old / top) : .03;
        stretch(i, now);
        fx.dust(at, 10, 1.2);
        const first = now, levels = [0, 1, 2].map(n => mix(first, 1, n / 3) * top);
        await fx.hammer(at, levels, n => {
          const from = now, goal = mix(first, 1, (n + 1) / 3);
          now = goal;
          api.cue('hammer', n);
          fx.shake(.12);
          fx.dust(at, 7, 1.1);
          fx.debris(at.clone().setY(levels[n]), [color, 0xffc83c, 0xe9dcc0], 6, .7);
          fx.bam(at.clone().add(V(.4, levels[n] + .5, .8)), '', 1.5, { d: .28 });
          fx.run(.26, u => stretch(i, mix(from, goal, fx.ease.back(u)), 1 + .22 * Math.sin(u * PI)));
        });
        await fx.run(.16);
      }
      api.cue(level == HOTEL ? 'hotel' : 'built');
      fx.ring(at, color, 3.6);
      fx.dust(at, 12, 1.2);
      await fx.run(.45, u => stretch(i, 1 + .16 * Math.sin(u * PI * 3) * (1 - u), 1 - .10 * Math.sin(u * PI * 3) * (1 - u)));
      stretch(i, 1);
      st.aside = -1;
    },
    async smash(i, seat, level) {
      look(i);
      st.aside = i;
      await fx.run(.30);
      const at = plot(i), top = topOf(i), colors = [seatColor[info[i].seat] ?? 0xe9dcc0, cityOf(i).body, 0x8d97a4];
      await fx.hammer(at, [top], () => {
        api.cue('smash');
        fx.shake(.5);
        fx.bam(at.clone().add(V(0, top * .6, 1.2)), api.boom || 'BOOM!', 4.2, { d: .75, fill: '#e8342a' });
        fx.debris(at.clone().setY(top * .5), colors, 20, 1.2);
        fx.dust(at, 16, 1.6);
        rebuild(i, [seat, level]);
        stretch(i, .1, 1.3);
      }, 1.35);
      await fx.run(.40, u => stretch(i, fx.ease.back(u), mix(1.3, 1, fx.ease.out(u))));
      stretch(i, 1);
      fx.ring(at, seatColor[seat], 3.6);
      st.aside = -1;
    },
    async sell(i, word, near = true) {
      const seat = info[i].seat, at = plot(i), top = topOf(i), color = seatColor[seat] ?? 0xe9dcc0;
      if (near) {
        look(i);
        st.aside = i;
        await fx.run(.34);
      }
      api.cue('stamp');
      fx.bam(at.clone().add(V(0, top * .55 + .4, 1)), word, near ? 3.2 : 2.4, { d: .85, fill: '#1c8f55', rim: '#ffd23a' });
      fx.shake(.12);
      await fx.run(.20, u => stretch(i, 1 - .38 * fx.ease.out(u), 1 + .20 * fx.ease.out(u)));
      await fx.run(.26);
      const c = cells[i], turn = c.house.rotation.y;
      await fx.run(.55, u => {
        const e = u * u;
        stretch(i, mix(.62, 1.1, Math.min(1, u * 3)) * (1 - e) + .01, mix(1.2, .9, Math.min(1, u * 3)) * (1 - e) + .01);
        c.house.position.y = c.y + 3.4 * fx.ease.out(u);
        c.house.rotation.y = turn + e * 9;
      });
      fx.debris(at.clone().setY(3), [0xffc83c, 0xffe08a, 0xffc83c, color], near ? 16 : 9, .8);
      fx.dust(at.clone().setY(2.6), 8, .9);
      fx.ring(at, 0xffc83c, 3.4);
      api.cue('coinIn');
      rebuild(i);
      if (near) st.aside = -1;
      await fx.run(near ? .35 : .1);
    },
    own(i, seat, level, quiet) {
      if (info[i].seat == seat && info[i].level == level) return;
      rebuild(i, seat < 0 ? undefined : [seat, level], quiet);
      if (!quiet) fx.dust(plot(i), 12, 1.3);
    },
    gone(p) {
      fx.dust(men[p].at, 14, 1.4);
      men[p].i = -9 - p;
      men[p].g.visible = false;
      dirty = true;
    },
    run: fx.run,

    pick(x, y) {
      const mini = owners.pick(x * 2 - 1, 1 - y * 2, camera, V(0, 0, 0));
      if (mini >= 0) return mini;
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2(x * 2 - 1, 1 - y * 2), camera);
      const p = ray.ray.intersectPlane(new T.Plane(V(0, 1, 0), -.1), V(0, 0, 0));
      return p ? SQUARES.findIndex(q => Math.abs(p.x - q.x) <= (q.w + GAP) / 2 && Math.abs(p.z - q.z) <= (q.d + GAP) / 2) : -1;
    },
    xy(i, up = 1.6) {
      const v = V(SQUARES[i].x, up, SQUARES[i].z).project(camera);
      return [(v.x + 1) / 2, (1 - v.y) / 2];
    },
    center() {
      const v = V(0, .4, 0).project(camera);
      return [(v.x + 1) / 2, (1 - v.y) / 2];
    },
    mark(i) {
      pin.visible = false;
      if (i >= 0) surround(pin, i, .24);
      offers.pinned = i;
      dirty = true;
    },
    aim(i, seat) {
      target.g.visible = target.edge.visible = i >= 0;
      dirty = true;
      if (i < 0) return;
      cover(target.edge, i);
      const q = SQUARES[i], color = new T.Color(seatColor[seat]).lerp(new T.Color(0xffd23a), .35);
      target.age = 0;
      target.g.position.set(q.x, .13, q.z);
      target.floor.scale.set(q.w, 1, q.d);
      target.walls.scale.set(q.w, .01, q.d);
      target.floor.material.color.copy(color);
      target.wall.color.copy(color);
      target.arrow.position.set(q.lane[0], 3.3, q.lane[1]);
    },
    offer(list, picked = []) {
      const same = list.length == picks.length && list.every((i, j) => i == picks[j]), pool = offers.marks(list.length);
      for (const i of lifted.splice(0)) if (!list.length) lifted.push(i); else lift(i, 0);
      picks.splice(0, picks.length, ...list);
      chosen.splice(0, chosen.length, ...picked);
      if (!same) offers.age = 0;
      pool.forEach((o, j) => {
        const on = j < list.length;
        o.edge.visible = o.wall.visible = o.sign.visible = on;
        if (!on) return;
        const i = list[j], q = SQUARES[i], { frame, wall, badge } = picked.includes(i) ? offers.taken : offers.open;
        surround(o.edge, i);
        for (const m of o.edge.children) m.material = frame;
        o.wall.material = wall;
        o.wall.position.set(q.x, .12, q.z);
        o.wall.scale.set(q.w - .1, 2.6, q.d - .1);
        o.sign.material = badge;
        o.big = 1.7;
        o.base = topOf(i) + (q.s == 2 ? .80 : 1.25);
        o.sign.position.copy(plot(i, o.base));
        lift(i, 6);
        lifted.push(i);
      });
      owners.light(list);
      dirty = true;
    },
    get lit() { return picks.slice(); },
    minis: () => owners.seats(),
    kinds: () => owners.kinds,
    stands: () => STANDS.map(q => {
      if (!q) return null;
      const v = V(q.at.x, q.at.y + 2.2 * q.size, q.at.z).project(camera);
      return [(v.x + 1) / 2, (1 - v.y) / 2];
    }),
    price(i, text, look, quiet) {
      const q = tags[i], key = text + look;
      if (!q || q.key == key) return;
      q.key = key;
      write(i, text, look);
      dirty = true;
      if (quiet || look == 'buy') return;
      fx.run(.5, u => {
        const e = Math.sin(Math.min(1, u) * PI);
        q.sign.scale.setScalar(1 + .55 * e);
        q.sign.position.y = q.y + .5 * e;
      });
    },
    crownGroup(list, seat) {
      for (const i of list) fx.ring(plot(i), seatColor[seat], 3.6);
    },
    host(i, n, quiet) {
      for (const f of info) f.boost = 0;
      dirty = true;
      crown.visible = hostFrame.visible = i >= 0;
      if (i < 0) return;
      cover(hostFrame, i);
      crown.base = topOf(i) + .12;
      crown.position.copy(plot(i, crown.base));
      signs.forEach((s, j) => { s.visible = j == n - 2; });
      crown.age = quiet ? 9 : 0;
      if (quiet) crown.scale.setScalar(1);
      info[i].boost = n;
    },
    block(i) {
      noRent.visible = blockFrame.visible = i >= 0;
      if (i >= 0) { cover(blockFrame, i); noRent.position.copy(plot(i, topOf(i) + 1.1)); }
      dirty = true;
    },
    face(p, a, b) {
      const room = new T.Scene(), figure = build(team[p], 3.4), lens = new T.PerspectiveCamera(5.6, a / b, 1, 40), was = new T.Vector2(), ratio = renderer.getPixelRatio();
      const light = lit(room, 5);
      figure.rotation.y = .10;
      room.add(figure);
      const { look = 3.55, size = 1 } = figure.userData.joints ?? {}, y = look * size;
      figure.scale.setScalar(size);
      lens.position.set(.05, y + .12, 18);
      lens.lookAt(.02, y - .03, 0);
      renderer.getSize(was);
      renderer.setPixelRatio(1);
      renderer.setSize(a * 2, b * 2, false);
      RES.value.set(a * 2, b * 2);
      renderer.render(room, lens);
      light.shadow.dispose();
      const canvas = document.createElement('canvas');
      canvas.width = a * 2;
      canvas.height = b * 2;
      canvas.getContext('2d').drawImage(renderer.domElement, 0, 0);
      renderer.setPixelRatio(ratio);
      renderer.setSize(was.x, was.y, false);
      dirty = true;
      return canvas;
    },
    end() { renderer.dispose(); renderer.forceContextLoss(); },
    stats: () => ({ calls: renderer.info.render.calls, tri: renderer.info.render.triangles }),
  };
  return api;
}
