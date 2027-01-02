"use strict";

const DRAWING = () => {
  const seen = (window.__seen = { calls: 0, triangles: 0, spared: 0, frames: 0, gaps: [], last: 0, off: false });
  seen.draw = async (on) => {
    seen.off = !on;
    if (!on) return;
    for (let batch = 0; batch < 3; batch++) await new Promise((done) => requestAnimationFrame(done));
    seen.gaps = [];
  };
  const gl = WebGL2RenderingContext.prototype;
  const clear = gl.clear;
  gl.clear = function (...args) {
    if (!seen.off) return clear.apply(this, args);
  };
  for (const [name, count, copies] of [["drawElements", 1], ["drawArrays", 2], ["drawElementsInstanced", 1, 4], ["drawArraysInstanced", 2, 3]]) {
    const draw = gl[name];
    gl[name] = function (...args) {
      if (seen.off) {
        seen.spared += 1;
        return;
      }
      seen.calls += 1;
      seen.triangles += (args[count] / 3) * (copies ? args[copies] : 1);
      return draw.apply(this, args);
    };
  }
  const tick = (now) => {
    if (seen.last) seen.gaps.push(now - seen.last);
    seen.last = now;
    seen.frames += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

module.exports = { DRAWING };
