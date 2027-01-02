"use strict";

const TOSSED = (s) => {
  const age = 72, span = 84, x = -60, z = 330;
  s.shuttle = { mode: "fly", side: 0, kind: "toss", x, y: Math.trunc((90 * (span - age)) / span + (4 * 210 * age * (span - age)) / (span * span)), z, from: [x, 90, z], to: [x, z], top: 210, age, span, crossed: -1, wait: 0 };
  s.people[0].x = -105;
  s.people[0].z = 350;
  s.wind = 0;
};
const HIGHEST = (s) => {
  s.shuttle = { mode: "fly", side: 0, kind: "toss", x: -40, y: 375, z: 340, from: [-40, 90, 340], to: [-40, 340], top: 330, age: 90, span: 180, crossed: -1, wait: 0 };
  s.people[0].x = -40;
  s.people[0].z = 340;
};
const WALLED = (s) => { s.columns = [4, 4, 4, 4, 4]; };
const UNEVEN = (s) => { s.columns = [3, 1, 2, 4, 2]; };
const KICKED = (s) => {
  s.shuttle = { mode: "fly", side: 1, kind: "kick", x: -80, y: 90, z: 330, from: [-80, 90, 330], to: [170, -400], top: 260, age: 16, span: 70, crossed: -1, wait: 0 };
  s.people[0].x = -105;
  s.people[0].z = 350;
  if (s.cat.on) s.cat.x = -40;
  s.kicks += 1;
};
const INTO_THE_BAGS = (s) => {
  s.cat.on = false;
  s.columns = [2, 2, 4, 2, 2];
  s.shuttle = { mode: "fly", side: 1, kind: "kick", x: 0, y: 90, z: 60, from: [0, 90, 330], to: [0, -400], top: 30, age: 22, span: 60, crossed: -1, wait: 0 };
};
const LAST_RALLY = (s) => { s.points = [3, 4]; };
const WON = (s) => {
  s.points = [4, 2];
  s.good = [17, 15];
  s.shuttle = { mode: "fly", side: 1, kind: "kick", x: 200, y: 20, z: -380, from: [0, 90, 330], to: [200, -400], top: 250, age: 66, span: 70, crossed: 3, wait: 0 };
  s.people[1].x = -200;
};

const SETTLED = 20;
const settled = async (g, piles) => {
  await g.freeze(false);
  await g.change(piles);
  await g.ticks(SETTLED);
  await g.freeze(true);
};
const KICKS = 6, SURE = 3, RETURNED = 3;
const far = (s) => s.good[0] >= SURE && s.longest >= RETURNED;
const card = (s) => [s.points.join(" : "), 10 * s.points[0] + s.good[0], s.good[0]];
const still = (s) => [s.people[0].x, s.people[0].z];
const tapped = async (g) => {
  await g.down();
  await g.up();
};

const NEXT = async (seen) => {
  const now = () => {
    const { shuttle, kicks, points, ended } = window.choi.state;
    return `${shuttle.mode} ${shuttle.side} ${kicks} ${points} ${ended}`;
  };
  for (const end = performance.now() + 20000; now() == seen && performance.now() < end;) await new Promise(requestAnimationFrame);
  return { key: now(), s: window.choi.state };
};
const COMES_TO = async (age) => {
  const end = performance.now() + 10000, flies = ({ mode, side }) => mode == "fly" && side == 0;
  while (flies(window.choi.state.shuttle) && window.choi.state.shuttle.age < age) {
    if (performance.now() > end) return window.choi.state.shuttle.age;
    await new Promise(requestAnimationFrame);
  }
  return null;
};
const SPEED = 7, NEAR = 60, LOW = 100;
const comesDown = ({ from, top, span }) => {
  const high = (age) => (from[1] * (span - age)) / span + (4 * top * age * (span - age)) / (span * span);
  let age = Math.ceil(span / 2);
  while (high(age) > LOW) age += 1;
  return age;
};
const SPOTS = [[-200, 1], [60, 2], [200, 3]];
const lowSpot = (s, x) => SPOTS.map(([at, lane]) => [at, (s.columns[lane] > 2 ? 1000 : 0) + Math.abs(at - x)]).sort((a, b) => a[1] - b[1])[0][0];

