"use strict";

const CLOCK = () => {
  const channel = new MessageChannel();
  const waiting = [];
  channel.port1.onmessage = () => waiting.shift()();
  const settled = () => new Promise((done) => { waiting.push(done); channel.port2.postMessage(0); });
  const real = window.setTimeout.bind(window);
  window.breathe = () => new Promise((done) => real(done, 15));
  const timers = new Map();
  const started = Date.now();
  let frames = new Map();
  let now = 1000;
  let last = 0;
  const later = (every) => (f, ms = 0, ...args) => {
    timers.set(++last, { f, args, at: now + Math.max(0, ms), every: every && Math.max(1, ms) });
    return last;
  };
  window.setTimeout = later(false);
  window.setInterval = later(true);
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);
  window.requestAnimationFrame = (f) => frames.set(++last, f) && last;
  window.cancelAnimationFrame = (id) => frames.delete(id);
  performance.now = () => now;
  Date.now = () => started + now;
  const tick = async (ms) => {
    const goal = now + ms;
    for (let n = 0; n < 2000; n++) {
      const [id, due] = [...timers].filter(([, x]) => x.at <= goal).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0] ?? [];
      if (!due) break;
      now = Math.max(now, due.at);
      if (due.every) due.at = now + due.every;
      else timers.delete(id);
      due.f(...due.args);
      await settled();
    }
    now = goal;
    const due = frames;
    frames = new Map();
    for (const f of due.values()) f(now);
    await settled();
  };
  window.simulate = async (seconds, fps, each) => {
    for (const end = now + seconds * 1000; now < end; ) {
      await tick(1000 / fps);
      if (each?.(now)) return true;
    }
    return false;
  };
  const gl = WebGL2RenderingContext.prototype;
  window.tally = { drawn: 0, wiped: 0, linked: 0 };
  const counted = (proto, name, key) => {
    const own = proto[name];
    proto[name] = function (...args) {
      window.tally[key] += 1;
      return own.apply(this, args);
    };
  };
  counted(gl, "linkProgram", "linked");
  counted(CanvasRenderingContext2D.prototype, "clearRect", "wiped");
  for (const name of ["clear", "drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
    const draw = gl[name];
    gl[name] = function (...args) {
      if (name !== "clear") window.tally.drawn += 1;
      return window.undrawn ? undefined : draw.apply(this, args);
    };
  }
};

const ROOM = ({ seed, rollAfter, chooseAfter }) => {
  const TURN = 20000;
  const steps = [];
  const chances = [];
  let hear = null;
  let rules = null;
  let status = 1;
  let at = 0;
  let alarm = 0;
  let last = null;
  let random = seed;
  const bytes = () => Uint8Array.from(atob(document.querySelector("#rules").textContent.trim()), (c) => c.charCodeAt(0));
  const slots = () => new Int32Array(rules.memory.buffer, rules.at, 16);
  const tell = (fresh) => {
    const turn = slots()[0];
    const from = fresh ? [0, 0] : [steps.length - 1, chances.length];
    hear({
      t: "state", game: "board", rules: rules.rules_version(), mode: "pho_nghe", phase: "playing", you: 0, code: "ABCDEFGH", host: true, waiting: -1, startsIn: null, last,
      seats: ["Lan", "Bao", ""].map((name, i) => ({ name, kind: name ? "human" : "empty", host: i === 0, connected: true })),
      hand: { n: 1, ply: steps.length, turn, order: [0, 1, 2], seated: 3, turnLeft: at + TURN - performance.now(), turnTotal: TURN, gameLeft: 1200000 },
      record: fresh ? { n: 1, from, steps: [...steps], chances: [...chances] } : { n: 1, from: [steps.length - 1, chances.length - last.used], steps: steps.slice(-1), chances: last.used ? chances.slice(-1) : [] },
    });
  };
  const take = (step, bot) => {
    const seat = slots()[0];
    let used = -1;
    random = (random * 48271) % 2147483647;
    const chance = [random % 324, random % 9].find((n) => (used = rules.replay(step, n) - 1) >= 0);
    if (chance === undefined) return false;
    steps.push(step);
    if (used) chances.push(chance);
    last = { seat, bot, used };
    at = performance.now();
    window.turnEnds = at + TURN;
    clearTimeout(alarm);
    if (!slots()[1]) next();
    tell(false);
    return true;
  };
  const bot = () => (slots()[10] ? rules.step(rules.bot(), 99, 99, 0) : slots()[13] ? rules.step(5, 99, 99, 0) : 0);
  const next = () => {
    const mine = slots()[0] === 0;
    alarm = setTimeout(() => {
      if (mine) window.movedForMe = (window.movedForMe ?? 0) + 1;
      take(bot(), mine);
    }, mine ? TURN : slots()[10] ? chooseAfter : rollAfter);
  };
  const fake = {
    listen: (f) => { hear = f; },
    async join() {
      rules = { ...(await WebAssembly.instantiate(bytes(), {})).instance.exports };
      rules.at = rules.join(3, 0b11_10_01_00);
      at = performance.now();
      window.turnEnds = at + TURN;
      status = 3;
      next();
      tell(true);
    },
    send: (m) => { if (m.t === "board" && m.ply === steps.length) setTimeout(() => take(m.step, false) || hear({ t: "refused", for: "board", reason: "bad_input" }), 60); },
    status: () => status, error: () => "", prompt: () => 0, leave() {}, table: () => "", stored: () => null, linked: () => "ABCDEFGH",
  };
  for (const [name, value] of [["arcadeTables", fake], ["arcadeNet", { board: true }]]) Object.defineProperty(window, name, { get: () => value, set() {} });
};

