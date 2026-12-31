import { T, RES } from './kit4.js';
import { kit, lit, box, cyl, V, PI } from './parts.js';
import { bake } from './bake.js';
import { effects } from './effects.js';
import { motion } from './motion.js';


const mix = (a, b, u) => a + (b - a) * u;
const CREAM = 0xf3e8cd, INK = 0x15131c, RED = 0xd8262a;
const TURN = { 1: [0, 0, 0], 6: [PI, 0, 0], 2: [PI / 2, 0, 0], 5: [-PI / 2, 0, 0], 3: [0, 0, -PI / 2], 4: [0, 0, PI / 2] };
const SPOTS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
const SIZE = 1.45, THROW = .95, LAG = .08, SHAKE = .26;
const LANDINGS = [.40, .66, .83, .94];

let gl = null, model = null;
const pool = [];

const makeModel = () => {
  const g = new T.Group(), k = kit(3.4);
  k.A(g, box(1, 1, 1, .17), CREAM);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const side = k.grp(g, [0, 0, 0], TURN[n]);
    for (const [x, z] of SPOTS[n]) k.N(side, n == 1 ? cyl(.17, .17, .02, 24) : cyl(.105, .105, .02, 20), n == 1 || n == 4 ? RED : INK, [x * .245, .502, z * .245]);
  }
  return bake(g);
};
const upright = (n, turn) => new T.Quaternion().setFromAxisAngle(V(0, 1, 0), turn)
  .multiply(new T.Quaternion().setFromEuler(new T.Euler(...TURN[n])).invert());
const reach = q => {
  const m = new T.Matrix4().makeRotationFromQuaternion(q).elements;
  return SIZE / 2 * Math.min(1.5, .17 + .83 * (Math.abs(m[1]) + Math.abs(m[5]) + Math.abs(m[9])));
};
const height = u => {
  const [a, b, c, d] = LANDINGS, hop = (from, to, h) => { const e = (u - from) / (to - from); return 4 * h * e * (1 - e); };
  return u < a ? mix(1.1, 0, u / a) + hop(0, a, 1.5) : u < b ? hop(a, b, 1.05) : u < c ? hop(b, c, .40) : u < d ? hop(c, d, .12) : 0;
};

