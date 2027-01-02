"use strict";

const SIZES = [[390, 844], [360, 640], [844, 390], [1280, 800]];

const ALL = (s) => {
  s.verse = 5;
  s.line = [0, 1, 2, 3].map((id) => ({ id, kind: "kid", in: true }));
  s.line.push({ id: 4, kind: "dog", in: true });
  Object.assign(s, { tick: 3700, rest: 0, period: 56, score: 318, chain: 14, longest: 14, speed: 640 });
};
const SEATED = (s) => { s.timing = [0, 4, -4, 2, 4]; };
const UNDER = (s) => Object.assign(s, { beat: 27, angle: 17300 });
const OVER = (s) => Object.assign(s, { beat: 2, angle: 800 });
const FRONT = (s) => Object.assign(s, { beat: 16, angle: 10200 });
const TWO = (s) => {
  for (const friend of s.line) friend.in = friend.id < 2;
  Object.assign(s, { verse: 2, rest: 0, period: 70, chain: 3, longest: 3, score: 7, speed: 500, beat: 36, angle: 17600 });
};
const CAUGHT = (s) => Object.assign(s, { beat: 4, angle: 17700, speed: 400 });
const DRUM = (s) => Object.assign(s, { tick: 4497, score: 236, longest: 27, chain: 9, rest: 0 });

const far = (s) => s.longest >= 4 && s.score >= 12;
const card = (s) => [s.score, s.longest];
const still = (s) => [s.score, s.trips];
const wants = (s) => {
  const late = s.line.filter((friend) => friend.in && friend.kind == "kid").map((friend) => (Math.min(4 + 2 * (s.round + s.verse - 1), 14) * s.timing[friend.id]) / 4);
  const ahead = s.angle / 36000 - s.beat / s.period + (Math.max(...late) + Math.min(...late)) / 200;
  return s.rest == 0 && ahead - Math.round(ahead) + (s.speed - 36000 / s.period) / 6000 < 0;
};

async function play(g) {
  let held = false;
  for (let turn = 0; turn < 6000; turn++) {
    const state = await g.page.evaluate(() => window.choi.state);
    if (state.ended || far(state)) break;
    const want = wants(state);
    if (want != held) await (want ? g.down() : g.up());
    held = want;
    await g.wait(15);
  }
  await g.up();
  await g.change((s) => { s.tick = Math.max(s.tick, 4497); });
  await g.until((s) => s.ended);
}

const SKIP = async (frames) => {
  const ask = window.requestAnimationFrame.bind(window), time = performance.now.bind(performance), gl = WebGL2RenderingContext.prototype;
  const draws = Object.fromEntries(["drawElements", "drawArrays"].map((name) => [name, gl[name]])), over = () => !document.querySelector("#card").hidden;
  let skipped = 0, kept = [];
  performance.now = () => time() + skipped;
  window.requestAnimationFrame = (one) => (kept ? kept.push(one) : ask((at) => one(at + skipped)));
  await new Promise((done) => ask(() => ask(done)));
  for (const name in draws) gl[name] = () => {};
  for (let frame = 0; frame < frames && !over(); frame++) {
    const due = kept;
    kept = [];
    skipped += 100;
    for (const one of due) one(performance.now());
  }
  Object.assign(gl, draws);
  const due = kept;
  kept = null;
  for (const one of due) window.requestAnimationFrame(one);
  return over();
};

async function free(g) {
  if (!(await g.page.evaluate(SKIP, 1000))) throw new Error("nhay_day: the round without a seed did not end within 1000 frames of 100 ms");
}

async function lose(g) {
  await g.change(DRUM);
  await g.until((s) => s.ended == "drum");
}

async function pictures(first, open) {
  const posed = async (g, pose, name, sizes = [[390, 844]]) => {
    await g.freeze(true);
    await g.change(SEATED);
    await g.change(pose);
    for (const [width, height] of sizes) {
      await g.size(width, height);
      await g.wait(900);
      await g.shot(name);
    }
  };
  const round = async () => {
    await posed(first, TWO, "2-two-friends-in");
    await first.freeze(false);
    await first.until((s) => s.chain == 4);
    await first.ticks(6);
    await first.freeze(true);
    await first.shot("3-a-friend-jumps-in");
    await first.change(CAUGHT);
    await first.freeze(false);
    await first.until((s) => s.trips > 0);
    await first.ticks(6);
    await first.freeze(true);
    await first.shot("4-the-rope-is-caught");
  };
  const fifth = async () => {
    const g = await open(390, 844, { round: 5 });
    await g.start();
    await g.freeze(true);
    await g.change(ALL);
    await posed(g, UNDER, "5-everyone-in-the-air", SIZES);
    await posed(g, OVER, "6-rope-over", SIZES.slice(0, 3));
    await posed(g, FRONT, "7-rope-in-front", SIZES.slice(0, 3));
    await g.close();
  };
  const framed = async (lang) => {
    const g = await open(390, 844, { lang });
    await g.start();
    await g.ticks(4);
    await g.page.click("#pause");
    await g.shown("#panel");
    for (const [width, height] of SIZES.slice(0, 3)) {
      await g.size(width, height);
      await g.wait(300);
      await g.shot(`8-paused-${lang}`);
    }
    await g.page.click("#go");
    await g.freeze(true);
    await g.change(TWO);
    await posed(g, (s) => { s.longest = 4; }, `9-hint-${lang}`, SIZES.slice(0, 3));
    await g.change(DRUM);
    await g.freeze(false);
    await g.shown("#card");
    for (const [width, height] of SIZES.slice(0, 3)) {
      await g.size(width, height);
      await g.wait(300);
      await g.shot(`10-results-${lang}`);
    }
    await g.close();
  };
  const covered = async () => {
    const g = await open(900, 900, { round: 5 });
    await g.start();
    await g.freeze(true);
    await g.change(SEATED);
    await g.change(ALL);
    await g.change(UNDER);
    await g.wait(900);
    await g.page.addStyleTag({ content: "main, #pause { visibility: hidden }" });
    await g.cover({ x: 0.04, y: 0.04, side: 0.95 });
    await g.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(round, () => framed("vi")), lane(fifth, covered, () => framed("en"))]);
}

const FASTEST = (s) => Object.assign(s, { rest: 0, trips: 0, beat: 36, angle: 18000, speed: 1000 });
const SLOWEST = (s) => Object.assign(s, { rest: 0, trips: 0, beat: 36, angle: 18000, speed: 400 });
async function turning(g, from) {
  for (let tries = 0; tries < 10; tries++) {
    await g.change(from);
    await g.ticks(6);
    const { speed, rest, trips } = await g.page.evaluate(() => window.choi.state);
    if (!rest && !trips) return speed;
  }
  throw new Error("nhay_day: the rope was caught before its speed was read, ten times over");
}

async function checks(g, fail) {
  await g.down();
  const held = await turning(g, SLOWEST);
  if (!(held > 400)) fail(`the finger is down for 6 ticks, and the rope turns at ${held}`);
  await g.page.keyboard.press("Escape");
  await g.shown("#panel");
  await g.up();
  await g.page.click("#go");
  const after = await turning(g, FASTEST);
  if (!(after < 1000)) fail(`nothing is pressed after "go on", and the rope turns at ${after}`);
  await g.page.keyboard.down("Space");
  const keyed = await turning(g, SLOWEST);
  await g.page.keyboard.up("Space");
  if (!(keyed > 400)) fail(`Space is down for 6 ticks, and the rope turns at ${keyed}`);
}

module.exports = { pictures, play, far, card, score: 0, still, free, lose, checks };