const TURNS = async ({ fps, seconds, skip, steps }) => {
  const $ = (q) => document.querySelector(q);
  const out = { cards: [], walks: [], bought: [], rounds: [], replies: [], left: [], answers: [], dimmed: [], pieces: [], games: [] };
  let was = "", roll = 0, squares = 0, hid = 0, buy = 0, mine = 0, theirs = 0, opened = 0, skipped = false;
  window.undrawn = true;
  for (let n = 0; n < 4000 && !$("#seats .seat"); n++) {
    await window.simulate(1 / 60, 60);
    await window.breathe();
  }
  out.over = await window.simulate(seconds, fps, (now) => {
    const card = $("#card");
    const { game, pieces } = document.body.dataset;
    if (game && out.games.at(-1) !== game) out.games.push(game);
    if (pieces && out.pieces.at(-1) !== pieces) out.pieces.push(pieces);
    const open = !card.hidden;
    const buttons = open && !card.matches(".watch") ? [...card.querySelectorAll(".rows button")].filter((b) => b.getAttribute("aria-disabled") !== "true") : [];
    const own = $("#seats .seat")?.matches(".on");
    const dice = open && !card.matches(".order") && card.querySelector("canvas");
    const state = card.matches(".order") ? "order" : !open ? "none" : buttons.length ? (dice ? "my roll" : "my card") : dice ? (own ? "my dice" : "their dice") : card.matches(".watch") ? "their card" : "scene";
    if (state !== was) {
      if (window.turnEnds && buttons.length) out.left.push((window.turnEnds - now) / 1000);
      if (was === "my dice" && state === "none") hid = now;
      if (was === "my card" && skipped) out.answers.push(now - opened);
      if (was === "my card") skipped = false;
      if (state === "my card") {
        opened = now;
        if (skipped) out.dimmed.push(card.matches(".early"));
      }
      if (was === "their card") theirs = now;
      if (state === "their dice" && buy) { out.bought.push(now - buy); buy = 0; }
      if (state === "my card" && roll) {
        out.cards.push({ squares, ms: now - roll });
        out.walks.push({ squares, ms: now - hid });
        roll = 0;
      }
      if (state === "my roll") {
        skipped = false;
        if (theirs) out.replies.push(now - theirs);
        if (mine) out.rounds.push(now - mine);
        mine = now;
      }
      was = state;
    }
    if (state === "my dice") squares = Number(/= (\d+)/.exec(card.querySelector(".result")?.textContent)?.[1] ?? squares);
    if (skip && state === "none" && own && roll && now - hid > 300) {
      skipped = true;
      $("#c").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    }
    if (buttons.length) {
      const main = buttons.find((b) => b.matches(".main")) ?? buttons[0];
      if (state === "my roll") roll = now;
      if (state === "my card") buy = /^Buy/.test(main.textContent) ? now : 0;
      main.click();
    }
    return !$("#end").hidden || parseInt(game, 10) >= steps;
  });
  window.undrawn = false;
  out.movedForMe = window.movedForMe ?? 0;
  return out;
};

