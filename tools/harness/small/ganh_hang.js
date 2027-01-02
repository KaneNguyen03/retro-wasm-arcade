"use strict";

const LEVEL = (s) => {
  Object.assign(s, { baskets: [["melon", "mango", "herb"], ["melon", "mango", "mango"]], slope: 0, cat: { side: 0, stays: 0 }, tipping: 0, sold: 0, spills: 0, walk: 0, wait: 9000, timeLeft: 3000, moved: null });
  s.queue.forEach((guest, i) => Object.assign(guest, { gives: false, good: ["mango", "melon", "herb", "mango"][i], count: 1, hurry: false, ground: 0, cat: -1 }));
};
const GIVES = (s) => {
  Object.assign(s.queue[0], { gives: true, good: "mango", count: 2 });
};
const STUCK = (s) => {
  s.baskets = [["melon", "melon"], ["herb"]];
  s.queue[0].good = "herb";
};
const TIPS = (s) => {
  s.baskets = [["melon", "melon", "melon", "mango"], ["herb", "mango"]];
};
const SLOPES = (s) => {
  s.slope = 2;
  s.queue[0].ground = 2;
  s.queue[2].ground = -2;
  s.queue[1].cat = 0;
};
const LATE = (s) => {
  Object.assign(s, { baskets: [["pineapple", "mango", "mango", "herb", "melon"], ["pineapple", "melon", "herb", "mango"]], cat: { side: 1, stays: 3 } });
  Object.assign(s.queue[0], { good: "mango", count: 2, hurry: true });
  Object.assign(s.queue[1], { good: "pineapple" });
};
const POSE = (s) => {
  s.baskets = [["melon", "mango", "herb", "mango", "pineapple"], ["pineapple", "mango", "melon", "herb", "melon"]];
  s.cat = { side: 0, stays: 3 };
  s.queue[0].good = "melon";
  s.queue[1].good = "pineapple";
};

const WALKING = (s) => {
  s.walk = 24;
  s.moved.tick = s.last.tick = s.tick - 12;
};
const FALLEN = (s) => {
  s.moved.tick = s.tick - 14;
};

const far = (s) => s.score >= 60;
const card = (s) => [s.sold, s.score];
const still = (s) => [s.sold, s.score, s.spills, s.baskets];

async function tap(g, side) {
  const { width, height } = g.page.viewportSize();
  await g.page.mouse.click(width * (side ? 0.8 : 0.2), height * 0.6);
}

async function play(g) {
  const { able, lean, WEIGHT } = await import("../../../pages/choi/client/games/ganh_hang/rules.js");
  for (let turn = 0; ; turn++) {
    const s = await g.page.evaluate(() => window.choi.state);
    if (s.ended) return;
    if (s.walk) {
      await g.ticks(s.walk);
      continue;
    }
    const [guest] = s.queue, by = (guest.gives ? 1 : -1) * WEIGHT[guest.good] * guest.count;
    const after = (side) => Math.abs(lean(s) + (side ? by : -by));
    const [side] = [0, 1].filter((one) => able(s, one)).sort((a, b) => after(a) - after(b));
    if (side !== undefined) {
      if (turn % 2) await g.page.keyboard.press(side ? "ArrowRight" : "ArrowLeft");
      else await tap(g, side);
    }
    await g.ticks(2);
  }
}

async function free(g) {
  for (let turn = 0; turn < 600 && !(await g.page.isVisible("#card")); turn++) {
    await tap(g, turn % 2);
    await g.wait(350);
  }
}

async function lose(g) {
  await g.change((s) => { s.timeLeft = 2; });
  await g.until((s) => s.ended == "closed");
}

