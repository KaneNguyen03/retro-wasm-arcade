"use strict";

const ROUND_MS = 300000;
const SPOTS = [[500, 3450], [1600, 3500], [2550, 3250], [420, 2050], [1650, 2350], [2150, 1900], [1750, 1350], [2500, 1150]].map(([x, y]) => ({ x, y }));
const TOUR = [[750, 3350], [1850, 3400], [2350, 3050], [2400, 2200], [1850, 2200], [1450, 2200], [650, 2150], [1550, 1500], [1950, 1300], [2350, 1300]].map(([x, y]) => ({ x, y }));
const NIGHT = 4500;
const HUNT = (s) => {
  const fly = (id, kind, x, y, mood) => ({ id, kind, x, y, tx: 1500, ty: 2500, mood, thirst: 900, seen: 0, keen: 400, tired: 0, drawn: 0, lost: 0, bored: 0, left: 40 });
  Object.assign(s, { tick: 2400, score: 23, caught: 9, sleep: 6000, made: 9, due: 1e6, mothDue: 1e6 });
  Object.assign(s.gecko, { at: 4, from: 4, run: 0, chew: 0, wary: 0, streak: 1, hot: 90 });
  s.bugs = [fly(0, "mosquito", 1080, 1960, "follow"), fly(1, "tiger", 1330, 1760, "follow"), fly(2, "mosquito", 2350, 3000, "roam"), fly(3, "moth", 900, 1700, "follow")];
};
const TIRING = (s) => {
  const fly = (id, x, y, mood, keen, bored) => ({ id, kind: "mosquito", x, y, tx: 1500, ty: 2500, mood, thirst: 900, seen: 0, keen, tired: 0, drawn: 0, lost: 0, bored, left: 0 });
  s.bugs = [fly(0, 1000, 1900, "follow", 480, 0), fly(1, 1340, 1900, "follow", 20, 0), fly(2, 500, 3200, "roam", 480, 0), fly(3, 2500, 3200, "roam", 240, 100)];
};
const EATING = (s) => {
  const fly = (id, kind, x, y) => ({ id, kind, x, y, tx: 1500, ty: 2500, mood: "follow", thirst: 900, seen: 0, keen: 400, tired: 0, drawn: 0, lost: 0, bored: 0, left: 0 });
  Object.assign(s, { score: 25, caught: 10 });
  Object.assign(s.gecko, { at: 4, from: 4, run: 0, chew: 29, whole: 36, x: 1390, y: 2130, streak: 2, hot: 139 });
  s.bugs = [fly(1, "tiger", 1100, 2150)];
};
const BITING = (s) => {
  s.bugs = [{ id: 0, kind: "mosquito", x: 700, y: 330, tx: 700, ty: 330, mood: "land", thirst: 0, seen: 0, keen: 480, tired: 0, drawn: 0, lost: 0, bored: 0, left: 50 }, { id: 1, kind: "mosquito", x: 1700, y: 1400, tx: 700, ty: 330, mood: "dive", thirst: 0, seen: 0, keen: 480, tired: 0, drawn: 0, lost: 0, bored: 0, left: 0 }];
  Object.assign(s, { sleep: 3000, due: 1e6 });
};
const biter = (id, more) => ({ id, kind: "mosquito", x: 700, y: 330, tx: 700, ty: 330, mood: "land", thirst: 0, seen: 0, keen: 480, tired: 1, drawn: 1, lost: 0, bored: 0, left: 50, ...more });
const TIRED_BITERS = [biter(0, { bored: 90 }), biter(1, { x: 1700, y: 1400, mood: "dive", bored: 90 }), biter(2, { x: 2400, y: 2500, mood: "dive" })];
const PULLED = [0, 1, 2, 3].map((id) => biter(id, { seen: -45 * id, left: 10000 }));
const EARLY = (s) => Object.assign(s, { tick: 20 });
const DAWN = (s) => Object.assign(s, { tick: 4496, sleep: 6000, score: 41, caught: 17 });
const LAST = (s) => Object.assign(s, { sleep: 0 });

const far = (s) => s.caught >= 5 && s.tick >= 1800;
const card = (s) => [s.round, s.caught, s.score];
const score = 2;
const still = (s) => [s.score, s.caught, s.beam];

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const toward = (from, to, most) => {
  const share = Math.min(1, most / (gap(from, to) || 1));
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
};

async function torch(g) {
  const { onPage } = await import("../../../pages/choi/client/games/bat_muoi/view.js");
  const lift = await g.page.evaluate(() => (matchMedia("(pointer: coarse)").matches ? 44 : 0));
  const at = (point) => {
    const { width, height } = g.page.viewportSize(), [x, y] = onPage(point, width, height);
    return [x, y + lift];
  };
  return {
    at,
    move: (point) => g.page.mouse.move(...at(point)),
    async on(point) {
      await g.page.mouse.move(...at(point));
      await g.page.mouse.down();
    },
    off: () => g.page.mouse.up(),
  };
}

