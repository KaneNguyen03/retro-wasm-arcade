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
  s.moving = false;
  s.stir = 850;
  for (const c of s.covers) Object.assign(c, { left: 22, off: 0, warn: 22 });
};

const hold = (s) => s.noon > 1 || s.covers.some((c) => c.left > 40);
const far = (s) => s.noon >= 2;
const card = (s) => [s.noon, s.score];
const score = 1;
const still = (s) => s.pos;
const free = (g) => g.down();

async function play(g) {
  let held = false, noon = 1;
  for (let turn = 0; turn < 3000; turn++) {
    const state = await g.page.evaluate(() => window.choi.state);
    if (state.ended) break;
    if (state.noon != noon && held) {
      await g.up();
      held = false;
    }
    noon = state.noon;
    const want = hold(state);
    if (want != held) await (want ? g.down() : g.up());
    held = want;
    await g.wait(40);
  }
  await g.up();
}

async function pictures(first, open) {
  const opening = async () => {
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
  };
  const fifthNoon = async () => {
    const fifth = await open(390, 844, { noon: 5 });
    await fifth.start();
    await fifth.ticks(4);
    await fifth.shot("6-noon-5-start");
    await fifth.change(MIDDLE);
    await fifth.ticks(6);
    await fifth.freeze(true);
    await fifth.shot("7-noon-5-middle-every-noise");
    for (const [width, height] of [[390, 664], [844, 390]]) {
      await fifth.size(width, height);
      await fifth.wait(400);
      await fifth.shot("10-every-noise");
    }
    await fifth.size(390, 844);
    await fifth.freeze(false);
    await fifth.change((s) => { s.stir = 0; });
    await fifth.down();
    await fifth.ticks(8);
    await fifth.freeze(true);
    await fifth.shot("7b-noon-5-creeping-under-every-noise");
    await fifth.up();
    await fifth.freeze(false);
    await fifth.change(NEAR_GATE);
    await fifth.ticks(1);
    await fifth.freeze(true);
    await fifth.wait(900);
    await fifth.shot("8-noon-5-near-the-gate-noise-ending");
    await fifth.size(360, 640);
    await fifth.freeze(false);
    await fifth.change((s) => { s.stir = 0; s.timeLeft = 3; });
    await fifth.until((s) => s.ended == "time");
    await fifth.wait(1500);
    await fifth.shot("12-time-is-over-near-the-gate");
    await fifth.close();
  };
  const thirdNoon = async () => {
    const third = await open(390, 844, { noon: 3 });
    await third.start();
    await third.ticks(4);
    for (const [width, height] of [[844, 390], [360, 640], [1280, 800]]) {
      await third.size(width, height);
      await third.wait(400);
      await third.shot("9-noon-3");
    }
    await third.size(390, 844);
    await third.change((s) => {
      s.pos = s.tiles.indexOf("creak") * 60 + 30;
      s.stir = 0;
      for (const c of s.covers) Object.assign(c, { left: 300, off: 0, warn: 0 });
    });
    await third.down();
    await third.ticks(2);
    await third.freeze(true);
    await third.wait(900);
    await third.shot("11-on-a-loose-tile");
    await third.up();
    await third.close();
  };
  const framed = async (lang) => {
    const around = await open(390, 844, { lang, noon: lang == "en" ? 5 : 1 });
    await around.start();
    if (lang == "en") {
      await around.change(MIDDLE);
      await around.ticks(6);
      await around.freeze(true);
      await around.shot("10-english-every-noise");
      await around.freeze(false);
    }
    await around.ticks(6);
    await around.page.click("#pause");
    await around.shown("#panel");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await around.size(width, height);
      await around.wait(300);
      await around.shot(`13-paused-${lang}`);
    }
    await around.size(390, 844);
    await around.page.click("#go");
    await around.change(QUIET);
    await around.change((s) => { s.stir = 960; s.score = 37; });
    await around.down();
    await around.until((s) => s.ended == "caught");
    await around.up();
    await around.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await around.size(width, height);
      await around.wait(300);
      await around.shot(`14-results-${lang}`);
    }
    await around.close();
  };
  const posed = async () => {
    const pose = await open(480, 480, { noon: 5 });
    await pose.start();
    await pose.change(MIDDLE);
    await pose.change((s) => { s.stir = 350; });
    await pose.down();
    await pose.ticks(8);
    await pose.freeze(true);
    await pose.wait(900);
    await pose.page.addStyleTag({ content: "main, #heard, #pause { visibility: hidden }" });
    await pose.cover();
    await pose.up();
    await pose.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(opening, thirdNoon, () => framed("vi")), lane(fifthNoon, () => framed("en"), posed)]);
}

async function checks(g, fail) {
  await g.change((s) => {
    for (const c of s.covers) Object.assign(c, { left: 900, off: 0, warn: 0 });
    s.stir = 0;
    s.pos = s.tiles.length * 60 - 8;
  });
  await g.down();
  await g.until((s) => s.noon == 2);
  await g.ticks(30);
  const pos = await g.page.evaluate(() => window.choi.state.pos);
  await g.up();
  if (pos != 0) fail(`the hold went on into the next noon: the child stands at ${pos} after 30 ticks with the button still down`);
}

async function lose(g) {
  await g.change(QUIET);
  await g.change((s) => { s.stir = 960; });
  await g.until((s) => s.ended == "caught");
}

module.exports = { pictures, play, far, card, score, still, free, lose, checks };
