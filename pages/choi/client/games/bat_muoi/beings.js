import { PI, S2, T, ball, box, cap, cyl, dome, kit, tor } from '../../../../shared/client/parts.js';

const SKIN = 0xf3c79a, HAIR = 0x3a2a33, LID = 0x2b2431, CHEEK = 0xf2938c, WELT = 0xe23b35, PILLOW = 0xfffaf0, QUILT = 0xd8664f, PATCH = 0xf3c45a;
const HIDE = 0xe2b48c, SPOT = 0xb97f5d, BELLY = 0xf7dcc0, GLINT = 0xffe36b, PINK = 0xf0788c;
const BUG = 0x4b4454, STRIPE = 0xffffff, WING = 0xdff1ff, BLOOD = 0xc0453f, MOTH = 0xc79a63, MOTH_DARK = 0x8a6238;

export function sleeper(parent) {
  const k = kit(2.4), g = k.grp(parent);
  k.F(g, box(1.25, .34, 1.1, .15), PILLOW, [-1.45, .08, -.1], { r: [0, 0, .06] });
  const body = k.grp(g, [.5, .3, 0]);
  k.F(body, cap(.46, 1.75), QUILT, [0, 0, 0], { r: [0, 0, PI / 2], s: [.86, 1, 1] });
  for (const [x, y] of [[-.75, .1], [-.25, -.14], [.25, .12], [.75, -.1]]) k.N(body, ball(.1, 10), PATCH, [x, y, .43], { s: [1, 1, .25] });
  const head = k.grp(g, [-1.33, .55, 0], [0, 0, 1.15]);
  k.F(head, ball(.42), SKIN);
  k.F(head, dome(.445), HAIR, [0, .03, -.04], { r: [-.35, 0, 0] });
  for (const s of S2) {
    k.F(head, ball(.1, 10), SKIN, [s * .41, -.03, 0]);
    k.N(head, ball(.07, 8), CHEEK, [s * .24, -.13, .33], { s: [1, .7, .4] });
  }
  const shut = k.grp(head), open = k.grp(head);
  for (const s of S2) {
    k.N(shut, tor(.075, .018, PI), LID, [s * .16, .02, .4], { r: [0, 0, PI] });
    k.N(open, ball(.1, 12), 0xffffff, [s * .16, .04, .35], { s: [1, 1.15, .6] });
    k.N(open, ball(.05, 10), LID, [s * .16, .03, .41]);
  }
  const mouth = k.grp(head, [0, -.2, .37]);
  k.N(mouth, ball(.05, 10), LID, [0, 0, 0], { s: [1, .8, .4] });
  const welts = [[-.2, .2, .34], [.3, .02, .3], [.02, -.06, .43]].map(at => {
    const welt = k.grp(head, at);
    k.N(welt, ball(.065, 10), WELT);
    return welt;
  });
  return {
    root: g,
    apply({ bitten, itching, awake, glare }, time, calm) {
      const breath = calm ? 0 : Math.sin(time * 1.8);
      body.scale.setScalar(1 + .025 * breath);
      head.rotation.z = 1.15 - (awake ? .75 : 0) + (calm ? 0 : .09 * itching * Math.sin(time * 24) + .06 * (glare ? Math.sin(time * 14) : 0));
      shut.visible = !awake;
      open.visible = awake;
      mouth.scale.y = awake ? 1.8 : .7 + .25 * breath;
      welts.forEach((welt, i) => { welt.visible = i < bitten; });
    },
  };
}

export function gecko(parent) {
  const k = kit(2), g = k.grp(parent);
  k.F(g, ball(.17, 16), HIDE, [0, 0, .08], { s: [.95, 1.7, .6] });
  for (const [x, y] of [[-.05, .12], [.07, 0], [-.04, -.13]]) k.N(g, ball(.04, 8), SPOT, [x, y, .17], { s: [1, 1, .4] });
  const head = k.grp(g, [0, .34, .1]);
  k.F(head, ball(.17, 16), HIDE, [0, 0, 0], { s: [1.05, 1.05, .7] });
  k.N(head, ball(.1, 10), BELLY, [0, .1, .04], { s: [1, .6, .6] });
  for (const s of S2) {
    k.F(head, ball(.07, 12), GLINT, [s * .12, .03, .08], { e: 1 });
    k.N(head, ball(.032, 8), LID, [s * .125, .04, .14], { e: 1, s: [.6, 1.4, 1] });
  }
  const tail = k.grp(g, [0, -.24, .05]);
  k.F(tail, cyl(.1, .015, .62, 10), HIDE, [0, -.3, 0]);
  for (const y of [-.14, -.3]) k.N(tail, tor(.07 + y * .1, .014), SPOT, [0, y, 0], { r: [PI / 2, 0, 0] });
  const legs = S2.flatMap(s => [.17, -.15].map(y => {
    const leg = k.grp(g, [s * .12, y, .05]);
    k.F(leg, cap(.035, .16), HIDE, [s * .11, 0, 0], { r: [0, 0, s * PI / 2.4] });
    for (const a of [-.6, 0, .6]) k.N(leg, ball(.035, 8), BELLY, [s * (.22 + .03 * Math.cos(a)), .05 * a + .04, .01]);
    return { leg, phase: s * (y > 0 ? 1 : -1) };
  }));
  const lick = k.N(parent, cyl(.035, .035, 1, 8), PINK, [0, 0, 0], { e: 1 });
  lick.geometry = lick.geometry.clone().translate(0, .5, 0);
  return {
    root: g, lick, tail, head,
    apply({ running, chewing, wary }, time, calm) {
      const go = running ? Math.sin(time * 34) : 0;
      tail.rotation.z = calm ? 0 : running ? .5 * Math.sin(time * 26) : .22 * Math.sin(time * 2.1);
      head.rotation.z = calm ? 0 : .3 * wary * Math.sin(time * 20);
      head.scale.setScalar(1 + (chewing && !calm ? .1 * Math.abs(Math.sin(time * 15)) : 0));
      for (const { leg, phase } of legs) leg.rotation.z = .5 * go * phase;
    },
  };
}

