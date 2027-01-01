import { T } from './kit.js';
import { hexa, V, PI } from './parts.js';
import { motion } from './motion.js';

const mix = (a, b, u) => a + (b - a) * u;
const INK = '#07060c', RED = '#d8262a', GOLD = '#ffd23a';
const TURN = { 1: [0, 0, 0], 6: [PI, 0, 0], 2: [PI / 2, 0, 0], 5: [-PI / 2, 0, 0], 3: [0, 0, -PI / 2], 4: [0, 0, PI / 2] };
const SPOTS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
const SIZE = 1.45, THROW = .72, LAG = .05, SHAKE = .12, SETTLE = .16, HOVER = 2, DEEP = 3.5, PITCH = 56 * PI / 180, UP = Math.cos(PITCH), IN = Math.sin(PITCH);
const LANDINGS = [.40, .66, .83, .94];
const FACES = [1, 2, 3, 4, 5, 6].map(n => {
  const q = new T.Quaternion().setFromEuler(new T.Euler(...TURN[n]));
  return { n, out: V(0, 1, 0).applyQuaternion(q), x: V(1, 0, 0).applyQuaternion(q), z: V(0, 0, 1).applyQuaternion(q) };
});
const pool = [];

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
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d');
  canvas.className = 'tray';
  const dice = [-1, 1].map(side => ({ side, q: new T.Quaternion(), at: V(0, 0, 0), from: V(0, 0, 0), to: V(0, 0, 0), axis: V(0, 0, 1), beat: 0 }));
  let paint = '#fff', wide = 7.2, unit = 1, mode = 'wait', t = 0, squash = 0, cue = () => {}, done = null, word = '';

  const flat = v => [v.x, v.z * IN - v.y * UP];
  const slab = (x, z, y, r, color) => {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(-x / 2, -z / 2 * IN - y * UP, x, z * IN, r);
    c.fill();
  };
  const die = d => {
    const [x, y] = flat(d.at), sides = FACES.map(f => ({ ...f, out: f.out.clone().applyQuaternion(d.q), x: f.x.clone().applyQuaternion(d.q), z: f.z.clone().applyQuaternion(d.q) }))
      .filter(f => f.out.y * IN + f.out.z * UP > .02);
    c.fillStyle = 'rgba(7,6,12,.28)';
    c.beginPath();
    c.ellipse(d.at.x, d.at.z * IN, SIZE * .62, SIZE * .46, 0, 0, 7);
    c.fill();
    for (const pass of [0, 1]) for (const f of sides) {
      const half = SIZE / 2, [ox, oy] = flat(f.out), [ax, ay] = flat(f.x), [bx, by] = flat(f.z);
      c.save();
      c.translate(x, y);
      c.transform(ax * half * (1 + squash), ay * half, bx * half * (1 + squash), by * half, ox * half, oy * half * (1 - squash));
      c.beginPath();
      if (!pass) {
        c.rect(-1, -1, 2, 2);
        c.lineWidth = .16;
        c.lineJoin = 'round';
        c.strokeStyle = INK;
        c.stroke();
        c.fillStyle = '#d9c79f';
        c.fill();
      } else {
        const light = Math.round(222 + 30 * Math.max(0, f.out.y) + 6 * Math.max(0, -f.out.x));
        c.roundRect(-.95, -.95, 1.9, 1.9, .34);
        c.fillStyle = `rgb(${Math.min(255, light)},${light - 12},${light - 42})`;
        c.fill();
        c.fillStyle = f.n == 1 || f.n == 4 ? RED : INK;
        for (const [u, v] of SPOTS[f.n]) {
          c.beginPath();
          c.arc(u * .5, v * .5, f.n == 1 ? .34 : .2, 0, 7);
          c.fill();
        }
      }
      c.restore();
    }
  };
  const draw = () => {
    if (!canvas.width) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(unit, 0, 0, unit, canvas.width / 2, canvas.height / 2 + .62 * UP * unit);
    slab(wide + .16, DEEP + .16, -.34, .2, INK);
    slab(wide, DEEP, -.24, .16, paint);
    slab(wide - .5, DEEP - .5, 0, .1, '#2a3044');
    for (const d of [...dice].sort((a, b) => a.at.z - b.at.z)) die(d);
    if (!word || mode != 'rest') return;
    c.font = '600 1.05px BV';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.lineWidth = .3;
    c.strokeStyle = INK;
    c.strokeText(word, 0, -1.7);
    c.fillStyle = GOLD;
    c.fillText(word, 0, -1.7);
  };
  const wait = () => dice.forEach((d, i) => {
    d.q.setFromEuler(new T.Euler(.5 + t * (i ? 1.1 : .9), t * (i ? -1.3 : 1.2) + i, .4 + i));
    d.at.set(d.side * 1.12, 1.35 + Math.sin(t * 3 + i * 2) * .14, 0);
  });
  const finish = (over = 0) => {
    mode = 'rest';
    t = over;
    for (const d of dice) {
      d.q.copy(d.goal);
      d.at.copy(d.to).setY(.05 + SIZE / 2);
    }
    if (word) cue('crown');
  };
  return {
    canvas,
    dress({ color, w, h, wide: across = 7.2, sound = () => {} }) {
      const ratio = Math.min(2, devicePixelRatio || 1);
      cue = sound;
      paint = hexa(color);
      wide = across;
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      unit = Math.min(canvas.width / (wide * 1.08), canvas.height / 4.7);
      mode = 'wait';
      word = '';
      squash = t = 0;
      wait();
      draw();
      return this;
    },
    roll: (a, b, twin = '') => new Promise(end => {
      done = end;
      word = a == b ? twin : '';
      dice.forEach((d, i) => {
        d.goal = upright(i ? b : a, (Math.random() - .5) * .9);
        d.from.set(d.side * .75, 0, .1);
        d.to.set(d.side * (1.12 + Math.random() * .25), 0, (Math.random() - .5) * .7);
        d.axis.set(-.5 + Math.random() * .4, 0, -d.side).normalize();
        d.spin = (4.6 + Math.random()) * PI;
        d.beat = 0;
      });
      t = 0;
      mode = 'shake';
      if (motion.calm) finish();
    }),
    tick(dt) {
      if (!canvas.isConnected) return;
      t += dt;
      if (mode == 'wait') {
        if (motion.calm || t > HOVER) return;
        wait();
      } else if (mode == 'shake') {
        dice.forEach((d, i) => {
          d.q.setFromEuler(new T.Euler(t * 23 + i, t * 17, t * 29 + i * 2));
          d.at.set(d.side * .75 + Math.sin(t * 61 + i * 2) * .20, 1.2 + Math.abs(Math.sin(t * 27 + i)) * .55, .1 + Math.cos(t * 53 + i) * .16);
        });
        cue('rattle');
        if (t >= SHAKE) { mode = 'throw'; t -= SHAKE; }
      } else if (mode == 'throw') {
        let landed = '';
        dice.forEach((d, i) => {
          const u = Math.min(1, Math.max(0, (t - i * LAG) / THROW)), e = 1 - (1 - u) ** 2;
          d.q.setFromAxisAngle(d.axis, d.spin * (1 - u) ** 1.9).multiply(d.goal);
          d.at.lerpVectors(d.from, d.to, e);
          d.at.y = .05 + reach(d.q) + height(u);
          const was = d.beat;
          while (d.beat < LANDINGS.length && u >= LANDINGS[d.beat]) d.beat++;
          if (d.beat > was && was < 3 && landed != 'dice') landed = was ? 'rattle' : 'dice';
        });
        if (landed) cue(landed);
        if (t >= THROW + LAG) finish(t - THROW - LAG);
      } else {
        if (!done) return;
        squash = motion.calm ? 0 : Math.sin(Math.min(1, t / SETTLE) * PI) * .16;
        if (t >= SETTLE) { squash = 0; done(); done = null; }
      }
      draw();
    },
  };
};

export const trays = n => { while (pool.length < n) pool.push(make()); return pool.slice(0, n); };
export const tickTrays = dt => { for (const p of pool) p.tick(dt); };
