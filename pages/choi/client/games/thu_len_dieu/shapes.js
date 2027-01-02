import { bake } from '../../../../shared/client/bake.js';
import { C, PI, S2, T, V, ball, box, cap, cyl, dome, ext, kit, rng, tor } from '../../../../shared/client/parts.js';
import { follow } from '../../ease.js';

const SKIN = 0xf3c796, HAIR = 0x2b2431, STRAW = 0xe9cf8d, STRAW_DARK = 0xc9a24f, SHIRT = 0xf6efe0, SHORTS = 0x3b5b8c;
const HIDE = 0x6b6470, HIDE_LIGHT = 0x8b8490, HORN = 0xe8dcc2, MUZZLE = 0xb9a7a4, EYE = 0x1d1822, RED = 0xd8503f, LEAF = 0x4f9a4a;
const SWALLOW = 0x2f3f66, BREAST = 0xfff3e0, THROAT = 0xd8703f;
const SAIL = 0xf2b53a, SAIL_EDGE = 0xd8503f, FLUTE = 0xc08d57, SPAR = 0x8a5a34;
const DYKE = 0xb98a5a, GRASS = 0x86b85a, WATER = 0x9fcbd0, RICE = [0x7fb34a, 0x94c455, 0xa9cf5f], BAMBOO = 0x5f9a4c, CANE = 0x9fb04a;

const K = kit(3), SMALL = kit(2);
const solid = (parent, at, draw) => {
  const made = new T.Group();
  draw(made);
  const out = bake(made);
  out.position.set(...at);
  parent.add(out);
  return out;
};
const limb = (k, g, a, b, r, c, shape = cap) => {
  const from = V(...a), way = V(...b).sub(from);
  k.F(g, shape(r, +way.length().toFixed(2)), c, from.clone().addScaledVector(way, .5).toArray()).quaternion.setFromUnitVectors(V(0, 1, 0), way.normalize());
};

export function child(parent, [x, y]) {
  const root = K.grp(parent, [x - .3, 0, -.05]);
  const body = solid(root, [0, 0, 0], (g) => {
    for (const s of S2) {
      limb(K, g, [s * .09, .1, .05], [s * .08, .42, 0], .055, SKIN);
      K.F(g, ball(.07, 10), SKIN, [s * .09, .05, .1], { s: [.9, .6, 1.5] });
    }
    K.F(g, cyl(.17, .19, .2, 16), SHORTS, [0, .46, 0]);
    K.F(g, cyl(.13, .18, .38, 16), SHIRT, [0, .72, 0]);
    K.F(g, ball(.19, 16), SKIN, [0, 1.06, 0]);
    K.F(g, dome(.2), HAIR, [0, 1.07, -.02], { r: [-.35, 0, 0] });
    for (const s of S2) K.N(g, ball(.022, 8), EYE, [.06 + s * .065, 1.07, .175]);
    K.F(g, cyl(.012, .36, .2, 24), STRAW, [0, 1.27, -.01], { r: [-.08, 0, -.1] });
    K.N(g, tor(.34, .014), STRAW_DARK, [-.01, 1.18, 0], { r: [PI / 2 - .08, -.1, 0] });
  });
  const arms = solid(root, [0, .84, .1], (g) => {
    limb(K, g, [-.12, 0, 0], [.3, y - .84, .03], .045, SKIN);
    limb(K, g, [.1, -.04, 0], [.16, .1, .08], .045, SKIN);
    K.F(g, cyl(.09, .09, .16, 14), SPAR, [.2, .12, .08], { r: [PI / 2, 0, 0] });
    for (const s of S2) K.F(g, cyl(.12, .12, .02, 14), FLUTE, [.2, .12, .08 + s * .08], { r: [PI / 2, 0, 0] });
  });
  return {
    apply(holding, ended, seconds, calm) {
      body.rotation.z = follow(body.rotation.z, ended ? 0 : holding ? .16 : -.04, seconds * 1.5, calm);
      arms.rotation.z = follow(arms.rotation.z, ended && ended != 'dusk' ? -.7 : 0, seconds * 1.5, calm);
    },
  };
}

