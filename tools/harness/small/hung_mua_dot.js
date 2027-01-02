"use strict";

const GAME = "../../../pages/choi/client/games/hung_mua_dot";
const SOON = 400;
const SHARE = 0.7;
const ROUND_MS = 300000;
const POSE_MS = 30000;
const STORM = (s) => {
  const order = ["bucket", "mat", "basin", "pot", "bowl"];
  s.floor.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  s.floor.forEach((thing) => Object.assign(thing, { water: thing.kind == "mat" ? 0 : 1500, away: 0 }));
  Object.assign(s.floor[0], { water: 0, away: 90 });
  s.roof = [true, true, false, false, true];
  s.tick = 2600;
  s.wet = 4200;
  s.cat = { at: 4, left: 240, off: 0 };
  s.gust = { at: 0, left: 20 };
};
const WARNED = (s) => {
  s.gust = { at: s.roof.indexOf(true), left: 61 };
};
const DAWN = (s) => Object.assign(s, { tick: 4797, wet: 2500, score: 64 });
const FLOODED = (s) => {
  for (const thing of s.floor) thing.away = 150;
  s.wet = 1e6;
};

const far = (s) => s.tick >= 3900 && s.score >= 45;
const card = (s) => [s.score];
const score = 0;
const still = (s) => [s.roof, s.held];

async function places(g) {
  const { columnX, fingerX } = await import(`${GAME}/view.js`);
  const { width, height } = g.page.viewportSize();
  return [0, 1, 2, 3, 4].map((i) => [((columnX(i) / fingerX(width, width, height) + 1) / 2) * width, height * SHARE]);
}

async function lift(g, at) {
  await g.page.mouse.move(...at);
  await g.page.mouse.down();
}

async function drag(g, from, to) {
  await lift(g, from);
  await g.page.mouse.move(...to, { steps: 3 });
  await g.page.mouse.up();
}

async function twoFingers(g, from, to, other, staying) {
  const touch = await g.page.context().newCDPSession(g.page);
  const send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: Object.entries(points).map(([id, [x, y]]) => ({ x, y, id: Number(id) })) });
  await send("touchStart", { 0: from });
  await send("touchStart", { 0: from, 1: other });
  await send("touchMove", { 0: to, 1: [other[0] + 20, other[1]] });
  if (staying) {
    await send("touchEnd", { 0: to });
    await staying((place) => send("touchMove", { 1: place }));
  }
  await send("touchEnd", {});
  await touch.detach();
}

function wanted(s, pots) {
  const room = (i) => {
    const thing = s.floor[i];
    return thing.kind == "mat" ? -2 : thing.away ? -1 : pots[thing.kind].cap - thing.water;
  };
  const columns = [0, 1, 2, 3, 4];
  const [hole] = columns.filter((i) => !s.roof[i] && room(i) < SOON).sort((a, b) => room(a) - room(b));
  if (hole === undefined) return null;
  const least = room(hole) < 0 ? 0 : SOON;
  const [tile] = columns.filter((i) => s.roof[i] && s.cat.at != i && room(i) > least).sort((a, b) => room(b) - room(a));
  return tile === undefined ? null : [tile, hole];
}

async function play(g) {
  const at = await places(g);
  const { POTS } = await import(`${GAME}/rules.js`);
  for (let turn = 0; turn < 6000; turn++) {
    const state = await g.page.evaluate(() => window.choi.state);
    if (state.ended) break;
    const move = wanted(state, POTS);
    if (move) await drag(g, at[move[0]], at[move[1]]);
    await g.ticks(5);
  }
}

async function free(g) {
  const at = await places(g);
  await g.page.waitForFunction(() => parseInt(document.querySelector("#top > .chip").textContent, 10) > 0, null, { timeout: 60000, polling: 100 });
  for (let turn = 0; turn < 6; turn++) {
    await drag(g, at[turn % 5], at[(turn + 1) % 5]);
    await g.wait(300);
  }
  const wet = () => g.page.$eval("#meters .bar i", (fill) => parseFloat(fill.style.width));
  for (let turn = 0; turn < 10; turn++) {
    const before = await wet();
    await lift(g, at[turn % 5]);
    await g.wait(1000);
    if ((await wet()) > before) break;
    await g.up();
  }
  await g.page.waitForSelector("#card", { state: "visible", timeout: ROUND_MS });
}

async function lose(g) {
  await g.change(FLOODED);
  await g.until((s) => s.ended == "flood");
}

