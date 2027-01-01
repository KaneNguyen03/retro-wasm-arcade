import { PI, S2, ball, box, cap, cyl, dome, kit, T } from '../../../../shared/client/parts.js';
import { bake } from '../../../../shared/client/bake.js';

const SKIN = 0xf3c79a, INK = 0x2b2431, CHEEK = 0xf08f7f, SHIRT = 0xfffaf0, SCARF = 0xd8402f, SOLE = 0xf4f0e6;
export const NEAR = { trousers: 0x2f5d9b, shoe: 0xd8402f, hair: 0x2b2431 };
export const FAR = { trousers: 0x3f7d57, shoe: 0xf2b632, hair: 0x5a3a26, tails: true };
const FUR = 0x6d6a78, PALE = 0xf3ead8, EAR = 0xf2a7a0;

const k = kit(3);
export const part = (parent, at, make, turn = [0, 0, 0]) => {
  const group = k.grp(parent, at, turn), draft = new T.Group();
  make(draft, k);
  group.add(bake(draft));
  return group;
};

export function pupil(parent, { trousers, shoe, hair, tails = false }) {
  const root = k.grp(parent), body = k.grp(root);
  const trunk = part(body, [0, .62, 0], g => {
    k.A(g, cyl(.2, .22, .2, 18), trousers, [0, 0, 0]);
    k.A(g, cyl(.15, .22, .4, 18), SHIRT, [0, .28, 0]);
    k.F(g, cyl(.13, .19, .07, 14), SCARF, [0, .46, 0]);
    for (const s of S2) k.F(g, box(.07, .22, .03, .01), SCARF, [s * .045, .35, .185], { r: [-.2, 0, s * .2] });
    k.F(g, ball(.045, 8), SCARF, [0, .44, .175]);
  });
  const head = part(trunk, [0, .76, 0], g => {
    k.A(g, ball(.3), SKIN);
    k.A(g, dome(.315), hair, [0, .02, -.03], { r: [-.45, 0, 0] });
    k.F(g, cap(.06, .2), hair, [.06, .2, .2], { r: [0, 0, 1.25] });
    for (const s of S2) {
      k.F(g, ball(.055, 10), SKIN, [s * .295, -.03, 0]);
      k.N(g, ball(.034, 8), INK, [s * .11, 0, .275], { s: [1, 1.35, .6] });
      k.N(g, ball(.045, 8), CHEEK, [s * .185, -.09, .225], { s: [1, .6, .5] });
      if (tails) {
        k.F(g, ball(.1, 12), hair, [s * .33, .08, -.1], { s: [.8, 1.3, .8] });
        k.F(g, ball(.04, 8), SCARF, [s * .28, .14, -.08]);
      }
    }
    k.N(g, box(.1, .022, .02, .008), 0xb5483f, [0, -.13, .268]);
  });
  const arms = S2.map(s => part(trunk, [s * .2, .43, 0], g => {
    k.F(g, cap(.07, .1), SHIRT, [0, -.06, 0]);
    k.F(g, cap(.045, .2), SKIN, [0, -.23, 0]);
    k.F(g, ball(.06, 10), SKIN, [0, -.38, 0]);
  }));
  const legs = S2.map(s => {
    const hip = part(body, [s * .11, .58, 0], g => k.F(g, cap(.085, .16), trousers, [0, -.12, 0]));
    const knee = part(hip, [0, -.26, 0], g => {
      k.F(g, cap(.065, .12), SKIN, [0, -.1, 0]);
      k.F(g, ball(.095, 12), shoe, [0, -.24, .045], { s: [.85, .65, 1.45] });
      k.N(g, box(.13, .03, .25, .01), SOLE, [0, -.295, .045]);
    });
    return { hip, knee };
  });
  root.scale.setScalar(1.15);
  return {
    root,
    apply(p) {
      body.position.y = p.hop;
      trunk.rotation.x = p.lean;
      head.rotation.x = p.head;
      arms.forEach((arm, i) => arm.rotation.set(0, 0, S2[i] * p.arms));
      legs.forEach(({ hip, knee }, i) => {
        hip.rotation.x = p.legs[i];
        knee.rotation.x = p.knees[i];
      });
    },
  };
}

export function cat(parent) {
  const root = k.grp(parent);
  root.scale.setScalar(1.45);
  const body = part(root, [0, .24, 0], g => {
    k.F(g, cap(.11, .24), FUR, [0, 0, 0], { r: [0, 0, PI / 2] });
    for (const x of [-.1, 0, .1]) k.N(g, cyl(.114, .114, .03, 16), INK, [x, .004, 0], { r: [0, 0, PI / 2] });
    k.F(g, ball(.135, 14), FUR, [.27, .1, 0]);
    k.N(g, ball(.06, 10), PALE, [.37, .065, 0]);
    k.N(g, ball(.018, 6), EAR, [.425, .085, 0]);
    for (const s of S2) {
      k.F(g, cyl(0, .05, .1, 4), FUR, [.25, .235, s * .075]);
      k.N(g, ball(.02, 6), INK, [.385, .13, s * .055]);
    }
  });
  const tail = part(body, [-.22, .04, 0], g => k.F(g, cap(.03, .28), FUR, [-.06, .15, 0], { r: [0, 0, .4] }));
  const legs = [[.14, 1], [.14, -1], [-.14, 1], [-.14, -1]].map(([x, s]) => part(body, [x, -.07, s * .06], g => k.F(g, cap(.032, .08), PALE, [0, -.07, 0])));
  return {
    root,
    apply(time, way, scared) {
      root.rotation.y = way < 0 ? PI : 0;
      body.position.y = .24 + .5 * scared;
      tail.rotation.z = .25 * Math.sin(time * 3) - .8 * scared;
      legs.forEach((leg, i) => { leg.rotation.z = scared ? (i < 2 ? .8 : -.8) : .45 * Math.sin(time * 9 + (i % 3 ? PI : 0)); });
    },
  };
}
