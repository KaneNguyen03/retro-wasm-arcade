import { T } from '../../../../shared/client/kit.js';
import { clamp, follow } from '../../ease.js';
import { screen } from '../../screen.js';
import { settle } from '../../settle.js';
import { gecko, mosquito, moth, rings, sleeper } from './beings.js';
import { DAWN, NIGHT, fan, room, torchlight } from './room.js';
import { BEAM, DAZZLE, FACE, NEWS, WARY, WIND, blowing, near } from './rules.js';
import { ANGLE, SPREAD, WALL, beats, behind, bites, crawl, daylight, eye, fov, hand, itch, middle, place, pointed, ripple, tongue, zeal } from './view.js';

const LIGHT = { a: 0x8ea2e8, ai: .4, c: 0xa9bcff, ci: .42, p: [-5, 9, 8], r: 0xffc890, ri: .12, rp: [5, 2, 4] };
const BRIGHT = { a: 1.5, sun: 2.3, warm: new T.Color(0xffe3c2) };
const SWARM = 4, GUSTS = 14, LAMP = 4.2, SNOUT = .46;
const SOUND = 0xbfe3ff, ALARM = 0xff5a4a, MOTHS = 0xe8c48a, TIRED = new T.Color(0xb48cff);

export function stage(canvas, calm, lost, best) {
  const shown = screen({ canvas, calm, lost, best, sky: NIGHT, reach: 6, light: LIGHT, fov });
  const { scene, cam, sun } = shown, ambient = scene.children.find(light => light.isAmbientLight);
  sun.position.y += 3;
  sun.target.position.y = 3;
  const cold = ambient.color.clone(), pale = sun.color.clone(), dark = new T.Color(NIGHT), day = new T.Color(DAWN), spot = new T.SpotLight(0xffe2a0, LAMP, 0, ANGLE, .22, 0);
  scene.add(spot, spot.target);
  const sky = room(scene), blower = fan(scene), lamp = torchlight(scene), kid = sleeper(scene), lizard = gecko(scene), flutter = moth(scene);
  const swarm = Array.from({ length: SWARM }, () => mosquito(scene)), sounds = Array.from({ length: SWARM + 1 }, () => rings(scene));
  for (const { root } of [blower, kid, lizard, flutter, ...swarm]) settle(root);
  settle(lamp.hold);
  for (const { root } of [flutter, lamp, ...swarm]) root.traverse(part => { part.castShadow = false; });

  const wind = new T.InstancedMesh(new T.BoxGeometry(.7, .025, .01), new T.MeshBasicMaterial({ color: 0xcfe8ff, transparent: true, opacity: .45, depthWrite: false }), GUSTS), at = new T.Matrix4();
  wind.frustumCulled = false;
  scene.add(wind);
  const goal = new T.Vector3(), beat = beats(), tint = new T.Color();
  let spin = 0, push = 0;

  function shine(beam, aspect) {
    const [x, y] = behind(beam, aspect), held = hand(aspect, x);
    spot.intensity = beam.on ? LAMP : 0;
    spot.position.set(...eye(aspect));
    spot.target.position.set(x, y, WALL);
    lamp.root.position.set(...held);
    lamp.root.lookAt(goal.set(x, y, WALL));
    lamp.ray.visible = lamp.glow.visible = beam.on;
    const far = Math.hypot(x - held[0], y - held[1], WALL - held[2]);
    lamp.ray.position.z = .46;
    lamp.ray.scale.set(SPREAD * 1.04, SPREAD * 1.04, far - .46);
  }

  function crawler(state, aspect, time) {
    const { gecko: g } = state, now = crawl(g), [x, y] = behind(now, aspect), out = tongue(g);
    lizard.root.position.set(x, y, WALL + .03);
    const prey = behind(g, aspect), toward = Math.atan2(x - prey[0], prey[1] - y);
    lizard.root.rotation.z = g.run ? now.turn : g.chew ? toward : .35 * Math.sin(g.at * 2.4);
    lizard.apply({ running: g.run > 0, chewing: g.chew > 0 && !out, wary: g.wary / WARY }, time, calm);
    lizard.lick.visible = out > 0 && !state.ended;
    if (!out) return;
    lizard.lick.position.set(x - SNOUT * Math.sin(toward), y + SNOUT * Math.cos(toward), WALL + .16);
    lizard.lick.rotation.z = toward;
    lizard.lick.scale.y = out * Math.max(.14, Math.hypot(prey[0] - x, prey[1] - y) - SNOUT);
  }

  function insects(state, beam, late, time, seconds) {
    const moths = state.bugs.filter(bug => bug.kind == 'moth'), others = state.bugs.filter(bug => bug.kind != 'moth');
    const seen = bug => state.ended != 'awake' && (late > .6 || bug.mood == 'land' || (beam.on && near(beam, bug, BEAM)));
    const lean = bug => (calm ? .7 * (1 - zeal(bug)) : .35 * Math.sin(time * 5 + bug.id) + .6 * (1 - zeal(bug)) * Math.sin(time * 31));
    swarm.forEach((fly, i) => {
      const bug = others[i];
      fly.root.visible = !!bug && seen(bug);
      if (!fly.root.visible) return;
      const [x, y] = place(bug), feeding = itch(bug);
      fly.root.position.set(x, y + (feeding ? .62 : calm ? 0 : .05 * Math.sin(time * 9 + bug.id)), feeding ? .42 : 0);
      fly.root.rotation.z = feeding ? Math.PI : lean(bug);
      fly.root.scale.setScalar(feeding ? .95 : 1.25);
      fly.apply({ striped: bug.kind == 'tiger', feeding }, time, calm);
    });
    flutter.root.visible = moths.length > 0 && seen(moths[0]);
    if (flutter.root.visible) {
      const [x, y] = place(moths[0]);
      flutter.root.position.set(x, y + (calm ? 0 : .09 * Math.sin(time * 7)), 0);
      flutter.root.rotation.z = lean(moths[0]);
      flutter.apply(time, calm);
    }
    const heard = [...others, ...moths];
    sounds.forEach((ring, i) => {
      const bug = state.ended ? null : heard[i];
      if (!bug) return ring(0, 0, { spread: 0, shown: 0 }, SOUND);
      const biting = bug.mood == 'land' || bug.mood == 'dive';
      const wave = ripple(bug, calm ? null : beat(bug, seconds));
      ring(...place(bug), wave, tint.set(biting ? ALARM : bug.kind == 'moth' ? MOTHS : SOUND).lerp(TIRED, wave.tired));
    });
  }

  function breeze(state, seconds) {
    const on = !state.ended && blowing(state);
    push = follow(push, on ? 1 : 0, seconds, calm);
    blower.root.visible = state.round >= NEWS.fan;
    if (!calm) blower.blades.rotation.z = spin += 26 * push * seconds;
    wind.visible = blower.root.visible && push > .05;
    for (let i = 0; i < GUSTS; i++) {
      const gone = (spin * .05 + i * .382) % 1, [, y] = place({ x: 0, y: WIND.from + (WIND.to - WIND.from) * (i + .5) / GUSTS });
      at.makeScale(push, 1, 1).setPosition(2.3 - 4.9 * gone, y, .2);
      wind.setMatrixAt(i, at);
    }
    wind.instanceMatrix.needsUpdate = true;
  }

  return {
    point: (x, y) => pointed(x, y, canvas.clientWidth, canvas.clientHeight),
    draw(state, beam, { ms, time, whole }) {
      if (shown.gone) return;
      shown.fit();
      const seconds = ms / 1000, aspect = cam.aspect, late = daylight(state.tick), up = state.ended == 'awake' ? .5 : late;
      cam.position.set(...eye(aspect));
      cam.lookAt(0, middle(aspect), 0);
      scene.background.lerpColors(dark, day, late);
      ambient.intensity = LIGHT.ai + (BRIGHT.a - LIGHT.ai) * up;
      sun.intensity = LIGHT.ci + (BRIGHT.sun - LIGHT.ci) * up;
      ambient.color.lerpColors(cold, BRIGHT.warm, late);
      sun.color.lerpColors(pale, BRIGHT.warm, late);
      sky(late);
      shine(beam, aspect);
      crawler(state, aspect, time);
      insects(state, beam, up, time, seconds);
      breeze(state, seconds);
      kid.apply({ bitten: bites(state), itching: clamp(Math.max(0, ...state.bugs.map(itch))), awake: state.ended == 'awake', glare: beam.on && near(beam, FACE, DAZZLE) }, time, calm);
      shown.render(state.ended, seconds, whole);
    },
    free: shown.free,
  };
}
