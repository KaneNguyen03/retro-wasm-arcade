import { screen } from '../../screen.js';
import { LIGHT, SKY, scenery } from './scene.js';
import { CAMERA, fov } from './view.js';

export function stage(canvas, calm, lost, best) {
  const picture = screen({ canvas, calm, lost, best, sky: SKY, reach: 7, light: LIGHT, fov });
  picture.cam.position.set(...CAMERA.at);
  picture.cam.lookAt(...CAMERA.to);
  const { draw } = scenery(picture.scene, calm);
  return {
    draw(state, { part, time, seconds, whole }) {
      if (picture.gone) return;
      picture.fit();
      draw(state, { part, time, seconds });
      picture.render(state.ended, seconds, whole);
    },
    free: picture.free,
  };
}
