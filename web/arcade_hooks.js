// miniquad plugin: test hooks for the browser check in tools/harness.
// Rust side: src/harness.rs.
//
// Out: `window.arcade`, refreshed at the end of every frame:
//   games    [{ id, title, best }]  in menu order; `best` as loaded at start
//   frame    frames drawn so far
//   screen   "menu" or "game"
//   game     id of the running game, or null
//   score    its score
//   status   "running", "won" or "lost"
//   paused   pause panel is up
//   moving   the shutter transition is running, input is ignored
//   glow     the frame was drawn with the glow pass (src/post.rs)
//   frameMs  time the last frame took, in ms
//   at       performance.now() at the end of the last frame
//   probe    in test runs (?seed=), the game's own state text, e.g. the
//            Link Tiles board; "" otherwise
//   targets  { name: { x, y, w, h } } in CSS pixels: a game id per menu card,
//            and in a game "field", "menu", "restart", "pause", plus "stick"
//            and "action" when the touch pad is shown
//
// In: URL query parameters, read once by the wasm at start:
//   ?game=<id>   open that game instead of the menu
//   ?seed=<n>    seed the random generator
//   ?step=<ms>   fixed game time per frame, 1 to 100
//   ?glow=<0|1>  glow off, or on whatever the frame rate
// and one writable field, `speed`: game updates per frame, 1 to 64, for
// fast-forwarding through a wait in a test.
// Without a query string, and with speed left at 1, the game plays exactly as
// it does without this file.
(function () {
  "use strict";
  var STATUS = ["running", "won", "lost"];
  var state = {
    games: [],
    frame: 0,
    screen: "menu",
    game: null,
    score: 0,
    status: "running",
    paused: false,
    moving: false,
    glow: false,
    frameMs: 0,
    at: 0,
    probe: "",
    speed: 1,
    targets: {},
  };
  var pending = {};
  var probe = "";
  var last = 0;
  var query;
  try {
    query = new URLSearchParams(window.location.search);
  } catch (e) {
    query = null;
  }

  function register_plugin(importObject) {
    importObject.env.arcade_hook_game = function (id, id_len, title, title_len, best) {
      state.games.push({ id: UTF8ToString(id, id_len), title: UTF8ToString(title, title_len), best: best >>> 0 });
    };
    // -1 when the parameter is absent or not valid.
    importObject.env.arcade_hook_param = function (ptr, len) {
      var key = UTF8ToString(ptr, len);
      var raw = query && query.get(key);
      if (raw === null || raw === undefined) {
        return -1;
      }
      if (key === "game") {
        for (var i = 0; i < state.games.length; i++) {
          if (state.games[i].id === raw) {
            return i;
          }
        }
        return -1;
      }
      return /^[0-9]{1,9}$/.test(raw) ? parseInt(raw, 10) : -1;
    };
    importObject.env.arcade_hook_target = function (ptr, len, x, y, w, h) {
      pending[UTF8ToString(ptr, len)] = { x: x, y: y, w: w, h: h };
    };
    importObject.env.arcade_hook_probe = function (ptr, len) {
      probe = UTF8ToString(ptr, len);
    };
    importObject.env.arcade_hook_speed = function () {
      var speed = state.speed | 0;
      return speed < 1 ? 1 : speed > 64 ? 64 : speed;
    };
    importObject.env.arcade_hook_state = function (game, score, status, flags) {
      var now = performance.now();
      state.frameMs = last ? now - last : 0;
      last = now;
      state.at = now;
      state.probe = probe;
      probe = "";
      state.frame += 1;
      state.screen = game < 0 ? "menu" : "game";
      state.game = game < 0 ? null : state.games[game].id;
      state.score = score >>> 0;
      state.status = STATUS[status] || "running";
      state.paused = (flags & 1) !== 0;
      state.moving = (flags & 2) !== 0;
      state.glow = (flags & 4) !== 0;
      state.targets = pending;
      pending = {};
    };
  }

  window.arcade = state;
  // `name` and `version` let gl.js check this file against the crate: the wasm
  // exports `arcade_hooks_crate_version` (src/harness.rs) with the same number.
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_hooks", version: 1 });
})();
