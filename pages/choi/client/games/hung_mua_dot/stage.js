import { T } from '../../../../shared/client/kit.js';
import { clamp } from '../../ease.js';
import { screen } from '../../screen.js';
import { SKY, house } from './house.js';
import { CAMERA, above, columnAt, columnX, daylight, fingerX, fov } from './view.js';

const REACH = 5;
const DARK = new T.Color(SKY), DAWN = new T.Color(0xf6c9a0);
const LIGHT = { a: 0xd5dcf7, ai: 1.5, c: 0xfff0d2, ci: 2.4, p: [-3, 5, 9], r: 0x7f9be0, ri: .5, rp: [4, 3, -6] };

export function stage(canvas, calm, lost, best) {
  const shown = screen({ canvas, calm, lost, best, sky: SKY, reach: REACH, light: LIGHT, fov });
  const home = house(shown.scene), [, middle] = CAMERA.to, [, high, back] = CAMERA.at;
  shown.sun.position.y += middle;
  shown.sun.target.position.y = middle;
  const across = x => fingerX(x, canvas.clientWidth, canvas.clientHeight);

  return {
    column: x => columnAt(across(x)),
    draw(state, { x, cursor }, { part, ms, time, whole }) {
      if (shown.gone) return;
      const seconds = ms / 1000, held = cursor < 0 ? clamp(across(x), columnX(0), -columnX(0)) : columnX(cursor);
      shown.fit();
      const up = above(shown.cam.aspect);
      shown.cam.position.set(0, high + up, back);
      shown.cam.lookAt(0, middle + up, 0);
      shown.scene.background.lerpColors(DARK, DAWN, daylight(state.tick));
      home.apply(state, held, cursor, part, time, calm, seconds);
      shown.render(state.ended, seconds, whole);
    },
    free: shown.free,
  };
}