const PRESSED = () => {
  const card = document.querySelector("#card");
  if (card.hidden || card.matches(".watch")) return;
  const open = [...card.querySelectorAll(".rows button")].filter((b) => b.getAttribute("aria-disabled") !== "true");
  (open.find((b) => b.matches(".main")) ?? open[0])?.click();
};

const IDLE = async ({ state, press }) => {
  const shown = (q) => Boolean(document.querySelector(q)?.getClientRects().length);
  const there = {
    start: () => [...document.querySelectorAll(".leg img")].every((i) => i.src) && shown(".leg img"),
    roll: () => shown("#card:not(.order):not(.watch) canvas") && shown("#card .rows button"),
    squares: () => shown("#card.list .grid"),
  }[state];
  const go = new Function(`return (${press})()`);
  window.undrawn = true;
  let found = false;
  for (let n = 0; n < 3000 && !(found = there()); n++) {
    if (state !== "start" && document.querySelector("#seats .seat")) go();
    await window.simulate(0.1, 30);
    if (!document.querySelector("#seats .seat")) await window.breathe();
  }
  await window.simulate(7, 60);
  const before = { ...window.tally };
  await window.simulate(3, 60);
  return { found: found && there(), drawn: window.tally.drawn - before.drawn, wiped: window.tally.wiped - before.wiped };
};

const PANEL = async ({ press }) => {
  const go = new Function(`return (${press})()`);
  const told = () => [...document.querySelectorAll("#perf span")].map((e) => e.textContent).join(", ");
  const number = (what) => Number(new RegExp(`([\\d,]+) ${what}`).exec(told())?.[1].replaceAll(",", "") ?? NaN);
  const idle = { drawn: number("frames drawn"), told: told() };
  const play = { triangles: 0, drawn: 0, told: "" };
  window.undrawn = true;
  const choice = await window.simulate(40, 30, () => {
    if (number("frames drawn") > play.drawn) Object.assign(play, { triangles: number("triangles"), drawn: number("frames drawn"), told: told() });
    if (document.querySelector("#card:not([hidden]):not(.watch) .steps")) return true;
    go();
  });
  return { idle, play, choice };
};

const BESIDE = async (inset) => {
  for (const side of ["--sl", "--sr"]) document.body.style.setProperty(side, `${inset}px`);
  dispatchEvent(new Event("resize"));
  await window.simulate(3, 10);
  const box = document.querySelector("#perf");
  const [panel, copy, card] = [box, box.querySelector("button"), document.querySelector("#card")].map((e) => e.getBoundingClientRect());
  const apart = panel.right <= card.left || panel.left >= card.right || panel.bottom <= card.top || panel.top >= card.bottom;
  const inside = copy.width >= 44 && copy.top >= 0 && copy.bottom <= innerHeight && copy.left >= panel.left && copy.right <= panel.right && panel.bottom <= innerHeight;
  const open = card.width > 0 && getComputedStyle(box).visibility === "visible";
  const at = (r) => `${Math.round(r.left)},${Math.round(r.top)}-${Math.round(r.right)},${Math.round(r.bottom)}`;
  return { ok: open && apart && inside, told: `${innerWidth}x${innerHeight}, inset ${inset}: panel ${at(panel)}, copy ${at(copy)}, card ${at(card)}` };
};

