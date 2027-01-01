import { clamp } from '../../ease.js';
import { HEIGHT, WIDTH } from './rules.js';

const PACE = 16;
export const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

export function torch() {
  const beam = { on: false, x: WIDTH / 2, y: HEIGHT / 2 }, down = new Set();
  return {
    beam,
    point: ({ x, y }) => Object.assign(beam, { on: true, x, y }),
    off: () => { beam.on = false; },
    key(code) {
      if (code == 'Space') beam.on = !beam.on;
      else {
        down.add(code);
        beam.on = true;
      }
    },
    lift: code => down.delete(code),
    drop() {
      beam.on = false;
      down.clear();
    },
    next() {
      for (const code of down) {
        beam.x = clamp(beam.x + PACE * ARROWS[code][0], 0, WIDTH);
        beam.y = clamp(beam.y + PACE * ARROWS[code][1], 0, HEIGHT);
      }
      return beam;
    },
  };
}
