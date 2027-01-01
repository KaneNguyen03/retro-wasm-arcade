"use strict";

const TRAYS = ["noodle", "onion", "egg", "chilli", "beef", "sprout"];
const PUT = 12, BIN = 45;
const EYES = { x: 0.35, top: 2.46, bottom: 1.95, z: -1.5 };

const STARE = (s) => {
  Object.assign(s, { gap: 0, age: 100, patience: 90000, look: "egg", talk: [{ from: 1, at: 80000, tray: "egg", to: 1 - s.want.egg, keep: false }] });
};
const CHANGED = (s) => {
  Object.assign(s, { look: "", talk: [], said: "noodle3" });
  s.want.noodle = 3;
};
const SPOILT = (s) => {
  s.want.onion = 0;
  s.bowl.onion = 1;
};
const ASKS_ALL = (s) => {
  Object.assign(s, { gap: 0, hot: 1, age: 1, patience: 90000, talk: [], look: "", said: "", busy: 0, next: [], open: Object.keys(s.want).slice(1) });
  for (const tray in s.want) [s.want[tray], s.bowl[tray]] = [1, 0];
};
const FULL = (s) => {
  s.bowl = { ...s.want };
};
const LAST_GUEST = (s) => {
  Object.assign(s, { gap: 0, strikes: 2, talk: [], look: "", age: s.patience - 1 });
};

const far = (s) => s.score >= 40;
const card = (s) => [s.guest, s.score];
const still = (s) => [s.guest, s.score, ...Object.values(s.bowl)];
const state = (g) => g.page.evaluate(() => window.choi.state);

async function onPage(g, [x, y, z]) {
  const { CAMERA, fov } = await import("../../../pages/choi/client/games/quan_mi/view.js");
  const { width, height } = g.page.viewportSize(), [, eyeY, eyeZ] = CAMERA.at, [, toY, toZ] = CAMERA.to;
  const long = Math.hypot(toY - eyeY, toZ - eyeZ), ahead = [(toY - eyeY) / long, (toZ - eyeZ) / long];
  const dy = y - eyeY, dz = z - eyeZ, depth = dy * ahead[0] + dz * ahead[1], up = dz * ahead[0] - dy * ahead[1];
  const scale = height / 2 / Math.tan((fov(width / height) * Math.PI) / 360) / depth;
  return [width / 2 + x * scale, height / 2 - up * scale];
}

async function tap(g, name) {
  const { TARGETS } = await import("../../../pages/choi/client/games/quan_mi/view.js");
  await g.page.mouse.click(...(await onPage(g, TARGETS[name])));
}

async function play(g) {
  for (let turn = 0; turn < 4000; turn++) {
    const s = await state(g);
    if (s.ended) break;
    const over = TRAYS.some((tray) => s.bowl[tray] > s.want[tray]);
    const next = TRAYS.find((tray) => s.bowl[tray] < s.want[tray] && tray != s.look);
    const right = TRAYS.every((tray) => s.bowl[tray] == s.want[tray]);
    if (s.gap || s.busy || s.next.length) await g.wait(30);
    else if (far(s)) {
      if (s.age >= s.hot && !right) await tap(g, "bowl");
      else if (right) await g.page.keyboard.press("Backspace");
      await g.ticks(2);
    } else if (over) {
      await g.page.keyboard.press("Backspace");
      await g.ticks(2);
    } else if (next) {
      await (next == "noodle" ? g.page.keyboard.press("Digit1") : tap(g, next));
      await g.ticks(2);
    } else if (right && s.age >= s.hot && !s.look) {
      await tap(g, "bowl");
      await g.ticks(2);
    } else await g.wait(30);
  }
}

async function free(g) {
  for (let turn = 0; turn < 1200 && !(await g.page.isVisible("#card")); turn++) {
    const seen = await g.page.evaluate(() => ({
      cells: [...document.querySelectorAll("#slip div")].map((cell) => cell.dataset.is),
      score: Number(/(\d+) điểm/.exec(document.querySelector("#top > .chip").textContent)?.[1]),
    }));
    const more = seen.cells.indexOf("more");
    if (seen.cells[0] != "shut") {
      if (seen.score > 0) await tap(g, more < 0 ? "bin" : "bowl");
      else if (seen.cells.includes("over")) await tap(g, "bin");
      else await tap(g, more < 0 ? "bowl" : TRAYS[more]);
    }
    await g.wait(250);
  }
}

async function lose(g) {
  await g.change(LAST_GUEST);
  await g.until((s) => s.ended == "angry");
}

async function chipsOverEyes(g, other) {
  const [left, top] = await onPage(g, [-EYES.x, EYES.top, EYES.z]), [right, bottom] = await onPage(g, [EYES.x, EYES.bottom, EYES.z]);
  return g.page.evaluate(async ([other, left, top, right, bottom]) => {
    const says = document.querySelector("#says"), [note, hint] = [...document.querySelectorAll("#words p:not(#says)")];
    const wanted = other == "note" ? note : hint, until = performance.now() + 30000;
    while (!(says.textContent && wanted.textContent)) {
      if (performance.now() > until) return null;
      await new Promise((done) => requestAnimationFrame(done));
    }
    return [says, wanted].map((chip) => [chip.textContent, chip.getBoundingClientRect()])
      .filter(([, b]) => b.left < right && b.right > left && b.top < bottom && b.bottom > top)
      .map(([text, b]) => `"${text}" down to ${Math.round(b.bottom)} px, the eyes start at ${Math.round(top)} px`);
  }, [other, left, top, right, bottom]);
}

