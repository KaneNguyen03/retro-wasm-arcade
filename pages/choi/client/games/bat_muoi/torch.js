import { clamp } from '../../ease.js';
import { HEIGHT, WIDTH } from './rules.js';

const PACE = 16, RUSH = 36, SOON = 40, START = { on: false, x: WIDTH / 2, y: HEIGHT / 2 };
export const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

export function torch() {
  const beam = { ...START }, down = new Set();
  let long = 0, touched = false;
  return {
    beam,
    point({ x, y }) {
      touched = true;
      Object.assign(beam, { on: true, x, y });
    },
    off() {
      touched = false;
      beam.on = false;
    },
    key(code) {
      if (code == 'Space') beam.on = !beam.on;
      else {
        if (!down.size) long = 0;
        down.add(code);
        beam.on = true;
      }
    },
    lift: code => down.delete(code),
    letGo() {
      if (touched) this.off();
      down.clear();
    },
    drop() {
      this.off();
      down.clear();
    },
    renew() {
      this.drop();
      Object.assign(beam, START);
    },
    next() {
      const pace = ++long > SOON ? RUSH : PACE;
      for (const code of down) {
        beam.x = clamp(beam.x + pace * ARROWS[code][0], 0, WIDTH);
        beam.y = clamp(beam.y + pace * ARROWS[code][1], 0, HEIGHT);
      }
      return beam;
    },
  };
}