async function play(g) {
  const light = await torch(g);
  let beam = { x: 1500, y: 2000 }, tick = 0;
  await light.on(beam);
  for (const began = Date.now(); Date.now() - began < ROUND_MS;) {
    const state = await g.page.evaluate(() => window.choi.state);
    if (state.ended) break;
    const passed = Math.max(1, state.tick - tick), gecko = SPOTS[state.gecko.at];
    tick = state.tick;
    const prey = state.bugs.filter((bug) => bug.kind != "moth" && !bug.bored);
    if (prey.some((bug) => bug.mood == "follow" && gap(bug, beam) < 560)) beam = toward(beam, gecko, Math.min(15 * passed, 300, Math.max(0, gap(beam, gecko) - 260)));
    else {
      const next = prey.find((bug) => bug.mood == "dive" || bug.mood == "land") || prey.sort((a, b) => gap(a, gecko) - gap(b, gecko))[0];
      if (next) beam = { x: next.x, y: next.y };
    }
    await light.move(beam);
    await g.wait(25);
  }
  await light.off();
}

async function free(g) {
  const seen = () => g.page.evaluate(() => ({
    over: !document.querySelector("#card").hidden,
    score: parseInt(document.querySelector("#top > .chip").textContent, 10) || 0,
    left: parseFloat(document.querySelectorAll("#meters .bar i")[1].style.width) / 100,
  }));
  const light = await torch(g);
  for (const began = Date.now(); Date.now() - began < ROUND_MS;) {
    let beam = { x: 1500, y: 2000 }, leg = 0, tick = 0, now = await seen();
    await light.on(beam);
    while (!now.over && Date.now() - began < ROUND_MS) {
      const run = NIGHT * (1 - now.left);
      for (let pace = 16 * Math.max(0, run - tick); pace > 0;) {
        const far = gap(beam, TOUR[leg]);
        beam = toward(beam, TOUR[leg], pace);
        if (far <= pace) leg = (leg + 1) % TOUR.length;
        pace -= Math.max(far, 1);
      }
      tick = run;
      await light.move(beam);
      await g.wait(25);
      now = await seen();
    }
    await light.off();
    if (!now.over) throw new Error("the round without a seed did not end in time");
    if (now.score > 0) return;
    await g.page.click("#again");
    await g.page.waitForFunction(() => parseFloat(document.querySelectorAll("#meters .bar i")[1].style.width) > 90);
  }
}

async function lose(g) {
  await g.change(LAST);
  await g.until((s) => s.ended == "awake");
}

async function checks(g, fail) {
  const light = await torch(g);
  const alone = (s) => {
    s.gecko.at = s.gecko.from = 4;
    Object.assign(s, { due: 1e6, sleep: 9000 });
    Object.assign(s.gecko, { run: 0, chew: 0, hot: 0, wary: 0 });
    s.bugs = [{ id: 0, kind: "mosquito", x: 1000, y: 2350, tx: 400, ty: 2350, mood: "roam", thirst: 9000, seen: 0, keen: 1e6, tired: 0, drawn: 0, lost: 0, bored: 0, left: 0 }];
  };
  await light.on({ x: 1000, y: 2350 });
  await g.change(alone);
  await g.until((s) => s.bugs[0].mood == "follow");
  await light.move({ x: 1380, y: 2350 });
  await g.until((s) => s.caught == 1 || s.tick > 1200);
  if ((await g.change((s) => s.caught)) != 1) fail("a mosquito led beside the gecko by a drag was not eaten");
  await light.off();
  await g.ticks(2);
  if (await g.change((s) => s.beam.on)) fail("the torch stayed on after the finger was lifted");
  await g.page.keyboard.press("Space");
  await g.ticks(2);
  const before = await g.change((s) => s.beam);
  await g.page.keyboard.down("ArrowRight");
  await g.ticks(12);
  await g.page.keyboard.up("ArrowRight");
  const after = await g.change((s) => s.beam);
  if (!before.on || !(after.x > before.x + 90)) fail(`Space and the right arrow moved the torch from ${JSON.stringify(before)} to ${JSON.stringify(after)}`);
  await g.page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await g.page.click("#go");
  await g.ticks(3);
  const kept = await g.change((s) => s.beam);
  if (JSON.stringify(kept) != JSON.stringify(after)) fail(`a pause changed the torch from ${JSON.stringify(after)} to ${JSON.stringify(kept)}`);
  await lose(g);
  await g.shown("#card");
  await g.page.click("#again");
  await g.ticks(3);
  const again = JSON.stringify(await g.change((s) => s.beam));
  if (again != '{"on":false,"x":1500,"y":1950}') fail(`"play again" began with the torch at ${again}`);
}

