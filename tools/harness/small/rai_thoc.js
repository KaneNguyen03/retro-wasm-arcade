"use strict";

const SIDE = 5, PLOTS = 10;

const far = (s) => s.turns >= 6 && s.ended != "late";
const card = (s) => [s.barn[1], s.barn[0], s.eaten];
const still = (s) => [s.plots, s.barn, s.turns];

const look = (g) => g.page.evaluate(() => ({
  over: !document.querySelector("#card").hidden,
  mine: Number(document.querySelector(".meter span").textContent.match(/\d+$/)[0]),
  plots: [...document.querySelectorAll("#field .plot")].map((plot) => ({ n: Number(plot.textContent), free: !document.querySelector("#field").hidden && plot.getAttribute("aria-disabled") == "false" })),
}));

function best(plots) {
  const at = (i) => ((i % PLOTS) + PLOTS) % PLOTS;
  const moves = plots.flatMap(({ n, free }, from) => (free ? [1, -1].map((way) => {
    const sown = plots.map((plot) => plot.n);
    sown[from] = 0;
    for (let i = 1; i <= n; i++) sown[at(from + way * i)] += 1;
    const last = from + way * n;
    return { from, way, won: sown[at(last + way)] ? 0 : sown[at(last + 2 * way)] };
  }) : []));
  return moves.sort((a, b) => b.won - a.won)[0];
}

async function sow(g, { from, way }) {
  await g.page.click(`#field .plot:nth-child(${from + 1})`);
  await g.page.click(way > 0 ? "#field .right" : "#field .left");
  await g.page.waitForFunction(() => document.querySelector("#field").hidden || !document.querySelector("#field .plot[aria-disabled=false]"), null, { timeout: 20000 });
}

async function rounds(g, enough) {
  const until = Date.now() + 240000;
  while (Date.now() < until) {
    const now = await look(g), move = best(now.plots);
    if (now.over || (move && enough(now))) return;
    if (move) await sow(g, move);
    await g.wait(120);
  }
  throw new Error("rai_thoc: the round did not end in 240 seconds");
}

const play = (g) => rounds(g, () => false);

async function free(g) {
  let turns = 0;
  await rounds(g, ({ mine }) => turns++ >= 3 && mine > 0);
}

const BUSY = (s) => {
  s.plots = [3, 0, 6, 2, 5, 4, 0, 7, 1, 3];
  s.birds[0].at = 6;
  if (s.birds[1]) s.birds[1].at = 1;
  if (s.scare >= 0) s.scare = 8;
  s.barn = [9, 7];
  s.steps = 2;
};
const LAST_TURN = (s) => {
  s.beats = [];
  s.turns = 23;
  s.turn = 0;
  s.barn = [15, 9];
  s.beat = { kind: "rest", at: 0 };
  s.left = s.span = 2;
};

async function pictures(first, open) {
  const opening = async () => {
    await first.freeze(true);
    await first.shot("2-your-turn");
    await first.page.click("#field .plot:nth-child(3)");
    await first.wait(300);
    await first.shot("3-two-ways-and-the-hen");
    await first.freeze(false);
    await first.page.click("#field .right");
    await first.until((s) => (s.beat.kind == "drop" && s.hand <= 3) || !["think", "lift", "drop"].includes(s.beat.kind));
    await first.freeze(true);
    await first.shot("4-sowing");
    await first.freeze(false);
    await first.until((s) => s.beat.kind == "walk" || s.turn == 1);
    await first.freeze(true);
    await first.shot("5-the-hen-walks");
    await first.freeze(false);
    await first.until((s) => s.turn == 1 || s.turns > 1);
    await first.freeze(true);
    await first.wait(600);
    await first.shot("6-the-machine-thinks");
  };
  const fifth = async () => {
    const g = await open(390, 844, { round: 5 });
    await g.start();
    await g.freeze(true);
    await g.change(BUSY);
    await g.page.click("#field .plot:nth-child(3)");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390], [1280, 800]]) {
      await g.size(width, height);
      await g.wait(500);
      await g.shot("7-round-5-every-bird");
    }
    await g.close();
  };
  const pair = async () => {
    const g = await open(390, 844, { round: 4, lang: "en" });
    await g.page.click("#pick button:nth-child(2)");
    await g.until((s) => s.two && s.turn == 1 && s.beat.kind == "think");
    await g.freeze(true);
    await g.change(BUSY);
    await g.page.click("#field .plot:nth-child(8)");
    await g.wait(500);
    await g.shot("8-two-people-far-row");
    await g.close();
  };
  const ends = async (lang) => {
    const g = await open(390, 844, { lang });
    await g.start();
    await g.change(LAST_TURN);
    await g.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await g.size(width, height);
      await g.wait(500);
      await g.shot(`9-results-${lang}`);
    }
    await g.close();
  };
  const posed = async () => {
    const g = await open(720, 720, { round: 5 });
    await g.start();
    await g.freeze(true);
    await g.change(BUSY);
    await g.wait(900);
    await g.page.addStyleTag({ content: "main, #pause { visibility: hidden !important }" });
    await g.cover({ x: 0.16, y: 0.145, side: 0.68 });
    await g.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(opening, () => ends("vi")), lane(fifth, pair, () => ends("en"), posed)]);
}

async function pairKeepsNothing(open, fail) {
  const g = await open(390, 844, {}, false);
  await g.page.click("#pick button:nth-child(2)");
  await free(g);
  const rows = await g.card(), kept = await g.kept("rai_thoc");
  if (rows.length != 3) fail(`the card of a two-person round has ${rows.length} rows, not 3: ${rows.join(", ")}`);
  if (kept !== null || (await g.page.isVisible("#card .fresh"))) fail(`a two-person round kept or marked a best score (${kept})`);
  await g.close();
}

async function checks(g, fail, open) {
  await g.freeze(true);
  await pairKeepsNothing(open, fail);
  await g.freeze(false);
  const hit = (selector) => g.page.$eval(selector, (one) => {
    const { left, top, width, height } = one.getBoundingClientRect(), there = document.elementFromPoint(left + width / 2, top + height / 2);
    return { width, height, there: one == there || one.contains(there), name: `${one.className} ${one.getAttribute("aria-label")}` };
  });
  const reach = async (selector) => {
    const { width, height, there, name } = await hit(selector);
    if (width < 44 || height < 44) fail(`"${name}" is ${Math.round(width)} by ${Math.round(height)} px, under 44`);
    if (!there) fail(`"${name}" is covered at its middle`);
  };
  for (let plot = 1; plot <= SIDE; plot++) await reach(`#field .plot:nth-child(${plot})`);
  const before = (await look(g)).plots, move = best(before);
  await g.page.click(`#field .plot:nth-child(${move.from + 1})`);
  await g.page.waitForSelector("#field .left", { state: "visible", timeout: 20000 });
  await reach("#field .left");
  await reach("#field .right");
  await g.page.focus("#field .right");
  await g.page.keyboard.press("Enter");
  await g.until((s) => s.beat.kind != "think");
  await g.ticks(20);
  const left = await g.page.evaluate((from) => window.choi.state.plots[from], move.from);
  if (left >= before[move.from].n) fail(`Enter on the right arrow did not sow plot ${move.from + 1}: ${left} grains lie there`);
}

async function lose(g) {
  await g.change((s) => {
    Object.assign(s, { beats: [], turn: 0, beat: { kind: "think", at: 0 }, left: 3, span: 1800 });
  });
  await g.until((s) => s.ended == "late");
}

module.exports = { pictures, play, far, card, score: 1, still, free, lose, checks };
