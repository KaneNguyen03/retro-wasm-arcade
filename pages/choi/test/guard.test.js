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
const later = globalThis.setTimeout, clear = globalThis.clearTimeout;
globalThis.addEventListener = (type, run) => { shown[type] = run; };
globalThis.setTimeout = (run, ms) => { slow = { run, ms }; return slow; };
let stopped = null;
globalThis.clearTimeout = which => (which === slow ? void (stopped = which) : clear(which));
globalThis.MutationObserver = class {
  constructor(run) { changed = run; }
  observe(target, what) { watched = { target, what }; }
  disconnect() { watched = null; }
};
await import('../client/guard.js');
globalThis.setTimeout = later;

function page(search, started) {
  const main = node('main'), head = node('head'), body = node('body');
  const seen = { main, head, body, started, loads: 0 };
  watched = null;
  globalThis.location = { search, reload: () => { seen.loads += 1; } };
  globalThis.document = { documentElement: {}, head, body, createElement: node, querySelector: what => ({ main, canvas: seen.started ? {} : null, '#unloaded p': main.children.find(one => one.id == 'unloaded')?.children[0] ?? null })[what] ?? null };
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

test('after 15 seconds without a load the panel says that the network is slow, and at the load that the game did not load', () => {
  for (const [search, lang] of [['', 'vi'], ['?lang=en', 'en']]) {
    const seen = page(search, false), line = () => seen.main.children.map(panel => [panel.id, panel.children[0].textContent]);
    assert.strictEqual(slow.ms, 15000);
    slow.run();
    assert.deepStrictEqual(line(), [['unloaded', WORDS[lang].slow]]);
    shown.load();
    assert.deepStrictEqual(line(), [['unloaded', WORDS[lang].unloaded]]);
  }
});

test('the load stops the 15 seconds, so they cannot call a game slow that did not load', () => {
  page('', false);
  stopped = null;
  shown.load();
  assert.strictEqual(stopped, slow);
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
