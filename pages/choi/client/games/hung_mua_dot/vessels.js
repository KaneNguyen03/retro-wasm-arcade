import { PI, S2, cyl, kit, lathe, tor } from '../../../../shared/client/parts.js';

const WATER = 0x6db7e8, CLAY = 0xa85a3a, CLAY_RIM = 0xc27450, WOOD = 0x9a6a3e;
export const SHAPES = {
  bowl: { foot: .13, mouth: .27, tall: .22, paint: 0xfff6e6, rim: 0x3f78b5 },
  pot: { foot: .25, mouth: .29, tall: .34, paint: 0xb9c0c9, rim: 0x8d97a5 },
  bucket: { foot: .23, mouth: .33, tall: .52, paint: 0xd8503f, rim: 0xf0715d },
  basin: { foot: .31, mouth: .42, tall: .33, paint: 0x3f9d8a, rim: 0x62bfa9 },
};

const shell = (kind, { foot, mouth, tall }) => lathe(`hmd-${kind}`, [[.01, 0], [foot, 0], [mouth, tall], [mouth - .04, tall], [foot - .03, .04], [.01, .04]], 24);

export function vessel(parent, kind) {
  const k = kit(2.4), shape = SHAPES[kind], { foot, mouth, tall, paint, rim } = shape;
  const root = k.grp(parent), body = k.grp(root);
  k.F(body, shell(kind, shape), paint);
  k.F(body, tor(mouth - .015, .025), rim, [0, tall, 0], { r: [PI / 2, 0, 0] });
  if (kind == 'pot') for (const s of S2) k.F(body, tor(.07, .02, PI), rim, [s * (mouth + .01), tall * .72, 0], { r: [0, 0, -s * PI / 2] });
  if (kind == 'bucket') {
    k.F(body, tor(mouth, .014, PI), 0x8d97a5, [0, tall, 0], { r: [1.15, 0, 0] });
    k.F(body, cyl(.03, .03, .16, 8), WOOD, [0, tall + .14, .3], { r: [0, 0, PI / 2] });
  }
  if (kind == 'bowl') k.N(body, tor(mouth * .8, .014), rim, [0, tall * .68, 0], { r: [PI / 2, 0, 0] });
  const water = k.grp(body);
  k.N(water, cyl(1, 1, .015, 24), WATER, [0, 0, 0], { e: 1 });
  return {
    root,
    top: tall,
    apply(full, tilt) {
      water.visible = full > .01;
      water.position.y = .05 + (tall - .08) * full;
      const wide = foot + (mouth - foot) * full - .035;
      water.scale.set(wide, 1, wide);
      body.rotation.z = -1.9 * tilt;
    },
  };
}

export function jar(parent, at) {
  const k = kit(2.6), g = k.grp(parent, at);
  k.F(g, lathe('hmd-jar', [[.01, 0], [.3, 0], [.5, .38], [.48, .68], [.34, .92], [.38, 1], [.31, 1], [.28, .9], [.01, .88]], 28), CLAY);
  k.F(g, tor(.36, .035), CLAY_RIM, [0, .98, 0], { r: [PI / 2, 0, 0] });
  for (const y of [.42, .58]) k.N(g, tor(.495, .014), CLAY_RIM, [0, y, 0], { r: [PI / 2, 0, 0] });
  k.N(g, cyl(.29, .29, .015, 24), WATER, [0, .93, 0], { e: 1 });
  return g;
}
