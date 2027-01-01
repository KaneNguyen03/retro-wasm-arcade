import { PI, S2, ball, box, cap, cyl, dome, kit, lathe, tor } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';
import { GUEST_AT, gaze } from './view.js';

const SKIN = 0xf6cfa4, EYE = 0x2b2431, WHITE = 0xffffff, BLUSH = 0xf2938c, LIP = 0xb9473f, HAIR = 0x2b2431, GREY = 0x9aa0ae;
const STRAW = 0xf2dc9b, RIBBON = 0xd64f86, HELMET = 0xf2b632, VISOR = 0x35436e, GLASS = 0x2b2431, CAP = 0x3f97d6, PEN = 0x3563a8;

const LOOKS = {
  auntie: { top: 0xb06bc0, sleeve: 0xb06bc0, size: 1 },
  rider: { top: 0x3b7f8c, sleeve: 0xf2b632, size: 1.04 },
  teacher: { top: 0xeaf1f7, sleeve: 0xeaf1f7, size: 1.06 },
  child: { top: 0xe8703a, sleeve: 0xfff3d6, size: .92 },
};

const WEARS = {
  auntie(k, head) {
    k.F(head, dome(.47), HAIR, [0, .02, -.05], { r: [-.35, 0, 0] });
    k.A(head, lathe('qm-hat', [[.74, 0], [0, .5], [0, .46], [.7, -.02]], 28), STRAW, [0, .24, -.08], { r: [-.22, 0, 0] });
    for (const s of S2) k.N(head, cyl(.02, .02, .5, 6), RIBBON, [s * .4, -.1, .08], { r: [0, 0, -s * .32] });
  },
  rider(k, head) {
    k.A(head, dome(.52), HELMET, [0, .06, -.04], { r: [-.18, 0, 0] });
    k.F(head, box(.56, .05, .2, .02), VISOR, [0, .28, .5], { r: [-.2, 0, 0] });
    for (const s of S2) k.N(head, cyl(.02, .02, .46, 6), VISOR, [s * .38, -.16, .1], { r: [0, 0, -s * .4] });
  },
  teacher(k, head) {
    k.F(head, dome(.47), GREY, [0, .05, -.07], { r: [-.5, 0, 0] });
    for (const s of S2) k.N(head, tor(.15, .02), GLASS, [s * .17, .02, .46]);
    k.N(head, box(.06, .025, .03, .01), GLASS, [0, .03, .48]);
  },
  child(k, head) {
    k.F(head, dome(.475), CAP, [0, .08, -.03], { r: [-.12, 0, 0] });
    k.F(head, box(.46, .04, .2, .02), CAP, [0, .3, .47], { r: [-.25, 0, 0] });
    for (const s of S2) k.F(head, ball(.1, 10), HAIR, [s * .42, -.02, -.1]);
  },
};

const fixed = (k, parent, fill) => {
  const loose = k.grp(parent);
  fill(loose);
  parent.remove(loose);
  parent.add(...bake(loose).children);
};

function guest(parent, kind) {
  const { top, sleeve, size } = LOOKS[kind], k = kit(3), root = k.grp(parent, GUEST_AT, [0, 0, 0], size);
  fixed(k, root, g => {
    k.A(g, lathe(`qm-body`, [[.3, 1.72], [.44, 1.55], [.5, 1.1], [.52, .5], [0, .5]], 24), top);
    for (const s of S2) {
      k.F(g, cap(.13, .42), sleeve, [s * .5, 1.3, .1], { r: [-.5, 0, s * .22] });
      k.F(g, ball(.13, 12), SKIN, [s * .54, 1.1, .36]);
    }
    k.F(g, cyl(.14, .16, .2, 12), SKIN, [0, 1.76, 0]);
    if (kind == 'teacher') for (const x of [.17, .22]) k.N(g, cyl(.015, .015, .16, 6), PEN, [x, 1.42, .45]);
  });
  const head = k.grp(root, [0, 2.16, .02]), pupils = k.grp(head);
  fixed(k, head, g => {
    k.A(g, ball(.45), SKIN);
    for (const s of S2) {
      k.N(g, ball(.12, 14), WHITE, [s * .17, .02, .36], { s: [1, 1.1, .7] });
      k.N(g, ball(.08, 10), BLUSH, [s * .3, -.14, .31], { s: [1, .6, .5] });
      k.F(g, ball(.08, 10), SKIN, [s * .45, -.02, 0]);
    }
    WEARS[kind](k, g);
  });
  for (const s of S2) k.N(pupils, ball(.062, 10), EYE, [s * .17, .02, .43], { s: [1, 1, .5] });
  const mouths = {
    calm: k.N(head, box(.13, .025, .03, .01), LIP, [0, -.19, .41]),
    glad: k.N(head, tor(.085, .018, PI), LIP, [0, -.15, .41], { r: [.2, 0, PI] }),
    cross: k.N(head, tor(.07, .018, PI), LIP, [0, -.23, .39], { r: [.2, 0, 0] }),
  };
  const brows = S2.map(s => k.N(head, box(.15, .03, .03, .01), HAIR, [s * .17, .18, .42]));
  return {
    root,
    apply({ look, mood, here }, time, calm) {
      const { turn, nod, drop } = gaze(look), sway = calm || look ? 0 : .04 * Math.sin(time * 2.2);
      root.position.x = GUEST_AT[0] + 3.2 * (1 - here);
      root.position.y = GUEST_AT[1] + (calm ? 0 : .06 * Math.abs(Math.sin(here * 3 * PI)));
      head.rotation.set(-.3 + nod, turn, sway);
      pupils.position.set(.05 * Math.sign(Math.round(turn * 9)), -drop, 0);
      for (const name in mouths) mouths[name].visible = name == mood;
      brows.forEach((brow, i) => { brow.rotation.z = mood == 'cross' ? S2[i] * .4 : look ? -S2[i] * .15 : 0; });
    },
  };
}

export function guests(parent) {
  const made = {};
  return {
    apply(kind, show, time, calm) {
      made[kind] ??= guest(parent, kind);
      for (const name in made) made[name].root.visible = name == kind;
      made[kind].apply(show, time, calm);
    },
  };
}
