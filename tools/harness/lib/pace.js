"use strict";

const WINDOW_MS = 75;
const LONG_MS = 33.4;
const WALKED = 50;
const SPARE_MS = 30_000;

async function emulate(cdp, { width, height, dpr, slow }) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: true, screenWidth: width, screenHeight: height });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slow });
}

function within(ms, what, work) {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: not done within ${ms / 1000} s`)), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function sample(page, ms) {
  const work = page.evaluate(
    (span) =>
      new Promise((resolve) => {
        const plain = wasm_exports;
        const out = [];
        let draws = 0;
        let bytes = 0;
        let textures = 0;
        const tap = (name, count) => {
          const own = Object.hasOwn(gl, name);
          const call = gl[name];
          gl[name] = (...a) => {
            count(a);
            return call.apply(gl, a);
          };
          return () => (own ? (gl[name] = call) : delete gl[name]);
        };
        const untap = [
          tap("drawElementsInstanced", () => (draws += 1)),
          tap("bufferSubData", (a) => (bytes += a[2].byteLength)),
          tap("texImage2D", () => (textures += 1)),
          tap("texSubImage2D", () => (textures += 1)),
        ];
        const started = performance.now();
        wasm_exports = Object.assign({}, plain, {
          frame() {
            const at = performance.now();
            [draws, bytes, textures] = [0, 0, 0];
            plain.frame();
            out.push({ at, cpu: performance.now() - at, draws, bytes, textures, heap: performance.memory ? performance.memory.usedJSHeapSize : 0, probe: window.arcade.probe });
            if (at - started < span) return;
            wasm_exports = plain;
            for (const back of untap) back();
            resolve({ frames: out, canvas: [canvas.width, canvas.height] });
          },
        });
      }),
    ms
  );
  return within(ms + SPARE_MS, `${ms / 1000} s of frames`, work);
}

const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];

function motion(frames) {
  const seen = frames.map((f) => ({ at: f.at, ...JSON.parse(f.probe) }));
  const moved = (a, b) => a[0] !== b[0] || a[1] !== b[1];
  let walking = 0;
  let still = 0;
  const steps = [];
  const behind = [];
  for (let s = 0; seen.length && s < seen[0].seats.length; s++) {
    const changes = seen.filter((f, i) => i > 0 && moved(f.seats[s], seen[i - 1].seats[s])).map((f) => f.at);
    let tickMove = 0;
    for (let i = 1; i < seen.length; i++) {
      const now = seen[i].at;
      const [was, is] = [seen[i - 1].seats[s], seen[i].seats[s]];
      if (moved(was, is)) tickMove = Math.hypot(is[0] - was[0], is[1] - was[1]) / Math.max(1, seen[i].tick - seen[i - 1].tick);
      if (!seen[i].seats[s][2] || !changes.some((c) => c <= now && now - c < WINDOW_MS) || !changes.some((c) => c > now && c - now < WINDOW_MS)) continue;
      const [a, b] = [seen[i - 1].drawn[s], seen[i].drawn[s]];
      const step = (Math.hypot(b[0] - a[0], b[1] - a[1]) / 600) * seen[i].tile;
      walking += 1;
      still += step === 0 ? 1 : 0;
      steps.push(step);
      behind.push(Math.hypot(is[0] - b[0] / 10, is[1] - b[1] / 10) / tickMove);
    }
  }
  steps.sort((a, b) => a - b);
  const mean = steps.reduce((n, s) => n + s, 0) / (steps.length || 1);
  const gaps = [];
  let last = 0;
  let bursts = 0;
  for (let i = 1; i < seen.length; i++) {
    const n = seen[i].tick - seen[i - 1].tick;
    if (n > 1) bursts += 1;
    if (n > 0) {
      if (last) gaps.push(seen[i].at - last);
      last = seen[i].at;
    }
  }
  gaps.sort((a, b) => a - b);
  return { walking, still, mean, stepP95: at(steps, 0.95) || 0, most: steps[steps.length - 1] || 0, behind: behind.reduce((n, b) => n + b, 0) / (behind.length || 1), behindMost: behind.reduce((n, b) => Math.max(n, b), 0), bursts, tickGap: [0.5, 0.95, 1].map((q) => at(gaps, q) || 0) };
}

function pace({ frames, canvas }) {
  const sorted = (list) => [...list].sort((a, b) => a - b);
  const gaps = sorted(frames.slice(1).map((f, i) => f.at - frames[i].at));
  const cpu = sorted(frames.map((f) => f.cpu));
  const drops = frames.slice(1).filter((f, i) => f.heap < frames[i].heap).length;
  return {
    canvas,
    frames: gaps.length,
    p50: at(gaps, 0.5),
    p95: at(gaps, 0.95),
    long: gaps.filter((g) => g > LONG_MS).length,
    cpu50: at(cpu, 0.5),
    cpu95: at(cpu, 0.95),
    draws: at(sorted(frames.map((f) => f.draws)), 0.5),
    kb: at(sorted(frames.map((f) => f.bytes)), 0.5) / 1024,
    textures: frames.reduce((n, f) => n + (f.textures || 0), 0),
    drops,
    ...motion(frames),
  };
}

function line(what, p) {
  const n = (v) => v.toFixed(1);
  return [
    `${what}: canvas ${p.canvas.join("x")}, ${p.frames} frames`,
    `frame p50 ${n(p.p50)} ms, p95 ${n(p.p95)} ms, ${p.long} over 33 ms`,
    `wasm and JS p50 ${n(p.cpu50)} ms, p95 ${n(p.cpu95)} ms; ${p.draws} draw calls, ${n(p.kb)} KB of vertices and indices a frame, ${p.textures} texture uploads in all; the JS heap shrank ${p.drops} times`,
    p.walking < WALKED ? `motion not judged: ${p.walking} frames of a walking animal` : `an animal walking: drawn still in ${p.still} of ${p.walking} frames, step mean ${n(p.mean)}, p95 ${n(p.stepP95)}, most ${n(p.most)} CSS px, behind its place at the tick by ${p.behind.toFixed(2)} ticks on average, ${p.behindMost.toFixed(2)} at most`,
    `ticks ${p.tickGap.map(n).join(" / ")} ms apart (p50, p95, most), ${p.bursts} frames with two or more`,
  ].join("; ");
}

module.exports = { emulate, within, sample, pace, line };
