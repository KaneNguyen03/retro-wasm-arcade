import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MODES } from '../client/modes.js';
import { TEXT } from '../client/text.js';

const pages = fileURLToPath(new URL('../..', import.meta.url));

test('the list of modes is the game pages next to this one, each with a line in both languages and four colours', () => {
  const folders = readdirSync(pages).filter(name => !['shared', 'board', 'choi'].includes(name) && existsSync(join(pages, name, 'build.mjs')));
  assert.deepStrictEqual(MODES.map(mode => mode.id).sort(), folders.sort());
  for (const mode of MODES) {
    assert.match(mode.id, /^[a-z_]+$/);
    assert.ok(mode.name && mode.en && mode.vi && mode.en != mode.vi);
    assert.deepStrictEqual([mode.sky.length, mode.colors.length], [2, 4]);
    for (const color of [...mode.sky, ...mode.colors]) assert.match(color, /^#[0-9a-f]{6}$/);
  }
});

test('Vietnamese and English say the same things', () => {
  assert.deepStrictEqual(Object.keys(TEXT.en), Object.keys(TEXT.vi));
  for (const key in TEXT.en) assert.ok(TEXT.en[key] && TEXT.vi[key]);
});

test('the built page holds every mode and nothing left to fill in', () => {
  const out = mkdtempSync(join(tmpdir(), 'board-'));
  try {
    execFileSync(process.execPath, [join(pages, 'board/build.mjs'), '', out]);
    const page = readFileSync(join(out, 'index.html'), 'utf8');
    assert.ok(!/__[A-Z]+__/.test(page));
    assert.ok(page.includes('<a id="friends" hidden></a>') && page.includes('friends: 1'));
    for (const mode of MODES) assert.ok(page.includes(`<a class="mode" id="${mode.id}" href="../${mode.id}/"><b>${mode.name}</b>`));
  } finally {
    rmSync(out, { recursive: true });
  }
});
