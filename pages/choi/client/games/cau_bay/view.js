import { BAG, DEEP, NEAR_NET, SIDE, laneX } from './rules.js';

const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));

export const UNIT = 100;
export const CAMERA = { at: [0, 11.5, 9.5], to: [0, 0, 1] };
export const fov = aspect => 2 * Math.atan(Math.max(.47, .31 / clamp(aspect, .4, 4))) * 180 / Math.PI;

export const place = ([x, y, z]) => [x / UNIT, y / UNIT, z / UNIT];
export const bagAt = (i, n) => [laneX(i) / UNIT, n * BAG / UNIT, 0];

export const drag = ([x, z], dx, dy, wide) => {
  const gain = 1000 / clamp(wide, 320, 520);
  return [clamp(x + dx * gain, -SIDE, SIDE), clamp(z + dy * gain, NEAR_NET, DEEP)];
};

export const KICK = 22;
export const swing = age => (age < 0 || age >= KICK ? 0 : Math.sin(Math.PI * Math.sqrt(age / KICK)));

export const pose = ({ pace = 0, time = 0, since = -1, missed = false, mood = '' }) => {
  if (mood == 'won') {
    const hop = Math.abs(Math.sin(time * 6));
    return { hop: .25 * hop, arms: 2.7, legs: [.15, .15], knees: [.3 * hop, .3 * hop], head: -.15, lean: 0 };
  }
  if (mood == 'lost') return { hop: 0, arms: .1, legs: [0, 0], knees: [0, 0], head: .45, lean: .12 };
  const up = swing(since), stride = pace * Math.sin(time * 15);
  return {
    hop: .06 * up + .04 * pace * Math.abs(stride),
    arms: .3 + .9 * up,
    legs: [.7 * stride * (1 - up), -.7 * stride * (1 - up) - 1.5 * up],
    knees: [.8 * Math.max(0, stride), .8 * Math.max(0, -stride) + .25 * up],
    head: (missed ? .4 : -.2) * up,
    lean: .12 * pace + (missed ? .35 : -.14) * up,
  };
};

export const ring = shuttle => {
  const left = clamp(1 - shuttle.age / shuttle.span);
  return { at: [shuttle.to[0] / UNIT, shuttle.to[1] / UNIT], size: .45 + .9 * left, near: left < .3 };
};

export const shade = y => 1 + 1.6 * (1 - clamp(y / 3.5));
export const plumb = (y, mine) => mine && y > 1;

export const fallen = age => {
  const t = clamp(age / 40);
  return { y: 1.1 * Math.sin(Math.PI * Math.min(t * 1.2, 1)) * (1 - t), z: .95 * t, turn: 4.4 * t };
};
export const dropped = age => 1.6 * (1 - clamp(age / 14)) ** 2;

export const LESSON = 3;
export const hint = (state, holding) => {
  if (state.ended || state.good[0] >= 2 * LESSON) return '';
  if (state.good[0] >= LESSON) return 'early';
  const { mode, side } = state.shuttle;
  if (!state.good[0] && mode == 'held') return 'how';
  if (mode != 'fly' || side) return '';
  return holding ? 'letGo' : 'run';
};

export const wind = state => (state.wind ? (state.wind < 0 ? '←' : '→').repeat(Math.abs(state.wind) > 30 ? 2 : 1) : '');
export const reason = state => (state.ended == 'near' ? 'won' : { ground: 'fell', bag: 'hitBag', cat: 'hitCat' }[state.last.why]);
export const NEWS = { 2: 'uneven', 3: 'windy', 4: 'catWalks', 5: 'faster' };
