import { RES, T } from '../../../../shared/client/kit.js';
import { lit } from '../../../../shared/client/parts.js';
import { LEVELS, watcher } from '../../../../shared/client/quality.js';
import { house } from './house.js';
import { release } from './settle.js';
import { child } from './people.js';
import { bump, camera, childZ, covering, follow, fov, laneX, nap, pose, puff, startled } from './view.js';

const SLOW_MS = 22;
const SUN = [4.5, 8, 2.5];
const OFF = { kind: 'bike', left: 0, warn: 0 };

export function stage(canvas, calm, lost, best) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: (devicePixelRatio || 1) < 2 });
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(50, 1, .5, 90);
  scene.background = new T.Color(0xcfeafa);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const sun = lit(scene, 8, { a: 0xffe6cf, ai: 1.5, c: 0xfff0d2, ci: 2.7, r: 0xffc890, ri: .4, p: SUN, rp: [-4, 3, 6] });
  const kid = child(scene);
  let home = null, built = null, eye = 0, size = '', gone = false, raised = 0;
  const spot = new T.Vector3(), heard = {};

  const quality = watcher(0, level => {
    const { shadow } = LEVELS[level];
    sun.castShadow = shadow > 0;
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    if (shadow) sun.shadow.mapSize.set(shadow, shadow);
    size = '';
  }, SLOW_MS, true);

  const fit = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight, sharp = Math.min(LEVELS[quality.level].ratio, devicePixelRatio || 1), now = `${w}x${h}x${sharp}`;
    if (now == size || !w || !h) return;
    size = now;
    renderer.setPixelRatio(1);
    renderer.setSize(w * sharp, h * sharp, false);
    RES.value.set(w * sharp, h * sharp);
    cam.aspect = w / h;
    cam.fov = fov(cam.aspect);
    cam.updateProjectionMatrix();
  };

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

  canvas.addEventListener('webglcontextlost', () => {
    if (gone) return;
    gone = true;
    lost();
  });

  return {
    draw(state, known, holding, part, ms, time, whole) {
      if (gone) return;
      if (state.tiles != built) build(state.tiles);
      fit();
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
      raised = follow(raised, state.ended && cam.aspect < 1 ? (canvas.clientHeight < 700 ? .12 : .2) : 0, seconds / 2, calm);
      if (raised > .001) cam.setViewOffset(canvas.clientWidth, canvas.clientHeight, 0, raised * canvas.clientHeight, canvas.clientWidth, canvas.clientHeight);
      else if (cam.view) cam.clearViewOffset();
      renderer.render(scene, cam);
      if (!best) quality.frame(whole, true);
      for (const kind in home.heard) {
        spot.set(...home.heard[kind]).project(cam);
        heard[kind] = [(spot.x + 1) / 2 * canvas.clientWidth, (1 - spot.y) / 2 * canvas.clientHeight];
      }
      return heard;
    },
    free() {
      if (gone) return;
      gone = true;
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
