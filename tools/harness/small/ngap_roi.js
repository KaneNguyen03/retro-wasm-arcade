"use strict";

const METRE = 6000, CELL = 8 * METRE, LOOK = [0, 15, 30, 45, 60];

const depth = (s, pos) => {
  const at = Math.floor(pos / CELL), part = (pos % CELL) / CELL;
  return s.cells[at] * (1 - part) + s.cells[at + 1] * part + s.tide;
};
const hold = (s) => {
  const deep = Math.max(0, Math.max(...LOOK.map((ticks) => depth(s, s.pos + ticks * s.speed))) - 100);
  const near = s.things.some((t) => t.kind != "truck" && t.at > s.pos && t.at - s.pos < 16 * METRE);
  const high = 1000 - 2.6 * deep, low = 0.7 * deep + (s.wave > 0 ? 250 : 0);
  return s.speed < Math.max(Math.min(high - 220, near ? 280 : 700), Math.min(low + 60, high - 60));
};
const far = (s) => s.street >= 2;
const card = (s) => [s.street, s.score];
const still = (s) => {
  let { pos, speed } = s;
  while (speed > 0) {
    speed = Math.max(speed - 8, 0);
    pos += speed;
  }
  return pos;
};

const SCENE = (s) => {
  s.pos = 3 * 480000;
  const [hole, walker] = s.things.slice(s.next);
  Object.assign(hole, { kind: "hole", at: s.pos + 7 * 6000 });
  Object.assign(walker, { kind: "walker", at: s.pos + 4 * 6000 });
  Object.assign(s, { speed: 600, wave: 105, stall: 200, soak: 350 });
};
const BESIDE = (s) => {
  Object.assign(s, { speed: 600, wave: 45, swell: 140, stall: 650, soak: 0 });
};
const SPLASHED = (s) => {
  Object.assign(s.things[s.next], { kind: "walker", at: s.pos + 1 });
  Object.assign(s, { speed: 600, stall: 0, soak: 0 });
};
const SPLASH_SEEN = (s) => {
  const walker = s.things[s.next - 1];
  if (walker?.met != "splash") return false;
  window.choi.frozen = true;
  Object.assign(s, { pos: 3 * 480000, speed: 600, stall: 0, soak: 0 });
  walker.at = s.pos - 3000;
  return true;
};
const DROWNING = (s) => {
  s.cells = s.cells.map(() => 285);
  Object.assign(s, { speed: 1000, soak: 990, stall: 0, wave: 0, swell: 0 });
};
const STALLING = (s) => {
  s.cells = s.cells.map(() => 285);
  Object.assign(s, { speed: 0, soak: 0, stall: 960, wave: 0, swell: 0 });
};

async function play(g) {
  let held = false;
  for (let turn = 0; turn < 6000; turn++) {
    const state = await g.page.evaluate(() => window.choi.state);
    if (state.ended) break;
    const want = state.street > 1 || hold(state);
    if (want != held) await (want ? g.down() : g.up());
    held = want;
    await g.wait(60);
  }
  await g.up();
}

async function free(g) {
  for (let turn = 0; turn < 4; turn++) {
    await g.down();
    await g.wait(900);
    await g.up();
    await g.wait(500);
  }
  await g.down();
}

async function lose(g) {
  await g.change(DROWNING);
  await g.until((s) => s.ended == "drowned");
}

async function pictures(first, open) {
  const opening = async () => {
    await first.down();
    await first.ticks(60);
    await first.freeze(true);
    await first.shot("2-riding-off");
    await first.up();
    await first.change(STALLING);
    await first.freeze(false);
    await first.until((s) => s.ended == "stalled");
    await first.shot("3-stalled");
    await first.wait(1500);
    await first.shot("4-stalled-later");
  };
  const fourth = async () => {
    const street = await open(390, 844, { street: 4 });
    await street.start();
    await street.freeze(true);
    await street.change(SCENE);
    for (const [width, height] of [[390, 844], [360, 640], [844, 390], [1280, 800]]) {
      await street.size(width, height);
      await street.wait(900);
      await street.shot("5-hole-walker-truck");
    }
    await street.size(390, 844);
    await street.change(BESIDE);
    await street.wait(600);
    await street.shot("6-in-the-wave");
    await street.change((s) => { s.wave = s.swell = 0; });
    await street.change(SPLASHED);
    await street.freeze(false);
    await street.until(SPLASH_SEEN);
    await street.shot("7-splashed-a-walker");
    await street.change((s) => Object.assign(s, { soak: 900 }));
    await street.wait(600);
    await street.shot("8-water-in-the-engine");
    await street.close();
  };
  const framed = async (lang) => {
    const around = await open(390, 844, { lang, street: 3 });
    await around.start();
    await around.page.click("#pause");
    await around.shown("#panel");
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await around.size(width, height);
      await around.wait(300);
      await around.shot(`9-paused-${lang}`);
    }
    await around.size(390, 844);
    await around.page.click("#go");
    await lose(around);
    await around.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await around.size(width, height);
      await around.wait(300);
      await around.shot(`10-results-${lang}`);
    }
    await around.close();
  };
  const posed = async () => {
    const pose = await open(480, 480, { street: 4 });
    await pose.start();
    await pose.freeze(true);
    await pose.change(SCENE);
    await pose.wait(900);
    await pose.page.addStyleTag({ content: "main { visibility: hidden }" });
    await pose.cover();
    await pose.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(opening, () => framed("vi")), lane(fourth, () => framed("en"), posed)]);
}

module.exports = { pictures, play, far, card, score: 1, still, free, lose };
