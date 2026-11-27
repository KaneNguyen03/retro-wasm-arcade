// Hook Miner: drop the hook whenever it is free; sooner or later it lands
// ore. Doing nothing runs the 45 s level out below the goal.
"use strict";
module.exports = {
  score: {
    frames: 200,
    async step(d, i) {
      // Space and a click or tap on the field both fire; use each in turn.
      await d.speed(1);
      if (d.touch || i % 2) {
        await d.point(0.5, 0.6, 1);
      } else {
        await d.action(1);
      }
      await d.speed(4);
      await d.frames(3);
    },
  },
  endings: [
    {
      expect: "lost",
      // Cheap (fast-forwarded, no input): also run on the touch screens, so
      // the results card is seen and pressed at every size.
      everywhere: true,
      frames: 150,
      async step(d) {
        await d.speed(32);
        await d.frames(4);
      },
    },
  ],
};