const MOON = Array.from({ length: 13 }, (_, i) => [-.95 + i * 1.9 / 12, .34 * (1 - ((i - 6) / 6) ** 2)]);
const crescent = grow => [...MOON.map(([x, y]) => [x * grow, y * grow + .1]), ...MOON.toReversed().map(([x, y]) => [x * grow * .98, .05 - y * 1.1 * grow - .04])];

export function kite(parent) {
  const root = new T.Group();
  parent.add(root);
  solid(root, [0, 0, 0], (g) => {
    K.A(g, ext('td-sail', crescent(1), .05, .02), SAIL);
    K.N(g, ext('td-heart', crescent(.6), .03, .01), SAIL_EDGE, [0, 0, .05]);
    K.F(g, box(.04, .95, .04, .01), SPAR, [0, -.02, .09]);
    K.F(g, cyl(.05, .05, .78, 12), FLUTE, [0, .5, .05], { r: [0, 0, PI / 2] });
    for (const s of S2) K.F(g, ball(.075, 10), SAIL_EDGE, [s * .41, .5, .05]);
    K.F(g, ext('td-rudder', [[-.3, -.2], [.3, -.2], [0, .2]], .04, .015), SAIL_EDGE, [0, -.55, 0]);
  });
  const tails = S2.map(s => Array.from({ length: 6 }, (_, i) => solid(root, [s * .2, -.82 - i * .17, 0], g => SMALL.F(g, box(.11, .15, .03, .01), i % 2 ? SAIL_EDGE : SAIL))));
  return {
    root,
    apply(pose, scale, time, calm) {
      root.position.set(pose.x, pose.y, 0);
      root.rotation.set(pose.pitch, 0, pose.roll);
      root.scale.setScalar(scale);
      tails.forEach((tail, t) => tail.forEach((bit, i) => { bit.position.x = S2[t] * .2 + (calm ? 0 : .035 * (i + 1) * Math.sin(time * 5 - i * .8 + t)); }));
    },
  };
}

export function letter(parent) {
  return solid(parent, [0, 0, 0], (g) => {
    SMALL.A(g, box(.34, .24, .03, .01), 0xfffdf4, [0, 0, .06]);
    SMALL.N(g, ext('td-flap', [[-.15, .1], [.15, .1], [0, -.03]], .01, .003), 0xe3d6b8, [0, 0, .085]);
    SMALL.N(g, ball(.035, 8), RED, [0, -.01, .1]);
  });
}

