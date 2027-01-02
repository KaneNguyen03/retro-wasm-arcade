import { C, T } from '../../../../shared/client/parts.js';

export const slab = (w, h, d) => C(`nd-slab${[w, h, d]}`, () => new T.BoxGeometry(w, h, d));
export const orb = (r, n = 12) => C(`nd-orb${[r, n]}`, () => new T.SphereGeometry(r, n, Math.ceil(n * .6)));
export const pill = (r, l) => C(`nd-pill${[r, l]}`, () => new T.CapsuleGeometry(r, l, 3, 9));
export const hoop = (R, r) => C(`nd-hoop${[R, r]}`, () => new T.TorusGeometry(R, r, 6, 18));
