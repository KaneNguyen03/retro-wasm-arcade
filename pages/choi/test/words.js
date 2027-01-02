import assert from 'node:assert';

const same = (en, vi, where) => {
  assert.strictEqual(typeof en, typeof vi, where);
  assert.strictEqual(Array.isArray(en), Array.isArray(vi), where);
  if (typeof en == 'string') return assert.ok(en && vi, where);
  assert.deepStrictEqual(Object.keys(en), Object.keys(vi), where);
  for (const key in en) same(en[key], vi[key], `${where}: ${key}`);
};

const whole = n => Number.isInteger(n) && n >= 1;
export const countable = players => whole(players) || (Array.isArray(players) && players.length == 2 && players.every(whole) && players[0] < players[1]);

export const sameWords = ({ en, vi }, name) => same(en, vi, name);

export const plain = html => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code));
