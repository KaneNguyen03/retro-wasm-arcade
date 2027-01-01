"use strict";

const QUIET = (s) => {
  for (const c of s.covers) Object.assign(c, { left: 0, off: 600, warn: 0 });
};
const FAN_ON = (s) => {
  for (const c of s.covers) Object.assign(c, c.kind == "fan" ? { left: 400, off: 0, warn: 0 } : { left: 0, off: 900, warn: 0 });
};
const MIDDLE = (s) => {
  s.pos = Math.floor(s.tiles.length / 2) * 60;
  s.stir = 500;
  for (const c of s.covers) Object.assign(c, { left: c.kind == "bike" ? 100 : 60, off: 0, warn: 0 });
};
const NEAR_GATE = (s) => {
  s.pos = (s.tiles.length - 2) * 60;
  s.stir = 850;
  for (const c of s.covers) Object.assign(c, { left: 22, off: 0, warn: 22 });
};

module.exports = async function pictures(first, open) {
  await first.change(FAN_ON);
  await first.down();
  await first.ticks(50);
  await first.shot("2-creeping-under-the-fan");
  await first.up();
  await first.ticks(12);
  await first.shot("3-standing");
  await first.change(QUIET);
  await first.change((s) => { s.stir = 940; });
  await first.down();
  await first.until((s) => s.ended == "caught");
  await first.up();
  await first.shot("4-caught");
  await first.wait(2500);
  await first.shot("5-caught-later");

  const fifth = await open(390, 844, { noon: 5 });
  await fifth.start();
  await fifth.ticks(4);
  await fifth.shot("6-noon-5-start");
  await fifth.change(MIDDLE);
  await fifth.ticks(6);
  await fifth.freeze(true);
  await fifth.shot("7-noon-5-middle-every-noise");
  await fifth.freeze(false);
  await fifth.change((s) => { s.stir = 0; });
  await fifth.down();
  await fifth.ticks(20);
  await fifth.shot("7b-noon-5-creeping-under-every-noise");
  await fifth.up();
  await fifth.close();

  const gate = await open(390, 844, { noon: 5 });
  await gate.start();
  await gate.change(NEAR_GATE);
  await gate.ticks(1);
  await gate.freeze(true);
  await gate.wait(1200);
  await gate.shot("8-noon-5-near-the-gate-noise-ending");
  await gate.close();

  for (const [width, height] of [[844, 390], [360, 640], [1280, 800]]) {
    const third = await open(width, height, { noon: 3 });
    await third.start();
    await third.ticks(4);
    await third.shot("9-noon-3");
    await third.close();
  }
};
