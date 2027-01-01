import assert from 'node:assert';
import test from 'node:test';
import { WORDS } from '../client/words.js';

const node = tag => ({ tag, children: [], attrs: {}, appendChild(child) { this.children.push(child); return child; }, setAttribute(name, value) { this.attrs[name] = value; } });

async function loaded(search, started) {
  const shown = {}, main = node('main'), head = node('head');
  let loads = 0;
  globalThis.location = { search, reload: () => { loads += 1; } };
  globalThis.addEventListener = (type, run) => { shown[type] = run; };
  globalThis.document = { documentElement: {}, head, createElement: node, querySelector: what => ({ main, canvas: started ? {} : null })[what] };
  await import(`../client/guard.js?${search}${started}`);
  assert.deepStrictEqual([main.children, Object.keys(shown)], [[], ['load']]);
  shown.load();
  return { main, head, loads: () => loads };
}

test('a page whose game did not start shows one line, "Tải lại" and the way back, in the page\'s language', async () => {
  for (const [search, lang, back] of [['', 'vi', '../'], ['?lang=en', 'en', '../?lang=en'], ['?lang=fr', 'vi', '../']]) {
    const { main, loads } = await loaded(search, false);
    const [panel] = main.children, [line, button, link] = panel.children;
    assert.deepStrictEqual([main.children.length, panel.id, panel.attrs.role, document.documentElement.lang], [1, 'unloaded', 'alert', lang]);
    assert.deepStrictEqual([line.textContent, button.textContent, link.textContent, link.href], [WORDS[lang].unloaded, WORDS[lang].reload, WORDS[lang].hub, back]);
    button.onclick();
    assert.strictEqual(loads(), 1);
  }
});

test('a game that started gets no panel', async () => {
  const { main, head } = await loaded('', true);
  assert.deepStrictEqual([main.children, head.children], [[], []]);
});
