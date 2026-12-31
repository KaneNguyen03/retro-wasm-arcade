const lab = c => {
  const [r, g, b] = [c >> 16, c >> 8 & 255, c & 255].map(x => (x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  const [l, m, s] = [.4122 * r + .5363 * g + .0515 * b, .2119 * r + .6807 * g + .1074 * b, .0883 * r + .2817 * g + .6300 * b].map(Math.cbrt);
  return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
};
const apart = (a, b) => Math.hypot(...lab(a).map((x, i) => x - lab(b)[i]));
const SPARE = [0x3f97d6, 0xe7a04b, 0xd64f86, 0x4fa35a, 0xf0e2c8, 0x7d5cc6, 0xb5583c, 0x1f8f8c];
export const seatColorsFrom = craftColors => team => {
  const pairs = team.map(id => craftColors(id)), far = (c, got) => Math.min(9, ...got.map(g => apart(c, g)));
  const best = (got, limit) => got.length == team.length ? [0, got] : pairs[got.length].reduce((top, c, second) => {
    const next = far(c, got) > limit && best([...got, c], limit);
    const cost = next && next[0] + second * (got.length ? 1 : 9);
    return next && (!top || cost < top[0]) ? [cost, next[1]] : top;
  }, null);
  return (best([], .14) ?? best([], .13))?.[1] ?? pairs.reduce((got, own) => {
    const free = [...own, ...SPARE];
    return [...got, free.find(c => far(c, got) > .14) ?? free.sort((a, b) => far(b, got) - far(a, got))[0]];
  }, []);
};
