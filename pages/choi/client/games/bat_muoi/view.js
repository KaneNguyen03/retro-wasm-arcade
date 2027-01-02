import { clamp } from '../../ease.js';
import { BEAM, FACE, HEIGHT, KEEN, LAND, NIGHT, RUN, SLEEP, SPOTS, WIDTH } from './rules.js';

const smooth = x => x * x * (3 - 2 * x);
const UNIT = 600, WIDE = 2.75, TALL = 4.1, MIDDLE = 3.5, UP = 1.8, BACK = 14;
const DEEP = Math.hypot(UP, BACK), SIN = UP / DEEP, COS = BACK / DEEP;

export const WALL = -1.1;
export const FAN = { x: 2950, y: 1770 };
export const SPREAD = BEAM / UNIT;
export const ANGLE = Math.atan(SPREAD / DEEP);
const half = aspect => Math.max(WIDE / aspect, TALL);
export const middle = aspect => MIDDLE + .25 * (half(aspect) - TALL);
export const eye = aspect => [0, middle(aspect) + UP, BACK];
export function hand(aspect, across) {
  const z = 3.4, reach = half(aspect) * (1 - z / BACK);
  return [across * .45, middle(aspect) + UP * z / BACK - .86 * reach, z];
}
export const fov = aspect => 2 * Math.atan(half(aspect) / DEEP) * 180 / Math.PI;

export const place = ({ x, y }) => [(x - WIDTH / 2) / UNIT, y / UNIT];
export const size = field => field / UNIT;

export function behind(point, aspect) {
  const [x, y] = place(point), [, high, back] = eye(aspect), far = (back - WALL) / back;
  return [x * far, high + (y - high) * far];
}

export function pointed(px, py, width, height) {
  const aspect = width / height, [, high, back] = eye(aspect), tall = half(aspect) / DEEP;
  const across = (2 * px / width - 1) * tall * aspect, up = (1 - 2 * py / height) * tall, far = back / (COS + up * SIN);
  return { x: across * far * UNIT + WIDTH / 2, y: (high + far * (up * COS - SIN)) * UNIT };
}

export function onPage(point, width, height) {
  const aspect = width / height, [x, y] = place(point), [, high, back] = eye(aspect), tall = half(aspect) / DEEP;
  const depth = (high - y) * SIN + back * COS, up = (y - high) * COS + back * SIN;
  return [(x / (depth * tall * aspect) + 1) / 2 * width, (1 - up / (depth * tall)) / 2 * height];
}

export const daylight = tick => smooth(clamp((tick / NIGHT - .88) / .12));
export const closeness = bug => 1 - clamp(Math.hypot(bug.x - FACE.x, bug.y - FACE.y) / HEIGHT);

export const weary = bug => (bug.bored ? 1 : 1 - clamp(2 * bug.keen / KEEN));

export function beats() {
  const gone = [];
  return (bug, seconds) => (gone[bug.id] = ((gone[bug.id] ?? bug.id * .37) + seconds * (.7 + 1.5 * closeness(bug) ** 2)) % 1);
}

export function ripple(bug, beat) {
  const close = closeness(bug), calm = beat === null, tired = weary(bug);
  return { spread: beat ?? .45, shown: (.3 + .65 * close * close) * (calm ? 1 : Math.sin(Math.PI * Math.min(1, .15 + .85 * beat))), tired: ['dive', 'land'].includes(bug.mood) ? 0 : tired, broken: tired >= .5 };
}

export const itch = bug => (bug.mood == 'land' ? 1 - bug.left / LAND : 0);
export const bites = state => Math.min(3, Math.floor(3 * (SLEEP - state.sleep) / SLEEP + 1e-9));

export function crawl({ at, from, run }) {
  const gone = smooth(1 - run / RUN), a = SPOTS[from], b = SPOTS[at];
  return { x: a.x + (b.x - a.x) * gone, y: a.y + (b.y - a.y) * gone, turn: run ? Math.atan2(a.x - b.x, b.y - a.y) : 0 };
}

export const tongue = ({ chew, whole }) => (chew ? clamp(1 - Math.abs((whole - chew) / 7 - 1)) : 0);

export const idle = (time, calm) => ({ on: true, x: 1500 + (calm ? 300 : 850 * Math.sin(time * .5)), y: 2000 + (calm ? 0 : 650 * Math.sin(time * .83)) });
