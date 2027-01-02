import assert from 'node:assert';
import test from 'node:test';
import { beside, panel } from '../client/perf.js';

test('the panel tells what was drawn in the last second, that idle is idle, and copies it as one line', async () => {
  const made = [], copied = [], frames = [];
  let report;
  const element = () => { const e = { children: [], style: {}, classList: { contains: () => false }, append(...x) { e.children.push(...x); }, replaceChildren(...x) { e.children = x; } }; made.push(e); return e; };
  Object.assign(globalThis, {
    document: { createElement: element, head: element(), body: element(), addEventListener() {}, querySelector: () => null },
    ResizeObserver: class { observe() {} },
    devicePixelRatio: 2.625, requestAnimationFrame: f => frames.push(f), setInterval: f => { report = f; }, setTimeout() {},
  });
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async text => { copied.push(text); } } }, configurable: true });
  const info = { render: { frame: 0, triangles: 0, calls: 0 } };
  const gl = { getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => 'Some GPU', RENDERER: 2 };
  let view = null;
  panel(() => view);
  const [button, list] = made.find(e => e.id == 'perf').children;
  const told = () => list.children.map(e => e.textContent);
  assert.strictEqual(button.textContent, 'Copy');
  const beat = (...times) => { for (const now of times) frames.shift()(now); };
  assert.deepStrictEqual(told(), ['no frames', 'no 3D view']);

  view = { renderer: { info, domElement: { width: 1688, height: 780 }, getContext: () => gl }, quality: { level: 1 } };
  Object.assign(info.render, { frame: 3, triangles: 565000, calls: 210 });
  beat(1000, 1020, 1040, 1100);
  report();
  const still = ['565,000 triangles', '210 draw calls'], rest = ['DPR 2.63', 'canvas 1688x780', 'quality 1 (0 is best)', 'Some GPU'];
  assert.deepStrictEqual(told(), ['30 fps', 'worst 60 ms', ...still, '3 frames drawn', ...rest]);

  beat(1110, 1120);
  report();
  assert.deepStrictEqual(told(), ['100 fps', 'worst 10 ms', ...still, '0 frames drawn', ...rest]);
  await button.onclick();
  assert.deepStrictEqual(copied, [told().join(', ')]);
});

test('on a phone on its side the panel stands beside the card, wherever it opens, or is not shown', () => {
  const at = (from, to, left, right) => beside({ from, to, left, right });
  assert.deepStrictEqual(at(182, 1270, 400, 800), { width: 150, left: 1120 });
  assert.deepStrictEqual(at(182, 730, 230, 630), { width: 94, left: 636 });
  assert.deepStrictEqual(at(182, 730, 393, 674), { width: 150, left: 182 });
  assert.strictEqual(at(182, 730, 62, 678), null);
});