async function checks(g, fail) {
  const clear = async (other) => {
    const over = await chipsOverEyes(g, other), { width, height } = g.page.viewportSize();
    if (!over) fail(`at ${width}x${height} a guest's words and a ${other} never stood together, nothing was compared`);
    for (const one of over ?? []) fail(`a guest's words with a ${other} at ${width}x${height} cover the guest's eyes: ${one}`);
  };
  const LONGEST = (s) => Object.assign(s, { guest: 5, kind: "teacher", gap: 2, talk: [], look: "", said: "beef1", age: 0, hot: 90000, patience: 99000 });
  for (const [width, height] of [[390, 844], [360, 640], [390, 664], [844, 390]]) {
    await g.size(width, height);
    await g.change(LONGEST);
    await clear("note");
    await g.change(SPOILT);
    await clear("hint");
    await g.change((s) => { s.bowl.onion = 0; });
  }

  await g.change(ASKS_ALL);
  for (const tray of TRAYS) {
    await tap(g, tray);
    await g.ticks(PUT + 2);
  }
  const bowl = JSON.stringify(Object.values((await state(g)).bowl));
  if (bowl != "[1,1,1,1,1,1]") fail(`a tap on each of the six trays left ${bowl} in the bowl`);
  await tap(g, "bin");
  await g.ticks(BIN + 2);
  if (Object.values((await state(g)).bowl).some((n) => n)) fail("a tap on the bucket did not empty the bowl");

  const fingers = await g.page.context().newCDPSession(g.page), held = [];
  const touch = (type) => fingers.send("Input.dispatchTouchEvent", { type, touchPoints: held });
  const { TARGETS } = await import("../../../pages/choi/client/games/quan_mi/view.js");
  for (const [id, tray] of ["onion", "egg", "chilli"].entries()) {
    const [x, y] = await onPage(g, TARGETS[tray]);
    held.push({ x, y, id });
    await touch("touchStart");
  }
  await g.ticks(3 * PUT + 4);
  while (held.length) {
    held.shift();
    await touch("touchEnd");
  }
  await fingers.detach();
  for (const key of ["Digit1", "Digit5"]) await g.page.keyboard.down(key);
  await g.ticks(2 * PUT + 4);
  for (const key of ["Digit1", "Digit5"]) await g.page.keyboard.up(key);
  const both = JSON.stringify(Object.values((await state(g)).bowl));
  if (both != "[1,1,1,1,1,0]") fail(`three fingers down together on onion, egg and chilli, then the keys 1 and 5 held together, left ${both} in the bowl`);
  await g.change(FULL);
  const { guest, score } = await state(g);
  await tap(g, "bowl");
  await g.ticks(2);
  const after = await state(g);
  if (after.guest != guest + 1 || after.score <= score) fail(`a right bowl took the score from ${score} to ${after.score} and the guest from ${guest} to ${after.guest}`);
}

async function pictures(first, open) {
  const opening = async () => {
    await first.until((s) => s.gap == 0);
    await first.ticks(20);
    await first.shot("2-first-guest");
    await first.change(STARE);
    await first.ticks(4);
    await first.shot("3-staring-at-the-egg");
    await first.change(CHANGED);
    await first.ticks(4);
    await first.shot("4-changed-their-mind");
    await first.change(SPOILT);
    await first.ticks(100);
    await first.shot("5-too-much-in-the-bowl");
    await first.change(FULL);
    await first.change((s) => { s.age = s.hot; });
    await first.ticks(4);
    await first.shot("6-ready-to-serve");
    await tap(first, "bowl");
    await first.until((s) => s.guest == 2 && s.gap < 39);
    await first.freeze(true);
    await first.shot("7-served");
    await first.freeze(false);
  };
  const guests = async () => {
    for (const [guest, name] of [[3, "rider"], [5, "teacher"], [7, "child"]]) {
      const one = await open(390, 844, { guest });
      await one.start();
      await one.until((s) => s.gap == 0);
      await one.change(STARE);
      await one.ticks(4);
      await one.freeze(true);
      await one.shot(`8-${name}-staring`);
      if (name == "child") {
        for (const [width, height] of [[360, 640], [390, 664], [844, 390], [1280, 800]]) {
          await one.size(width, height);
          await one.wait(400);
          await one.shot("9-six-trays");
        }
      }
      await one.close();
    }
  };
  const framed = async (lang) => {
    const around = await open(390, 844, { lang, guest: 5 });
    await around.start();
    await around.until((s) => s.gap == 0);
    await around.change(STARE);
    await around.change(CHANGED);
    await around.ticks(4);
    await around.shot(`10-words-${lang}`);
    await around.size(844, 390);
    await around.wait(300);
    await around.shot(`10-words-${lang}`);
    await around.size(390, 844);
    await around.page.click("#pause");
    await around.shown("#panel");
    await around.shot(`11-paused-${lang}`);
    await around.page.click("#go");
    await around.change((s) => { s.score = 84; });
    if (lang == "vi") await around.change((s) => { s.timeLeft = 2; });
    else await lose(around);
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
    await pose.until((s) => s.gap == 0);
    await pose.change(ASKS_ALL);
    await pose.change(FULL);
    await pose.change((s) => { s.look = "egg"; });
    await pose.ticks(4);
    await pose.freeze(true);
    await pose.wait(600);
    await pose.page.addStyleTag({ content: "main, #pause { visibility: hidden }" });
    await pose.cover();
    await pose.close();
  };
  const lane = async (...steps) => {
    for (const step of steps) await step();
  };
  await Promise.all([lane(opening, () => framed("vi")), lane(guests, () => framed("en"), posed)]);
}

module.exports = { pictures, play, far, card, score: 1, still, free, lose, checks };
