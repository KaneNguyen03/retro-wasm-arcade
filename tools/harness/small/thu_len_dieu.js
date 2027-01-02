"use strict";

const SIZES = [[390, 844], [360, 640], [844, 390]];

const BUFFALO = (s) => Object.assign(s, { tick: 700, score: 60, pull: 7000, speed: 0, worn: 0, frays: 0, letters: [12000, 4500], passers: [{ kind: "buffalo", need: 5900, at: -18, hit: false }], gust: 900, next: 900 });
const SWALLOWS = (s) => Object.assign(s, { tick: 1800, score: 410, pull: 2800, speed: 0, worn: 0, frays: 0, letters: [13000, 6800, 600], passers: [{ kind: "swallows", need: 4000, at: -18, hit: false }], gust: 900, next: 900 });
const PAIR = (s) => Object.assign(s, { tick: 3500, score: 900, pull: 6900, speed: 0, worn: 0, frays: 1, letters: [15000, 8000, 1500], passers: [{ kind: "buffalo", need: 5600, at: 20, hit: false }, { kind: "swallows", need: 4200, at: 120, hit: false }], gust: 900, next: 900 });
const GUST = (s) => Object.assign(s, { tick: 2200, score: 560, pull: 8900, speed: 0, worn: 60, frays: 2, letters: [9000, 1000], passers: [], gust: -30, next: 900 });
const CALM = (s) => Object.assign(s, { pull: 5000, speed: 0, worn: 0, frays: 0, passers: [], gust: 900, next: 900 });
const TIGHT = (s) => Object.assign(s, { pull: 9900, speed: 0, worn: 60, passers: [], gust: 900, next: 900 });
const SLACK = (s) => Object.assign(s, { pull: 100, speed: 0, worn: 60, passers: [], gust: 900, next: 900 });
const LAST_HIT = (s) => Object.assign(s, { tick: 2600, score: 640, pull: 5000, speed: 0, worn: 0, frays: 2, passers: [{ kind: "buffalo", need: 6400, at: 3, hit: false }], gust: 900, next: 900 });
const DUSK = (s) => Object.assign(s, { tick: 4796, score: 1240, pull: 6000, speed: 0, worn: 0, frays: 1, passers: [], gust: 900, next: 900 });

const far = (s) => s.flock && s.score >= 200;
const card = (s) => [s.score];
const still = (s) => [s.frays, s.score];

const PLAYED = 1500;
const wants = (s) => {
  const next = s.passers.find((p) => p.at > -40 && !p.hit);
  const goal = !next ? 6600 : next.need + (next.kind == "buffalo" ? 1500 : -1500);
  return s.tick >= PLAYED || s.pull + s.speed * 18 < goal;
};

async function steer(g, read) {
  let held = false;
  for (let turn = 0; turn < 3000; turn++) {
    const want = await read();
    if (want === null) break;
    if (want != held) await (want ? g.down() : g.up());
    held = want;
    await g.wait(40);
  }
  await g.up();
}

const play = (g) => steer(g, async () => {
  const state = await g.page.evaluate(() => window.choi.state);
  return state.ended ? null : wants(state);
});

const free = (g) => steer(g, async () => {
  const seen = await g.page.evaluate(() => {
    const mark = document.querySelector("#top .mark"), middle = (node) => {
      const { left, width } = node.getBoundingClientRect();
      return left + width / 2;
    };
    return {
      over: !document.querySelector("#card").hidden,
      score: parseInt(document.querySelector("#top .chip").textContent, 10) || 0,
      slack: middle(mark) < middle(mark.parentElement),
    };
  });
  if (seen.over) return null;
  return seen.score > 0 || seen.slack;
});

async function lose(g) {
  await g.change(TIGHT);
  await g.until((s) => s.ended == "snap");
}

async function pictures(first, open) {
  const posed = async (g, pose, name, sizes = [[390, 844]]) => {
    await g.freeze(true);
    await g.change(pose);
    for (const [width, height] of sizes) {
      await g.size(width, height);
      await g.wait(900);
      await g.shot(name);
    }
  };
  const ending = async (g, pose, end, name) => {
    await g.change(pose);
    await g.freeze(false);
    await g.until(end);
    await g.shot(`${name}-at-once`);
    await g.shown("#card");
    await g.wait(1500);
    await g.shot(name);
  };
  const round = async () => {
    await posed(first, BUFFALO, "2-buffalo-under-the-string", [[390, 844], [360, 640], [844, 390], [1280, 800]]);
    await posed(first, SWALLOWS, "3-swallows-over-the-string", SIZES);
    await posed(first, GUST, "4-gust-and-a-tight-string", SIZES);
    await posed(first, PAIR, "5-a-pair-coming", SIZES);
    await first.size(390, 844);
    await ending(first, LAST_HIT, (s) => s.ended == "cut", "6-cut");
  };
  const ends = async () => {
    for (const [pose, end, name] of [[SLACK, (s) => s.ended == "fall", "7-fallen"], [DUSK, (s) => s.ended == "dusk", "8-dusk"]]) {
      const g = await open(360, 640);
      await g.start();
      await ending(g, pose, end, name);
      await g.close();
    }
  };
  const framed = async (lang) => {
    const g = await open(390, 844, { lang });
    await g.start();
    await g.change(CALM);
    await g.page.click("#pause");
    await g.shown("#panel");
    for (const [width, height] of SIZES) {
      await g.size(width, height);
      await g.wait(300);
      await g.shot(`9-paused-${lang}`);
    }
    await g.size(390, 844);
    await g.page.click("#go");
    await posed(g, SWALLOWS, `10-hint-${lang}`, SIZES);
    await g.change(DUSK);
    await g.freeze(false);
    await g.shown("#card");
    for (const [width, height] of SIZES) {
      await g.size(width, height);
      await g.wait(300);
      await g.shot(`11-results-${lang}`);
    }
    await g.close();
  };
  const covered = async () => {
    const g = await open(600, 600);
    await g.start();
    await g.freeze(true);
    await g.change(BUFFALO);
    await g.wait(900);
    await g.page.addStyleTag({ content: "main, #pause { visibility: hidden }" });
    await g.cover({ x: 0.1, y: 0.17, side: 0.8 });
    await g.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(round, covered), lane(ends, () => framed("vi"), () => framed("en"))]);
}

async function checks(g, fail) {
  const speed = () => g.page.evaluate(() => window.choi.state.speed);
  await g.again();
  await g.down();
  await g.until((s) => s.tick >= 30);
  const first = await speed();
  if (first <= 0) fail(`the touch that started the round is still down after 30 ticks, and the string moves at ${first}`);
  await g.change(CALM);
  await g.page.keyboard.press("Escape");
  await g.shown("#panel");
  await g.up();
  await g.page.click("#go");
  await g.ticks(30);
  const after = await speed();
  if (after >= 0) fail(`nothing is pressed 30 ticks after "go on", and the string moves at ${after}`);
  await g.change(CALM);
}

module.exports = { pictures, play, far, card, score: 0, still, free, lose, checks };
