import { follow } from '../../ease.js';
import { pupil, puppy } from './people.js';
import { rope } from './rope.js';
import { END, leap, ropeAt, spot, turned } from './view.js';
import { yard } from './yard.js';

export const SKY = 0xbde8f5;
export const LIGHT = { a: 0xfff0e0, ai: 1.55, c: 0xfff0d0, ci: 2.6, r: 0xffd9a8, ri: .35, p: [-3.5, 9, 4.5], rp: [5, 3, -4] };
const KIDS = [
  { bottom: 0x2f5c9e, shoe: 0xe8a92c, hair: 0x2a2026, style: 'tails', skirt: true },
  { bottom: 0x3a7d5c, shoe: 0xd8402f, hair: 0x3a2a22, style: 'crop' },
  { bottom: 0x8a4b9c, shoe: 0x3f97d6, hair: 0x4a2f22, style: 'bun', skirt: true },
  { bottom: 0x8c5a3a, shoe: 0x49a35a, hair: 0x2a2026, style: 'cap' },
];
const TURNERS = [
  { bottom: 0x2f4f7c, shoe: 0xffffff, hair: 0x2a2026, style: 'crop', look: -.6 },
  { bottom: 0xc24f72, shoe: 0xffffff, hair: 0x4a2f22, style: 'tails', look: .6 },
];
const TALL = 1.18, FACE = .5, BACK = .3, AWAY = .17;
const GLOW = .35;

export function scenery(scene, calm) {
  const { drum } = yard(scene), line = rope(scene);
  const pals = [...KIDS.map(look => pupil(scene, look)), puppy(scene)], places = pals.map(() => null);
  const turners = TURNERS.map(look => pupil(scene, look));
  for (const one of [...pals, ...turners]) one.root.scale.setScalar(TALL);
  let neats = 0, glow = 0, before = null;

  return {
    draw(state, { part, time, seconds }) {
      if (state.seed !== before?.seed || state.round !== before?.round || state.tick < before?.tick) {
        places.fill(null);
        neats = state.neats;
      }
      before = { seed: state.seed, round: state.round, tick: state.tick };
      const angle = turned(state, part);
      glow = state.neats > neats ? GLOW : Math.max(0, glow - seconds);
      neats = state.neats;
      line.draw(angle, glow / GLOW);

      turners.forEach((one, i) => {
        const s = i ? 1 : -1;
        one.root.position.set(s * (END + BACK), 0, -AWAY);
        one.root.rotation.y = -s * (Math.PI / 2 - .25);
        one.apply({ bend: calm ? 0 : .09 * (1 + Math.cos(angle)) });
        one.hold(i ? 0 : 1, ropeAt(i, angle));
      });

      pals.forEach((one, id) => {
        const place = state.line.findIndex(friend => friend.id == id), friend = state.line[place];
        one.root.visible = !!friend;
        if (!friend) return;
        const [x, z] = spot(friend, state.line.slice(0, place).filter(other => !other.in).length);
        const at = places[id] ??= [x, z], walking = Math.hypot(x - at[0], z - at[1]);
        at[0] = follow(at[0], x, seconds, calm);
        at[1] = follow(at[1], z, seconds, calm);
        const { up, bend } = friend.in ? leap(state, friend, part) : { up: 0, bend: 0 };
        const run = walking > .15 && !calm ? .1 * Math.abs(Math.sin(time * 16)) : 0, idle = calm || friend.in ? 0 : .5 + .5 * Math.sin(time * 5 + id);
        one.root.position.set(at[0], 0, at[1]);
        one.root.rotation.y = FACE;
        const open = state.ended ? 2.6 : friend.in ? .25 + 3 * up : .2 + .25 * idle;
        one.apply({ up: up + run, bend: bend * .8 + .15 * idle, fold: up * 2.2, arms: open, wag: calm ? 0 : Math.sin(time * 18) });
      });
      drum.rotation.x = state.ended && !calm ? .16 * Math.sin(time * 20) : 0;
    },
  };
}
