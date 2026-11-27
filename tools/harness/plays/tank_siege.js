// Tank Siege: drive to the lane in front of the core, face up it and hold the
// gun down; drones that come for the core cross the line of fire. Left
// alone, they wreck the core.
"use strict";
module.exports = {
  score: {
    frames: 300,
    async step(d, i) {
      if (i === 0) {
        // From the spawn point: up two tiles, right two tiles, then face up.
        await d.speed(1);
        await d.pad(0, -1, 22);
        await d.pad(1, 0, 22);
        await d.pad(0, -1, 2);
      }
      await d.speed(4);
      await d.pad(0, 0, 4, true);
    },
  },
  endings: [
    {
      expect: "lost",
      frames: 300,
      async step(d) {
        await d.speed(16);
        await d.frames(4);
      },
    },
  ],
};
