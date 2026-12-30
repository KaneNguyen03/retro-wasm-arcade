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

const SMALL_TARGETS = (least) => {
  const out = [];
  for (const e of document.querySelectorAll("button, a[href], input")) {
    const box = (e.closest("label") || e).getBoundingClientRect();
    const seen = box.width > 0 && box.height > 0 && getComputedStyle(e).visibility !== "hidden" && !e.closest("[inert]");
    if (!seen) continue;
    const name = e.id || e.textContent.trim().slice(0, 20) || e.className;
    if (box.width < least - 0.5 || box.height < least - 0.5) out.push(`${name} is ${box.width.toFixed(0)}x${box.height.toFixed(0)}`);
    if (box.left < -0.5 || box.right > innerWidth + 0.5) out.push(`${name} leaves the window`);
  }
  return out;
};

const GAME = () => `${document.body.dataset.game} / ${[...document.querySelectorAll("#seats .no")].map((e) => e.textContent).join()}`;

const CATCH = () => {
  window.caught = null;
  const load = document.querySelector("#load");
  const look = () => {
    if (!load.hidden) return requestAnimationFrame(look);
    window.caught = `${document.body.dataset.game} / ${[...document.querySelectorAll("#seats .no")].map((e) => e.textContent).join()}`;
  };
  requestAnimationFrame(look);
};

const STILLS = { card: "#card:not([hidden]):not(.watch) .steps", contest: "#contest:not([hidden]) .side", list: "#card.list:not([hidden]) .grid" };

const PRESS = () => {
  window.pressed = new Set();
  setInterval(() => {
    const c = document.querySelector("#card");
    if (c.hidden || c.matches(".watch, .list") || (c.querySelector(".steps") && !window.pressed.has("card"))) return;
    (c.querySelector("button.main") ?? c.querySelector("button"))?.click();
  }, 250);
};

const ROOM = () => {
  const e = [...document.querySelectorAll("#card, #contest")].find((x) => !x.hidden);
  const r = e?.getBoundingClientRect() ?? { top: 0, bottom: 0 };
  return { board: `${Math.round(r.top)}-${Math.round(r.bottom)}`, below: Math.round(innerHeight - r.bottom), sides: `${innerWidth}x${innerHeight}` };
};

module.exports = { CATCH, CONTEXTS, GAME, PRESS, ROOM, SMALL_TARGETS, STILLS, gapsOf, summary, line };
