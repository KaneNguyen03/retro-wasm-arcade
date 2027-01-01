import { screen } from '../../screen.js';
import { LIGHT, REACH, SKY, court } from './court.js';
import { CAMERA, fov } from './view.js';

export function stage(canvas, calm, lost, best) {
  const picture = screen({ canvas, calm, lost, best, sky: SKY, reach: REACH, light: LIGHT, fov });
  picture.cam.position.set(...CAMERA.at);
  picture.cam.lookAt(...CAMERA.to);
  const { draw } = court(picture.scene, calm);
  return {
    draw(state, { part, ticks, time, seconds, whole }) {
      if (picture.gone) return;
      picture.fit();
      draw(state, { part, ticks, time });
      picture.render(state.ended, seconds, whole);
    },
    free: picture.free,
  };
}
