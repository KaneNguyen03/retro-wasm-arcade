import { clamp } from '../../ease.js';
import { LIMIT, ROOM, WALK, lean, level, load, patience, rescues } from './rules.js';

export const APART = 2.3;
export const SHOULDER = 1.5;
export const ARM = 1.22;
export const DROP = 1.02;
export const RAMP = .2;
export const STAND = 3.25;
export const CAMERA = { at: [0, 5.6, 5.2], to: [0, 1.4, -1.5] };
export const SPOTS = Array.from({ length: ROOM }, (_, i) => (i < 5 ? [.25 * Math.cos(i * 1.2566 + .3), .17, .25 * Math.sin(i * 1.2566 + .3)] : [0, .36, 0]));

export const fov = aspect => 2 * Math.atan(.31 / clamp(aspect, .42, .78)) * 180 / Math.PI;
export const sideOf = ({ x, key }, width) => (key ? +['ArrowRight', 'KeyD'].includes(key) : +(x >= width / 2));
export const tilt = state => -.3 * clamp(lean(state) / (LIMIT + 1), -1.15, 1.15);

export const walked = (state, part = 0) => clamp(1 - (state.walk - (state.walk ? part : 0)) / WALK);
export const travelled = (state, part = 0) => (state.queue[0].id + walked(state, part)) * APART;

export function spotOf(id, far) {
  const ahead = (id + 1) * APART - far, aside = clamp(ahead / APART - .25, 0, 1);
  return [(id % 2 ? 1.05 : -1.05) * aside, 0, -ahead - STAND];
}

export const calmness = state => {
  const off = Math.abs(lean(state));
  return off > LIMIT ? 'bad' : off > LIMIT - 2 ? 'near' : 'good';
};

export const pace = state => (state.walk ? 1 : clamp(state.wait / patience(level(state), state.queue[0].hurry)));

export const lesson = (state, done) => {
  if (state.ended) return '';
  if (state.tipping && !state.walk) return rescues(state).length ? 'howTip' : 'howWait';
  if (done.sell < 2) return 'how';
  return !done.take && state.queue[0].gives ? 'howTake' : '';
};

export const ahead = state => {
  const next = state.queue[state.walk ? 0 : 1], news = next.cat >= 0 ? ['catAhead'] : [];
  if (next.ground != state.slope) news.push(next.ground ? (next.ground > 0 ? 'slopeRight' : 'slopeLeft') : 'flatAhead');
  return news;
};

export const scales = state => [0, 1].map(side => load(state, side));
