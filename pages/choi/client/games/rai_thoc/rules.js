export const TICKS = 60;
export const SIDE = 5;
export const PLOTS = 2 * SIDE;
export const THINK = 30 * TICKS;
export const DUSK = 24;

const PRIME = 2147483647;
const MULL = 50;
const AHEAD_STEPS = 2;
const LAST = { lift: 14, reap: 30, walk: 13, eat: 34, peck: 20, rest: 12, refill: 40 };

export const level = round => ({
  grains: round < 5 ? 5 : 6,
  sow: Math.max(13 - round, 8),
  steps: round < 2 ? [2, 2] : [1, 3],
  chick: round >= 3,
  scare: round >= 4,
  rooster: round >= 5,
  slips: [0, 50, 25, 0][round] ?? 30,
  ahead: round >= 4,
});

const draw = (state, n) => {
  state.rng = state.rng * 48271 % PRIME;
  return state.rng % n;
};
const between = (state, low, high) => low + draw(state, high - low + 1);

export const near = (plot, way) => (plot + way + PLOTS) % PLOTS;
export const owner = plot => (plot < SIDE ? 0 : 1);
const inField = (state, seat) => state.plots.reduce((sum, n, plot) => sum + (owner(plot) == seat ? n : 0), 0);

export const moves = state => state.plots.flatMap((n, from) => (n && owner(from) == state.turn ? [{ from, way: 1 }, { from, way: -1 }] : []));

export function apply(board, beat) {
  const { kind, at, bird } = beat;
  if (kind == 'lift') {
    board.hand = board.plots[at];
    board.plots[at] = 0;
  } else if (kind == 'drop') {
    board.hand -= 1;
    if (bird < 0) board.plots[at] += 1;
    else board.eaten += 1;
  } else if (kind == 'reap') {
    board.barn[board.turn] += beat.n;
    board.plots[at] = 0;
  } else if (kind == 'walk') {
    board.birds[bird].at = at;
  } else if (kind == 'eat' || kind == 'peck') {
    board.eaten += beat.n;
    board.plots[at] -= beat.n;
  } else if (kind == 'refill') {
    board.barn[board.turn] -= SIDE;
    for (let plot = at; plot < at + SIDE; plot++) {
      if (board.birds.some(b => b.at == plot)) board.eaten += 1;
      else board.plots[plot] += 1;
    }
  }
}

const copy = ({ plots, barn, birds, turn, eaten, scare, steps, chick }) => ({ plots: [...plots], barn: [...barn], birds: birds.map(b => ({ ...b })), turn, eaten, scare, steps, chick, hand: 0 });

export function plan(state, { from, way }, board = copy(state)) {
  const beats = [];
  const go = beat => {
    beats.push(beat);
    apply(board, beat);
  };
  const birdAt = plot => board.birds.findIndex(b => b.at == plot);
  const fed = new Set();
  go({ kind: 'lift', at: from });
  let at = from;
  while (board.hand > 0) {
    const past = at;
    at = near(at, way);
    const bird = birdAt(at);
    if (bird >= 0) fed.add(bird);
    go({ kind: 'drop', at, past, bird });
  }
  for (let gap = near(at, way); board.plots[gap] == 0;) {
    const ripe = near(gap, way), n = board.plots[ripe];
    if (!n) break;
    go({ kind: 'reap', at: ripe, n });
    gap = near(ripe, way);
  }
  for (const bird of board.birds.keys()) {
    if (fed.has(bird)) continue;
    const turned = way * board.birds[bird].way;
    for (let left = board.steps; left > 0; left--) {
      do go({ kind: 'walk', bird, at: near(board.birds[bird].at, turned) });
      while (left == 1 && (board.birds[bird].at == board.scare || board.birds.some((b, i) => i != bird && b.at == board.birds[bird].at)));
    }
    const stop = board.birds[bird].at, n = board.plots[stop];
    if (n) go({ kind: 'eat', bird, at: stop, n });
    const behind = near(stop, -turned);
    if (bird == 0 && board.chick && board.plots[behind]) go({ kind: 'peck', bird, at: behind, n: 1 });
  }
  return beats;
}

