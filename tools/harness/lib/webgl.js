"use strict";

const CONTEXTS = () => {
  const own = HTMLCanvasElement.prototype.getContext;
  const made = new Set();
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = own.call(this, kind, ...rest);
    if (context && /webgl/.test(kind)) made.add(context);
    return context;
  };
  window.liveContexts = () => [...made].filter((c) => !c.isContextLost()).length;
};

const gapsOf = (page, ms) =>
  page.evaluate(
    (span) =>
      new Promise((resolve) => {
        const gaps = [];
        const started = performance.now();
        let last = 0;
        const step = (now) => {
          if (last) gaps.push(now - last);
          last = now;
          if (performance.now() - started < span) requestAnimationFrame(step);
          else resolve(gaps);
        };
        requestAnimationFrame(step);
      }),
    ms
  );

function summary(gaps) {
  if (!gaps.length) return { frames: 0, mean: 0, worst: 0 };
  return { frames: gaps.length, mean: gaps.reduce((n, g) => n + g, 0) / gaps.length, worst: Math.max(...gaps) };
}

function line(what, gaps, contexts) {
  const s = summary(gaps);
  return `${what}: ${s.frames} frames, mean ${s.mean.toFixed(0)} ms, worst ${s.worst.toFixed(0)} ms (software renderer, not a phone); ${contexts} WebGL context${contexts === 1 ? "" : "s"} alive`;
}

const SMALL_TARGETS = async (least, patience = 3000) => {
  const moving = () => (document.querySelector("#card")?.getAnimations({ subtree: true }) ?? []).filter((a) => a.playState === "running" || a.pending);
  for (let round = 0, now = moving(); now.length && round < 3; round++, now = moving()) {
    await Promise.race([Promise.all(now.map((a) => a.finished.catch(() => {}))), new Promise((done) => setTimeout(done, patience))]);
  }
  const out = [];
  for (const e of document.querySelectorAll("button, a[href], input")) {
    const target = e.closest("label") || e;
    const box = target.getBoundingClientRect();
    const seen = box.width > 0 && box.height > 0 && getComputedStyle(e).visibility !== "hidden" && !e.closest("[inert]");
    if (!seen) continue;
    const name = e.id || e.textContent.trim().slice(0, 20) || e.className;
    if (!(target.offsetWidth >= least && target.offsetHeight >= least)) out.push(`${name} is ${target.offsetWidth}x${target.offsetHeight}`);
    else if (!(box.width >= least - 0.5 && box.height >= least - 0.5)) out.push(`${name} is drawn ${Math.round(box.width)}x${Math.round(box.height)}`);
    if (box.left < -0.5 || box.right > innerWidth + 0.5) out.push(`${name} leaves the window`);
  }
  return out;
};

const GAME = (key) => `${document.body.dataset[key]} / ${[...document.querySelectorAll("#seats .no")].map((e) => e.textContent).join()}`;

const STILLS = { card: "#card:not([hidden]):not(.watch) .steps", contest: "#contest:not([hidden]) .side", list: "#card.list:not([hidden]) .grid" };

const REACHED = ({ still, last, hold }) => {
  const e = document.querySelector(still);
  if (e && e.getClientRects().length) {
    if (hold) window.holdFrames();
    return "seen";
  }
  return parseInt(document.body.dataset.game, 10) > last && "missed";
};

const WENT_ON = () => parseInt(document.body.dataset.game, 10) > parseInt(document.body.dataset.redrawn, 10);

const NAMED = () => {
  const e = document.querySelector("#here b");
  return Boolean(e?.getClientRects().length) && { name: e.textContent, px: parseFloat(getComputedStyle(e).fontSize) };
};

const FLEW = (step) => {
  if (!(parseInt(document.body.dataset.game, 10) > step)) return false;
  return [...document.querySelectorAll("#feed .row")].some((e) => e.textContent.includes(" flies to ")) ? "flew" : "no flight in the history";
};

const DUEL_OPEN = () => {
  const b = document.querySelector('#card:not([hidden]):not(.watch) button[data-v="6"]');
  if (b && b.getClientRects().length) return "open";
  return !document.querySelector("#end").hidden && "the game ended";
};

const PICKS = () => {
  const c = document.querySelector("#card");
  const values = [...c.querySelectorAll(".rows button")].map((b) => b.dataset.v);
  return { inside: c.contains(document.activeElement) && document.activeElement !== c, moves: values.filter((v) => v > 0).join(), back: values.includes("0") };
};

const FOUGHT = () => [...document.querySelectorAll("#feed .row")].some((e) => e.textContent.includes(" the duel with "));

const PRESS = () => {
  window.pressed = new Set();
  setInterval(() => {
    const c = document.querySelector("#card");
    if (c.hidden || c.matches(".watch, .list") || (c.querySelector(".steps") && !window.pressed.has("card"))) return;
    (c.querySelector("button.main") ?? c.querySelector("button"))?.click();
  }, 250);
};

const HOLD = () => {
  const own = window.requestAnimationFrame;
  window.holdFrames = () => {
    const held = [];
    window.requestAnimationFrame = (f) => held.push(f);
    window.letGo = () => {
      window.requestAnimationFrame = own;
      for (const f of held.splice(0)) own.call(window, f);
    };
  };
};

const ROOM = () => {
  const e = [...document.querySelectorAll("#card, #contest")].find((x) => !x.hidden);
  for (const a of e?.getAnimations() ?? []) a.finish();
  const r = e?.getBoundingClientRect() ?? { top: 0, bottom: 0 };
  return { board: `${Math.round(r.top)}-${Math.round(r.bottom)}`, below: Math.round(innerHeight - r.bottom), sides: `${innerWidth}x${innerHeight}` };
};

module.exports = { CONTEXTS, DUEL_OPEN, FLEW, FOUGHT, HOLD, PICKS, GAME, NAMED, PRESS, REACHED, ROOM, SMALL_TARGETS, STILLS, WENT_ON, gapsOf, summary, line };