export function buffalo(parent) {
  const root = new T.Group(), HEAD = 1.55;
  parent.add(root);
  solid(root, [0, 0, 0], (g) => {
    K.A(g, ball(.46, 18), HIDE, [0, .92, -.1], { s: [.85, .82, 1.45] });
    K.F(g, ball(.3, 14), HIDE, [0, 1.05, .5], { s: [.85, .9, 1] });
    K.N(g, tor(.3, .02, PI), HIDE_LIGHT, [0, .8, .62], { r: [0, 0, PI] });
    K.F(g, cyl(.02, .03, .6, 6), HIDE, [0, .8, -.8], { r: [.25, 0, 0] });
    limb(K, g, [0, 1.3, -.1], [0, 1.52, -.1], .12, RED);
    K.F(g, ball(.14, 14), SKIN, [0, 1.78, -.08]);
    K.F(g, dome(.15), HAIR, [0, 1.8, -.1], { r: [-.3, 0, 0] });
    for (const s of S2) {
      K.N(g, ball(.018, 6), EYE, [s * .05, 1.79, .05]);
      limb(K, g, [s * .1, 1.24, -.05], [s * .34, 1.02, .12], .055, SHORTS);
    }
    limb(K, g, [.1, 1.56, -.08], [.25, 1.72, .02], .04, SKIN);
  });
  const head = solid(root, [0, 1.12, .78], (g) => {
    K.F(g, ball(.23, 16), HIDE, [0, 0, .06], { s: [.85, .95, 1.2] });
    K.F(g, ball(.14, 12), MUZZLE, [0, -.1, .3], { s: [1, .75, .8] });
    for (const s of S2) {
      K.N(g, ball(.03, 8), EYE, [s * .15, .05, .24]);
      K.N(g, ball(.02, 6), EYE, [s * .05, -.09, .41]);
      K.F(g, ball(.08, 8), HIDE, [s * .27, .02, 0], { s: [1.3, .5, .6] });
      limb(K, g, [s * .12, .17, 0], [s * .42, .26, -.06], .05, HORN);
      limb(K, g, [s * .42, .26, -.06], [s * .5, .48, -.12], .034, HORN);
    }
  });
  const legs = [-.45, .32].flatMap(z => S2.map(s => solid(root, [s * .22, .6, z], (g) => {
    limb(K, g, [0, .05, 0], [0, -.46, 0], .085, HIDE);
    K.F(g, cyl(.09, .1, .1, 10), EYE, [0, -.55, 0]);
  })));
  const pole = solid(root, [.25, HEAD, .02], g => K.F(g, cyl(.02, .024, 1, 8), CANE, [0, .5, 0]));
  const lotus = solid(root, [.25, 0, .02], (g) => {
    K.F(g, cyl(.3, .03, .12, 16), LEAF, [0, -.06, 0]);
    K.N(g, cyl(.05, .05, .02, 10), RICE[2], [0, .002, 0]);
  });
  return {
    root,
    apply(top, time, calm) {
      pole.scale.y = Math.max(.1, top - HEAD - .05);
      lotus.position.y = top;
      head.rotation.x = calm ? 0 : .07 * Math.sin(time * 5);
      legs.forEach((leg, i) => { leg.rotation.x = calm ? 0 : .4 * Math.sin(time * 7 + (i == 0 || i == 3 ? 0 : PI)); });
    },
  };
}

const FLOCK = [[0, 0, 0], [-.45, .42, -.25], [.45, .5, .2], [-.1, .95, .1], [.5, 1.35, -.2], [-.5, 1.45, .15]];
export function swallows(parent) {
  const root = new T.Group();
  parent.add(root);
  const birds = FLOCK.map(([x, y, z]) => {
    const bird = K.grp(root, [x, y + .16, z]);
    solid(bird, [0, 0, 0], (g) => {
      SMALL.F(g, ball(.13, 12), SWALLOW, [0, 0, 0], { s: [.8, .8, 1.6] });
      SMALL.N(g, ball(.105, 10), BREAST, [0, -.045, .05], { s: [.8, .7, 1.5] });
      SMALL.F(g, ball(.09, 10), SWALLOW, [0, .05, .2]);
      SMALL.N(g, ball(.05, 8), THROAT, [0, 0, .25]);
      SMALL.N(g, cyl(0, .025, .08, 6), EYE, [0, .05, .31], { r: [PI / 2, 0, 0] });
      for (const s of S2) SMALL.F(g, ext('td-fork', [[-.03, 0], [.03, 0], [0, -.34]], .02, .005), SWALLOW, [s * .06, 0, -.17], { r: [PI / 2, 0, s * .3] });
    });
    const wings = S2.map(s => solid(bird, [s * .06, .03, 0], g => SMALL.F(g, ext(`td-wing${s}`, [[0, .1], [s * .3, .06], [s * .55, -.16], [s * .25, -.06], [0, -.08]], .02, .006), SWALLOW, [0, 0, 0], { r: [PI / 2, 0, 0] })));
    return { bird, wings, y: y + .16 };
  });
  return {
    root,
    apply(bottom, time, calm) {
      root.position.y = bottom;
      birds.forEach(({ bird, wings, y }, i) => {
        const beat = calm ? .2 : Math.sin(time * 16 + i * 1.7);
        bird.position.y = y + (calm ? 0 : .025 * (1 + beat));
        wings.forEach((wing, w) => { wing.rotation.z = S2[w] * .55 * beat; });
      });
    },
  };
}