async function play(g) {
  const { width, height } = g.page.viewportSize(), gain = 1000 / Math.min(520, Math.max(320, width)), { mouse } = g.page;
  const spot = ([x, z]) => [width / 2 + x / gain, height * 0.7 + (z - 340) / gain];
  const tick = () => g.page.evaluate(() => window.choi.state.tick);
  const lag = -(await tick()) + (await tick());
  let seen = "", held = false, placed = "", at = [0, 340];
  const go = (to) => mouse.move(...spot((at = to)));
  const press = async (me) => {
    if (held) return;
    if (at[0] != me.x || at[1] != me.z) await go([me.x, me.z]);
    await mouse.down();
    held = true;
  };
  await go(await g.change(still));
  for (let turn = 0; turn < 600; turn++) {
    const { key, s } = await g.page.evaluate(NEXT, seen), q = s.shuttle, me = s.people[0];
    if (key == seen) throw new Error(`the scripted round stood still for 20 s at "${key}"`);
    seen = key;
    if (s.ended || (s.good[0] >= KICKS && far(s) && !held)) break;
    if (q.mode != "fly") {
      if ((q.mode == "down" ? s.last.winner : 1 - q.side) != 1 || placed == `${s.points}`) continue;
      placed = `${s.points}`;
      await press(me);
      await go([lowSpot(s, me.x), 340]);
    } else if (q.side == 1) await press(me);
    else if (q.kind == "toss") {
      await press(me);
      await g.up();
      held = false;
    } else {
      await press(me);
      const to = [q.to[0] + (s.people[1].x > 0 ? 30 : -30), q.to[1]], walk = Math.max(0, Math.hypot(to[0] - me.x, to[1] - me.z) - NEAR) / SPEED;
      const age = Math.max(comesDown(q), q.age + lag + walk) - lag;
      const [stuck] = await Promise.all([g.page.evaluate(COMES_TO, age), go(to)]);
      if (stuck !== null) throw new Error(`the rival's shot stood at age ${stuck} for 10 s and never came to ${age}`);
      await g.up();
      held = false;
    }
  }
  if (held) await g.up();
  await g.until((s) => s.ended);
}

async function free(g) {
  for (let tap = 0; tap < 1500 && !(await g.page.isVisible("#card")); tap++) {
    await tapped(g);
    await g.wait(100);
  }
}

async function pictures(first, open) {
  const upright = async () => {
    await first.freeze(true);
    await first.change(TOSSED);
    await first.wait(300);
    await first.shot("2-a-kick-that-clears");
    await settled(first, WALLED);
    await first.change(TOSSED);
    await first.wait(300);
    await first.shot("3-a-kick-into-the-bags");
    await first.change(INTO_THE_BAGS);
    await first.freeze(false);
    await first.until((s) => s.last?.why == "bag");
    await first.ticks(8);
    await first.freeze(true);
    await first.shot("4-a-bag-falls");
    await first.change((s) => { s.people[0].misses += 1; });
    await first.freeze(false);
    await first.ticks(4);
    await first.freeze(true);
    await first.shot("10-a-missed-kick");
    await first.change(HIGHEST);
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await first.size(width, height);
      await first.shot("11-the-highest-toss");
    }
  };
  const fifth = async () => {
    const g = await open(390, 844, { round: 5 });
    await g.start();
    await settled(g, UNEVEN);
    await g.change(KICKED);
    await g.freeze(false);
    await g.ticks(4);
    await g.freeze(true);
    for (const [width, height] of [[390, 844], [360, 640], [844, 390], [1280, 800]]) {
      await g.size(width, height);
      await g.wait(600);
      await g.shot("5-round-5");
    }
    await g.change(TOSSED);
    await g.change((s) => { s.wind = 60; });
    await g.size(844, 390);
    await g.wait(400);
    await g.shot("6-wind-and-aim");
    await g.close();
  };
  const framed = async (lang) => {
    const g = await open(390, 844, { lang, round: 3 });
    await g.start();
    await g.ticks(6);
    await g.shot(`7-start-${lang}`);
    await g.page.click("#pause");
    await g.shown("#panel");
    await g.shot(`8-paused-${lang}`);
    await g.page.click("#go");
    await g.change(lang == "vi" ? WON : LAST_RALLY);
    await g.until((s) => s.ended);
    await g.shown("#card");
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await g.size(width, height);
      await g.wait(300);
      await g.shot(`9-${lang == "vi" ? "won" : "lost"}-${lang}`);
    }
    await g.close();
  };
  const posed = async () => {
    const g = await open(900, 900, { round: 5 });
    await g.start();
    await settled(g, UNEVEN);
    await g.change(KICKED);
    await g.freeze(false);
    await g.ticks(4);
    await g.freeze(true);
    await g.wait(300);
    await g.page.addStyleTag({ content: "main { visibility: hidden }" });
    await g.cover({ x: 0.22, y: 0.14, side: 0.56 });
    await g.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(upright, () => framed("vi")), lane(fifth, () => framed("en"), posed)]);
}

