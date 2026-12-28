"use strict";

const { within } = require("./pace");

const SPAN_MS = 30_000;

function presses(page, { stick, most }) {
  const work = page.evaluate(
    ([at, count, span]) =>
      new Promise((resolve) => {
        const [LEFT, RIGHT] = [3, 4];
        const plain = wasm_exports;
        const { send } = WebSocket.prototype;
        const out = { tries: [], blocked: 0, ended: "time", frames: 0 };
        const started = performance.now();
        let want = RIGHT;
        let one = null;
        let was = null;
        let quiet = started;
        let next = null;
        const finger = (kind, x) => {
          const touch = new Touch({ identifier: 77, target: canvas, clientX: x, clientY: at.y });
          canvas.dispatchEvent(new TouchEvent(kind, { changedTouches: [touch], touches: kind === "touchend" ? [] : [touch], bubbles: true, cancelable: true }));
        };
        const key = (kind) => canvas.dispatchEvent(new KeyboardEvent(kind, { code: want === RIGHT ? "ArrowRight" : "ArrowLeft", bubbles: true, cancelable: true }));
        const rest = () => at && finger("touchstart", at.x);
        const press = () => (at ? finger("touchmove", at.x + (want === RIGHT ? 30 : -30)) : key("keydown"));
        const release = () => (at ? finger("touchend", at.x) : key("keyup"));
        WebSocket.prototype.send = function (data) {
          if (one && one.sent === null && /"i":"\d*[1-9]/.test(String(data))) one.sent = performance.now() - one.at;
          return send.call(this, data);
        };
        const stop = (why) => {
          wasm_exports = plain;
          WebSocket.prototype.send = send;
          clearTimeout(next);
          release();
          out.ended = why;
          out.seconds = (performance.now() - started) / 1000;
          resolve(out);
        };
        wasm_exports = Object.assign({}, plain, {
          frame() {
            const begun = performance.now();
            plain.frame();
            const now = performance.now();
            out.frames += 1;
            const p = JSON.parse(window.arcade.probe || "{}");
            if (p.phase !== "Play" || !p.seats[0][2]) return stop("the round or the player");
            if (now - started > span) return stop("time");
            const [sim, drawn] = [p.seats[0].slice(0, 2).join(), p.drawn[0].join()];
            const [stepped, moved] = [was && sim !== was.sim, was && drawn !== was.drawn];
            was = { sim, drawn };
            if (one) {
              if (one.read === null && p.dir === want) one.read = begun - one.at;
              if (one.stepped === null && stepped) one.stepped = now - one.at;
              if (moved) {
                out.tries.push({ read: one.read, sent: one.sent, stepped: one.stepped, drawn: now - one.at });
              } else if (now - one.at < 1500) return;
              else out.blocked += 1;
              release();
              [one, want, quiet] = [null, want === RIGHT ? LEFT : RIGHT, now];
              if (out.tries.length >= count) stop("done");
              return;
            }
            if (stepped || moved || p.dir !== 0) quiet = now;
            if (next === null && now - quiet > 350) {
              rest();
              next = setTimeout(() => {
                next = null;
                one = { at: performance.now(), read: null, sent: null, stepped: null };
                press();
              }, 120 + Math.random() * 200);
            }
          },
        });
      }),
    [stick || null, most, SPAN_MS]
  );
  return within(SPAN_MS * 2, "the timed presses", work);
}

function pressLine(what, r) {
  const stage = (name) => {
    const list = r.tries.map((t) => t[name]).filter((v) => v !== null).sort((a, b) => a - b);
    if (!list.length) return `${name} -`;
    const mean = list.reduce((n, v) => n + v, 0) / list.length;
    return `${name} ${mean.toFixed(0)} (${list[0].toFixed(0)} to ${list[list.length - 1].toFixed(0)})`;
  };
  return `${what}: ${r.tries.length} presses that moved the animal, ${r.blocked} into a wall, ended by ${r.ended}; ms from the press, mean (least to most): ${["read", "sent", "stepped", "drawn"].map(stage).join(", ")}; a frame every ${((r.seconds * 1000) / r.frames).toFixed(1)} ms`;
}

module.exports = { presses, pressLine };
