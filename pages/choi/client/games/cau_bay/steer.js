import { SIDE } from './rules.js';
import { drag } from './view.js';

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
export const KEYS = ['Space', ...Object.keys(ARROWS)];

export function steer() {
  const down = new Set();
  let grip = null, want = null, kick = false, keyed = false;
  return {
    get keyed() { return keyed; },
    get holding() { return !!grip || down.has('Space'); },
    press({ x, y, key }, one) {
      keyed = !!key;
      if (key) down.add(key);
      else [grip, want] = [[x, y], [one.x, one.z]];
    },
    move({ x, y, key }, wide) {
      if (key || !grip) return;
      want = drag(want, x - grip[0], y - grip[1], wide);
      grip = [x, y];
    },
    release({ key }) {
      if (key ? key == 'Space' && down.has(key) : grip) kick = true;
      if (key) down.delete(key);
      else grip = want = null;
    },
    drop() {
      down.clear();
      grip = want = null;
      kick = false;
    },
    next(one) {
      let [x, z] = want ?? [one.x, one.z];
      for (const key of down) {
        const [right, back] = ARROWS[key] ?? [0, 0];
        x += right * SIDE;
        z += back * SIDE;
      }
      const input = { x, z, kick };
      kick = false;
      return input;
    },
  };
}