async function fingers(open, fail) {
  const g = await open(844, 390), cdp = await g.page.context().newCDPSession(g.page);
  const touch = (type, ...points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
  const place = () => g.change((s) => s.people[0].x);
  await touch("touchStart", [1, 200, 300]);
  await touch("touchMove", [1, 240, 300]);
  await g.ticks(20);
  const dragged = await place();
  if (dragged != 77) fail(`the touch that starts the round, dragged 40 px to the right, took the child to ${dragged}, not to 77`);
  await touch("touchStart", [1, 240, 300], [2, 600, 300]);
  await touch("touchMove", [1, 240, 300], [2, 500, 300]);
  await g.ticks(20);
  const second = await place();
  if (second != dragged) fail(`a second finger took the child from ${dragged} to ${second}`);
  await touch("touchMove", [1, 220, 300], [2, 500, 300]);
  await g.ticks(20);
  const back = await place();
  if (back != 38) fail(`with a second finger down, the first finger's drag 20 px to the left took the child from ${second} to ${back}, not to 38`);
  await touch("touchEnd");
  await g.close();
}

async function keys(g, fail) {
  const at = () => g.change((s) => [s.people[0].x, s.people[0].z, s.kicks]);
  const [x, z] = await at();
  await g.page.keyboard.down("ArrowRight");
  await g.page.keyboard.down("ArrowDown");
  await g.ticks(10);
  await g.page.keyboard.up("ArrowDown");
  await g.page.keyboard.up("ArrowRight");
  const [right, back, kicks] = await at();
  if (!(right > x && back > z)) fail(`the right and down arrows together took the child from ${x}, ${z} to ${right}, ${back}`);
  await g.freeze(true);
  await g.page.keyboard.down("ArrowLeft");
  await g.change(TOSSED);
  await g.change((s) => {
    s.people[0].x = 20;
    s.people[0].want = s.people[0].rest = 0;
    s.shuttle.age = 62;
  });
  await g.page.keyboard.down("Space");
  await g.page.keyboard.up("Space");
  await g.freeze(false);
  await g.until((s) => s.shuttle.side == 1 || s.shuttle.mode == "down");
  const [ran, , kicked] = await at();
  await g.page.keyboard.up("ArrowLeft");
  if (!(ran < 20) || kicked != kicks + 1) fail(`Space under a held left arrow: the child went from 20 to ${ran} and kicked ${kicked - kicks} times`);
}

async function pausing(g, fail) {
  const waits = () => g.change((s) => s.people[0].want);
  await g.freeze(true);
  await g.change(HIGHEST);
  await g.change((s) => {
    s.shuttle.age = 10;
    s.people[0].want = s.people[0].rest = 0;
  });
  const kicks = await g.change((s) => s.kicks);
  await g.page.keyboard.down("Space");
  await g.page.keyboard.up("Space");
  await g.freeze(false);
  await g.until((s) => s.people[0].want > 0);
  await g.page.keyboard.press("Escape");
  await g.page.waitForFunction(() => window.choi.paused);
  const kept = await waits();
  await g.page.keyboard.press("Escape");
  await g.until((s) => s.shuttle.side == 1 || s.shuttle.mode == "down");
  const fired = (await g.change((s) => s.kicks)) - kicks;
  if (kept || fired) fail(`a kick that waited when the pause came was kept (${kept}) and fired ${fired} times after it`);
}

async function checks(g, fail, open) {
  const place = () => g.change((s) => s.people[0].x);
  const before = await place();
  await g.down();
  await g.page.mouse.move(844 / 2 + 40, 390 * 0.7);
  await g.ticks(20);
  const dragged = await place();
  await g.up();
  if (dragged != before + 77) fail(`a drag of 40 px to the right took the child from ${before} to ${dragged}, not by 77`);
  await keys(g, fail);
  await pausing(g, fail);
  await fingers(open, fail);
}

async function lose(g) {
  await g.change(LAST_RALLY);
  await g.until((s) => s.ended);
}

module.exports = { pictures, play, far, card, score: 1, still, free, lose, checks };
