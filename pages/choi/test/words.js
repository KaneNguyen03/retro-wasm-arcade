import assert from 'node:assert';

const same = (en, vi, where) => {
  assert.strictEqual(typeof en, typeof vi, where);
  assert.strictEqual(Array.isArray(en), Array.isArray(vi), where);
  if (typeof en == 'string') return assert.ok(en && vi, where);
  assert.deepStrictEqual(Object.keys(en), Object.keys(vi), where);
  for (const key in en) same(en[key], vi[key], `${where}: ${key}`);
};

export const sameWords = ({ en, vi }, name) => same(en, vi, name);
