export const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const follow = (from, to, seconds, calm) => (calm ? to : from + (to - from) * (1 - Math.exp(-8 * seconds)));
