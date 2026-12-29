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
        const out = { tries: [], blocked: 0, ended: "time", gaps: [] };
        let before = null;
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
          resolve(out);
        };
        wasm_exports = Object.assign({}, plain, {
          frame() {
            const begun = performance.now();
            if (before !== null) out.gaps.push(begun - before);
            before = begun;
            plain.frame();
            const now = performance.now();
            const p = JSON.parse(window.arcade.probe || "{}");
            if (p.phase !== "Play" || !p.seats[0][2]) return stop("the round or the player");
            if (now - started > span) return stop("time");
            const [sim, drawn] = [p.seats[0].slice(0, 2).join(), p.drawn[0].join()];
            const [stepped, moved] = [was && sim !== was.sim, was && drawn !== was.drawn];
            was = { sim, drawn };
            if (one) {
              if (one.read === null && p.dir === want) one.read = begun - one.at;
              else if (one.read !== null) one.waited += 1;
              if (one.stepped === null && stepped) one.stepped = now - one.at;
              if (moved) {
                out.tries.push({ read: one.read, sent: one.sent, stepped: one.stepped, drawn: now - one.at, waited: one.waited });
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
                one = { at: performance.now(), read: null, sent: null, stepped: null, waited: 0 };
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

function plant(page, at) {
  const work = page.evaluate(
    (spot) =>
      new Promise((resolve) => {
        const plain = wasm_exports;
        const out = { gaps: [], tries: [] };
        let before = null;
        let one = null;
        const finger = (kind) => {
          const touch = new Touch({ identifier: 78, target: canvas, clientX: spot.x, clientY: spot.y });
          canvas.dispatchEvent(new TouchEvent(kind, { changedTouches: [touch], touches: kind === "touchend" ? [] : [touch], bubbles: true, cancelable: true }));
        };
        setTimeout(() => {
          one = { at: performance.now(), read: null, stepped: null, waited: -1 };
          finger("touchstart");
        }, 300 + Math.random() * 200);
        wasm_exports = Object.assign({}, plain, {
          frame() {
            const begun = performance.now();
            if (before !== null) out.gaps.push(begun - before);
            before = begun;
            plain.frame();
            if (!one) return;
            const now = performance.now();
            const p = JSON.parse(window.arcade.probe);
            if (one.read === null) one.read = begun - one.at;
            one.waited += 1;
            if (one.stepped === null && p.mine > 0) one.stepped = now - one.at;
            if (p.laid === 0 && now - one.at < 5000) return;
            if (p.laid > 0) out.tries.push({ read: one.read, stepped: one.stepped, drawn: now - one.at, waited: one.waited });
            wasm_exports = plain;
            finger("touchend");
            resolve(out);
          },
        });
      }),
    at
  );
  return within(SPAN_MS, "the timed plant", work);
}

const sorted = (list) => [...list].sort((a, b) => a - b);
const spread = (list) => {
  const s = sorted(list);
  const at = (q) => s[Math.max(0, Math.ceil(s.length * q) - 1)].toFixed(0);
  return s.length ? `${(s.reduce((n, v) => n + v, 0) / s.length).toFixed(0)} / ${at(0.5)} / ${at(0.95)} / ${at(1)}` : "-";
};

function pressLine(what, r) {
  const stage = (name) => `${name} ${spread(r.tries.map((t) => t[name]).filter((v) => v !== null && v !== undefined))}`;
  const missed = r.blocked === undefined ? "" : `, ${r.blocked} into a wall, ended by ${r.ended}`;
  return `${what}: ${r.tries.length} presses drawn${missed}; ms from the press, mean / median / p95 / most: ${["read", "sent", "stepped", "drawn"].map(stage).join(", ")}; frames ${spread(r.gaps)} ms apart`;
}

module.exports = { presses, plant, pressLine };
