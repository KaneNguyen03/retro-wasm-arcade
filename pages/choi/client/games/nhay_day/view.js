import { clamp } from '../../ease.js';
import { INVITE, LIFT, LOW, RECESS, TURN, friends, hop } from './rules.js';

export const HAND = 1.02, REACH = .99, WIND = .16, END = 2.15, THICK = .028;
export const SPOTS = [-.3, .42, -1.02, 1.12, .78];
export const CAMERA = { at: [4.1, 3, 7.4], to: [.15, 1.05, 0] };
export const fov = aspect => 2 * Math.atan(Math.max(.25, .32 / clamp(aspect, .4, 4))) * 180 / Math.PI;

export const turned = (state, part) => {
  const angle = state.rest > 0 ? (state.rest < LIFT ? LOW / LIFT * Math.max(0, state.rest - part) : LOW) : state.angle + (state.ended ? 0 : state.speed * part);
  return angle / TURN * 2 * Math.PI;
};
export const bow = along => Math.sin(Math.PI * along) ** .62;
export const ropeAt = (along, angle) => {
  const reach = WIND + (REACH - WIND) * bow(along);
  return [(2 * along - 1) * END, HAND + reach * Math.cos(angle), reach * Math.sin(angle)];
};

const HIGH = { kid: .36, dog: .26 };
export const leap = (state, friend, part) => {
  if (state.rest > 0 || state.ended) return { up: 0, bend: 0 };
  const { off, half } = hop({ ...state, beat: state.beat + part }, friend), share = Math.abs(off) / half;
  if (share <= 1) return { up: HIGH[friend.kind] * (1 - share * share), bend: 0 };
  return { up: 0, bend: clamp((share - 1) * 2.5) };
};
export const spot = (friend, place) => (friend.in ? [SPOTS[friend.id], 0] : [-1.5 + .8 * place, -1.75]);

export const invited = state => state.chain % INVITE / INVITE;
export const left = state => 1 - state.tick / RECESS;
export const hint = state => {
  if (state.ended || state.longest >= 2 * INVITE) return '';
  if (state.longest >= INVITE) return 'invite';
  return state.score || state.trips ? 'when' : 'how';
};
export const note = events => ['early', 'late', 'dogIn', 'joined', 'dogWaits', 'faster', 'slower'].find(event => events.includes(event)) ?? '';
export const count = state => friends(state).length;
