import { follow } from '../../ease.js';
import { screen } from '../../screen.js';
import { release } from '../../settle.js';
import { METRE, STREET, TOP, depthAt } from './rules.js';
import { rider } from './rider.js';
import { LANE, STREET_LONG, road, row, water } from './street.js';
import { branch, truck, walker } from './things.js';
import { RISE, along, dip, ride, roadY, truckAhead, waterY } from './view.js';

const SUN = [2, 8, 3];
const SPARES = 4, AHEAD = 60, BEHIND = 6, GONE = -12;

export function stage(canvas, calm, lost, best) {
  const shown = screen({ canvas, calm, lost, best, sky: 0xbfdce6, reach: 9, light: { a: 0xdfe8f2, ai: 1.6, c: 0xfff3dc, ci: 2.4, r: 0xbfe0ff, ri: .4, p: SUN, rp: [-4, 3, 6] }, fov: () => 58 });
  const { scene, cam, sun } = shown;
  cam.far = 130;
  const rows = [0, 1, 2].map(i => row(scene, i)), flood = water(scene), bike = rider(scene), lorry = truck(scene);
  const spare = make => Array.from({ length: SPARES }, () => make(scene));
  const spares = { hole: spare(branch), walker: spare(walker) };
  let cells = null, at = -1, roads = [], back = 0;

  const build = (state, index) => {
    if (state.cells == cells && index == at) return;
    for (const old of roads) {
      scene.remove(old);
      release(old);
    }
    roads = [index - 1, index, index + 1].filter(i => i >= 0).map(i => road(scene, state, i));
    for (const i of [-1, 0, 1]) rows[(index + i + 3) % 3].position.z = -(index + i) * STREET_LONG;
    [cells, at] = [state.cells, index];
  };

  const place = (state, pos, time) => {
    for (const thing of Object.values(spares).flat()) thing.root.visible = false;
    for (const [i, { kind, at: spot, met }] of state.things.entries()) {
      const ahead = (spot - pos) / METRE;
      if (kind == 'truck' || ahead > AHEAD || ahead < -BEHIND) continue;
      const thing = spares[kind][i % SPARES];
      thing.root.visible = true;
      thing.root.position.set(LANE[kind], kind == 'hole' ? waterY(state) : roadY(state, spot), along(spot));
      if (kind == 'hole') thing.apply(time, calm);
      else thing.apply({ cross: met == 'splash', glad: met == 'thanks' }, time, calm);
    }
  };

  return {
    draw(state, { part, ms, time, whole }) {
      if (shown.gone) return;
      const between = state.ended ? 0 : part, pos = state.pos + state.speed * between, seconds = ms / 1000, z = along(pos);
      build(state, Math.floor(pos / STREET));
      shown.fit();
      flood.apply(state, pos, time, calm);
      place(state, pos, time);

      const swell = state.swell * RISE, y = roadY(state, pos) - dip(state, pos);
      bike.root.position.set(LANE.rider, y, z);
      bike.apply(ride(state, depthAt(state, state.pos) + state.swell), waterY(state) + swell - y, time, calm, seconds);

      const ahead = truckAhead(state, between), spot = Math.max(pos + ahead * METRE, 0);
      lorry.root.visible = state.wave > 0 && ahead > GONE;
      lorry.root.position.set(LANE.truck, roadY(state, spot), along(spot));
      lorry.apply(waterY(state) - roadY(state, spot), time, calm);

      back = calm ? 0 : follow(back, state.speed / TOP, seconds / 4, false);
      cam.position.set(.3, 4.1, z + 5 + back);
      cam.lookAt(.1, .3, z - 5.5);
      const lit = Math.round(z);
      sun.position.set(SUN[0] * 1.5, SUN[1] * 1.5, SUN[2] * 1.5 + lit);
      sun.target.position.set(0, 0, lit - 3);
      shown.render(state.ended, seconds, whole);
    },
    free: shown.free,
  };
}
