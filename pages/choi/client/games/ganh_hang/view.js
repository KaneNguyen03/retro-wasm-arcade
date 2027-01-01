import { clamp } from '../../ease.js';
import { LIMIT, ROOM, WALK, lean, load, patience, level } from './rules.js';

export const APART = 2.3;
export const SHOULDER = 1.5;
export const ARM = 1.22;
export const DROP = 1.02;
export const RAMP = .2;
export const STAND = 3.25;
export const CAMERA = { at: [0, 5.6, 5.2], to: [0, 1.4, -1.5] };
export const SPOTS = Array.from({ length: ROOM }, (_, i) => (i < 5 ? [.25 * Math.cos(i * 1.2566 + .3), .17, .25 * Math.sin(i * 1.2566 + .3)] : [0, .36, 0]));

export const fov = aspect => 2 * Math.atan(.31 / clamp(aspect, .42, .78)) * 180 / Math.PI;
export const sideOf = ({ x, key }, width) => (key ? { ArrowLeft: 0, KeyA: 0, ArrowRight: 1, KeyD: 1 }[key] ?? null : +(x >= width / 2));
export const tilt = state => -.3 * clamp(lean(state) / (LIMIT + 1), -1.15, 1.15);

/** How far the walk to the guest in front has come, 0 to 1. */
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
  if (state.tipping) return 'howTip';
  if (done.sell < 2) return 'how';
  if (!done.take && state.queue[0].gives) return 'howTake';
  const [, next] = state.queue;
  if (next.cat >= 0) return 'catAhead';
  if (next.ground != state.slope) return next.ground ? (next.ground > 0 ? 'slopeRight' : 'slopeLeft') : 'flatAhead';
  return '';
};

export const scales = state => [0, 1].map(side => load(state, side));
