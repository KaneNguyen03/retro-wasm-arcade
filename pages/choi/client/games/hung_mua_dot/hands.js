export function hands() {
  let queue = [], now = -1, down = false;
  return {
    press(column) {
      down = true;
      queue.push({ column });
    },
    move(column) {
      if (!down) return;
      if (queue.at(-1)?.moved) queue.pop();
      queue.push({ column, moved: true });
    },
    release() {
      down = false;
      queue.push({ column: -1 });
    },
    drop(state) {
      queue = [];
      down = false;
      now = state.held = state.hand = -1;
    },
    next() {
      if (queue.length) now = queue.shift().column;
      return now;
    },
  };
}
