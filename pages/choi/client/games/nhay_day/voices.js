import { puff, tone } from '../../sound.js';
import { aloft, friends } from './rules.js';

const SHOTS = {
  clean() {
    puff({ f: 500, g: 1500, d: .13, v: .16, q: 1.4 });
  },
  neat({ chain = 0 } = {}) {
    SHOTS.clean();
    tone({ f: 587 * 2 ** ([0, 2, 4, 7, 9][chain % 5] / 12), d: .16, v: .13, type: 'sine' });
  },
  trip() {
    puff({ f: 700, g: 160, d: .2, v: .32, type: 'lowpass', attack: .004 });
    tone({ at: .05, f: 260, g: 150, d: .24, v: .16 });
  },
  joined() {
    tone({ f: 660, g: 880, d: .1, v: .14, type: 'sine' });
    tone({ at: .1, f: 880, g: 1175, d: .14, v: .14, type: 'sine' });
  },
  dogWaits() {
    for (const at of [0, .17]) tone({ at, f: 520, g: 300, d: .09, v: .17, type: 'sawtooth', attack: .004, cut: 1700 });
  },
  dogIn() {
    SHOTS.dogWaits();
    SHOTS.joined();
  },
  drum() {
    for (const at of [0, .34, .68, .86, 1.04]) {
      tone({ at, f: 120, g: 62, d: .34, v: .42, type: 'sine', attack: .003 });
      puff({ at, f: 360, g: 120, d: .1, v: .2, type: 'lowpass', attack: .003 });
    }
  },
};

export const SOUNDS = Object.keys(SHOTS);
export const voice = (name, how) => SHOTS[name]?.(how);
export const foot = id => tone({ f: [196, 247, 165, 220, 330][id], g: 110, d: .07, v: .13, type: 'triangle', attack: .003 });
export const flying = state => (state.rest > 0 || state.ended ? [] : friends(state).filter(friend => aloft(state, friend)).map(friend => friend.id));
