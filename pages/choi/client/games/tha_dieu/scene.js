import { T } from '../../../../shared/client/kit.js';
import { ball, kit, lit } from '../../../../shared/client/parts.js';
import { buffalo, child, field, kite, letter, string, swallows } from './shapes.js';
import { HAND, alarm, along, evening, gone, kitePose, lettersOn, lineY, place, size, wind } from './view.js';

const POINTS = 33;
const LETTERS = 4;
const PASSERS = 2;
const SKY = [[0, 0xbfe4f7], [.55, 0xffdca3], [1, 0x8d6fa8]].map(([at, color]) => [at, new T.Color(color)]);
const CLOUDS = [[-3.6, 3, -16], [3.4, 6.5, -18], [-1.2, 10, -17], [5.6, 12.5, -16], [-6.4, 8, -18]];
const TALL = 16;

const skyAt = (out, share) => {
  const i = share < SKY[1][0] ? 0 : 1, [a, from] = SKY[i], [b, to] = SKY[i + 1];
  return out.copy(from).lerp(to, (share - a) / (b - a));
};

export function scene(calm) {
  const world = new T.Scene(), k = kit(2.4);
  world.background = new T.Color();
  const light = lit(world, 8, { a: 0xffe6cf, ai: 1.5, c: 0xfff0d2, ci: 2.6, r: 0xffc890, ri: .4, p: [-4, 9, 6], rp: [5, 3, -4] });
  const sun = k.N(world, ball(1.1, 24), 0xfff2b8, [3.2, 9, -20], { e: 1 });
  sun.castShadow = false;
  const clouds = CLOUDS.map(([x, y, z]) => {
    const cloud = k.grp(world, [x, y, z]);
    for (const [dx, dy, r] of [[-.8, 0, .55], [0, .2, .8], [.85, 0, .6]]) k.N(cloud, ball(r, 14), 0xfffaf0, [dx, dy, 0], { e: 1, s: [1.2, .7, .5] });
    return { cloud, y };
  });
  const rice = field(world), kid = child(world, HAND), flyer = kite(world), line = string(world, POINTS);
  const papers = Array.from({ length: LETTERS }, () => letter(world));
  const herds = { buffalo: Array.from({ length: PASSERS }, () => buffalo(world)), swallows: Array.from({ length: PASSERS }, () => swallows(world)) };
  let risen = 0;

  return {
    world,
    light,
    apply(state, holding, time, seconds, since) {
      const late = evening(state), { power, coming } = wind(state), { share } = alarm(state), pose = kitePose(state, time, calm), off = gone(state, since);
      skyAt(world.background, late);
      sun.position.y = 9 - 7.5 * late;
      light.intensity = 2.6 - 1.2 * late;
      risen = state.tick ? risen + (state.score / 120 - risen) * (calm ? 1 : 1 - Math.exp(-3 * seconds)) : 0;
      for (const { cloud, y } of clouds) cloud.position.y = ((y - risen) % TALL + TALL) % TALL + 1;
      rice.apply(power, coming, time, calm);
      kid.apply(holding, state.ended, seconds);
      pose.x += off.x;
      pose.y += off.y;
      pose.roll += off.roll;
      flyer.apply(pose, size(state), time, calm);
      line.show(!state.ended || state.ended == 'dusk');
      line.apply(Array.from({ length: POINTS }, (_, i) => along(state.pull, i / (POINTS - 1))), share, state.frays);
      const spots = lettersOn(state);
      papers.forEach((paper, i) => {
        paper.visible = i < spots.length && (!state.ended || state.ended == 'dusk');
        if (paper.visible) paper.position.set(...spots[i], .05);
      });
      for (const kind in herds) {
        const here = state.passers.filter(p => p.kind == kind);
        herds[kind].forEach((herd, i) => {
          const p = here[i];
          herd.root.visible = !!p;
          if (!p) return;
          const { x, z, turn, size: grown } = place(p);
          herd.root.position.set(x, 0, z);
          herd.root.rotation.y = turn;
          herd.root.scale.setScalar(Math.max(grown, .01));
          herd.apply(lineY(p.need), time, calm);
        });
      }
    },
  };
}
