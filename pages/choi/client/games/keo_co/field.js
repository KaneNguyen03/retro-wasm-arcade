import { C, PI, S2, T, ball, box, cap, cyl, kit, mat, tor } from '../../../../shared/client/parts.js';
import { settle } from '../../settle.js';
import { FALL, FALLS, HANDS, LINE, ground } from './rules.js';
import { bead, kid } from './kids.js';
import { GRIP, KIDS, TAIL, UNIT, bend, pose, ringed, stake } from './view.js';

const EARTH = 0xe3bd86, GRASS = 0x86b94f, TUFT = 0x5f9a3c, CHALK = 0xfff8e6, MUD = 0x85593a, WET = 0xa97b50, STRAW = 0xf0c552, POLE = 0x8b5d38;
const ROPE = 0xd9a95c, RED = 0xe0342c, GOLD = 0xffd23f, DUCK = 0xffdb4d, BILL = 0xf08a24, HIDE = 0x7b7484, HORN = 0xe9dfc8, CLAY = 0xb5623c, LEAF = 0x4f9a46;
const RINGS = 72, ROUND = 7, ROWS = [0, 1];
const k = kit(2.8);
const part = (parent, at, make, turn = [0, 0, 0], size = 1) => {
  const group = k.grp(parent, at, turn, size);
  make(group);
  return group;
};

function straw(g) {
  for (const [low, high, y] of [[1, .84, .3], [.96, .6, .85], [.72, .1, 1.45]]) k.A(g, cyl(high, low, .62, 14), STRAW, [0, y, 0]);
  k.F(g, cyl(.05, .05, .7, 8), POLE, [0, 2, 0]);
  for (let i = 0; i < 12; i++) k.N(g, cyl(.02, .02, .5, 4), 0xc9952f, [Math.cos(i * .524) * .95, .32, Math.sin(i * .524) * .95], { r: [0, -i * .524, .22] });
}

function buffalo(g) {
  k.A(g, cap(.42, .8), HIDE, [0, .78, 0], { r: [0, 0, PI / 2] });
  for (const x of [-.45, .45]) for (const z of S2) k.F(g, cyl(.11, .12, .5, 10), HIDE, [x, .25, z * .22]);
  k.A(g, ball(.3, 14), HIDE, [.95, 1, 0], { s: [1.15, .9, .9] });
  k.F(g, ball(.17, 12), 0xa9a0b0, [1.26, .92, 0], { s: [.8, .8, 1.1] });
  for (const z of S2) {
    k.N(g, ball(.045, 8), 0x1f1a26, [1.16, 1.1, z * .19]);
    k.F(g, tor(.3, .055, 1.9), HORN, [.9, 1.17, z * .28], { r: [PI / 2, 0, z > 0 ? -.3 : -1.6] });
    k.F(g, ball(.1, 8), HIDE, [.82, 1.06, z * .34], { s: [.6, .5, 1.4] });
  }
}

function scenery(root) {
  part(root, [0, 0, 0], g => {
    k.N(g, box(60, .1, 60, .01), GRASS, [0, -.08, 0]);
    k.N(g, box(4.6, .06, 19.6, .02), EARTH, [0, -.03, 0]);
    for (const s of S2) k.N(g, cyl(2.3, 2.3, .06, 28), EARTH, [0, -.05, s * 9.7]);
    for (const s of S2) k.N(g, box(3.2, .02, .11, .004), CHALK, [0, .012, s * LINE / UNIT]);
    k.N(g, box(1.1, .02, .07, .004), CHALK, [0, .01, 0]);
    for (let i = 0; i < 34; i++) {
      const s = i % 2 ? 1 : -1, x = s * (2.75 + (i * 37 % 50) / 14), z = -12 + i * .72;
      for (const n of [-1, 0, 1]) k.N(g, cyl(0, .06, .3, 4), TUFT, [x + n * .1, .13, z], { r: [0, 0, -n * .35] });
    }
  });
  part(root, [-3.9, 0, -2.4], straw);
  part(root, [4.3, 0, 5.4], straw, [0, 0, 0], .85);
  part(root, [3.5, 0, -1.2], buffalo, [0, 2.7, 0]);
  part(root, [-3.5, 0, 3.1], g => {
    for (const [x, z, s] of [[0, 0, 1], [.75, .35, .75], [.2, .85, .6]]) {
      k.A(g, ball(.36 * s, 14), CLAY, [x, .32 * s, z], { s: [1, .95, 1] });
      k.F(g, cyl(.24 * s, .2 * s, .14 * s, 12), CLAY, [x, .68 * s, z]);
      k.N(g, cyl(.19 * s, .19 * s, .02, 12), 0x4a2a1e, [x, .755 * s, z]);
    }
  });
  for (const [x, z, turn] of [[-4.6, -7.2, 0], [4.7, -6.4, 1], [-4.9, 7.4, 2], [5, 1.9, .6]]) part(root, [x, 0, z], g => {
    k.F(g, cyl(.13, .18, 1.5, 9), 0xa5b85a, [0, .75, 0]);
    for (let i = 0; i < 6; i++) k.F(g, ball(.5, 10), LEAF, [Math.cos(i * 1.047) * .55, 1.5, Math.sin(i * 1.047) * .55], { s: [1.25, .12, .42], r: [0, -i * 1.047, -.35] });
  }, [0, turn, 0]);
  part(root, [1.95, 0, 7.6], g => {
    for (const s of S2) {
      k.F(g, box(.15, .05, .36, .05), 0x5b9bd0, [s * .12, .03, 0], { r: [0, s * .12, 0] });
      k.N(g, box(.13, .03, .04, .01), CHALK, [s * .12, .075, -.05]);
    }
  });
}

