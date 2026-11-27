// Star Flock: the glider fires by itself, so sliding under the flock scores;
// parked, it is worn down by spores.
"use strict";
module.exports = {
  score: {
    frames: 90,
    async step(d, i) {
      if (d.touch) {
        // Drag: the glider follows a finger held on the field.
        await d.point(i % 2 ? 0.65 : 0.35, 0.8, 3);
      } else {
        await d.pad(i % 2 ? 1 : -1, 0, 3);
      }
    },
  },
  endings: [
    {
      expect: "lost",
      frames: 300,
      async step(d) {
        await d.speed(8);
        await d.frames(4);
      },
    },
  ],
};
