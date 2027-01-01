"use strict";

const LINES = (s) => s.won[0] + s.won[1];
const far = (s) => LINES(s) >= 3 && s.score >= 10;
const card = (s) => [s.won.join(" : "), s.longest, s.score];
const still = (s) => [s.slips, s.score];

const MID_RALLY = (s) => {
  Object.assign(s, { pos: 500, rest: 0, took: -1, left: 2600, won: [2, 1], rally: 5, score: 31 });
  s.sides[0] = { act: "sharp", since: 9, deaf: 0 };
  s.sides[1] = { act: "", since: 90, deaf: 0 };
  s.waves = [{ at: 1500, way: -1, pace: 100, force: 2000, over: 0, lead: -99, chick: false }];
};
const COVER = (s) => {
  Object.assign(s, { pos: 500, rest: 0 });
  s.sides[0] = { act: "sharp", since: 9, deaf: 0 };
  s.waves = [{ at: 2600, way: -1, pace: 100, force: 2000, over: 0, lead: -99, chick: false }];
};
const DUCK_AND_WAVE = (s) => {
  Object.assign(s, { pos: -300, rest: 0, left: 2000, won: [1, 2] });
  s.sides = [0, 1].map(() => ({ act: "", since: 90, deaf: 0 }));
  s.waves = [
    { at: 2100, way: 1, pace: 48, force: 0, over: 0, lead: -99, chick: true },
    { at: -1800, way: -1, pace: 90, force: 1800, over: 0, lead: -99, chick: false },
  ];
};
const TWO_WAVES = (s) => {
  Object.assign(s, { pos: -900, rest: 0, won: [1, 1] });
  s.sides[0] = { act: "slip", since: 9, deaf: 1 };
  s.sides[1] = { act: "", since: 90, deaf: 0 };
  s.waves = [1, -1].map((way) => ({ at: way * 2300, way, pace: 80, force: 1600, over: 0, lead: -99, chick: false }));
};
const TAP_NOW = (s) => {
  Object.assign(s, { pos: 0, rest: 0 });
  s.sides = [0, 1].map(() => ({ act: "", since: 90, deaf: 0 }));
  s.waves = [{ at: 3650, way: 1, pace: 68, force: 1400, over: 0, lead: -99, chick: false }];
};
const YANKED = (s) => {
  Object.assign(s, { pos: 900, rest: 0, mud: [[-3300, -2600], [2600, 3300]] });
  s.sides[0] = { act: "heave", since: 50, deaf: 0 };
  s.sides[1] = { act: "yank", since: 9, deaf: 1 };
  s.waves = [];
};
const WAITING = (s) => !s.ended && !s.rest && !s.sides[0].deaf && s.waves.some((w) => !w.chick && w.way > 0 && 4200 - w.at <= Math.min(1000, 11 * (w.pace >> 1)));

async function play(g) {
  const until = Date.now() + 400000;
  while (Date.now() < until) {
    await g.page.waitForFunction(`window.choi.state.ended || ((${WAITING})(window.choi.state) && (window.choi.frozen = true))`, null, { timeout: 120000, polling: "raf" });
    if (await g.page.evaluate(() => window.choi.state.ended)) return;
    await g.page.keyboard.press("Space");
    await g.freeze(false);
    await g.ticks(1);
  }
  throw new Error("keo_co: the scripted round did not end in 400 seconds");
}

async function free(g, key = "KeyF") {
  const until = Date.now() + 400000;
  while (Date.now() < until) {
    if (await g.page.evaluate(() => !document.querySelector("#card").hidden)) return;
    await g.page.keyboard.press(key);
    await g.wait(560);
  }
  throw new Error("keo_co: the round without a seed did not end in 400 seconds");
}

