import { PI, ball, box, cap, cyl, kit, lathe, tor } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';
import { TRAYS } from './rules.js';
import { BOWL_AT, COUNTER } from './view.js';

const NOODLE = 0xf4cf62, GREEN = 0x58a845, PALE = 0xd9efb0, WHITE = 0xfffaf0, YOLK = 0xf5a623, CHILLI = 0xd8362f;
const BEEF = 0xa4583f, FAT = 0xf0c9b0, SPROUT = 0xf7f3df, BEAN = 0xe3c64a;
const CHINA = 0xfdfbf4, BLUE = 0x3563a8, SOUP = 0xd98b3a, STEAM = 0xffffff;

const PIECE = {
  noodle(k, g) {
    for (const [R, y] of [[.19, .05], [.14, .1], [.08, .14]]) k.F(g, tor(R, .045), NOODLE, [0, y, 0], { r: [PI / 2, 0, 0] });
  },
  onion(k, g) {
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4, r = .05 + .025 * i;
      k.F(g, cyl(.05, .05, .07, 10), i % 3 ? GREEN : PALE, [r * Math.cos(a), .05, r * Math.sin(a)], { r: [.5 * Math.sin(a), 0, .6 * Math.cos(a)] });
    }
  },
  egg(k, g) {
    k.F(g, ball(.17, 16), WHITE, [0, .05, 0], { s: [1, .5, 1.2] });
    k.N(g, ball(.095, 12), YOLK, [0, .1, .01], { s: [1, .55, 1] });
  },
  chilli(k, g) {
    for (let i = 0; i < 3; i++) {
      const pod = k.grp(g, [(i - 1) * .1, .05, .03 * (i % 2)], [PI / 2, .3 * (i - 1), 0]);
      k.F(pod, cyl(.012, .045, .28, 8), CHILLI);
      k.N(pod, cyl(.02, .02, .07, 6), GREEN, [0, -.17, 0]);
    }
  },
  beef(k, g) {
    for (let i = 0; i < 3; i++) {
      const slice = k.grp(g, [(i - 1) * .11, .05 + .025 * i, 0], [0, .25 * (i - 1), .22]);
      k.F(slice, box(.19, .035, .3, .015), BEEF);
      k.N(slice, box(.02, .038, .24, .008), FAT, [.03, .002, 0]);
    }
  },
  sprout(k, g) {
    for (let i = 0; i < 6; i++) {
      const stem = k.grp(g, [.05 * Math.cos(i * 2.1), .05 + .012 * i, .05 * Math.sin(i * 2.1)], [0, i * 1.1, 0]);
      k.F(stem, cap(.018, .24), SPROUT, [0, 0, 0], { r: [0, 0, PI / 2] });
      k.N(stem, ball(.035, 8), BEAN, [.14, 0, 0]);
    }
  },
};

const ROOM = { onion: [-.2, .1], egg: [.2, .1], chilli: [.02, -.22], beef: [.2, -.15], sprout: [-.18, -.15] };
const SPREAD = [[-.19, -.15, .2], [.2, .12, 1.3], [-.16, .2, 2.5], [.19, -.17, 3.4]];

export function pile(k, parent, kind) {
  for (const [x, z, a] of SPREAD) PIECE[kind](k, k.grp(parent, [x, 0, z], [0, a, 0], .92));
}

const steamed = (k, parent, n, wide) => Array.from({ length: n }, (_, i) => k.N(parent, ball(.1, 8), STEAM, [(i - (n - 1) / 2) * wide, 0, 0], { e: 1 }));

export function steam(parent, at, n = 3, wide = .2) {
  const k = kit(2.4), g = k.grp(parent, at), puffs = steamed(k, g, n, wide);
  return {
    apply(power, time, calm) {
      g.visible = power > 0;
      puffs.forEach((puff, i) => {
        const part = calm ? .3 + .2 * i : (time * .7 + i / n) % 1;
        puff.position.y = .6 * part;
        puff.scale.setScalar(Math.max(.01, power * 1.1 * Math.sin(PI * part)));
      });
    },
  };
}

export function bowl(parent) {
  const k = kit(3), g = k.grp(parent, [BOWL_AT[0], COUNTER, BOWL_AT[1]]), still = k.grp(g);
  k.A(still, lathe('qm-bowl', [[.24, 0], [.27, .06], [.44, .2], [.54, .4], [.5, .4], [.4, .22], [.2, .1], [0, .09]], 32), CHINA);
  k.N(still, tor(.5, .018), BLUE, [0, .32, 0], { r: [PI / 2, 0, 0] });
  k.N(still, cyl(.47, .44, .02, 28), SOUP, [0, .3, 0]);
  g.remove(still);
  g.add(...bake(still).children);
  const parts = Object.fromEntries(TRAYS.map(tray => [tray, Array.from({ length: tray == 'noodle' ? 3 : 1 }, (_, i) => {
    const one = k.grp(g, tray == 'noodle' ? [(i - 1) * .17, .28, i % 2 ? -.1 : .08] : [ROOM[tray][0], .37, ROOM[tray][1]], [0, i * 1.2, 0], .95);
    const loose = k.grp(one);
    PIECE[tray](k, loose);
    one.remove(loose);
    one.add(...bake(loose).children);
    return one;
  })]));
  const warm = steam(g, [0, .5, 0]);
  return {
    root: g,
    apply(held, hot, slide, time, calm) {
      g.position.z = BOWL_AT[1] - .35 * slide;
      for (const tray of TRAYS) parts[tray].forEach((one, i) => { one.visible = held[tray] > i; });
      warm.apply(hot ? 1 : 0, time, calm);
    },
  };
}
