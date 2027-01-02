import { T, RES, hullGeo, pace } from './kit.js';
import { box, kit, lit } from './parts.js';

export const idle = () => new Promise(go => window.requestIdleCallback ? requestIdleCallback(go, { timeout: 400 }) : setTimeout(go, 30));

const PIECE_MS = 16;
export const inPieces = async (make, ready) => {
  let made, owed;
  while (!made) {
    if (!await ready()) return null;
    Object.assign(pace, { left: PIECE_MS, owed: owed = [] });
    try { made = make(); } catch (e) { if (e != pace) throw e; } finally { Object.assign(pace, { left: Infinity, owed: null }); }
  }
  for (let until = 0; owed.length;) {
    if (performance.now() >= until) {
      if (!await ready()) return null;
      until = performance.now() + PIECE_MS;
    }
    const shell = owed.pop();
    shell.geometry = hullGeo(shell.geometry);
  }
  return made;
};

export const compiled = async (renderer, scene, camera) => {
  if (!renderer.extensions.has('KHR_parallel_shader_compile')) return renderer.compile(scene, camera);
  let go;
  const given = new Promise(end => { go = end; }), timer = setTimeout(go, 4000);
  renderer.domElement.addEventListener('webglcontextlost', go);
  try { await Promise.race([renderer.compileAsync(scene, camera), given]); } finally {
    clearTimeout(timer);
    renderer.domElement.removeEventListener('webglcontextlost', go);
  }
};

const studio = () => {
  const room = new T.Scene();
  lit(room, 5).castShadow = false;
  return room;
};
export const warmed = renderer => {
  const room = studio(), { A, N } = kit(1);
  A(room, box(1, 1, 1), 0xffffff);
  N(room, box(1, 1, 1), 0xffffff, [0, 0, 0], { e: 1 });
  return compiled(renderer, room, new T.PerspectiveCamera());
};

const WAIT_MS = 5000;
const lost = renderer => renderer.getContext().isContextLost();
const free = async job => {
  const { renderer, moving } = job;
  job.until ??= performance.now() + WAIT_MS;
  do await idle(); while (!lost(renderer) && (document.hidden || moving?.() && performance.now() < job.until));
  return !lost(renderer);
};

export const createPhoto = ({ build, model }) => {
  const taken = new Map(), waiting = [];
  let busy = false;

  const take = async job => {
    const { renderer, what, w, h, after } = job;
    if (lost(renderer)) return null;
    const person = typeof what == 'string', figure = await inPieces(() => person ? build(what, 3.4) : model(what), () => free(job));
    if (!figure) return null;
    const room = studio(), { size = 1 } = figure.userData.joints ?? {}, at = person ? 3.0 * size : 0, lens = new T.PerspectiveCamera(person ? 9.2 : 11, w / h, 1, 40);
    figure.scale.setScalar(size);
    figure.rotation.y = person ? .16 : -.35;
    room.add(figure);
    lens.position.set(0, at + (person ? .3 : 1.6), 18);
    lens.lookAt(0, at + (person ? .1 : 0), 0);
    if (!await free(job)) return null;
    await compiled(renderer, room, lens);
    if (lost(renderer) || !await free(job)) return null;
    const from = renderer.domElement, a = w * 2, b = h * 2, full = renderer.getSize(new T.Vector2()), ratio = renderer.getPixelRatio(), res = RES.value.clone();
    const small = from.width < a || from.height < b;
    let shot;
    try {
      if (small) { renderer.setPixelRatio(1); renderer.setSize(a, b, false); }
      const part = [0, 0, a / renderer.getPixelRatio(), b / renderer.getPixelRatio()];
      renderer.setViewport(...part);
      renderer.setScissor(...part);
      renderer.setScissorTest(true);
      RES.value.set(a, b);
      renderer.render(room, lens);
      shot = createImageBitmap(from, 0, from.height - b, a, b);
    } finally {
      RES.value.copy(res);
      renderer.setScissorTest(false);
      if (small) { renderer.setPixelRatio(ratio); renderer.setSize(full.x, full.y, false); }
      renderer.setViewport(0, 0, full.x, full.y);
      after();
    }
    const canvas = document.createElement('canvas'), picture = await shot;
    canvas.width = a;
    canvas.height = b;
    canvas.getContext('2d').drawImage(picture, 0, 0);
    picture.close();
    return new Promise(go => canvas.toBlob(blob => go(blob && URL.createObjectURL(blob))));
  };
  const work = async () => {
    if (busy) return;
    busy = true;
    for (let job; (job = waiting.shift());) {
      try {
        const url = taken.get(job.key) ?? await take(job);
        if (url) { taken.set(job.key, url); job.done(url); }
      } catch (e) { console.warn(e); }
    }
    busy = false;
  };

  return (renderer, what, w, h, done, after, moving) => {
    const key = [what, w, h].join();
    if (taken.has(key)) return done(taken.get(key));
    waiting.push({ renderer, what, w, h, key, done, after, moving });
    work();
  };
};