const SLOWER = async ({ key, press }) => {
  const go = new Function(`return (${press})()`);
  const level = () => localStorage.getItem(key) ?? "0";
  window.undrawn = true;
  for (let n = 0; n < 4000 && !document.querySelector("#seats .seat"); n++) {
    await window.simulate(1 / 60, 60);
    await window.breathe();
  }
  const opened = window.tally.linked;
  const faces = () => [...document.querySelectorAll("#seats .seat img")].every((i) => i.src);
  for (let n = 0; n < 4000 && !faces(); n++) {
    await window.simulate(1 / 60, 60);
    await window.breathe();
  }
  const portraits = faces() ? window.tally.linked - opened : "no faces";
  const steps = [];
  for (let n = 0, was = level(), linked = window.tally.linked; n < 900 && was !== "2"; n++) {
    go();
    await window.simulate(0.2, 5);
    if (level() !== was) {
      await window.simulate(0.6, 5);
      steps.push(`${was} to ${level()}: ${window.tally.linked - linked}`);
      was = level();
    }
    linked = window.tally.linked;
  }
  return { portraits, steps };
};

const FINISHED = async () => {
  const faces = () => [...document.querySelectorAll("#seats .seat img")];
  for (let n = 0, more = 150; n < 4000 && more > 0; n++) {
    await window.simulate(1 / 60, 60);
    await window.breathe();
    if (faces().length && faces().every((i) => i.src)) more--;
  }
  window.undrawn = true;
  const over = await window.simulate(600, 12, () => !document.querySelector("#end").hidden);
  window.undrawn = false;
  return over;
};

const HELD_IDLE = () => {
  const held = (window.heldIdle = { on: false, waiting: [], portraits: 0, figure: 0 });
  const idle = window.requestIdleCallback.bind(window);
  window.requestIdleCallback = (f, opts) => (held.on ? held.waiting.push(f) : idle(f, opts));
  const gl = WebGL2RenderingContext.prototype;
  let part = false;
  for (const [name, on] of [["enable", true], ["disable", false]]) {
    const own = gl[name];
    gl[name] = function (what) {
      if (what === this.SCISSOR_TEST) part = on;
      return own.call(this, what);
    };
  }
  const draw = gl.drawElements;
  gl.drawElements = function (...args) {
    if (part) Object.assign(held, { portraits: held.portraits + 1, figure: 0 });
    else held.figure += 1;
    return draw.apply(this, args);
  };
};

const REPAINTED = async () => {
  const held = window.heldIdle;
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  Object.assign(held, { on: true, portraits: 0 });
  document.querySelector('#legs .leg[aria-pressed="false"]').click();
  let steps = 0;
  while (steps < 100 && !held.portraits) {
    for (let n = 0; n < 100 && held.waiting.length < 2; n++) await pause(50);
    (steps ? held.waiting.pop() : held.waiting.shift())?.({ didTimeout: false, timeRemaining: () => 50 });
    steps += 1;
    await pause(50);
  }
  for (let n = 0; n < 60 && !held.figure; n++) await pause(50);
  const seen = { steps, portraits: held.portraits, figure: held.figure };
  held.on = false;
  for (const f of held.waiting.splice(0)) window.requestIdleCallback(f);
  return seen;
};

const STARTED = () => {
  const first = (window.first = { ready: 0, slices: [], did: [] });
  let did = new Set();
  for (const [proto, name, what] of [[HTMLCanvasElement.prototype, "getContext", "renderer"], [WebGL2RenderingContext.prototype, "linkProgram", "shaders"], [WebGL2RenderingContext.prototype, "drawElements", "drawing"]]) {
    const own = proto[name];
    proto[name] = function (...args) {
      if (args[0] !== "2d") did.add(what);
      return own.apply(this, args);
    };
  }
  const idle = window.requestIdleCallback.bind(window);
  window.requestIdleCallback = (f, opts) =>
    idle((deadline) => {
      const from = performance.now();
      did = new Set();
      f(deadline);
      queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => {
        first.slices.push(performance.now() - from);
        first.did.push([...did].join("+"));
      })));
    }, opts);
  const look = setInterval(() => {
    if (!document.querySelector("#go")?.textContent) return;
    first.ready = performance.now() - performance.getEntriesByType("navigation")[0].domInteractive;
    clearInterval(look);
  }, 10);
};

module.exports = { BESIDE, CLOCK, FINISHED, HELD_IDLE, IDLE, PANEL, PRESSED, REPAINTED, ROOM, SLOWER, STARTED, TURNS };
