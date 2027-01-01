const CHARMED = 16;
export const ANY = 99, HOTEL = 5, ISLE_TRIES = 2, ROLLS = 36 * 9 * 12;
export const ACT = { move: 0, fly: 1, buy: 2, build: 4, skip: 6, rent: 7, duel: 16, take: 8, tax: 9, reward: 10, ferry: 12, host: 13, flight: 14, card: 15 };
export const bits = m => Array.from({ length: 32 }, (_, i) => i).filter(i => m >>> i & 1);
const row = (b, o, ...keys) => Object.fromEntries(keys.map((k, i) => [k, b[o + i]]));

export const table = X => {
  let ptr = 0, seats = 0;
  const memory = () => new Int32Array(X.memory.buffer, ptr, 1024);
  return {
    X,
    deal(n, order, mask) {
      const all = [...order, ...[0, 1, 2, 3].filter(p => !order.includes(p))];
      seats = n;
      const packed = all.reduce((m, p, k) => m | p << 2 * k, 0);
      ptr = X.join(mask ?? ((1 << n) - 1 | CHARMED), packed);
      if (!ptr) throw new Error(`refused to start with ${n} seats in the order ${all}`);
    },
    cur() {
      const b = memory();
      return {
        ...row(b, 0, 'turn', 'over', 'plies', 'fest', 'boost', 'winner', 'how', 'block', 'card', 'aims', 'rolled', 'sets', 'nextFest', 'flights'),
        duel: b[324],
        duelRent: b[325],
        P: Array.from({ length: seats }, (_, s) => ({ ...row(b, 16 + s * 12, 'at', 'cash', 'stuck', 'flight', 'guard', 'alive', 'worth', 'beaches', 'have', 'need', 'groups', 'lacking'), charm: b[320 + s] })),
        T: Array.from({ length: 32 }, (_, i) => row(b, 64 + i * 8, 'owner', 'level', 'rent', 'price', 'take', 'value', 'win', 'sale')),
        R: row(b, 330, 'seat', 'from', 'at', 'act', 'amount', 'sold', 'other', 'charm'),
        F: row(b, 390, 'mine', 'theirs', 'charm', 'against', 'won', 'by'),
        D: row(b, 340, 'card', 'target', 'hit', 'from', 'to', 'amount', 'lot'),
      };
    },
    offers() {
      const n = X.offers(), b = memory();
      return Array.from({ length: n }, (_, i) => row(b, 400 + i * 7, 'c', 'act', 'cost', 'at', 'level', 'rent', 'wins'));
    },
    ladder(at, seat) {
      X.ladder(at, seat);
      const b = memory();
      return [0, 1, 2, 3].map(n => ({ cost: b[350 + n * 2], rent: b[351 + n * 2] }));
    },
    group(at) { X.ladder(at, 0); return bits(memory()[358]); },
    dues(...choice) { return X.dues(...choice) ? row(memory(), 380, 'seat', 'bill', 'short', 'pick') : null; },
  };
};

export const silent = s => s.card < 0 && s.P[s.turn].at == 8 && s.P[s.turn].stuck == ISLE_TRIES;
