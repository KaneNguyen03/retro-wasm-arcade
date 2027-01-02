import { clamp } from '../../ease.js';
import { COMES, GAP, TRAYS } from './rules.js';

export const COUNTER = 1;
export const TRAY_AT = {
  noodle: [-1.08, .55], onion: [0, .55], egg: [1.08, .55],
  chilli: [-1.08, 1.5], beef: [0, 1.5], sprout: [1.08, 1.5],
};
export const BOWL_AT = [0, -.55];
export const POT_AT = [-1.25, -.75];
export const BIN_AT = [1.25, -.6];
export const GUEST_AT = [0, 0, -1.95];
export const CAMERA = { at: [0, 5.1, 5], to: [0, 1.25, -.35] };

export const fov = aspect => 2 * Math.atan(.325 / clamp(aspect, .4, .72)) * 180 / Math.PI;

export const gaze = tray => {
  if (!tray) return { turn: 0, nod: 0, drop: 0 };
  const [x, z] = TRAY_AT[tray];
  const near = z < 1;
  return { turn: 1.3 * Math.atan2(x, z - GUEST_AT[2]), nod: near ? .42 : .2, drop: near ? .07 : .03 };
};

const LEAVING = GAP / 3;
const mood = state => (state.ended == 'angry' || (!state.gap && state.age > state.hot + (state.patience - state.hot) * 2 / 3) ? 'cross' : 'calm');

export const seen = (state, gone) => {
  const left = state.gap - (GAP - LEAVING);
  if (gone && left > 0) {
    const away = 1 - left / LEAVING, took = gone.event != 'left';
    return { kind: gone.kind, mood: gone.event == 'right' ? 'glad' : 'cross', look: '', here: 1 - away, bowl: gone.bowl, slide: took ? away : 0 };
  }
  return { kind: state.kind, mood: mood(state), look: state.look, here: 1 - clamp(state.gap / (GAP - LEAVING)), bowl: state.bowl, slide: 0 };
};

export const pace = state => {
  const hot = !state.gap && state.age >= state.hot;
  return { hot, part: clamp(hot ? 1 - (state.age - state.hot) / (state.patience - state.hot) : state.age / state.hot) };
};

export const spoilt = ({ bowl, want }) => TRAYS.some(tray => bowl[tray] > want[tray]);
export const ready = ({ bowl, want }) => TRAYS.every(tray => bowl[tray] == want[tray]);

export const lesson = (state, learned) => {
  if (state.gap || state.ended) return '';
  if (spoilt(state)) return learned.bin ? '' : 'howBin';
  if (learned.right) return '';
  return pace(state).hot && ready(state) ? 'howServe' : 'how';
};

export const news = (state, event, kind) => {
  if (event == 'guest') return COMES[state.kind] == state.guest ? state.kind : '';
  if (state.look && ['hot', 'cold', 'full'].includes(event)) return '';
  return kind == 'child' && ['wrong', 'left'].includes(event) ? `${event}Child` : event;
};

export const TARGETS = {
  ...Object.fromEntries(TRAYS.map(tray => [tray, [TRAY_AT[tray][0], COUNTER + .1, TRAY_AT[tray][1]]])),
  bowl: [BOWL_AT[0], COUNTER + .25, BOWL_AT[1]],
  bin: [BIN_AT[0], COUNTER + .3, BIN_AT[1]],
};

export const nearest = (points, { x, y }) => {
  const reach = .75 * Math.abs(points.egg[0] - points.onion[0]);
  const [[far, name]] = Object.entries(points).map(([one, [px, py]]) => [Math.hypot(px - x, py - y), one]).sort((a, b) => a[0] - b[0]);
  return far <= reach ? name : '';
};