const puddle = ([from, to]) => g => {
  const deep = (to - from) / UNIT;
  k.F(g, cyl(1, 1, .03, 30), MUD, [0, .012, (from + to) / 2 / UNIT], { s: [1.75, 1, deep / 2 * 1.12] });
  for (const [x, z, r] of [[-.7, .16, .28], [.5, -.2, .36], [1.05, .15, .16]]) k.N(g, cyl(r, r, .012, 16), WET, [x, .034, ((from + to) / 2 + z * (to - from)) / UNIT], { s: [1.3, 1, .55] });
};

const duckling = g => {
  k.F(g, ball(.15, 12), DUCK, [0, .15, 0], { s: [.9, .85, 1.2] });
  k.F(g, ball(.115, 12), DUCK, [0, .34, -.13]);
  k.F(g, box(.09, .035, .1, .01), BILL, [0, .32, -.27]);
  for (const s of S2) k.N(g, bead(.022), 0x1f1a26, [s * .055, .37, -.23]);
};
const tassel = g => {
  k.F(g, ball(.15, 12), RED, [0, 0, 0], { s: [1.1, 1, 1.1] });
  for (let i = 0; i < 5; i++) k.F(g, cyl(.02, .04, .22, 6), i % 2 ? GOLD : RED, [Math.cos(i * 1.257) * .15, -.08, Math.sin(i * 1.257) * .15], { r: [Math.sin(i * 1.257) * .9, 0, -Math.cos(i * 1.257) * .9] });
};
const drops = g => {
  for (let i = 0; i < 8; i++) k.F(g, bead(.06 + .02 * (i % 3)), MUD, [Math.cos(i * .785) * (.5 + .1 * (i % 2)), .25 + .18 * (i % 3), Math.sin(i * .785) * .5]);
};

