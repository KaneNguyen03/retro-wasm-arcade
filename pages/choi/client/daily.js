import { draw } from './rng.js';

const DAY_MS = 86400000, VIETNAM_MS = 7 * 3600000;
const SEEDS = 2 ** 32;
const DAY_ROUND = 2;
const DARE = /^(\d{1,10})\.(\d{1,3})\.(\d{1,7})$/;

export const dayOf = ms => Math.floor((ms + VIETNAM_MS) / DAY_MS);

export function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return draw({ rng: h >>> 0 }, SEEDS);
}

export const roundOfDay = (id, day) => ({ seed: hash(`${id} ngay ${day}`), round: DAY_ROUND });

export function gameOfDay(ids, day) {
  const due = ids.filter(id => hash(`hom_nay ${id}`) % 2 == day % 2), rank = id => hash(`${id} ${day}`);
  return (due.length ? due : ids).reduce((first, id) => (rank(id) > rank(first) ? id : first));
}

export const dareText = ({ seed, round }, score) => `${seed}.${round}.${score}`;

export function readDare(text) {
  const [, seed, round, score] = (DARE.exec(text) ?? []).map(Number);
  return seed < SEEDS && round > 0 && score > 0 ? { seed, round, score } : null;
}