async function pictures(first, open) {
  const sizes = [[390, 844], [360, 640], [844, 390], [1280, 800]];
  const opening = async () => {
    await first.until((s) => (s.waves.some((w) => w.way > 0 && w.at > 3700) || s.sides[0].act || s.sides[1].act) && (window.choi.frozen = true));
    await first.shot("2-first-wave");
    await first.change(TAP_NOW);
    await first.wait(500);
    await first.shot("2-tap-now");
    await first.change(MID_RALLY);
    await first.wait(500);
    await first.shot("3-a-wave-on-its-way");
    await first.change(YANKED);
    await first.wait(500);
    await first.shot("4-the-others-are-yanked");
  };
  const bouts = async (bout, set, name, lang, pair) => {
    const g = await open(390, 844, { bout, lang });
    if (pair) await g.page.click("#pick button:nth-child(2)");
    else await g.start();
    await g.ticks(4);
    await g.freeze(true);
    await g.change(set);
    for (const [width, height] of sizes) {
      await g.size(width, height);
      await g.wait(600);
      await g.shot(name);
    }
    await g.close();
  };
  const ends = async (lang) => {
    const g = await open(390, 844, { lang, bout: 2 });
    await g.start();
    await g.change((s) => { s.won = [3, 1]; s.score = 47; s.longest = 9; s.left = 3; });
    await g.shown("#card");
    for (const [width, height] of sizes) {
      await g.size(width, height);
      await g.wait(600);
      await g.shot(`9-results-${lang}`);
    }
    await g.close();
  };
  const facingEnds = async () => {
    const g = await open(390, 844, { bout: 5 });
    await g.page.click("#pick button:nth-child(2)");
    await g.ticks(4);
    await g.change((s) => { s.won = [2, 3]; s.longest = 9; s.left = 3; });
    await g.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640]]) {
      await g.size(width, height);
      await g.wait(600);
      await g.shot("10-results-for-two");
    }
    await g.close();
  };
  const posed = async () => {
    const g = await open(1600, 800, { bout: 5 });
    await g.start();
    await g.ticks(4);
    await g.freeze(true);
    await g.change(COVER);
    await g.wait(900);
    await g.page.addStyleTag({ content: "main, #pause, #shouts { visibility: hidden !important }" });
    await g.cover({ x: 0.024, y: 0.12, side: 0.8 });
    await g.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([
    lane(opening, facingEnds, () => bouts(2, MID_RALLY, "5-mud", "vi"), () => bouts(3, TWO_WAVES, "6-two-people-two-waves", "vi", true), posed),
    lane(() => bouts(5, DUCK_AND_WAVE, "7-rain", "en"), () => bouts(4, DUCK_AND_WAVE, "8-duckling-two-people", "en", true), () => ends("vi"), () => ends("en")),
  ]);
}

async function checks(g, fail, open) {
  await g.freeze(true);
  const both = await open(390, 844, {});
  await both.page.click("#pick button:nth-child(2)");
  await both.freeze(true);
  await both.change((s) => {
    s.sides = [0, 1].map(() => ({ act: "", since: 90, deaf: 0 }));
    Object.assign(s, { waves: [], rest: 0, pos: 0 });
  });
  await both.page.touchscreen.tap(195, 700);
  await both.page.touchscreen.tap(195, 260);
  const acts = await both.change((s) => s.sides.map((one) => one.act));
  if (String(acts) != "slip,slip") fail(`early taps of two people at the two short edges gave ${acts}, not a slip on each side`);
  await both.close();
  const pair = await open(390, 844, {}, false);
  await pair.page.click("#pick button:nth-child(2)");
  await free(pair, "KeyJ");
  const rows = await pair.card(), kept = await pair.kept("keo_co");
  if (rows.length != 2) fail(`the card of a two-person round has ${rows.length} rows, not 2: ${rows.join(", ")}`);
  if (kept !== null || (await pair.page.isVisible("#card .fresh"))) fail(`a two-person round kept or marked a best score (${kept})`);
  await pair.close();
  await g.freeze(false);
}

async function lose(g) {
  await g.change((s) => { Object.assign(s, { left: 3, won: [0, 2] }); });
  await g.until((s) => s.ended == "far");
}

module.exports = { pictures, play, far, card, score: 2, still, free, lose, checks, waiting: WAITING };
