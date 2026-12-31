import { S2, PI, arch, ball, box, crag, cyl, holes, oct, rng, tor } from '../../parts.js';
import { PLATE, STEEL, WARN, bunker, crate, deck, lamps, mast, pad, slope, stronghold } from './works.js';

const rocks = (k, g, seed, c, list) => list.forEach(([x, z, s], i) => k.A(g, crag(`rock${seed}${i}`, [[0, .9, .7], [.5, .8, .6], [1.0, .3, .3]], { seed: seed + i, n: 7 }), c, [x, 0, z], { s }));
const region = (own, wall, floor, gear) => ({
  ...own,
  floor: (k, q, w, d) => deck(k, q, w, d, ...floor),
  sea: (k, q, w, d) => pad(k, q, w, d, own.glow),
  house: (k, g, level, color) => bunker(k, g, level, color, wall, gear),
  hotel: (k, g, color) => stronghold(k, g, color, wall, gear),
});

const furnace = (k, g, own, level) => {
  for (const [x, h] of [[-.46, .5 + level * .12], [.10, .4]]) {
    k.A(g, cyl(.15, .22, h, 8), STEEL, [x, h / 2, -.20]);
    k.N(g, cyl(.12, .12, .06, 8), WARN, [x, h + .02, -.20], { e: 1 });
  }
};
const tanks = (k, g, own, level) => {
  for (const s of S2) {
    k.A(g, cyl(.27, .27, .30 + level * .06, 14), 0xb9d3dc, [s * .36, .15, -.10]);
    k.A(g, ball(.27, 14), own, [s * .36, .32 + level * .06, -.10], { s: [1, .6, 1] });
  }
};
const dish = (k, g, own, level) => {
  k.F(g, cyl(.08, .14, .34, 8), STEEL, [0, .17, -.10]);
  const q = k.grp(g, [0, .52, -.10], [.80, -.35, 0], .7 + level * .10);
  k.A(q, cyl(.62, .18, .24, 12), 0xc4bfd6, [0, .10, 0]);
  k.F(q, cyl(.03, .03, .46, 6), STEEL, [0, .36, 0]);
  k.N(q, ball(.09, 10), WARN, [0, .60, 0], { e: 1 });
};
const ribs = (k, g, own, level) => {
  for (let i = 0; i < 2 + (level > 2); i++) k.A(g, holes('rib', arch(1.3, .74), [arch(1.0, .58, 0, -.02)], .14, .02), i % 2 ? STEEL : 0x7d8a6a, [0, 0, -.42 + i * .34]);
};

export const ore = region({
  id: 'ore', glow: 0xe0662e, name: { en: 'Ore Pits', vi: 'Hầm Quặng' },
  city: { en: ['Slag', 'Crusher', 'Shaft', 'Ore Lift', 'Smelter'], vi: ['Bãi Xỉ', 'Máy Nghiền', 'Giếng', 'Thang', 'Lò Luyện'] },
  ground: 0x4a332c, spot: 0x5c3f34, body: 0x2c2322, rim: 0xb0552c, deck: 0x55423c, seaTag: 0x8a3d1c,
  mini(k, g) {
    k.A(g, oct(2.1, .5, 1.7), PLATE, [-2.2, .25, -.4]);
    k.N(g, cyl(1.25, 1.25, .06, 20), WARN, [-2.2, .52, -.4], { e: 1 });
    k.F(g, tor(1.32, .14), STEEL, [-2.2, .56, -.4], { r: [PI / 2, 0, 0] });
    slope(k, g, [2.4, 0, -.6], [2.4, 1.3, 1.5, 1.6], PLATE);
    k.A(g, box(.5, .24, 4.0, .04), STEEL, [.9, 1.0, .2], { r: [.32, .9, 0] });
    lamps(k, g, [2.4, .8, .28], 1.6);
    rocks(k, g, 3, 0x6a4636, [[-4.8, 1.2, 1], [4.8, .9, 1.1], [.2, 1.9, .7]]);
  },
}, 0x6a4b40, [0x5e4a43, 0x4c3a35], furnace);

