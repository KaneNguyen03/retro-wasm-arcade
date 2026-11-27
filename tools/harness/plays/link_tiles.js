// Link Tiles: reads the board from window.arcade.probe, finds a pair that the
// path rule allows (at most two turns, the ring outside the board is free)
// and clicks both tiles. One pair proves scoring and that pointer positions
// map to the board; clearing all 48 pairs wins; doing nothing runs the 300 s
// clock out.
"use strict";
const ROWS = 8;
const COLS = 12;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// The probe is ROWS lines of COLS characters, "." for a gap. Returns the
// board with an empty ring round it, as the game stores it.
function board(probe) {
  const lines = probe.split("/").filter(Boolean);
  if (lines.length !== ROWS || lines.some((l) => l.length !== COLS)) {
    throw new Error(`unexpected Link Tiles probe: ${JSON.stringify(probe)}`);
  }
  const grid = [new Array(COLS + 2).fill(".")];
  for (const line of lines) {
    grid.push([".", ...line, "."]);
  }
  grid.push(new Array(COLS + 2).fill("."));
  return grid;
}

// Can tiles a and b be joined by a path of at most three straight runs?
function linked(grid, a, b) {
  let frontier = [a];
  const seen = new Set([a.r * 100 + a.c]);
  for (let run = 0; run < 3; run++) {
    const next = [];
    for (const p of frontier) {
      for (const [dr, dc] of DIRS) {
        let r = p.r + dr;
        let c = p.c + dc;
        while (r >= 0 && r < ROWS + 2 && c >= 0 && c < COLS + 2) {
          if (r === b.r && c === b.c) {
            return true;
          }
          if (grid[r][c] !== ".") {
            break;
          }
          if (!seen.has(r * 100 + c)) {
            seen.add(r * 100 + c);
            next.push({ r, c });
          }
          r += dr;
          c += dc;
        }
      }
    }
    frontier = next;
  }
  return false;
}

function findPair(grid) {
  const tiles = [];
  for (let r = 1; r <= ROWS; r++) {
    for (let c = 1; c <= COLS; c++) {
      if (grid[r][c] !== ".") {
        tiles.push({ r, c });
      }
    }
  }
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      if (grid[tiles[i].r][tiles[i].c] === grid[tiles[j].r][tiles[j].c] && linked(grid, tiles[i], tiles[j])) {
        return [tiles[i], tiles[j]];
      }
    }
  }
  return null;
}

async function click(d, cell) {
  const field = await d.target("field");
  // In portrait the board lies on its side: rows run across.
  const wide = field.w >= field.h;
  const along = (cell.c + 0.5) / (COLS + 2);
  const across = (cell.r + 0.5) / (ROWS + 2);
  await d.point(wide ? along : across, wide ? across : along, 1);
}

// Clears one pair, or waits a frame while the board deals or reshuffles.
async function clearPair(d, i, st) {
  const pair = st.probe ? findPair(board(st.probe)) : null;
  if (!pair) {
    return d.frames(1);
  }
  await click(d, pair[0]);
  await click(d, pair[1]);
}

module.exports = {
  score: { frames: 60, step: clearPair },
  endings: [
    { expect: "won", frames: 500, step: clearPair },
    {
      expect: "lost",
      frames: 260,
      async step(d) {
        await d.speed(64);
        await d.frames(4);
      },
    },
  ],
};