const worth = (board, seat) => {
  const lead = board.barn[seat] - board.barn[1 - seat], field = inField(board, seat) - inField(board, 1 - seat);
  const next = 1 - board.turn, over = !inField(board, next) && board.barn[next] < SIDE;
  return 4 * lead + (over ? 4 : 1) * field;
};

const after = (state, move) => {
  const board = copy(state);
  plan(state, move, board);
  return board;
};

const answer = (board, seat) => {
  const foe = { ...board, turn: 1 - seat, steps: AHEAD_STEPS };
  return Math.min(...moves(foe).map(move => worth(after(foe, move), seat)), moves(foe).length ? Infinity : worth(board, seat));
};

export const weigh = (state, ahead) => moves(state).map(move => {
  const board = after(state, move);
  return ahead ? answer(board, state.turn) : worth(board, state.turn);
});

export function choose(state) {
  const { slips, ahead } = level(state.round), all = moves(state);
  if (draw(state, 100) < slips) return all[draw(state, all.length)];
  const scores = weigh(state, ahead), top = Math.max(...scores), best = all.filter((_, i) => scores[i] == top);
  return best[draw(state, best.length)];
}

function finish(state, reason) {
  if (reason != 'late') {
    state.barn = state.barn.map((n, seat) => n + inField(state, seat));
    state.plots.fill(0);
  }
  const lead = state.barn[0] - state.barn[1];
  state.score = state.barn[0];
  state.winner = reason == 'late' ? 1 - state.turn : lead > 0 ? 0 : lead < 0 ? 1 : -1;
  state.ended = reason;
}

function think(state) {
  state.beat = { kind: 'think', at: 0 };
  state.left = state.span = THINK;
}

function startTurn(state) {
  think(state);
  state.steps = between(state, ...level(state.round).steps);
  if (state.turns >= DUSK) finish(state, 'dusk');
  else if (!moves(state).length) {
    if (state.barn[state.turn] < SIDE) finish(state, 'bare');
    else play(state, { kind: 'refill', at: state.turn * SIDE });
  }
}

export function create(seed, round = 1, two = false) {
  const { grains, chick, scare, rooster } = level(round), turn = (round + 1) % 2;
  const state = {
    seed: seed >>> 0, rng: ((seed >>> 0) % 1000003 * 1009 + round * 7919) % (PRIME - 1) + 1, tick: 0, round, two, turn, turns: 0,
    plots: Array(PLOTS).fill(grains), barn: [0, 0], eaten: 0, hand: 0, birds: [], steps: 2, chick, scare: -1,
    beats: [], beat: null, left: 0, span: 0, event: '', score: 0, winner: -1, ended: '',
  };
  const at = (1 - turn) * SIDE + draw(state, SIDE);
  state.birds.push({ at, way: 1 });
  if (rooster) state.birds.push({ at: PLOTS - 1 - at, way: -1 });
  for (const bird of state.birds) state.plots[bird.at] = 0;
  while (scare && (state.scare < 0 || state.birds.some(b => b.at == state.scare))) state.scare = draw(state, PLOTS);
  startTurn(state);
  return state;
}

function play(state, beat) {
  state.beat = beat;
  state.left = state.span = beat.kind == 'drop' ? level(state.round).sow : LAST[beat.kind];
}

export function step(state, move = null) {
  state.event = '';
  if (state.ended) return state;
  state.tick += 1;
  state.left -= 1;
  if (state.beat.kind == 'think') {
    const bot = state.turn == 1 && !state.two;
    const chosen = bot ? (THINK - state.left >= MULL ? choose(state) : null) : move;
    if (chosen && state.plots[chosen.from] > 0 && owner(chosen.from) == state.turn) {
      state.beats = [...plan(state, chosen), { kind: 'rest', at: chosen.from }];
      play(state, state.beats.shift());
    } else if (state.left <= 0) finish(state, 'late');
    return state;
  }
  if (state.left > 0) return state;
  apply(state, state.beat);
  state.event = state.beat.kind == 'drop' && state.beat.bird >= 0 ? 'fed' : state.beat.kind;
  state.score = state.barn[0];
  if (state.beat.kind == 'refill') think(state);
  else if (state.beats.length) play(state, state.beats.shift());
  else {
    state.turns += 1;
    state.turn = 1 - state.turn;
    startTurn(state);
  }
  return state;
}
