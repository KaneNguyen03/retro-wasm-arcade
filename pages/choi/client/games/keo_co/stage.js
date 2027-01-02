import { follow } from '../../ease.js';
import { screen } from '../../screen.js';
import { field } from './field.js';
import { ground, HANDS } from './rules.js';
import { FOV, GRIP, UNIT, camera, shown } from './view.js';

const SKY = [0x86b94f, 0x5f8f58];

export function stage(canvas, calm, lost, best) {
  const picture = screen({ canvas, calm, lost, best, sky: SKY[0], reach: 10.5, light: { a: 0xfff0dc, ai: 1.35, c: 0xfff1d4, ci: 2.9, r: 0xffd9a0, ri: .35, p: [-4, 9, 3.4], rp: [5, 3, -4] }, fov: () => FOV });
  const { draw } = field(picture.scene, calm);
  let size = '', pos = 0;
  return {
    draw(state, { top, bottom, part, seconds, time, whole }) {
      if (picture.gone) return;
      const w = canvas.clientWidth, h = canvas.clientHeight, now = [w, h, top, bottom, state.two].join();
      if (now != size) {
        size = now;
        const { at, to } = camera(w, h, top, bottom, state.two);
        picture.cam.position.set(...at);
        picture.cam.lookAt(...to);
      }
      picture.fit();
      pos = follow(pos, state.pos / UNIT, seconds, calm);
      picture.scene.background.setHex(SKY[+ground(state.bout).rain]);
      draw(state, shown(state, part), pos, time);
      picture.render(state.ended, seconds, whole);
    },
    hands: who => picture.onPage([0, GRIP + .9, (who ? -1 : 1) * (HANDS / UNIT - 1.1) + pos]),
    free: picture.free,
  };
}
