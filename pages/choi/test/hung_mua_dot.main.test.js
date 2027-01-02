import assert from 'node:assert';
import { registerHooks } from 'node:module';
import test from 'node:test';

const STAGE = `export const stage = () => ({ column: () => 0, draw(state, aim) { globalThis.cursors.push(aim.cursor); }, free() {} });`;
registerHooks({
  resolve: (name, context, next) => (name == './stage.js' ? { url: `data:text/javascript,${encodeURIComponent(STAGE)}`, format: 'module', shortCircuit: true } : next(name, context)),
});

const made = [], heard = {};
let frames = [], now = 1000;
const node = () => {
  const one = { children: [], style: {}, appendChild: child => (one.children.push(child), child), insertBefore: child => one.appendChild(child), setAttribute() {}, addEventListener() {}, replaceChildren() {}, focus() {} };
  made.push(one);
  return one;
};
const byId = id => made.findLast(one => one.id == id);
const listen = (type, fn) => (heard[type] ??= []).push(fn);
Object.defineProperty(globalThis, 'performance', { value: { now: () => now } });
Object.assign(globalThis, {
  window: globalThis,
  cursors: [],
  document: { documentElement: {}, head: node(), body: node(), hidden: false, createElement: node, querySelector: () => byId('main'), addEventListener: listen },
  location: { search: '?seed=7' },
  localStorage: { getItem: () => null, setItem() {} },
  matchMedia: () => ({ matches: false }),
  requestAnimationFrame: fn => frames.push(fn),
  addEventListener: listen,
});
const key = code => {
  for (const type of ['keydown', 'keyup']) for (const fn of heard[type]) fn({ type, code, target: {}, preventDefault() {} });
};
const run = times => {
  for (let i = 0; i < times; i++) frames.pop()(now += 50);
};

test('"play again" puts the keyboard cursor away, as on a fresh page', async () => {
  Object.assign(node(), { id: 'main' });
  await import('../client/games/hung_mua_dot/main.js');
  run(1);
  assert.strictEqual(cursors.at(-1), -1);
  key('ArrowRight');
  key('ArrowRight');
  run(1);
  assert.strictEqual(cursors.at(-1), 4);
  choi.state.wet = 1e6;
  for (const thing of choi.state.floor) thing.away = 150;
  run(40);
  assert.ok(choi.state.ended && !byId('card').hidden);
  byId('again').onclick();
  run(1);
  assert.deepStrictEqual([choi.state.ended, cursors.at(-1)], ['', -1]);
  key('ArrowRight');
  run(1);
  assert.strictEqual(cursors.at(-1), 3);
});
