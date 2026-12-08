// Tank Siege: reads the player and drone positions from window.arcade.probe
// (tiles), lines up with the nearest drone on a row or column and fires
// along it while closing in. Firing also clears bricks in the way. Left
// alone, the drones wreck the core or the tank.
"use strict";

// Tiles a frame at speed 1: 115 px/s, 40 px tiles, 33 ms per frame.
const TILES_PER_FRAME = (115 / 40) * 0.033;
const SPEED = 2;

// "p 4.50 12.50;e 0.50 0.50;" -> { player: {x, y}, enemies: [{x, y}] }
function parse(probe) {
  const out = { player: null, enemies: [] };
  for (const part of probe.split(";").filter(Boolean)) {
    const [tag, x, y] = part.trim().split(/\s+/);
    const p = { x: Number(x), y: Number(y) };
    if (tag === "p") out.player = p;
    else if (tag === "e") out.enemies.push(p);
  }
  if (!out.player) {
    throw new Error(`unexpected Tank Siege probe: ${JSON.stringify(probe)}`);
  }
  return out;
}

module.exports = {
  pad: true,
  lockstep: true,
  score: {
    frames: 420,
    async step(d, i, st) {
      await d.speed(SPEED);
      const { player, enemies } = parse(st.probe);
      if (enemies.length === 0) {
        // The wave is still beaming in.
        await d.frames(3);
        return;
      }
      const offset = (e) => ({ dx: e.x - player.x, dy: e.y - player.y });
      const target = enemies
        .map(offset)
        .sort((a, b) => Math.min(Math.abs(a.dx), Math.abs(a.dy)) - Math.min(Math.abs(b.dx), Math.abs(b.dy)))[0];
      const { dx, dy } = target;
      if (Math.abs(dx) < 0.35) {
        await d.pad(0, Math.sign(dy), 4, true);
      } else if (Math.abs(dy) < 0.35) {
        await d.pad(Math.sign(dx), 0, 4, true);
      } else {
        // Close the smaller gap first; fire ahead to clear bricks.
        const alongX = Math.abs(dx) < Math.abs(dy);
        const gap = alongX ? Math.abs(dx) : Math.abs(dy);
        const frames = Math.max(1, Math.min(8, Math.round(gap / (TILES_PER_FRAME * SPEED))));
        await d.pad(alongX ? Math.sign(dx) : 0, alongX ? 0 : Math.sign(dy), frames, true);
      }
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
