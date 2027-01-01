import { HIGH, HOME, forecast, reaches } from './rules.js';

const level = skill => ({ wait: Math.max(30 - 4 * skill, 8), slip: Math.max(36 - 6 * skill, 8) });

export function rival(seed, skill) {
  let rng = seed % 2147483646 + 1, met = -1, plan = null;
  const draw = n => (rng = rng * 48271 % 2147483647) % n;
  const { wait, slip } = level(skill);
  const choose = state => {
    const low = draw(100) < slip + 2 * state.touches;
    return { off: (draw(3) - 1) * (30 + draw(50)), miss: low && draw(2) ? 120 + draw(60) : 0, rash: low, height: [135, 90, 40][draw(3)] };
  };
  return (state, side) => {
    const s = state.shuttle, one = state.people[side], sign = side ? -1 : 1;
    if (s.mode != 'fly' || s.side != side) return { x: 0, z: sign * HOME, kick: false };
    if (met != state.kicks * 20 + state.points[0] + state.points[1]) {
      met = state.kicks * 20 + state.points[0] + state.points[1];
      plan = choose(state);
    }
    if (s.age < wait) return { x: one.x, z: one.z, kick: false };
    const x = s.to[0] - plan.off - plan.miss * (s.to[0] > 0 ? 1 : -1), z = s.to[1];
    const ready = s.y <= Math.min(plan.height, HIGH) && (plan.rash || s.y <= 30 || forecast(state, side).clear);
    return { x, z, kick: !one.rest && !one.want && ready && reaches(state, side) };
  };
}
