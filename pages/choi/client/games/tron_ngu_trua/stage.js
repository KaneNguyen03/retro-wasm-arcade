import { child } from '../../child.js';
import { follow } from '../../ease.js';
import { screen } from '../../screen.js';
import { release } from '../../settle.js';
import { house } from './house.js';
import { bump, camera, childZ, covering, fov, laneX, nap, pose, puff, startled } from './view.js';

const SUN = [4.5, 8, 2.5];
const OFF = { kind: 'bike', left: 0, warn: 0 };

export function stage(canvas, calm, lost, best) {
  const shown = screen({ canvas, calm, lost, best, sky: 0xcfeafa, reach: 8, light: { a: 0xffe6cf, ai: 1.5, c: 0xfff0d2, ci: 2.7, r: 0xffc890, ri: .4, p: SUN, rp: [-4, 3, 6] }, fov });
  const { scene, cam, sun } = shown;
  const kid = child(scene);
  let home = null, built = null, eye = 0;
  const heard = {};

  const build = tiles => {
    if (home) {
      scene.remove(home.group);
      release(home.group);
    }
    home = house(scene, tiles);
    built = tiles;
    sun.position.set(SUN[0], SUN[1], SUN[2] + home.mid);
    sun.target.position.set(0, 0, home.mid);
    eye = 0;
  };

  return {
    draw(state, known, holding, part, ms, time, whole) {
      if (shown.gone) return;
      if (state.tiles != built) build(state.tiles);
      shown.fit();
      const seconds = ms / 1000, z = childZ(state, holding, part);
      for (const kind in home.shown) {
        const show = covering(state.covers.find(c => c.kind == kind) ?? OFF, known[kind] || 0);
        for (const thing of home.shown[kind]) thing.apply(show, time, calm, seconds);
      }
      kid.root.position.set(laneX(state.tiles, z), bump(state.tiles, z), z);
      kid.apply(pose(state, holding));
      home.granny.apply(nap(state.stir, state.ended), time, calm);
      home.bird?.apply(puff(state, holding), time, calm);
      home.puss?.apply(+startled(state, holding), time, calm);
      eye = follow(eye, z, seconds, calm);
      const { at, to } = camera(eye);
      cam.position.set(...at);
      cam.lookAt(...to);
      shown.render(state.ended, seconds, whole);
      for (const kind in home.heard) heard[kind] = shown.onPage(home.heard[kind]);
      return heard;
    },
    free: shown.free,
  };
}
