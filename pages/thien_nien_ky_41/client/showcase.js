import { T, lights, RES, forget } from './kit4.js';
import { build } from './cast.js';
import { ground } from './suits.js';
import { kit } from './classes.js';
import { bake } from './bake.js';
import { motion } from './motion.js';

export const showcase = canvas => {
  const re = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }), scene = new T.Scene(), stand = new T.Group(), cam = new T.PerspectiveCamera(20, 1, 1, 160), ready = new Map();
  re.shadowMap.enabled = true;
  re.shadowMap.type = T.BasicShadowMap;
  re.setClearColor(0, 0);
  lights(scene, 5);
  scene.add(stand);
  let now = null, wanted = '', turn = .25, last = 0, gone = false, seen = '', held = false;
  const figure = id => {
    if (ready.has(id)) return ready.get(id);
    const g = build(id, 4), J = g.userData.joints ?? {}, q = new T.Group(), one = bake(g);
    one.scale.setScalar(J.size ?? 1);
    q.add(one);
    if (g.userData.joints) ground(kit(3), q, 1.75);
    q.userData.tall = Math.max(5.0, J.tall ?? 0) * (J.size ?? 1);
    ready.set(id, q);
    if (ready.size > 6) { const [old] = ready.keys(); if (old != id) { ready.get(old).traverse(o => o.geometry?.dispose()); ready.delete(old); } forget(); }
    return q;
  };
  const draw = time => {
    if (gone) return;
    requestAnimationFrame(draw);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!now || !w || document.hidden) { last = time; return; }
    if (!held && !motion.calm) turn += Math.min(60, time - last) * .00042;
    last = time;
    const key = `${w}x${h}/${wanted}/${turn.toFixed(3)}`;
    if (key == seen) return;
    seen = key;
    const r = Math.min(2, devicePixelRatio || 1), tall = now.userData.tall;
    stand.rotation.y = motion.calm && !held ? turn : .55 * Math.sin(turn);
    if (held) stand.rotation.y = turn;
    re.setPixelRatio(1);
    re.setSize(w * r, h * r, false);
    RES.value.set(w * r, h * r);
    cam.aspect = w / h;
    cam.fov = 2 * Math.atan(tall * .60 * Math.max(1, .80 / cam.aspect) / 17.5) * 57.3;
    cam.position.set(0, tall * .5 + .6, 17.5);
    cam.lookAt(0, tall * .44, 0);
    cam.updateProjectionMatrix();
    re.render(scene, cam);
  };
  requestAnimationFrame(draw);
  let from = 0;
  canvas.onpointerdown = e => { if (!held) turn = stand.rotation.y; held = true; from = e.clientX; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = e => { if (!canvas.hasPointerCapture?.(e.pointerId)) return; turn += (e.clientX - from) * .012; from = e.clientX; };
  return {
    show(id) {
      wanted = id;
      setTimeout(() => {
        if (gone || wanted != id) return;
        const q = figure(id);
        if (now) stand.remove(now);
        stand.add(now = q);
        held = false;
        turn = .25;
        seen = '';
      }, 30);
    },
    end() { gone = true; re.dispose(); re.forceContextLoss(); },
  };
};
