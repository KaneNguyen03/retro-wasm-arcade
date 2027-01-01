import { AHEAD, BLOW, DUSK, FULL, LONG, LOOSE, STAY, TIGHT, WARN, WORN } from './rules.js';

const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const mix = (a, b, share) => a + (b - a) * share;
const smooth = x => x * x * (3 - 2 * x);

export const HAND = [-1.55, 1.15];
export const KITE = [1.45, 6.6];
export const MID = (HAND[0] + KITE[0]) / 2;
export const PACE = .04;
const SAG = 3.3;

export const CAMERA = { at: [0, 4.6, 13], to: [0, 4, 0] };
export const fov = aspect => 2 * Math.atan(Math.max(4.7, 2.6 / aspect) / 13) * 180 / Math.PI;

export const lineY = pull => (HAND[1] + KITE[1]) / 2 - SAG * (1 - pull / FULL);

export const along = (pull, share) => {
  const a = (1 - share) ** 2, b = 2 * share * (1 - share), c = share ** 2;
  const low = 2 * lineY(pull) - (HAND[1] + KITE[1]) / 2;
  return [a * HAND[0] + b * MID + c * KITE[0], a * HAND[1] + b * low + c * KITE[1]];
};

export const lettersOn = state => state.letters.map(at => along(state.pull, clamp(at / LONG)));

export const place = ({ kind, at }) => {
  const side = kind == 'buffalo' ? 1 : -1, z = (-at - STAY / 2) * PACE, slope = z < 0 ? .5 : 1.3;
  return { x: MID + side * slope * z, z, turn: side * Math.atan(slope), size: smooth(clamp((AHEAD - at) / 20)) };
};

export const zone = state => {
  const next = state.passers.find(p => p.at > -STAY && !p.hit);
  const low = next?.kind == 'buffalo' ? next.need : LOOSE, high = next?.kind == 'swallows' ? next.need : TIGHT;
  return { low: low / FULL, high: high / FULL, now: state.pull / FULL, next: next?.kind ?? '' };
};

export const alarm = state => ({ share: state.worn / WORN, side: state.worn == 0 ? '' : state.pull > FULL / 2 ? 'tight' : 'loose' });

export const wind = state => {
  if (state.gust > 0) return { power: 0, coming: clamp(1 - state.gust / WARN) };
  return { power: Math.min(1, -state.gust / 10, (BLOW + state.gust) / 20), coming: 0 };
};

export const evening = state => smooth(clamp(state.tick / DUSK));
export const size = state => mix(1, .7, clamp(state.score / 1500));

export const kitePose = (state, time, calm) => {
  const { power } = wind(state), slack = clamp((LOOSE * 2 - state.pull) / (LOOSE * 2)), swing = calm ? 0 : Math.sin(time * (1.6 + 3 * power));
  return { x: KITE[0] + .06 * swing, y: KITE[1], roll: .12 * swing * (1 + power) + .5 * slack, pitch: -.35 - .2 * state.pull / FULL };
};

export const gone = (state, seconds) => {
  const far = clamp(seconds / 1.2);
  if (state.ended == 'snap' || state.ended == 'cut') return { x: 2.5 * far, y: 3 * far, roll: 2 * far };
  if (state.ended == 'fall') return { x: -.6 * far, y: -5.6 * far * far, roll: 2.6 * far };
  return { x: 0, y: 0, roll: 0 };
};

export const hint = (state, started) => {
  if (!started) return 'start';
  if (state.ended) return '';
  const { share, side } = alarm(state), { next } = zone(state);
  if (share > .3) return side;
  return state.tick < 300 ? 'how' : state.frays == 0 && state.tick < 2160 ? next : '';
};
