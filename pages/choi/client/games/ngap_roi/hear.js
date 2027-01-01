import { FULL, TOP, WARN, WAVE } from './rules.js';

const clamp = x => Math.min(1, Math.max(0, x));

export const LEVELS = { engine: .3, wade: .22, gurgle: .3, rain: .05, truck: .4 };

export function hear(state, depth, holding) {
  const fast = state.speed / TOP, stall = state.stall / FULL, soak = state.soak / FULL, on = state.ended ? 0 : 1;
  const passed = state.wave > 0 ? 1 - state.wave / (WARN + WAVE) : 0;
  return {
    engine: { level: on * LEVELS.engine * (.6 + .4 * fast), pitch: .7 + .9 * fast + (holding ? .12 : 0), cough: on * clamp((stall - .2) / .6) },
    wade: on * LEVELS.wade * fast * clamp(depth / 250),
    gurgle: on * LEVELS.gurgle * clamp((soak - .2) / .6),
    rain: LEVELS.rain,
    truck: on * LEVELS.truck * Math.sin(Math.PI * passed),
  };
}