export const ice = region({
  id: 'ice', glow: 0x3f9fc4, name: { en: 'Ice Trench', vi: 'Rãnh Băng' },
  city: { en: ['Pump', 'Ice Span', 'Cold Bay', 'Geyser'], vi: ['Trạm Bơm', 'Cầu Băng', 'Kho Lạnh', 'Suối Phun'] },
  ground: 0x2f5266, spot: 0x3d677d, body: 0x1f2f3c, rim: 0x5fb4d0, deck: 0x3c5566, seaTag: 0x1d6684,
  mini(k, g) {
    const R = rng(23);
    for (const [x, z, h] of [[-3.6, .2, 2.4], [-2.7, .8, 1.5], [3.4, -.4, 2.7], [4.3, .5, 1.6], [2.5, .7, 1.2]]) k.A(g, cyl(.04, .5, h, 5), R() > .5 ? 0x9fdcec : 0x6fbdd6, [x, h / 2, z], { r: [(R() - .5) * .4, R() * 3, (R() - .5) * .4] });
    for (const x of [-.8, .8]) k.A(g, cyl(.62, .62, 1.3, 16), 0x8ea6b2, [x, .65, 0]);
    k.F(g, box(2.4, .16, .3, .04), STEEL, [0, 1.42, 0]);
    lamps(k, g, [0, .7, .66], 1.2);
  },
}, 0x48667a, [0x456172, 0x354d5d], tanks);

export const ridge = region({
  id: 'ridge', glow: 0x7a5bd0, name: { en: 'Signal Ridge', vi: 'Đồi Sóng' },
  city: { en: ['Dish', 'Listener', 'Tall Mast', 'Cables', 'Sky Watch'], vi: ['Chảo Sóng', 'Trạm Nghe', 'Cột Cao', 'Nhà Cáp', 'Đài Canh'] },
  ground: 0x3b3558, spot: 0x4b446c, body: 0x282440, rim: 0x8f78d8, deck: 0x4a4566, seaTag: 0x563f9e,
  mini(k, g) {
    for (const [x, s, t] of [[-2.7, 1.9, .5], [2.8, 1.5, -.6]]) {
      k.A(g, oct(.8, .6, .5), PLATE, [x, .3, -.2]);
      const q = k.grp(g, [x, 1.2, -.2], [.7, t, 0], s);
      k.A(q, cyl(.80, .22, .30, 14), 0xb3aecb, [0, .1, 0]);
      k.N(q, ball(.10, 10), WARN, [0, .7, 0], { e: 1 });
      k.F(q, cyl(.03, .03, .6, 6), STEEL, [0, .4, 0]);
    }
    for (const [x, h] of [[-.6, 2.6], [.5, 3.3]]) mast(k, g, [x, 0, .5], h);
    rocks(k, g, 11, 0x57507a, [[-4.7, .9, .9], [4.8, .6, 1.1]]);
  },
}, 0x5a5478, [0x57517a, 0x433e60], dish);

export const wreck = region({
  id: 'wreck', glow: 0x7d9a4e, name: { en: 'Wreck Yard', vi: 'Bãi Xác Tàu' },
  city: { en: ['Hull', 'Engines', 'Press', 'Hangar'], vi: ['Vỏ Tàu', 'Động Cơ', 'Máy Ép', 'Nhà Vòm'] },
  ground: 0x3c4634, spot: 0x4b5740, body: 0x262c22, rim: 0x8fa562, deck: 0x4a5342, seaTag: 0x55702f,
  mini(k, g) {
    for (let i = 0; i < 4; i++) k.A(g, holes('wreckrib', arch(3.0, 1.9), [arch(2.5, 1.65, 0, -.02)], .22, .03), i % 2 ? 0x7a6a50 : STEEL, [-2.3 + i * .16, -.12 * i, -1.1 + i * .7], { r: [0, .25, i * .05] });
    k.A(g, cyl(.75, .95, 1.7, 14), PLATE, [2.6, .75, 0], { r: [0, 0, 1.35] });
    k.N(g, cyl(.60, .60, .08, 14), 0x4a2a20, [1.78, .93, 0], { r: [0, 0, 1.35] });
    crate(k, g, [.4, 0, 1.4], 1.0, 0x8a7a48, .4);
    crate(k, g, [4.4, 0, 1.1], 1.2, 0x5f7a48, -.3);
  },
}, 0x5a644c, [0x525c49, 0x3f4838], ribs);