async function pictures(first, open) {
  const posed = async (g, pose, beam, name, sizes) => {
    await g.freeze(true);
    await g.change(pose);
    for (const [width, height] of sizes) {
      await g.size(width, height);
      const light = await torch(g);
      await light.on(beam);
      await g.wait(1200);
      await g.shot(name);
      await light.off();
    }
    await g.freeze(false);
  };
  const SIZES = [[390, 844], [360, 640], [844, 390], [1280, 800], [820, 1180]];
  const opening = async () => {
    await first.ticks(80);
    await first.shot("2-dark-with-a-ripple");
    await posed(first, HUNT, { x: 1180, y: 1900 }, "3-two-in-the-light", [[390, 844]]);
    await posed(first, TIRING, { x: 1180, y: 1900 }, "3b-fresh-left-tired-right", [[390, 844]]);
    await posed(first, EATING, { x: 1300, y: 2150 }, "4-the-tongue", [[390, 844]]);
    await posed(first, BITING, { x: 2300, y: 2400 }, "5-about-to-bite", [[390, 844]]);
    await first.freeze(true);
    await first.page.evaluate((bugs) => { window.choi.state.bugs = bugs; }, TIRED_BITERS);
    await posed(first, (s) => s.tick, { x: 2300, y: 3300 }, "5b-two-biters-tired-of-the-light", [[390, 844]]);
    await lose(first);
    await first.shown("#card");
    await first.wait(1500);
    await first.shot("6-awake");
  };
  const nights = async () => {
    const page = await open(390, 844, { round: 4 });
    await page.start();
    await page.freeze(true);
    await page.change(EARLY);
    await page.shot("7-the-fan-is-new");
    await posed(page, (s) => {
      const fly = (id, kind, x, y, mood) => ({ id, kind, x, y, tx: 1500, ty: 2500, mood, thirst: 900, seen: 0, keen: 400, tired: 0, drawn: 0, lost: 0, bored: 0, left: 40 });
      Object.assign(s, { tick: 2580, score: 23, caught: 9, sleep: 6000 });
      Object.assign(s.gecko, { at: 4, from: 4, run: 0, chew: 0 });
      s.bugs = [fly(0, "mosquito", 1080, 1960, "follow"), fly(1, "tiger", 1330, 1760, "follow"), fly(2, "mosquito", 2350, 3000, "roam"), fly(3, "moth", 900, 1700, "follow")];
    }, { x: 1180, y: 1900 }, "8-the-fan-blows", SIZES);
    await page.close();
  };
  const framed = async (lang) => {
    const page = await open(360, 640, { lang, round: 2 });
    await page.shot(`9-start-${lang}`);
    await page.start();
    await page.freeze(true);
    await page.change(EARLY);
    await page.shot(`10-new-tonight-${lang}`);
    const light = await torch(page);
    await light.on({ x: 1080, y: 330 });
    await page.page.evaluate((bugs) => { window.choi.state.bugs = bugs; }, PULLED);
    await page.freeze(false);
    await page.page.waitForFunction(() => document.querySelector("#words p[role]").textContent, null, { timeout: 20000 });
    await page.shot(`10b-pulled-off-again-${lang}`);
    await light.off();
    await page.freeze(true);
    await page.change((s) => Object.assign(s, { tick: 60, bugs: [] }));
    await page.page.waitForFunction(() => !document.querySelector("#words p[role]").textContent, null, { timeout: 20000 });
    await page.page.click("#pause");
    await page.shown("#panel");
    await page.shot(`11-paused-${lang}`);
    await page.page.click("#go");
    await page.freeze(false);
    await page.change(DAWN);
    await page.until((s) => s.ended == "dawn");
    await page.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await page.size(width, height);
      await page.wait(600);
      await page.shot(`12-dawn-${lang}`);
    }
    await page.close();
  };
  const cover = async () => {
    const page = await open(800, 800);
    await page.start();
    await page.freeze(true);
    await page.change(HUNT);
    await page.change((s) => {
      s.tick = 4200;
      Object.assign(s.gecko, { chew: 29, whole: 36, x: 1330, y: 1960 });
      Object.assign(s.bugs[0], { x: 1290, y: 1900 });
      Object.assign(s.bugs[1], { x: 980, y: 1830 });
      s.bugs.splice(3, 1);
    });
    const light = await torch(page);
    await light.on({ x: 1180, y: 1900 });
    await page.wait(1500);
    await page.page.addStyleTag({ content: "main { visibility: hidden }" });
    await page.cover({ x: 0.17, y: 0.3, side: 0.66 });
    await page.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(opening, () => framed("vi")), lane(nights, () => framed("en"), cover)]);
}

module.exports = { pictures, play, far, card, score, still, free, lose, checks };
