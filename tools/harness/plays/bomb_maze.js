// Bomb Maze: walk right from the corner until something is in the way, set a
// charge there and hide round the corner; the blast breaks a crate. Standing
// on a charge ends the run.
"use strict";
module.exports = {
  pad: true,
  score: {
    frames: 200,
    async step(d, i) {
      if (i % 3 === 0) {
        await d.speed(2);
        await d.pad(1, 0, 11);
        await d.action(1);
        await d.pad(-1, 0, 13);
        await d.pad(0, 1, 7);
      }
      await d.speed(8);
      await d.frames(4);
    },
  },
  endings: [
    {
      expect: "lost",
      everywhere: true,
      frames: 120,
      async step(d, i) {
        if (i % 10 === 0) {
          await d.speed(1);
          await d.action(2);
        }
        await d.speed(8);
        await d.frames(3);
      },
    },
  ],
  unreached: "the win (all three wisps blasted) needs a path-finding player; covered by the unit test blasting_every_monster_wins in src/games/bomb_maze.rs",
};
