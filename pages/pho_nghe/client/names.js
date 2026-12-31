import { theme } from './theme.js';

export const crafts = () => Object.keys(theme.crafts);
export const craftOf = id => id.split('.')[0];
export const craftName = (craft, lang) => theme.crafts[craft][lang];
export const craftColors = id => theme.crafts[craftOf(id)].colors;
export const peopleOf = craft => Object.keys(theme.people).filter(id => craftOf(id) == craft);
export const isPerson = id => Object.hasOwn(theme.people, id ?? '');
export const personName = id => theme.people[id].name;
export const personLine = (id, lang) => theme.people[id][lang];

const lab = c => {
  const [r, g, b] = [c >> 16, c >> 8 & 255, c & 255].map(x => (x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  const [l, m, s] = [.4122 * r + .5363 * g + .0515 * b, .2119 * r + .6807 * g + .1074 * b, .0883 * r + .2817 * g + .6300 * b].map(Math.cbrt);
  return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
};
const apart = (a, b) => Math.hypot(...lab(a).map((x, i) => x - lab(b)[i]));
export const seatColors = team => {
  const pairs = team.map(id => craftColors(id)), far = (c, got) => Math.min(9, ...got.map(g => apart(c, g)));
  const best = (got, limit) => got.length == team.length ? [0, got] : pairs[got.length].reduce((top, c, second) => {
    const next = far(c, got) > limit && best([...got, c], limit);
    const cost = next && next[0] + second * (got.length ? 1 : 9);
    return next && (!top || cost < top[0]) ? [cost, next[1]] : top;
  }, null);
  return (best([], .14) ?? best([], .13))?.[1] ?? pairs.reduce((got, own) => {
    const free = [...own, ...theme.spare];
    return [...got, free.find(c => far(c, got) > .14) ?? free.sort((a, b) => far(b, got) - far(a, got))[0]];
  }, []);
};
