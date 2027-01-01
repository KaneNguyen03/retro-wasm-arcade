import { FULL } from './rules.js';
import { covering } from './view.js';

const clamp = x => Math.min(1, Math.max(0, x));
const OFF = { left: 0, warn: 0 };

export const LEVELS = { fan: .3, cicadas: .34, bike: .6, breath: .26, step: .14 };
const WARNED = .7;
const fading = show => show.power * (show.ending ? WARNED : 1);

export function hear(state, known, holding) {
  const show = kind => covering((!state.ended && state.covers.find(c => c.kind == kind)) || OFF, known[kind] || 0);
  const fan = show('fan'), cicadas = show('cicadas'), bike = show('bike');
  const passed = bike.on ? 1 - bike.left : 0, stir = state.stir / FULL, covered = fan.on || cicadas.on || bike.on;
  return {
    fan: { level: LEVELS.fan * fading(fan), pitch: .55 + .45 * fan.power, tick: fan.on ? 3 + 6 * fan.power : 0 },
    cicadas: { level: LEVELS.cicadas * fading(cicadas), thin: cicadas.on ? 1 - cicadas.power : 0 },
    bike: { level: bike.on ? LEVELS.bike * (.15 + .85 * Math.sin(Math.PI * passed)) : 0, pitch: 1 + .1 * Math.cos(Math.PI * passed) },
    breath: state.ended
      ? { level: 0, rate: 0, uneven: 0, mumble: 0 }
      : { level: LEVELS.breath * (.7 + .3 * stir), rate: .3 + .2 * stir, uneven: clamp((stir - .3) / .4), mumble: clamp((stir - .7) / .25) },
    step: holding && !state.ended ? LEVELS.step * (covered ? .4 : 1) : 0,
  };
}

export const snore = phase => {
  const at = phase - Math.floor(phase);
  if (at < .42) return { rumble: Math.sin(Math.PI * at / .42) ** 1.5, air: .35 * Math.sin(Math.PI * at / .42) };
  if (at > .52 && at < .92) return { rumble: 0, air: .6 * Math.sin(Math.PI * (at - .52) / .4) };
  return { rumble: 0, air: 0 };
};

export const breathe = (phase, { rate, uneven }, seconds) => phase + seconds * rate * (1 + .55 * uneven * Math.sin(phase * 4.1));
