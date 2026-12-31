import { beacon, oct } from '../../parts.js';

export const centre = (k, q) => {
  k.A(q, oct(2.0, .5), 0x4a4658, [0, .25, 0]);
  k.A(q, oct(1.5, .5), 0x5d586c, [0, .7, 0]);
  k.A(q, oct(.92, 4.2, .66), 0xe9dcc0, [0, 2.9, 0]);
  for (const y of [1.9, 3.5]) k.F(q, oct(1.0 - (y - 1.9) * .09, .5), 0xc2452f, [0, y, 0]);
  k.A(q, oct(1.1, .26), 0x3a3648, [0, 5.1, 0]);
  beacon(k, q, [0, 5.2, 0], 2.3, 0x3a3648, 0xffd86a);
};