async function checks(g, fail) {
  const state = () => g.page.evaluate(() => window.choi.state);
  for (const side of [0, 1]) {
    await g.change(LEVEL);
    const before = await state();
    await tap(g, side);
    await g.until((s) => s.sold == 1);
    const now = await state();
    if (now.baskets[side].length != before.baskets[side].length - 1 || now.baskets[1 - side].length != before.baskets[1 - side].length) fail(`a tap on side ${side} took the baskets from ${JSON.stringify(before.baskets)} to ${JSON.stringify(now.baskets)}`);
    if (now.score <= before.score) fail(`a sale from side ${side} left the score at ${now.score}`);
  }
  await g.change(LEVEL);
  await g.change(TIPS);
  await g.until((s) => s.spills > 0);
  const spilt = await state();
  if (spilt.baskets[0].length != 4 - spilt.spills) fail(`a tipped pole spilled, and ${spilt.baskets[0].length} goods are in the low basket`);
}

async function pictures(first, open) {
  const scene = async (g, name, ...changes) => {
    await g.freeze(false);
    for (const change of [LEVEL, ...changes]) await g.change(change);
    await g.ticks(3);
    await g.freeze(true);
    await g.wait(900);
    await g.shot(name);
  };
  const opening = async () => {
    await first.until((s) => s.walk == 0);
    await first.ticks(10);
    await first.shot("2-first-guest");
    await scene(first, "3-level");
    await first.freeze(false);
    await tap(first, 1);
    await first.until((s) => s.sold == 1);
    await first.freeze(true);
    await first.change(WALKING);
    await first.wait(900);
    await first.shot("4-sold");
    await first.freeze(false);
    await scene(first, "5-goods-handed-over", GIVES);
    await scene(first, "6-tipping", TIPS);
    await first.freeze(false);
    await first.until((s) => s.spills > 0);
    await first.freeze(true);
    await first.change(FALLEN);
    await first.wait(900);
    await first.shot("7-spilled");
    await first.freeze(false);
    for (const change of [null, GIVES]) {
      await first.change(LEVEL);
      if (change) await first.change(change);
      const { id } = await first.change((s) => s.queue[0]);
      await tap(first, 1);
      await first.page.waitForFunction((was) => window.choi.state.queue[0].id > was && !window.choi.state.walk, id);
    }
    await scene(first, "8-slope-and-cat-ahead", SLOPES);
    await scene(first, "8-no-tap-helps", STUCK);
    await scene(first, "9-late-round", LATE);
    for (const [width, height] of [[360, 640], [844, 390], [1280, 800]]) {
      await first.size(width, height);
      await first.wait(500);
      await first.shot("9-late-round");
    }
  };
  const framed = async (lang) => {
    const around = await open(390, 844, { lang, round: 5 });
    await around.start();
    await scene(around, `10-words-${lang}`, SLOPES, LATE);
    for (const [width, height] of [[360, 640], [844, 390]]) {
      await around.size(width, height);
      await around.wait(400);
      await around.shot(`10-words-${lang}`);
    }
    await around.size(390, 844);
    await around.page.click("#pause");
    await around.shown("#panel");
    await around.shot(`11-paused-${lang}`);
    await around.page.click("#go");
    await around.freeze(false);
    await around.change((s) => { Object.assign(s, { score: 146, sold: 24 }); });
    if (lang == "vi") await lose(around);
    else await around.change((s) => { Object.assign(s, { spills: 2, tipping: 200, baskets: [["melon", "melon", "mango", "mango"], []], slope: 0, cat: { side: 0, stays: 0 } }); });
    await around.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await around.size(width, height);
      await around.wait(300);
      await around.shot(`12-results-${lang}`);
    }
    await around.close();
  };
  const posed = async () => {
    const pose = await open(480, 480);
    await pose.start();
    await scene(pose, "13-pose", POSE);
    await pose.page.addStyleTag({ content: "main, #pause { visibility: hidden }" });
    await pose.cover();
    await pose.close();
  };
  await Promise.all([opening(), (async () => {
    await framed("vi");
    await framed("en");
    await posed();
  })()]);
}

module.exports = { pictures, play, far, card, score: 1, still, free, lose, checks };
