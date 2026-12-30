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

module.exports = { CONTEXTS, gapsOf, summary, line };
