import { RES, T } from '../../shared/client/kit.js';
import { lit } from '../../shared/client/parts.js';
import { LEVELS, watcher } from '../../shared/client/quality.js';
import { follow } from './ease.js';

const SLOW_MS = 22;

export function screen({ canvas, calm, lost, best, sky, reach, light, fov }) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: (devicePixelRatio || 1) < 2 });
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(50, 1, .5, 90), spot = new T.Vector3();
  scene.background = new T.Color(sky);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const sun = lit(scene, reach, light);
  let size = '', gone = false, raised = 0;

  const quality = watcher(0, level => {
    const { shadow } = LEVELS[level];
    sun.castShadow = shadow > 0;
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    if (shadow) sun.shadow.mapSize.set(shadow, shadow);
    size = '';
  }, SLOW_MS, true);

  canvas.addEventListener('webglcontextlost', () => {
    if (gone) return;
    gone = true;
    lost();
  });

  return {
    scene,
    cam,
    sun,
    get gone() { return gone; },
    fit() {
      const w = canvas.clientWidth, h = canvas.clientHeight, sharp = Math.min(LEVELS[quality.level].ratio, devicePixelRatio || 1), now = `${w}x${h}x${sharp}`;
      if (now == size || !w || !h) return;
      size = now;
      renderer.setPixelRatio(1);
      renderer.setSize(w * sharp, h * sharp, false);
      RES.value.set(w * sharp, h * sharp);
      cam.aspect = w / h;
      cam.fov = fov(cam.aspect);
      cam.updateProjectionMatrix();
    },
    render(ended, seconds, whole) {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      raised = follow(raised, ended && cam.aspect < 1 ? (h < 700 ? .12 : .2) : 0, seconds / 2, calm);
      if (raised > .001) cam.setViewOffset(w, h, 0, raised * h, w, h);
      else if (cam.view) cam.clearViewOffset();
      renderer.render(scene, cam);
      if (!best) quality.frame(whole, true);
    },
    onPage(point) {
      spot.set(...point).project(cam);
      return [(spot.x + 1) / 2 * canvas.clientWidth, (1 - spot.y) / 2 * canvas.clientHeight];
    },
    free() {
      if (gone) return;
      gone = true;
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
