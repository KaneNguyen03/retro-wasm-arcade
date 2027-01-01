import { puff, tone } from '../../sound.js';

const SHOTS = {
  toss() {
    puff({ f: 900, g: 1800, d: .16, v: .07, q: 2 });
  },
  kick({ height = 80, mine = true } = {}) {
    const f = (mine ? 430 : 340) + 1.4 * height;
    tone({ f, g: f * .55, d: .1, v: .3, type: 'triangle', attack: .003 });
    puff({ f: 2600, g: 1200, d: .06, v: .16, q: 1.2, attack: .003 });
    puff({ at: .05, f: 1500, g: 2600, d: .18, v: .05, q: 3 });
  },
  miss() {
    puff({ f: 700, g: 1500, d: .16, v: .1, q: 1.5 });
  },
  bag() {
    puff({ f: 420, g: 130, d: .2, v: .34, type: 'lowpass', attack: .004 });
    tone({ f: 150, g: 70, d: .16, v: .24, type: 'sine', attack: .004 });
    puff({ at: .24, f: 300, g: 110, d: .16, v: .2, type: 'lowpass' });
  },
  cat() {
    tone({ f: 620, g: 980, d: .14, v: .14, type: 'sawtooth', attack: .03, cut: 2400 });
    tone({ at: .14, f: 980, g: 520, d: .26, v: .15, type: 'sawtooth', attack: .02, cut: 2200 });
  },
  ground() {
    puff({ f: 900, g: 300, d: .09, v: .2, q: .8, attack: .003 });
    tone({ f: 240, g: 120, d: .08, v: .14, type: 'sine', attack: .003 });
  },
  point() {
    tone({ at: .1, f: 660, d: .14, v: .13, type: 'sine' });
    tone({ at: .22, f: 880, d: .22, v: .13, type: 'sine' });
  },
  conceded() {
    tone({ at: .1, f: 392, d: .16, v: .12, type: 'sine' });
    tone({ at: .25, f: 311, d: .24, v: .12, type: 'sine' });
  },
  won() {
    for (const [i, f] of [523, 659, 784, 1047].entries()) tone({ at: .12 * i, f, d: i == 3 ? .5 : .16, v: .16 });
  },
  lost() {
    for (const [i, f] of [440, 392, 330].entries()) tone({ at: .18 * i, f, d: .28, v: .14 });
  },
  best() {
    for (const [i, f] of [784, 988, 1175].entries()) tone({ at: .5 + .1 * i, f, d: .24, v: .12, type: 'sine' });
  },
};

export const SOUNDS = Object.keys(SHOTS);
export const play = (name, how) => SHOTS[name]?.(how);

const RALLY = ['ground', 'bag', 'cat'];
export const heard = ({ event, ended, last, shuttle }) => {
  if (!event) return [];
  if (event == 'kick') return [['kick', { height: shuttle.from[1], mine: shuttle.side == 1 }]];
  if (!RALLY.includes(event)) return [[event]];
  const mine = last.winner == 0;
  return [[event], [ended ? (mine ? 'won' : 'lost') : mine ? 'point' : 'conceded']];
};
