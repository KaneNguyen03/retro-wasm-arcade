export function hands() {
  let queue = [], now = -1, down = false, keys = false;
  return {
    busy: key => down && keys != !!key,
    press(column, key) {
      down = true;
      keys = !!key;
      queue.push({ column });
    },
    move(column) {
      if (!down) return;
      if (queue.at(-1)?.moved) queue.pop();
      queue.push({ column, moved: true });
    },
    release() {
      if (!down) return;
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
