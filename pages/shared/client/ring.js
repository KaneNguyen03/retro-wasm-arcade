export const SIDE = 8, COUNT = SIDE * 4;

export const forward = (from, to) => ((to - from) % COUNT + COUNT) % COUNT;

export const ahead = (from, to) => {
  const n = forward(from, to), stops = [];
  for (let j = 1; j < n; j++) if ((from + j) % SIDE == 0) stops.push((from + j) % COUNT);
  return [...stops, to];
};

export const clockwise = pts => pts.reduce((sum, [x, y], i) => {
  const [u, v] = pts[(i + 1) % pts.length];
  return sum + x * v - u * y;
}, 0) > 0;