const make = () => {
  const canvas = document.createElement('canvas'), paper = canvas.getContext('2d');
  canvas.className = 'tray';
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(24, 2, 1, 60), fx = effects({ scene, bake });
  const sun = lit(scene, 5.5, { a: 0x9a96b8, ai: 1.05, c: 0xfff2de, ci: 3.0, r: 0xff9a5a, ri: .8, p: [-4.6, 9.6, 6.2] });
  sun.shadow.mapSize.set(1024, 1024);
  model ??= makeModel();
  const dice = [-1, 1].map(side => {
    const g = model.clone();
    scene.add(g);
    return { g, side, q: new T.Quaternion(), from: V(0, 0, 0), to: V(0, 0, 0), axis: V(0, 0, 1), beat: 0 };
  });
  let floor = null, look = '', px = [0, 0], ratio = 2, mode = 'wait', t = 0, dirty = true, cue = () => {}, done = null, word = '';

  const draw = () => {
    const [w, h] = px;
    if (!w) return;
    gl ??= new T.WebGLRenderer({ antialias: true, alpha: true });
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = T.BasicShadowMap;
    gl.setClearColor(0, 0);
    gl.setPixelRatio(1);
    const now = gl.getSize(new T.Vector2());
    if (now.x != w || now.y != h) gl.setSize(w, h, false);
    RES.value.set(w / ratio * 1.35, h / ratio * 1.35);
    gl.render(scene, camera);
    paper.clearRect(0, 0, w, h);
    paper.drawImage(gl.domElement, 0, 0);
    dirty = false;
  };
  const wait = () => dice.forEach((d, i) => {
    d.q.setFromEuler(new T.Euler(.5 + t * (i ? 1.1 : .9), t * (i ? -1.3 : 1.2) + i, .4 + i));
    d.g.position.set(d.side * 1.12, 1.35 + Math.sin(t * 3 + i * 2) * .14, 0);
  });
  const api = {
    canvas,
    dress({ color, w, h, wide = 7.2, sound = () => {} }) {
      cue = sound;
      ratio = Math.min(2, devicePixelRatio || 1) * (h < 90 ? 1.25 : 1);
      px = [Math.round(w * ratio), Math.round(h * ratio)];
      [canvas.width, canvas.height] = px;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      const key = [color, wide].join();
      if (key != look) {
        look = key;
        if (floor) { scene.remove(floor); floor.traverse(m => m.isMesh && m.geometry.dispose()); }
        const g = new T.Group(), k = kit(3.4), deep = 3.5;
        k.A(g, box(wide, .5, deep, .16), color, [0, -.22, 0]);
        k.F(g, box(wide - .5, .06, deep - .5, .03), 0x2a3044, [0, .02, 0]);
        floor = bake(g);
        scene.add(floor);
      }
      const pitch = 56 * PI / 180, lens = Math.tan(camera.fov * PI / 360);
      const far = Math.max(wide * .54 / (lens * w / h), 2.35 / lens);
      camera.aspect = w / h;
      camera.position.set(0, .62 + Math.sin(pitch) * far, Math.cos(pitch) * far);
      camera.lookAt(0, .62, 0);
      camera.updateProjectionMatrix();
      mode = 'wait';
      t = 0;
      wait();
      api.pose();
      draw();
      return api;
    },
    pose() { for (const d of dice) { d.g.quaternion.copy(d.q); d.g.scale.setScalar(SIZE); } dirty = true; },
    roll: (a, b, twin = '') => new Promise(end => {
      done = end;
      word = a == b ? twin : '';
      dice.forEach((d, i) => {
        const turn = (Math.random() - .5) * .9;
        d.goal = upright(i ? b : a, turn);
        d.from.set(d.side * .75, 0, .1);
        d.to.set(d.side * (1.12 + Math.random() * .25), 0, (Math.random() - .5) * .7);
        d.axis.set(-.5 + Math.random() * .4, 0, -d.side).normalize();
        d.spin = (4.6 + Math.random()) * PI;
        d.beat = 0;
      });
      t = 0;
      mode = motion.calm ? 'rest' : 'shake';
      if (mode == 'rest') finish();
    }),
    tick(dt) {
      if (!canvas.isConnected) return;
      t += dt;
      const busy = fx.tick(dt);
      if (mode == 'wait') { if (!motion.calm) { wait(); api.pose(); } }
      else if (mode == 'shake') {
        dice.forEach((d, i) => {
          d.q.setFromEuler(new T.Euler(t * 23 + i, t * 17, t * 29 + i * 2));
          d.g.position.set(d.side * .75 + Math.sin(t * 61 + i * 2) * .20, 1.2 + Math.abs(Math.sin(t * 27 + i)) * .55, .1 + Math.cos(t * 53 + i) * .16);
        });
        api.pose();
        cue('rattle');
        if (t >= SHAKE) { mode = 'throw'; t = 0; }
      } else if (mode == 'throw') {
        dice.forEach((d, i) => {
          const u = Math.min(1, Math.max(0, (t - i * LAG) / THROW)), e = 1 - (1 - u) ** 2;
          d.q.setFromAxisAngle(d.axis, d.spin * (1 - u) ** 1.9).multiply(d.goal);
          d.g.position.lerpVectors(d.from, d.to, e);
          d.g.position.y = .05 + reach(d.q) + height(u);
          while (d.beat < LANDINGS.length && u >= LANDINGS[d.beat]) {
            const at = d.g.position.clone().setY(.1);
            if (d.beat < 3) { cue(d.beat ? 'rattle' : 'dice'); fx.dust(at, 6 - d.beat * 2, .7 - d.beat * .15); }
            d.beat++;
          }
        });
        api.pose();
        if (t >= THROW + LAG) finish();
      }
      if (busy || dirty) draw();
    },
  };
  const finish = () => {
    mode = 'rest';
    for (const d of dice) {
      d.q.copy(d.goal);
      d.g.position.copy(d.to).setY(.05 + SIZE / 2);
    }
    api.pose();
    for (const d of dice) fx.ring(V(d.to.x, .1, d.to.z), word ? 0xffc83c : 0xfff4dc, 1.7);
    if (word) {
      cue('crown');
      fx.bam(V(0, 2.1, .4), word, 2.3, { d: 1.1, fill: '#e8342a' });
      fx.debris(V(0, .6, 0), [0xffc83c, 0xe8342a, 0xfff4dc], 12, .55);
    }
    fx.run(.24, u => dice.forEach(d => {
      const e = Math.sin(u * PI) * .16;
      d.g.scale.set(SIZE * (1 + e), SIZE * (1 - e), SIZE * (1 + e));
      d.g.position.y = .05 + SIZE / 2 * (1 - e);
      dirty = true;
    })).then(() => { done?.(); done = null; });
  };
  return api;
};

export const trays = n => { while (pool.length < n) pool.push(make()); return pool.slice(0, n); };
export const tickTrays = dt => { for (const p of pool) p.tick(dt); };
