import { BAG, CATCH, forecast, lane, reaches, shown } from './rules.js';
import { FAR, NEAR, cat, pupil } from './people.js';
import { UNIT, place, pose, ring } from './view.js';
import { yard } from './yard.js';

export const SKY = 0xbfe6f2;
export const LIGHT = { a: 0xffeedd, ai: 1.5, c: 0xfff1d6, ci: 2.6, r: 0xffd0a0, ri: .35, p: [-4.5, 9, 4], rp: [5, 3, -4] };
export const REACH = 9;

export function court(scene, calm) {
  const ground = yard(scene), kids = [pupil(scene, NEAR), pupil(scene, FAR)], puss = cat(scene);
  const was = [null, null], swung = [99, 99], rests = [0, 0], missed = [false, false], paces = [0, 0];
  let kicks = 0, rally = null, scared = 99;
  const facing = [Math.PI, 0];

  const draw = (state, { part = 0, ticks = 1, time = 0, aiming = true } = {}) => {
    const { shuttle: s, people, last } = state;
    if (state.kicks < kicks) {
      kicks = 0;
      rally = null;
      was.fill(null);
      swung.fill(99);
    }
    if (state.kicks > kicks) {
      kicks = state.kicks;
      swung[1 - s.side] = 0;
      missed[1 - s.side] = false;
    }
    people.forEach(({ rest }, i) => {
      if (rest > CATCH && rests[i] <= CATCH) {
        swung[i] = 0;
        missed[i] = true;
      }
      rests[i] = rest;
    });
    const fresh = last !== rally;
    rally = last;
    if (fresh && last?.why == 'cat') scared = 0;
    ground.bags(state.columns, fresh && last?.why == 'bag' ? last.lane : -1, last?.winner ? -1 : 1, ticks);
    const held = s.mode == 'held', at = shown(s, state.ended ? 0 : part);
    if (held) at[2] += s.side ? 25 : -25;
    ground.shuttle(place(at), calm ? 0 : time, s.mode == 'fly');
    const coming = s.mode == 'fly' && s.side == 0;
    ground.marks(coming ? ring(s) : null, coming && aiming && reaches(state, 0) ? forecast(state, 0) : null);
    kids.forEach((kid, i) => {
      const [x, , z] = place([people[i].x, 0, people[i].z]), before = was[i] ?? [x, z];
      const moved = Math.hypot(x - before[0], z - before[1]), pace = paces[i] += ((ticks > 0 ? Math.min(1, moved / ticks / .05) : 0) - paces[i]) * .3;
      was[i] = [x, z];
      swung[i] += ticks;
      const ahead = i ? 0 : Math.PI;
      facing[i] += ((pace > .3 ? ahead + (i ? 1 : -1) * Math.max(-.7, Math.min(.7, (x - before[0]) * 14)) : ahead) - facing[i]) * .2;
      kid.root.position.set(x, 0, z);
      kid.root.rotation.y = facing[i];
      kid.apply(pose({ pace, time: calm && state.ended ? 0 : time + i, since: swung[i], missed: missed[i], mood: state.ended ? ((state.ended == 'near') == (i == 0) ? 'won' : 'lost') : '' }));
    });
    scared += ticks;
    puss.root.visible = state.cat.on;
    if (state.cat.on) {
      const high = BAG * state.columns[lane(state.cat.x)] / UNIT;
      puss.root.position.set(state.cat.x / UNIT, high, 0);
      puss.apply(calm ? 0 : time, state.cat.way, Math.max(0, 1 - Math.abs(scared - 15) / 15));
    }
  };
  return { draw };
}
