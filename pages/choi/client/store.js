const PREFIX = 'retro-wasm-arcade:choi.';
const VERSION = 1;

const box = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function read(name) {
  try {
    const kept = JSON.parse(box()?.getItem(PREFIX + name) ?? 'null');
    return kept && typeof kept == 'object' && kept.v === VERSION ? kept : null;
  } catch {
    return null;
  }
}

function write(name, value) {
  try {
    box()?.setItem(PREFIX + name, JSON.stringify({ v: VERSION, ...value }));
  } catch {
    return false;
  }
  return true;
}

export const best = id => {
  const score = read(id)?.best;
  return Number.isSafeInteger(score) && score > 0 ? score : 0;
};

export const keepBest = (id, score) => {
  if (!Number.isSafeInteger(score) || score <= best(id)) return false;
  write(id, { best: score });
  return true;
};

export const soundOn = () => read('sound')?.on !== false;
export const keepSound = on => write('sound', { on: !!on });
