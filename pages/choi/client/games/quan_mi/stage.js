import { screen } from '../../screen.js';
import { bowl } from './food.js';
import { guests } from './guests.js';
import { stall } from './stall.js';
import { CAMERA, TARGETS, fov, nearest, pace, seen } from './view.js';

const SKY = 0x35436e;
const LIGHT = { a: 0xe4dcff, ai: 1.4, c: 0xfff0d2, ci: 2.6, r: 0xffb070, ri: .5, p: [-3.5, 8, 5], rp: [4, 3, -5] };

export function stage(canvas, calm, lost, best) {
  const shot = screen({ canvas, calm, lost, best, sky: SKY, reach: 6, light: LIGHT, fov });
  const shop = stall(shot.scene), dish = bowl(shot.scene), people = guests(shot.scene);
  shot.cam.position.set(...CAMERA.at);
  shot.cam.lookAt(...CAMERA.to);
  return {
    at: point => nearest(Object.fromEntries(Object.entries(TARGETS).map(([name, spot]) => [name, shot.onPage(spot)])), point),
    draw(state, { gone, pressed, stared }, { ms, time, whole }) {
      if (shot.gone) return;
      shot.fit();
      const { kind, mood, look, here, bowl: held, slide } = seen(state, gone), { hot, part } = pace(state);
      shop.apply({ open: state.open, broth: hot ? 1 : part, pressed, stared }, time, calm);
      dish.apply(held, hot || slide > 0, slide, time, calm);
      people.apply(kind, { look, mood, here }, time, calm);
      shot.render(!!state.ended, ms / 1000, whole);
    },
    free: shot.free,
  };
}