async function checks(g, fail) {
  const at = await places(g);
  const ready = (s) => {
    s.roof = [false, true, true, true, true];
    s.cat = { at: -1, left: 0, off: 9999 };
    s.tick = s.wet = 0;
  };
  const laid = (s) => s.roof[0] && !s.roof[3];
  const settled = async (what) => {
    await g.ticks(12);
    if (!(await g.change(laid))) fail(`${what} did not lay the fourth tile over the first hole`);
  };
  await g.change(ready);
  await drag(g, at[3], at[0]);
  await settled("a drag");
  await g.change(ready);
  await twoFingers(g, at[3], at[0], at[2]);
  await settled("a touch drag with a second finger down");
  await g.change(ready);
  await twoFingers(g, at[3], at[0], at[2], async (move) => {
    await settled("the first finger, lifted while the second stays down,");
    await move(at[4]);
    await g.ticks(6);
    if ((await g.change((s) => s.held)) != -1) fail("a second finger that stays down holds a tile");
  });
  await settled("the first of two fingers, after the second is lifted too,");
  await g.change(ready);
  await lift(g, at[3]);
  await g.page.keyboard.press("ArrowRight");
  await g.page.keyboard.press("Space");
  await g.page.mouse.move(...at[0], { steps: 3 });
  await g.page.mouse.up();
  await settled("a drag with keys pressed during it");
  await g.change(ready);
  await g.page.keyboard.press("ArrowRight");
  await g.page.keyboard.down("Space");
  for (let i = 0; i < 3; i++) await g.page.keyboard.press("ArrowLeft");
  await g.page.keyboard.up("Space");
  await settled("the arrows and Space");
  await g.change(ready);
  await lift(g, at[3]);
  await g.ticks(6);
  await g.page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await g.page.mouse.up();
  await g.page.click("#go");
  await g.ticks(6);
  if ((await g.change((s) => s.held)) != -1 || (await g.change(laid))) fail("a pause while a tile is held did not put it back");
}

const pose = (g, set, ticks) => g.page.evaluate(`(async () => {
  (${set})(window.choi.state);
  const from = window.choi.state.tick, until = performance.now() + ${POSE_MS};
  while (window.choi.state.tick < from + ${ticks}) {
    const { tick, ended } = window.choi.state;
    if (ended || window.choi.paused || performance.now() > until) throw new Error("hung_mua_dot: a posed picture waited for ${ticks} ticks and got " + (tick - from) + " (ended: " + (ended || "no") + ", paused: " + window.choi.paused + ")");
    await new Promise((done) => setTimeout(done, 5));
  }
  window.choi.frozen = true;
})()`);

async function pictures(first, open) {
  const opening = async () => {
    const at = await places(first);
    const [tile, hole] = await first.change((s) => {
      const gap = s.roof.indexOf(false);
      return [gap ? gap - 1 : 1, gap];
    });
    await lift(first, at[tile]);
    await first.page.mouse.move((at[tile][0] + at[hole][0]) / 2, at[tile][1]);
    await first.ticks(6);
    await first.shot("2-a-tile-in-the-hand");
    await first.page.mouse.move(...at[hole]);
    await first.page.mouse.up();
    await first.ticks(40);
    await first.shot("3-the-tile-laid");
    await lose(first);
    await first.shot("4-flooded");
    await first.wait(2500);
    await first.shot("5-flooded-later");
  };
  const storm = async () => {
    const page = await open(390, 844);
    await page.start();
    await pose(page, STORM, 4);
    for (const [width, height] of [[390, 844], [360, 640], [844, 390], [1280, 800], [820, 1180]]) {
      await page.size(width, height);
      await page.wait(1200);
      await page.shot("6-storm");
    }
    await page.close();
  };
  const tablet = async () => {
    const page = await open(1024, 768);
    await page.start();
    await pose(page, STORM, 4);
    for (const [width, height] of [[1024, 768], [768, 1024]]) {
      await page.size(width, height);
      await page.wait(1200);
      await page.shot("10-tablet");
    }
    await page.close();
  };
  const framed = async (lang) => {
    const page = await open(360, 640, { lang });
    await page.start();
    await pose(page, WARNED, 3);
    await page.shot(`7-warned-${lang}`);
    await page.freeze(false);
    await page.page.click("#pause");
    await page.shown("#panel");
    await page.shot(`8-paused-${lang}`);
    await page.page.click("#go");
    await page.change(DAWN);
    await page.until((s) => s.ended == "dawn");
    await page.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await page.size(width, height);
      await page.wait(600);
      await page.shot(`9-dawn-${lang}`);
    }
    await page.close();
  };
  const posed = async () => {
    const page = await open(800, 800);
    await page.start();
    await pose(page, STORM, 4);
    await page.wait(1500);
    await page.page.addStyleTag({ content: "main { visibility: hidden }" });
    await page.cover({ x: 0.04, y: 0.04, side: 0.92 });
    await page.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(opening, () => framed("vi"), tablet), lane(storm, () => framed("en"), posed)]);
}

module.exports = { pictures, play, far, card, score, still, free, lose, checks };
