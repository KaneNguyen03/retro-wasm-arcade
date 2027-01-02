import { T } from './kit.js';
import { kit, V, C, ball, box, cyl, holes, ringPts, PI } from './parts.js';
import { motion } from './motion.js';

const INK = '#07060c';
const out = u => 1 - (1 - u) ** 3;
const both = u => u * u * (3 - 2 * u);
const fall = u => u * u;
const back = u => 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2;
const mix = (a, b, u) => a + (b - a) * u;
const rand = (a = 1, b = 0) => b + Math.random() * (a - b);

function starTexture(word, fill, rim) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 288;
  const c = canvas.getContext('2d');
  const star = (size, color) => {
    c.fillStyle = color;
    c.beginPath();
    for (let i = 0; i < 28; i++) {
      const a = i / 28 * 2 * PI;
      const r = (i % 2 ? .66 : i % 4 ? 1 : .86) * size;
      c.lineTo(192 + Math.cos(a) * r * 184, 144 + Math.sin(a) * r * 138);
    }
    c.fill();
  };
  star(1, INK);
  star(.90, rim);
  star(.72, fill);
  if (word) {
    c.font = `600 ${Math.min(112, 400 / word.length)}px BV`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.translate(192, 150);
    c.rotate(-.10);
    c.lineWidth = 20;
    c.strokeStyle = INK;
    c.strokeText(word, 0, 0);
    c.fillStyle = '#fff';
    c.fillText(word, 0, 0);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

export function effects({ scene, bake }) {
  const acts = [];
  const pool = new Map();
  const stars = new Map();
  const shaking = { size: 0 };
  let hold = 0, tempo = 1, spare = 0;

  const run = (d, f = () => {}) => new Promise(done => acts.push({ t: spare, d: motion.calm ? .01 : d * tempo, f, done }));
  const to = (o, goal, d, e = both) => {
    const from = Object.fromEntries(Object.keys(goal).map(k => [k, o[k] || 0]));
    return run(d, u => { for (const k in goal) o[k] = mix(from[k], goal[k], e(u)); });
  };
  const tick = dt => {
    if (shaking.size > .002) shaking.size *= Math.exp(-dt * 9); else shaking.size = 0;
    spare = 0;
    if (!acts.length) return shaking.size > 0;
    if (hold >= dt) { hold -= dt; return true; }
    dt -= hold;
    hold = 0;
    for (const a of acts.splice(0)) {
      a.t += dt;
      const u = Math.min(1, a.t / a.d);
      a.f(u);
      if (u < 1) acts.push(a); else { spare = Math.max(spare, a.t - a.d); a.done(); }
    }
    return true;
  };
  const shake = size => { if (!motion.calm) shaking.size = Math.max(shaking.size, size); };
  const stop = d => { if (!motion.calm) hold = d; };

  const borrow = (kind, make) => {
    if (!pool.has(kind)) pool.set(kind, []);
    const m = pool.get(kind).pop() ?? make();
    scene.add(m);
    return m;
  };
  const give = (kind, m) => { scene.remove(m); pool.get(kind).push(m); };
  const fling = (kind, make, d, f) => {
    const m = borrow(kind, make);
    f(m, 0);
    return run(d, u => { f(m, u); if (u >= 1) give(kind, m); });
  };
  const k = kit(2.2);
  const shape = build => () => { const g = new T.Group(); build(g); return bake(g); };

  const dust = (at, n = 8, size = 1, color = 0xe9dcc0) => {
    if (motion.calm) return;
    const puff = shape(g => k.F(g, C('puff', () => new T.IcosahedronGeometry(.5, 2)), color));
    for (let i = 0; i < n; i++) {
      const a = (i + rand()) / n * 2 * PI, r = rand(1.5, .7) * size, h = rand(.9, .1) * size;
      fling('puff' + color, puff, rand(.7, .4), (m, u) => {
        const e = out(u);
        m.position.set(at.x + Math.cos(a) * r * e, at.y + .15 + h * e, at.z + Math.sin(a) * r * e);
        m.scale.setScalar(.001 + size * .85 * (u < .2 ? u / .2 : 1 - ((u - .2) / .8) ** 2));
      });
    }
  };
  const debris = (at, colors, n = 14, power = 1) => {
    if (motion.calm) return;
    for (let i = 0; i < n; i++) {
      const color = colors[i % colors.length], a = rand(2 * PI), v = rand(4.2, 1.4) * power, up = rand(9, 5) * power, s = rand(.5, .18);
      const chunk = shape(g => k.F(g, box(1, .7, .8, .08), color));
      fling('chunk' + color, chunk, rand(1, .65), (m, u) => {
        const t = u * .95;
        m.position.set(at.x + Math.cos(a) * v * t, Math.max(.2, at.y + up * t - 11 * t * t), at.z + Math.sin(a) * v * t);
        m.rotation.set(a + u * 9, u * 7, a);
        m.scale.setScalar(.001 + s * (u < .75 ? 1 : (1 - u) * 4));
      });
    }
  };
  const ring = (at, color = 0xfff4dc, size = 3) => {
    if (motion.calm) return;
    fling('ring', () => {
      const m = new T.Mesh(holes('fxr', ringPts(1, 40), [ringPts(.80, 40)], .02, .001), new T.MeshBasicMaterial({ transparent: true, depthWrite: false }));
      m.rotation.x = -PI / 2;
      return m;
    }, .45, (m, u) => {
      m.material.color.set(color);
      m.material.opacity = 1 - u * u;
      m.position.set(at.x, at.y + .2, at.z);
      m.scale.set(1 + (size - 1) * out(u), 1 + (size - 1) * out(u), 1);
    });
  };
  const burst = (at, word = '', size = 2.4, { d = .5, fill = '#ff7a1a', rim = '#ffd23a' } = {}) => {
    const key = [word, fill, rim].join();
    if (!stars.has(key)) stars.set(key, starTexture(word, fill, rim));
    return fling('star', () => {
      const s = new T.Sprite(new T.SpriteMaterial({ depthTest: false, transparent: true }));
      s.renderOrder = 20;
      return s;
    }, d, (s, u) => {
      s.material.map = stars.get(key);
      s.material.rotation = word ? 0 : at.x + u;
      const e = u < .3 ? back(u / .3) : u < .8 ? 1 : (1 - u) * 5;
      s.position.copy(at);
      s.scale.set(.001 + size * 1.33 * e, .001 + size * e, 1);
    });
  };

  const mallet = shape(g => {
    k.A(g, cyl(.11, .13, 2.7, 12), 0x8a5a30, [-1.2, 0, 0], { r: [0, 0, PI / 2] });
    k.A(g, box(1.0, 1.7, 1.1, .10), 0xb9c4d0, [-2.45, 0, 0]);
    for (const y of [-.72, .72]) k.F(g, box(1.12, .26, 1.22, .06), 0xffc83c, [-2.45, y, 0]);
  });
  const hammer = async (at, heights, hit, size = 1, pace = 1) => {
    const m = borrow('mallet', mallet);
    m.scale.setScalar(size);
    m.rotation.z = -1.2;
    for (let i = 0; i < heights.length; i++) {
      const y = heights[i] + .85 * size;
      await run((i ? .30 : .38) * pace, u => {
        m.position.set(at.x + 2.45 * size, y, at.z + .1);
        m.rotation.z = u < .62 ? mix(i ? 0 : -.5, -1.25, out(u / .62)) : mix(-1.25, .04, fall((u - .62) / .38));
      });
      hit(i);
      await run(.07 * pace);
    }
    run(.2, u => { m.rotation.z = -1.4 * u; m.scale.setScalar(size * (1.001 - u)); if (u >= 1) give('mallet', m); });
  };

  const balloon = shape(g => {
    k.A(g, ball(1.25, 22), 0xe0564a, [0, 2.3, 0], { s: [1, 1.08, 1] });
    for (const a of [0, PI / 3, -PI / 3]) k.F(g, new T.TorusGeometry(1.26, .05, 8, 36), 0xfbf1dc, [0, 2.3, 0], { r: [0, a, 0], s: [1, 1.08, 1] });
    for (const x of [-1, 1]) k.F(g, cyl(.03, .03, 1.7, 6), 0x9a6a3e, [x * .4, .5, 0], { r: [0, 0, x * -.24] });
  });
  const lift = figure => {
    const m = borrow('balloon', balloon);
    return {
      fill(power) {
        const s = figure.g.scale.x;
        m.position.copy(figure.g.position).add(V(0, 3.9 * s, 0));
        m.scale.setScalar(.001 + s * power);
      },
      off() { give('balloon', m); },
    };
  };
  const fly = async (figure, path, cue, height = 7.5) => {
    const fx = figure.fx = { yaw: figure.yaw }, from = path[0], goal = path.at(-1), sums = [0];
    for (let i = 1; i < path.length; i++) sums.push(sums[i - 1] + path[i].distanceTo(path[i - 1]));
    const far = sums.at(-1), d = Math.min(1.6, .7 + far * .025), air = lift(figure);
    const turned = i => {
      const by = Math.atan2(path[i + 1].x - path[i].x, path[i + 1].z - path[i].z) - fx.yaw;
      return fx.yaw + Math.atan2(Math.sin(by), Math.cos(by));
    };
    const around = turned(0);
    cue('ignite');
    dust(from, 8, .9);
    run(.25, u => air.fill(back(u)));
    await to(fx, { crouch: .36, lean: .20, armL: .35, armR: .35, yaw: around }, .25);
    cue('fly', d);
    dust(from, 12, 1.4);
    ring(from, 0xffc83c, 2.6);
    shake(.10);
    to(fx, { crouch: 0, armL: -2.6, armR: -2.6, lean: .2 }, .22);
    let trail = 0, was = 0;
    await run(d, u => {
      const e = both(u) * far;
      let i = 0;
      while (i < path.length - 2 && e > sums[i + 1]) i++;
      figure.at.lerpVectors(path[i], path[i + 1], (e - sums[i]) / (sums[i + 1] - sums[i] || 1));
      if (i) fx.yaw += (turned(i) - fx.yaw) * (1 - Math.exp((was - u) * 30));
      was = u;
      figure.at.y = goal.y + Math.sin(u * PI) * height;
      if (u > .62) fx.lean = mix(.2, -.1, (u - .62) / .38);
      air.fill(1);
      if (u - trail > .035 && u < .92) { trail = u; dust(figure.at, 1, .75, 0xfff4dc); }
    });
    air.off();
    figure.at.copy(goal);
    cue('land');
    dust(goal, 14, 1.5);
    ring(goal, 0xfff4dc, 3.4);
    shake(.24);
    await to(fx, { crouch: .40, lean: .25, armL: -.3, armR: .5 }, .09, out);
    await to(fx, { crouch: 0, lean: 0, armL: 0, armR: 0 }, .30);
    figure.fx = null;
  };

  const guard = { stance: .28, crouch: .16, lean: .12, armL: -.55, armR: -.75, twist: 0, tilt: 0 };
  const UP = V(0, 1, 0);
  const chest = (f, dy = 2.3) => f.g.position.clone().add(V(0, dy * f.g.scale.x, 0));
  const flourish = async (a, b, side, { word, big, cue, scored }) => {
    await to(a.fx, { twist: -.75, armL: 1.0, lean: -.16, crouch: big ? .40 : .24, x: a.fx.x - side * .16 }, big ? .30 : .17);
    await to(a.fx, { twist: .65, armL: -2.0, lean: .42, crouch: .12, x: a.fx.x + side * (big ? .62 : .44) }, .085, fall);
    cue(big ? 'big' : 'clap');
    burst(chest(b).add(V(-side * .5, big ? 2.0 : 1.4, 0).applyAxisAngle(UP, a.fx.axis)), word, big ? 3.6 : 2.4, { d: big ? .75 : .42, ...(big ? { fill: '#e8342a' } : {}) });
    scored?.(side > 0 ? 1 : 0, big);
    shake(big ? .42 : .16);
    stop(big ? .12 : .06);
    if (big) return to(a.fx, { ...guard, armL: -.2 }, .3);
    to(a.fx, { ...guard, x: -side * .85 }, .22);
    await to(b.fx, { lean: -.55, tilt: side * .15, x: b.fx.x + side * .28 }, .09, out);
    await to(b.fx, { ...guard, x: side * .85 }, .17);
  };
  const dizzy = (f, d) => {
    for (let i = 0; i < 3; i++) {
      fling('dizzy', () => {
        const s = new T.Sprite(new T.SpriteMaterial({ map: starTexture('', '#ffd23a', '#fff4dc'), depthTest: false }));
        s.renderOrder = 21;
        return s;
      }, d, (s, u) => {
        const a = u * 9 + i * 2.1;
        s.position.copy(f.g.position).add(V(-2.1 + Math.cos(a) * .7, 1.5 + Math.sin(a * 2) * .1, Math.sin(a) * .5).applyAxisAngle(UP, f.fx.axis));
        s.scale.setScalar(.55 * Math.min(1, u * 8, (1 - u) * 8) + .001);
      });
    }
  };

  const contest = async (a, guest, { door, axis, win, words, cue, scored, pace = 1 }) => {
    const b = guest.double ??= guest.twin();
    tempo = .74 * pace;
    const face = f => {
      f.g.position.copy(a.at).add(V(f.fx.x, f.fx.y || 0, f.fx.z || 0).applyAxisAngle(UP, axis));
      f.g.scale.setScalar(a.g.scale.x * (f.fx.size ?? 1));
      f.g.rotation.y = f.fx.yaw + axis;
      f.pose(0, 0, f.fx);
    };
    a.fx = { x: 0, yaw: a.yaw - axis, axis };
    b.fx = { x: .85, yaw: -1.05, axis, ...guard };
    let on = true;
    const keep = () => run(.1, () => on && face(b)).then(() => on && keep());
    scene.add(b.g);
    cue('hop');
    to(a.fx, { ...guard, x: -.85, yaw: 1.05 }, .34);
    const start = door.clone().sub(a.at).applyAxisAngle(UP, -axis);
    await run(.42, u => {
      const e = both(u);
      b.fx.x = mix(start.x, .85, e);
      b.fx.z = mix(start.z, 0, e);
      b.fx.y = start.y * (1 - u) + Math.sin(u * PI) * 2.2;
      b.fx.size = mix(.5, 1, out(u));
      face(b);
    });
    keep();
    cue('drop');
    dust(b.g.position, 8, .8);
    await run(.10);
    if (win < 0) {
      await flourish(a, b, 1, { word: words[0], cue, scored });
      await flourish(b, a, -1, { word: words[1], cue, scored });
      await flourish(b, a, -1, { word: words[2], big: 1, cue, scored });
      cue('fall');
      await to(a.fx, { fall: 1.45, x: -1.35, yaw: 1.35, armL: -1.2, armR: -1.2, lean: 0, crouch: 0, stance: 0 }, .26, fall);
      dust(a.g.position.clone().add(V(-1.2, 0, 0).applyAxisAngle(UP, axis)), 9, 1.1);
      shake(.2);
      dizzy(a, 1.0);
      cue('cheer');
      for (let i = 0; i < 2; i++) {
        await to(b.fx, { y: .7, armL: -2.7, armR: -2.7, lean: -.1, twist: 0, yaw: -.4, crouch: 0 }, .16, out);
        await to(b.fx, { y: 0, crouch: .2 }, .15, fall);
      }
      await run(.22);
    } else if (win > 0) {
      await flourish(b, a, -1, { word: words[0], cue, scored });
      await flourish(a, b, 1, { word: words[1], cue, scored });
      await flourish(a, b, 1, { word: words[2], big: 1, cue, scored });
      cue('launch');
      await to(b.fx, { x: 9, y: 9, spin: -9, size: .25, armL: -2, armR: -2 }, .62, out);
      burst(chest(b, 1), '', 1.4, { d: .35, fill: '#fff', rim: '#ffd23a' });
      b.fx.size = .001;
      cue('cheer');
      await to(a.fx, { y: .7, x: 0, armL: -2.7, armR: -2.7, lean: -.1, twist: 0, yaw: .3, crouch: 0 }, .18, out);
      await to(a.fx, { y: 0, crouch: .2 }, .15, fall);
    } else {
      await flourish(a, b, 1, { word: words[0], cue, scored });
      await flourish(b, a, -1, { word: words[1], cue, scored });
      cue('clash');
      burst(chest(a).add(V(.85, .8, 0).applyAxisAngle(UP, axis)), words[2], 3.6, { d: .7 });
      shake(.3);
      to(a.fx, { x: -1.2, lean: -.5 }, .18, out);
      await to(b.fx, { x: 1.2, lean: -.5 }, .18, out);
      await run(.45);
    }
    on = false;
    if (win <= 0) { cue('poof'); dust(b.g.position, 10, 1); }
    scene.remove(b.g);
    await to(a.fx, { x: 0, y: 0, fall: 0, lean: 0, twist: 0, tilt: 0, armL: 0, armR: 0, crouch: 0, stance: 0, yaw: 0 }, .30);
    a.fx = null;
    tempo = 1;
  };

  return { run, to, tick, shake, shaking, dust, debris, ring, burst, hammer, fly, contest, ease: { out, both, fall, back }, busy: () => acts.length };
}
