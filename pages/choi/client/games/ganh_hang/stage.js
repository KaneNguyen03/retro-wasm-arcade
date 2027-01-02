import { T } from '../../../../shared/client/parts.js';
import { clamp, follow } from '../../ease.js';
import { screen } from '../../screen.js';
import { cat, goods } from './goods.js';
import { market, ramps } from './market.js';
import { SUPPLIES, cast } from './people.js';
import { GOODS, GRACE, ROOM, SLOPE } from './rules.js';
import { copies } from './shapes.js';
import { vendor } from './vendor.js';
import { APART, ARM, CAMERA, DROP, RAMP, SHOULDER, SPOTS, fov, spotOf, tilt, travelled } from './view.js';

const SKY = 0xffdca6, HAZE = [17, 40], PLACES = 8, LEAVERS = 3, FLIGHT = 20, FALL = 70, ROLL = Math.atan(RAMP / 1.5);
const LIGHT = { a: 0xffe9d0, ai: 1.5, c: 0xfff0d2, ci: 2.5, r: 0xffc27a, ri: .5, p: [-3.5, 8, 4], rp: [4, 3, -5] };

const shelf = (parent, made) => {
  const all = Object.fromEntries(GOODS.map(good => [good, made[good].clone()])), root = new T.Group();
  root.add(...Object.values(all));
  parent.add(root);
  return { root, show(good) { for (const name of GOODS) all[name].visible = name == good; } };
};

