import assert from 'node:assert';
import test from 'node:test';
import { WORDS } from '../client/words.js';

const node = tag => ({
  tag, children: [], attrs: {},
  appendChild(child) { this.children.push(Object.assign(child, { remove: () => this.children.splice(this.children.indexOf(child), 1) })); return child; },
  setAttribute(name, value) { this.attrs[name] = value; },
});

const shown = {};
let slow = null, changed = null, watched = null;
const timer = globalThis.setTimeout;
globalThis.addEventListener = (type, run) => { shown[type] = run; };
globalThis.setTimeout = (run, ms) => { slow = { run, ms }; };
globalThis.MutationObserver = class {
  constructor(run) { changed = run; }
  observe(target, what) { watched = { target, what }; }
  disconnect() { watched = null; }
};
await import('../client/guard.js');
globalThis.setTimeout = timer;

function page(search, started) {
  const main = node('main'), head = node('head'), body = node('body');
  const seen = { main, head, body, started, loads: 0 };
  watched = null;
  globalThis.location = { search, reload: () => { seen.loads += 1; } };
  globalThis.document = { documentElement: {}, head, body, createElement: node, querySelector: what => ({ main, canvas: seen.started ? {} : null, 'canvas, #unloaded': seen.started ? {} : main.children.find(one => one.id == 'unloaded') ?? null })[what] };
  return seen;
}

test('a page whose game did not start shows one line, "Tải lại" and the way back, in the page\'s language', () => {
  for (const [search, lang, back] of [['', 'vi', '../'], ['?lang=en', 'en', '../?lang=en'], ['?lang=fr', 'vi', '../']]) {
    const seen = page(search, false);
    shown.load();
    const [panel] = seen.main.children, [line, button, link] = panel.children;
    assert.deepStrictEqual([seen.main.children.length, panel.id, panel.attrs.role, document.documentElement.lang], [1, 'unloaded', 'alert', lang]);
    assert.deepStrictEqual([line.textContent, button.textContent, link.textContent, link.href], [WORDS[lang].unloaded, WORDS[lang].reload, WORDS[lang].hub, back]);
    button.onclick();
    assert.strictEqual(seen.loads, 1);
  }
});

test('a game that started gets no panel, neither at the load nor after 15 seconds', () => {
  const seen = page('', true);
  shown.load();
  slow.run();
  assert.deepStrictEqual([seen.main.children, seen.head.children], [[], []]);
});

test('a page that hangs shows the panel after 15 seconds, once', () => {
  const seen = page('', false);
  assert.strictEqual(slow.ms, 15000);
  slow.run();
  shown.load();
  assert.deepStrictEqual(seen.main.children.map(one => one.id), ['unloaded']);
});

test('a game that starts after all takes the panel away', () => {
  const seen = page('', false);
  slow.run();
  assert.deepStrictEqual(watched, { target: seen.body, what: { childList: true } });
  changed();
  assert.strictEqual(seen.main.children.length, 1);
  seen.started = true;
  changed();
  assert.deepStrictEqual([seen.main.children, watched], [[], null]);
});
