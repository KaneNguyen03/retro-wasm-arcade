const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));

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
  return { turn: 1.3 * Math.atan2(x, z - GUEST_AT[2]), nod: near ? .38 : .08, drop: near ? .07 : .01 };
};

export const mood = (state, event) => {
  if (event == 'right') return 'glad';
  if (event == 'wrong' || event == 'left') return 'cross';
  return !state.gap && state.age > state.hot + (state.patience - state.hot) * 2 / 3 ? 'cross' : 'calm';
};

export const broth = state => clamp(state.age / state.hot);
