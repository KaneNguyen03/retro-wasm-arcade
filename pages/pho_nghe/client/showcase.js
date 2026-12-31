import { T, RES } from './kit.js';
import { cyl, kit, lit } from './parts.js';
import { theme } from './theme.js';
import { bake } from './bake.js';
import { photo } from './photo.js';
import { motion } from './motion.js';
import { LEVELS, watcher } from './quality.js';

export const showcase = (canvas, { level, smooth }, { lost, back, graded }) => {
  const quality = watcher(level, n => { seen = ''; graded(n); });
  const re = new T.WebGLRenderer({ canvas, antialias: smooth && (devicePixelRatio || 1) < 2, alpha: true }), scene = new T.Scene(), stand = new T.Group(), cam = new T.PerspectiveCamera(20, 1, 1, 160), ready = new Map(), queue = [];
  re.setClearColor(0, 0);
  lit(scene, 5, theme.studio).castShadow = false;
  scene.add(stand);
  let now = null, turn = .25, last = 0, gone = false, seen = '', held = false, from = 0, before = 0, drew = false;
  const figure = id => {
    if (ready.has(id)) return ready.get(id);
    const g = theme.build(id, 4), { size, tall } = g.userData.joints, q = new T.Group(), one = bake(g);
    one.scale.setScalar(size);
    q.add(one);
    kit(3).A(q, cyl(1.5, 1.6, .22, 40), theme.paint.stage, [0, -.12, 0]);
    q.userData.tall = tall;
    ready.set(id, q);
    return q;
  };
  const draw = time => {
    if (gone) return;
    requestAnimationFrame(draw);
    const w = canvas.clientWidth, h = canvas.clientHeight, sharp = Math.min(LEVELS[quality.level].ratio, devicePixelRatio || 1);
    quality.frame(time - before, drew && !document.hidden);
    before = time;
    drew = false;
    let posed = false;
    if (!w || document.hidden) { last = time; return; }
    if (queue.length) {
      const [what, size, done] = queue.shift();
      done(photo(re, what, size, size));
      seen = '';
      posed = true;
    }
    if (!now) return;
    if (!held && !motion.calm) turn += Math.min(60, time - last) * .00042;
    last = time;
    const key = `${w}x${h}/${turn.toFixed(3)}`;
    if (key == seen) return;
    seen = key;
    const tall = now.userData.tall;
    stand.rotation.y = motion.calm || held ? turn : .55 * Math.sin(turn);
    re.setPixelRatio(1);
    re.setSize(w * sharp, h * sharp, false);
    RES.value.set(w * sharp, h * sharp);
    cam.aspect = w / h;
    cam.fov = 2 * Math.atan(tall * .60 * Math.max(1, .80 / cam.aspect) / 17.5) * 57.3;
    cam.position.set(0, tall * .5 + .6, 17.5);
    cam.lookAt(0, tall * .47, 0);
    cam.updateProjectionMatrix();
    re.render(scene, cam);
    drew = !posed;
  };
  requestAnimationFrame(draw);
  canvas.onpointerdown = e => { if (!held) turn = stand.rotation.y; held = true; from = e.clientX; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = e => { if (!canvas.hasPointerCapture?.(e.pointerId)) return; turn += (e.clientX - from) * .012; from = e.clientX; };
  const end = () => {
    if (gone) return;
    gone = true;
    re.dispose();
    re.forceContextLoss();
  };
  canvas.addEventListener('webglcontextlost', () => { if (!gone) { gone = true; lost(); } });
  canvas.addEventListener('webglcontextrestored', () => {
    re.dispose();
    re.forceContextLoss();
    back();
  });
  return {
    show(id) {
      if (now) stand.remove(now);
      stand.add(now = figure(id));
      held = false;
      turn = .25;
      seen = '';
    },
    photo(what, size, done) { queue.push([what, size, done]); },
    end,
  };
};
