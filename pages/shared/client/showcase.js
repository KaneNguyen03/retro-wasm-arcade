import { T, RES } from './kit.js';
import { cyl, kit, lit } from './parts.js';
import { baking } from './bake.js';
import { motion } from './motion.js';
import { LEVELS, watcher } from './quality.js';
import { compiled, idle, inPieces } from './photo.js';

export const showcase = (canvas, { level, smooth }, { lost, back, graded }, { build, photo }) => {
  const quality = watcher(level, n => { seen = ''; graded(n); });
  const re = new T.WebGLRenderer({ canvas, antialias: smooth && (devicePixelRatio || 1) < 2, alpha: true }), scene = new T.Scene(), stand = new T.Group(), cam = new T.PerspectiveCamera(20, 1, 1, 160), ready = new Map(), SPIN_MS = 6000, FROM = .25;
  re.setClearColor(0, 0);
  lit(scene, 5).castShadow = false;
  scene.add(stand);
  let now = null, turn = FROM, gone = false, seen = '', held = false, from = 0, before = 0, drew = false, since = 0, posed = false, fit = false, order = 0;
  const figure = async (id, wanted) => {
    if (ready.has(id)) return ready.get(id);
    const onward = async () => { await idle(); return wanted(); };
    const g = await inPieces(() => build(id, 4), onward);
    if (!g) return null;
    const { size, tall } = g.userData.joints, q = new T.Group(), work = baking(g);
    let step;
    do {
      if (!await onward()) return null;
      step = work.next();
    } while (!step.done);
    const one = step.value;
    one.scale.setScalar(size);
    q.add(one);
    kit(3).A(q, cyl(1.5, 1.6, .22, 40), 0xe6cf9f, [0, -.12, 0]);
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
    if (!w || document.hidden) return;
    if (!fit) return;
    if (!held && !motion.calm) turn = FROM + (Math.PI - FROM) * (1 - (1 - Math.max(0, Math.min(1, (time - since) / SPIN_MS))) ** 2);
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
    posed = false;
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
    renderer: re,
    quality,
    async show(id) {
      const mine = ++order, wanted = () => !gone && mine == order;
      const next = await figure(id, wanted);
      if (!next || !wanted()) return;
      await idle();
      if (!wanted()) return;
      if (now) stand.remove(now);
      stand.add(now = next);
      fit = held = false;
      turn = FROM;
      seen = '';
      await compiled(re, scene, cam);
      if (!gone && now == next) { fit = true; since = performance.now(); }
    },
    photo: (what, w, h, done) => photo(re, what, w, h, done, () => { seen = ''; posed = true; }),
    end,
  };
};