function rope(scene) {
  const make = (radius, material) => {
    const spot = new Float32Array((RINGS + 1) * ROUND * 3), out = new Float32Array(spot.length), index = [];
    for (let i = 0; i < RINGS; i++) for (let j = 0; j < ROUND; j++) {
      const a = i * ROUND + j, b = i * ROUND + (j + 1) % ROUND;
      index.push(a, b, a + ROUND, b, b + ROUND, a + ROUND);
    }
    const shape = new T.BufferGeometry();
    shape.setAttribute('position', new T.BufferAttribute(spot, 3));
    shape.setAttribute('normal', new T.BufferAttribute(out, 3));
    shape.setIndex(index);
    const mesh = new T.Mesh(shape, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { mesh, radius, spot, out, shape };
  };
  const tubes = [make(.06, mat(ROPE)), make(.095, new T.MeshBasicMaterial({ color: 0x07060c, side: T.BackSide }))];
  tubes[0].mesh.castShadow = true;
  return (place, pos) => {
    for (let i = 0; i <= RINGS; i++) {
      const along = (i / RINGS * 2 - 1) * TAIL, [x, y] = place(along);
      for (const { radius, spot, out } of tubes) for (let j = 0; j < ROUND; j++) {
        const a = j / ROUND * 2 * PI, at = (i * ROUND + j) * 3;
        out[at] = Math.cos(a);
        out[at + 1] = Math.sin(a);
        spot[at] = x + radius * out[at];
        spot[at + 1] = y + radius * out[at + 1];
        spot[at + 2] = along + pos;
      }
    }
    for (const { shape } of tubes) shape.attributes.position.needsUpdate = shape.attributes.normal.needsUpdate = true;
  };
}

function rain(scene) {
  const spots = [];
  for (let i = 0; i < 90; i++) {
    const x = (i * 53 % 97) / 97 * 14 - 7, z = (i * 31 % 89) / 89 * 24 - 12, y = (i * 17 % 30) / 10;
    for (let n = 0; n < 4; n++) spots.push(x, y + 3 * n, z, x + .04, y + 3 * n + .45, z);
  }
  const shape = new T.BufferGeometry();
  shape.setAttribute('position', new T.Float32BufferAttribute(spots, 3));
  const lines = new T.LineSegments(shape, new T.LineBasicMaterial({ color: 0xe8f6ff, transparent: true, opacity: .55 }));
  lines.frustumCulled = false;
  scene.add(lines);
  return lines;
}

export function field(scene, calm) {
  const root = k.grp(scene);
  scenery(root);
  const puddles = [2, 5].map(bout => part(root, [0, 0, 0], g => ground(bout).mud.forEach(one => puddle(one)(g))));
  const falls = Array.from({ length: FALLS }, () => part(root, [0, 0, 0], puddle([-FALL / 2, FALL / 2])));
  const stakes = [0xffa48c, 0x9fd4f5].map(color => part(root, [0, 0, 0], g => {
    for (let i = -3; i < 4; i++) k.N(g, C('kc-dash', () => new T.BoxGeometry(.26, .01, .07)), color, [i * .46, .055, 0], { e: 1 });
  }));
  const knot = part(root, [0, 0, 0], g => {
    k.F(g, ball(.13, 12), RED, [0, 0, 0]);
    for (const s of S2) k.F(g, box(.13, .03, .42, .01), RED, [s * .2, -.1, 0], { r: [0, s * 1.1, s * -.5] });
  });
  const tassels = ROWS.map(() => part(root, [0, 0, 0], tassel, [0, 0, 0], 1.35)), duck = part(root, [0, 0, 0], duckling, [0, 0, 0], 1.8);
  const splashes = ROWS.map(() => part(root, [0, 0, 0], drops));
  const ring = (color, r) => g => k.N(g, tor(.5, r), color, [0, 0, 0], { r: [PI / 2, 0, 0], e: 1 });
  const rings = ROWS.map(() => [ring(CHALK, .045), ring(GOLD, .1)].map(make => part(root, [0, 0, 0], make)));
  settle(root);
  const teams = ROWS.map(who => {
    const team = k.grp(scene, [0, 0, 0], [0, who ? PI : 0, 0]);
    return { team, kids: Array.from({ length: KIDS }, (_, i) => {
      const one = kid(team, who, i);
      one.root.position.z = .42 + .98 * i;
      return one;
    }) };
  });
  const pull = rope(scene), shower = rain(scene), hands = HANDS / UNIT;

  return {
    draw(state, waves, pos, time) {
      const wet = ground(state.bout);
      puddles.forEach((one, i) => { one.visible = wet.mud.length == (i ? 3 : 1); });
      falls.forEach((one, i) => {
        const strip = state.mud[wet.mud.length + i];
        one.visible = !!strip;
        if (strip) one.position.set(0, .004 * (i + 1), (strip[0] + strip[1]) / 2 / UNIT);
      });
      shower.visible = wet.rain;
      shower.position.y = calm ? 0 : -(time * 11 % 3);
      const place = along => {
        const [side, up] = bend(waves, along, calm), slack = Math.max(0, Math.abs(along) - 6.4);
        return [side, GRIP + up - Math.min(GRIP - .06, slack * 1.6)];
      };
      pull(place, pos);
      const [side, up] = place(0);
      knot.position.set(side, up, pos);
      for (const one of [...tassels, duck]) one.visible = false;
      let n = 0;
      for (const { at, way, chick } of waves) {
        const one = chick ? duck : tassels[n++];
        if (!one) continue;
        const [x, y] = place(at);
        one.visible = true;
        one.position.set(x, y + (chick ? .05 + (calm ? 0 : .07 * Math.abs(Math.sin(time * 14))) : .08), at + pos);
        one.rotation.y = chick ? (way > 0 ? PI : 0) : time * 5;
      }
      teams.forEach(({ team, kids }, who) => {
        const s = who ? -1 : 1, { act, since } = state.sides[who];
        team.position.z = s * hands + pos;
        kids.forEach((one, i) => one.apply(pose(state, who, i, time, calm)));
        const lit = ringed(state, who);
        rings[who].forEach((one, bright) => {
          one.visible = !state.ended && !state.rest && lit == !!bright;
          one.position.set(0, GRIP, s * (hands - .12) + pos);
        });
        const age = act == 'yank' ? since - 5 : 99, drop = splashes[who], end = stake(state, who);
        drop.visible = age >= 0 && age < 20;
        drop.position.set(0, .03 * age - .0016 * age * age, s * (hands - .6) + pos);
        drop.scale.setScalar(.35 + .05 * Math.max(0, age));
        stakes[who].visible = end !== null;
        stakes[who].position.z = end ?? 0;
      });
    },
  };
}
