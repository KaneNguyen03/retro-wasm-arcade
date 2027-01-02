import { follow } from '../../ease.js';
import { screen } from '../../screen.js';
import { FOV, camera } from './view.js';
import { yard } from './yard.js';

export function stage(canvas, calm, lost, best) {
  const shown = screen({ canvas, calm, lost, best, sky: 0xcfeafa, reach: 7, light: { a: 0xffeed6, ai: 1.4, c: 0xfff0d2, ci: 2.8, r: 0xffc890, ri: .4, p: [-4, 9, 4], rp: [5, 3, 4] }, fov: () => FOV });
  const ground = yard(shown.scene);
  let shot = null, size = '', eased = null;
  return {
    draw(state, want, bottom, seconds, time, whole, paused) {
      if (shown.gone) return false;
      eased = eased === null || Math.abs(want - eased) < 1 ? want : follow(eased, want, seconds, calm);
      const top = Math.round(eased), w = canvas.clientWidth, h = canvas.clientHeight, now = [w, h, top, bottom].join();
      if (now != size) {
        size = now;
        shot = camera(w, h, top, bottom);
        shown.cam.position.set(...shot.at);
        shown.cam.lookAt(...shot.to);
      }
      shown.fit();
      ground.apply(state, shot.layout, time, calm, seconds, paused);
      shown.render(state.ended, seconds, whole);
      return true;
    },
    onPage: shown.onPage,
    free: shown.free,
  };
}
