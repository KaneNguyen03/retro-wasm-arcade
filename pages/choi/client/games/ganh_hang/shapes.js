import { C, T, kit } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';

export const slab = (w, h, d) => C(`gh-slab${[w, h, d]}`, () => new T.BoxGeometry(w, h, d));
export const ball = r => C(`gh-ball${r}`, () => new T.IcosahedronGeometry(r, r > .2 ? 3 : r > .07 ? 2 : 1));
export const cap = (r, l) => C(`gh-cap${[r, l]}`, () => new T.CapsuleGeometry(r, l, 3, 10));
export const cone = (r, h, n = 8) => C(`gh-cone${[r, h, n]}`, () => new T.ConeGeometry(r, h, n));
export const tor = (R, r, arc = 2 * Math.PI) => C(`gh-tor${[R, r, arc]}`, () => new T.TorusGeometry(R, r, 5, 20, arc));

/** Draws with `make(k, group)` and gives back one group merged to a few meshes; `shade` false for a thing that casts no shadow. */
export function solid(make, shade = true, px = 2.6) {
  const k = kit(px), raw = new T.Group();
  make(k, raw);
  if (!shade) raw.traverse(mesh => { mesh.castShadow = false; });
  return bake(raw);
}

export const copies = (group, n) => Array.from({ length: n }, (_, i) => (i ? group.clone() : group));
