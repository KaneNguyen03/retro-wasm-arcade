import { C, T } from '../../../../shared/client/parts.js';

export const slab = (w, h, d) => C(`nr-slab${[w, h, d]}`, () => new T.BoxGeometry(w, h, d));
export const ball = r => C(`nr-ball${r}`, () => new T.IcosahedronGeometry(r, r > .2 ? 3 : r > .1 ? 2 : 1));
export const cap = (r, l) => C(`nr-cap${[r, l]}`, () => new T.CapsuleGeometry(r, l, 2, 8));
export const tor = (R, r, arc = 2 * Math.PI) => C(`nr-tor${[R, r, arc]}`, () => new T.TorusGeometry(R, r, 8, 24, arc));
export const dome = r => C(`nr-dome${r}`, () => new T.SphereGeometry(r, 24, 6, 0, 2 * Math.PI, 0, Math.PI / 2));