const wing = (k, g, s, color, size) => {
  const q = k.grp(g, [0, .05, .03]);
  k.F(q, ball(.16, 10), color, [s * .15 * size, .07 * size, 0], { s: [1.1 * size, .55 * size, .12], r: [0, 0, s * .5] });
  return q;
};

export function mosquito(parent) {
  const k = kit(1.6), g = k.grp(parent);
  k.F(g, ball(.085, 12), BUG, [0, .03, 0]);
  const belly = k.grp(g);
  k.F(belly, ball(.08, 12), BUG, [0, -.14, 0], { s: [.8, 1.7, .8] });
  const head = k.grp(g, [0, .15, .02]);
  k.F(head, ball(.07, 10), BUG);
  for (const s of S2) k.N(head, ball(.032, 8), PILLOW, [s * .035, .02, .055]);
  k.N(head, cyl(.006, .012, .2, 6), LID, [0, .13, .03]);
  for (const s of S2) for (const y of [.06, 0, -.06]) k.N(g, box(.2, .014, .014, .002), LID, [s * .14, y - .03, 0], { r: [0, 0, s * (y * 6 - .5)] });
  const bands = k.grp(g);
  for (const y of [-.06, -.14, -.22]) k.N(bands, tor(.064, .018), STRIPE, [0, y, 0], { r: [PI / 2, 0, 0] });
  const full = k.grp(g);
  k.N(full, ball(.085, 10), BLOOD, [0, -.16, .03], { s: [.8, 1.3, .8] });
  const wings = S2.map(s => wing(k, g, s, WING, 1));
  return {
    root: g,
    apply({ striped, feeding }, time, calm) {
      bands.visible = striped;
      full.visible = feeding > 0;
      full.scale.setScalar(Math.max(feeding, .01));
      wings.forEach((w, i) => { w.rotation.y = calm || feeding ? .3 * S2[i] : .9 * Math.sin(time * 70) * S2[i]; });
    },
  };
}

export function moth(parent) {
  const k = kit(1.8), g = k.grp(parent);
  k.F(g, ball(.09, 12), MOTH_DARK, [0, 0, .03], { s: [.8, 2, .8] });
  for (const s of S2) {
    k.N(g, cyl(.006, .006, .2, 6), LID, [s * .06, .24, .04], { r: [0, 0, -s * .5] });
    k.N(g, ball(.025, 8), LID, [s * .045, .16, .09]);
  }
  const wings = S2.map(s => {
    const w = wing(k, g, s, MOTH, 1.7);
    k.N(w, ball(.05, 8), MOTH_DARK, [s * .28, .13, .03], { s: [1, 1, .3] });
    return w;
  });
  return { root: g, apply(time, calm) { wings.forEach((w, i) => { w.rotation.y = calm ? .2 : .8 * Math.sin(time * 16) * S2[i]; }); } };
}

export function rings(parent) {
  const shape = new T.RingGeometry(.9, 1, 40), dashes = new T.RingGeometry(.82, 1, 40);
  dashes.setIndex([...dashes.index.array].filter((_, i) => i % 48 < 24));
  const made = [0, 1].map(() => {
    const ring = new T.Mesh(shape, new T.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false }));
    ring.renderOrder = 5;
    parent.add(ring);
    return ring;
  });
  return (x, y, { spread, shown, broken }, color) => {
    made.forEach((ring, i) => {
      const r = .16 + .6 * spread - i * .16;
      ring.geometry = broken ? dashes : shape;
      ring.visible = shown > .02 && r > .08;
      ring.position.set(x, y, .1);
      ring.scale.setScalar(Math.max(r, .01));
      ring.material.color.set(color);
      ring.material.opacity = shown * (i ? .5 : 1);
    });
  };
}