const cane = (r, long) => cyl(r, r, long, 5);
const leaf = () => C('td-leaf', () => new T.SphereGeometry(.3, 8, 5));
const clump = (g, x, z, seed) => {
  const r = rng(seed);
  for (let i = 0; i < 9; i++) {
    const a = r() * 2 * PI, lean = .3 + r() * .5, tall = 2.2 + r() * 1.6, foot = [x + Math.cos(a) * .25, 0, z + Math.sin(a) * .25], tip = [x + Math.cos(a) * lean * 1.6, tall, z + Math.sin(a) * lean];
    limb(SMALL, g, foot, tip, .05, CANE, cane);
    for (let j = 0; j < 4; j++) SMALL.F(g, leaf(), j % 2 ? BAMBOO : LEAF, [tip[0] + (r() - .5) * .9, tip[1] - j * .35, tip[2] + (r() - .5) * .5], { s: [1.3, .55, .8] });
  }
};

export function field(parent) {
  const r = rng(41);
  solid(parent, [0, 0, 0], (g) => {
    for (const [w, d, z, c] of [[60, 33, -4.5, WATER], [60, 5, -23, GRASS]]) K.N(g, box(w, .1, d, .01), c, [0, -.08, z]);
    K.A(g, box(2.2, .5, 1.5, .12), DYKE, [-2.2, -.28, .1]);
    K.F(g, box(2.24, .1, 1.54, .05), GRASS, [-2.2, -.03, .1]);
    K.F(g, box(60, .16, .5, .05), DYKE, [0, 0, -11.5]);
    for (const [x, z, seed] of [[-5.1, -9.6, 3], [5.3, -10, 8], [-10, -11, 12], [10.5, -10.6, 17]]) clump(g, x, z, seed);
  });
  const rows = [];
  for (let z = 2.6; z > -11; z -= .85) {
    rows.push(solid(parent, [0, 0, z], (g) => {
      const reach = 10.6 * (13 - z) / 13;
      for (let x = -reach; x < reach; x += Math.abs(x) < .3 * reach ? .42 : .84) {
        if (z > -.9 && z < 1.1 && x < -1) continue;
        const tall = .3 + r() * .16;
        for (const lean of [-.35, 0, .35]) SMALL.N(g, cyl(0, .045, .4, 4), RICE[Math.floor(r() * 3)], [x + lean * .16 + (r() - .5) * .12, tall / 2, (r() - .5) * .2], { r: [0, 0, -lean], s: [1, tall / .4, 1] }).castShadow = false;
      }
    }));
  }
  return {
    apply(power, coming, time, calm) {
      const strong = Math.max(power, .5 * coming);
      rows.forEach((row, i) => { row.rotation.z = calm ? -.02 * strong : 0; row.position.x = calm ? 0 : .05 * Math.sin(time * 1.3 + i) + .16 * strong * Math.sin(time * 7 + i * .9); });
    },
  };
}

export function string(parent, points) {
  const layers = [[.05, 0x07060c, -.01], [.026, 0xfffdf4, 0]].map(([wide, color, z]) => {
    const shape = new T.BufferGeometry(), at = new Float32Array(points * 6), index = [];
    for (let i = 0; i < points - 1; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    shape.setAttribute('position', new T.BufferAttribute(at, 3));
    shape.setIndex(index);
    const mesh = new T.Mesh(shape, new T.MeshBasicMaterial({ color, side: T.DoubleSide }));
    mesh.frustumCulled = false;
    parent.add(mesh);
    return { mesh, at, wide, z };
  });
  const white = new T.Color(0xfffdf4), red = new T.Color(0xe0402f);
  return {
    apply(line, strain, frays) {
      for (const { mesh, at, wide, z } of layers) {
        line.forEach(([x, y], i) => {
          const [ax, ay] = line[Math.max(0, i - 1)], [bx, by] = line[Math.min(points - 1, i + 1)], long = Math.hypot(bx - ax, by - ay) || 1, w = wide * (1 - .18 * frays);
          at.set([x - (by - ay) / long * w, y + (bx - ax) / long * w, z, x + (by - ay) / long * w, y - (bx - ax) / long * w, z], i * 6);
        });
        mesh.geometry.attributes.position.needsUpdate = true;
      }
      layers[1].mesh.material.color.copy(white).lerp(red, strain);
    },
    show(on) { for (const { mesh } of layers) mesh.visible = on; },
  };
}
