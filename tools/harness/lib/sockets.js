"use strict";

/**
 * An init script that wraps the page's WebSocket before the page's own code
 * runs, for the browser check.
 *
 * - window.__sockets: every socket the page opened, oldest first.
 * - socket.__frozen = true: drops what the socket receives and sends, as a
 *   connection that went quiet without closing.
 * - window.__flap = true: closes each new socket 100 ms after it opens.
 * - window.__gate = { after: "count" } holds back every message after the
 *   first one of that kind; { at: "end" } holds back that one and every one
 *   after it. window.__release() hands what was held on to the page in order
 *   and lifts the gate. Playwright's "framereceived" still sees each message
 *   when it arrives, so a script reads the wire while the page waits.
 */
const SOCKETS = `(() => {
  const Native = window.WebSocket;
  window.__sockets = [];
  window.__flap = false;
  window.__gate = null;
  window.__release = () => {
    window.__gate = null;
    for (const s of window.__sockets) s.__handOn();
  };
  class Watched extends Native {
    constructor(...args) {
      super(...args);
      window.__sockets.push(this);
      this.__held = [];
      this.__holding = false;
      this.addEventListener("message", (e) => {
        if (this.__frozen) {
          e.stopImmediatePropagation();
          return;
        }
        const gate = window.__gate;
        const kind = (/"t":"(\\w+)"/.exec(typeof e.data === "string" ? e.data : "") || [])[1];
        if (gate && kind !== undefined && gate.at === kind) this.__holding = true;
        if (this.__holding) {
          this.__held.push(e.data);
          e.stopImmediatePropagation();
        } else if (gate && kind !== undefined && gate.after === kind) this.__holding = true;
      });
      this.addEventListener("open", () => {
        if (window.__flap) setTimeout(() => this.close(3000, "flap"), 100);
      });
    }
    __handOn() {
      this.__holding = false;
      for (const data of this.__held.splice(0)) this.dispatchEvent(new MessageEvent("message", { data }));
    }
    send(data) {
      if (!this.__frozen) super.send(data);
    }
  }
  window.WebSocket = Watched;
})();`;

module.exports = { SOCKETS };