export function stage(canvas, calm, lost, best) {
  const shot = screen({ canvas, calm, lost, best, sky: SKY, reach: 7, light: LIGHT, fov }), { scene, cam } = shot;
  scene.fog = new T.Fog(SKY, ...HAZE);
  cam.position.set(...CAMERA.at);
  cam.lookAt(...CAMERA.to);
  const made = goods(), street = market(scene), walker = vendor(scene), cats = copies(cat(), 3), planks = ramps(PLACES);
  const stock = walker.pans.map((pan, side) => {
    pan.add(cats[side]);
    cats[side].position.set(0, -DROP + .42, .1);
    return SPOTS.map(([x, y, z]) => {
      const one = shelf(pan, made);
      one.root.position.set(x, y - DROP, z);
      return one;
    });
  });
  scene.add(cats[2], ...planks);
  const places = cast(PLACES).map(({ looks, signs }) => {
    const root = new T.Group(), sign = new T.Group();
    root.add(...looks, sign);
    sign.add(...Object.values(signs));
    sign.position.set(0, 2.36, .1);
    sign.rotation.x = -.3;
    signs.hurry.position.z = -.06;
    scene.add(root);
    const shown = [0, 1].map(() => shelf(sign, made)), held = [0, 1].map(() => shelf(root, made));
    return { root, looks, sign, signs, shown, held };
  });
  const flying = [0, 1].map(() => shelf(scene, made));
  let angle = 0, roll = 0, lift = 0, gone = [], fell = null, rolled = 0;

  function person(guest, [x, y, z], ahead, time) {
    const one = places[guest.id % PLACES], waits = ahead >= 0;
    one.root.visible = true;
    one.root.position.set(x, y + (calm ? 0 : .035 * Math.abs(Math.sin(time * 3 + guest.id))), z);
    for (const [i, look] of one.looks.entries()) look.visible = i == (guest.gives ? SUPPLIES : guest.id % SUPPLIES);
    one.sign.visible = waits;
    one.sign.scale.setScalar(ahead ? .82 : 1.12);
    one.signs.asks.visible = !guest.gives;
    one.signs.gives.visible = guest.gives;
    one.signs.hurry.visible = guest.hurry;
    for (const [i, icon] of one.shown.entries()) {
      icon.show(i < guest.count ? guest.good : '');
      icon.root.position.set(guest.count > 1 ? (i - .5) * .3 : 0, guest.good == 'pineapple' ? -.05 : 0, .16);
    }
    for (const [i, good] of one.held.entries()) {
      good.show(guest.gives && waits && i < guest.count ? guest.good : '');
      good.root.position.set(guest.count > 1 ? (i - .5) * .3 : 0, 1.08, .5);
    }
  }

  function queue(state, far, time) {
    for (const one of places) one.root.visible = false;
    for (const plank of planks) plank.visible = false;
    cats[2].visible = false;
    if (state.last && gone[0] != state.last) gone = [state.last, ...gone].slice(0, LEAVERS);
    if (!state.last) gone = [];
    for (const { guest, side, tick } of gone) {
      const [, , z] = spotOf(guest.id, far), way = side < 0 ? (guest.id % 2 ? 1 : -1) : side ? 1 : -1;
      person(guest, [way * 2.25 * clamp((state.tick - tick) / 18), 0, z], -1, time);
    }
    for (const [i, guest] of state.queue.entries()) {
      const at = spotOf(guest.id, far);
      person(guest, at, i, time);
      if (guest.cat >= 0 && !(i == 0 && !state.walk)) {
        cats[2].visible = true;
        cats[2].position.set(at[0] + (guest.cat ? .62 : -.62), .2, at[2] + .3);
      }
    }
    const here = [gone[0]?.guest, ...state.queue];
    for (const guest of here) {
      if (!guest?.ground) continue;
      const plank = planks[guest.id % PLACES];
      plank.visible = true;
      plank.position.set(0, 0, far - (guest.id + 1) * APART);
      plank.rotation.y = guest.ground > 0 ? 0 : Math.PI;
    }
  }

  function goodsMove(state, far) {
    const { moved } = state, age = moved ? state.tick - moved.tick : FALL, side = moved?.side ? 1 : -1;
    const part = clamp(age / FLIGHT), fly = moved && age < (moved.what == 'spill' ? FALL : FLIGHT);
    for (const [s, pan] of stock.entries()) {
      const hidden = fly && moved.what == 'take' && s == moved.side ? moved.count : 0;
      for (let i = 0; i < ROOM; i++) pan[i].show(i < state.baskets[s].length - hidden ? state.baskets[s][i] : '');
      cats[s].visible = state.cat.stays > 0 && state.cat.side == s;
    }
    if (moved != fell) [fell, rolled] = [moved, far];
    for (const [i, one] of flying.entries()) {
      one.show(fly && i < moved.count ? moved.good : '');
      if (!fly) continue;
      const pan = [side * ARM, SHOULDER - DROP + .3, 0];
      if (moved.what == 'spill') {
        const drop = clamp(age / 16), run = clamp(age / FALL);
        one.root.position.set(pan[0] + side * .75 * run, Math.max(.2, pan[1] + .5 * Math.sin(drop * Math.PI) - .5 * drop), .45 + .5 * run + far - rolled);
        one.root.rotation.set(0, 0, calm ? 0 : -side * 7 * run);
      } else {
        const way = moved.what == 'sell' ? part : 1 - part;
        one.root.position.set(pan[0] * (1 - .25 * way), pan[1] + .55 * way + .7 * Math.sin(part * Math.PI), -2.4 * way + .3 * i);
        one.root.rotation.set(0, 0, 0);
      }
    }
  }

  return {
    draw(state, { part, ms, time, whole }) {
      if (shot.gone) return;
      shot.fit();
      const seconds = ms / 1000, far = travelled(state, state.ended ? 0 : part), walks = state.walk > 0 && !state.ended && !calm;
      const swing = far / APART * 2 * Math.PI, on = state.slope / SLOPE;
      angle = follow(angle, tilt(state), seconds, calm);
      roll = follow(roll, -on * ROLL, seconds, calm);
      lift = follow(lift, on ? RAMP : 0, seconds, calm);
      street(far);
      queue(state, far, time);
      goodsMove(state, far);
      walker.apply({
        angle,
        roll,
        lift: lift + (walks ? .05 * Math.abs(Math.sin(swing)) : 0),
        stride: walks ? .6 * Math.sin(swing) : 0,
        swing: walks ? .12 * Math.sin(swing) : 0,
        shake: state.tipping && !calm ? .05 * (state.tipping / GRACE) * Math.sin(time * 34) : 0,
      });
      shot.render(!!state.ended, seconds, whole);
    },
    free: shot.free,
  };
}
