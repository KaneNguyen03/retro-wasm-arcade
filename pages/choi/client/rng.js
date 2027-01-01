export const draw = (state, n) => {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let x = state.rng;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) % n;
};
export const between = (state, low, high) => low + draw(state, high - low + 1);
