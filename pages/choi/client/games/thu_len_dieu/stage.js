import { T } from '../../../../shared/client/kit.js';
import { ball, kit } from '../../../../shared/client/parts.js';
import { clamp, follow } from '../../ease.js';
import { screen } from '../../screen.js';
import { LONG } from './rules.js';
import { buffalo, child, field, kite, letter, string, swallows } from './shapes.js';
import { CAMERA, HAND, alarm, along, evening, fov, gone, kitePose, lettersOn, lineY, place, size, wind } from './view.js';

const POINTS = 33;
const LETTERS = 4;
const PASSERS = 2;
const SKY = [[0, 0xbfe4f7], [.55, 0xffdca3], [1, 0x8d6fa8]].map(([at, color]) => [at, new T.Color(color)]);
const LIGHT = { a: 0xffe6cf, ai: 1.5, c: 0xfff0d2, ci: 2.6, r: 0xffc890, ri: .4, p: [-4, 9, 6], rp: [5, 3, -4] };
const CLOUDS = [[-3.6, 3, -16], [3.4, 6.5, -18], [-1.2, 10, -17], [5.6, 12.5, -16], [-6.4, 8, -18]];
const TALL = 16;

const skyAt = (out, share) => {
  const i = share < SKY[1][0] ? 0 : 1, [a, from] = SKY[i], [b, to] = SKY[i + 1];
  return out.copy(from).lerp(to, (share - a) / (b - a));
};

export function stage(canvas, calm, lost, best) {
  const shown = screen({ canvas, calm, lost, best, sky: 0xbfe4f7, reach: 8, light: LIGHT, fov });
  const { scene, cam, sun } = shown, k = kit(2.4);
  cam.position.set(...CAMERA.at);
  cam.lookAt(...CAMERA.to);
  const disc = k.N(scene, ball(1.1, 24), 0xfff2b8, [3.2, 9, -20], { e: 1 });
  const clouds = CLOUDS.map(([x, y, z]) => {
    const cloud = k.grp(scene, [x, y, z]);
    for (const [dx, dy, r] of [[-.8, 0, .55], [0, .2, .8], [.85, 0, .6]]) k.N(cloud, ball(r, 14), 0xfffaf0, [dx, dy, 0], { e: 1, s: [1.2, .7, .5] });
    return { cloud, y };
  });
  const rice = field(scene), kid = child(scene, HAND), flyer = kite(scene), line = string(scene, POINTS);
  const papers = Array.from({ length: LETTERS }, () => letter(scene));
  const herds = { buffalo: Array.from({ length: PASSERS }, () => buffalo(scene)), swallows: Array.from({ length: PASSERS }, () => swallows(scene)) };
  let risen = 0, since = 0;

  return {
    draw(state, holding, time, seconds, whole) {
      if (shown.gone) return;
      shown.fit();
      const late = evening(state), { power, coming } = wind(state), tied = !state.ended || state.ended == 'dusk';
      since = state.ended ? since + seconds : 0;
      const pose = kitePose(state, time, calm), off = gone(state, since);
      skyAt(scene.background, late);
      disc.position.y = 9 - 7.5 * late;
      sun.intensity = LIGHT.ci - 1.2 * late;
      risen = state.tick ? follow(risen, state.score / 120, seconds * .4, calm) : 0;
      for (const { cloud, y } of clouds) cloud.position.y = ((y - risen) % TALL + TALL) % TALL + 1;
      rice.apply(power, coming, time, calm);
      kid.apply(holding, state.ended, seconds, calm);
      flyer.apply({ ...pose, x: pose.x + off.x, y: pose.y + off.y, roll: pose.roll + off.roll }, size(state), time, calm);
      line.show(tied);
      line.apply(Array.from({ length: POINTS }, (_, i) => along(state.pull, i / (POINTS - 1))), alarm(state).share, state.frays);
      const spots = lettersOn(state);
      papers.forEach((paper, i) => {
        paper.visible = tied && i < spots.length;
        if (!paper.visible) return;
        paper.position.set(...spots[i], .05);
        paper.scale.setScalar(clamp(state.letters[i] / LONG * 12, .01));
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
      shown.render(state.ended, seconds, whole);
    },
    free: shown.free,
  };
}
