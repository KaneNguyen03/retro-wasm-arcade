// miniquad plugin: test hooks for the browser check in tools/harness.
// Rust side: src/harness.rs.
//
// Out: `window.arcade`, refreshed at the end of every frame:
//   games    [{ id, title, best }]  in menu order; `best` as loaded at start;
//            a game that is not listed yet is not in it
//   frame    frames drawn so far
//   screen   "menu" (the lobby, any section) or "game"
//   section  on the lobby: "games", "ranking" or "profile"
//   sheet    the settings sheet is open
//   scroll   how far the lobby section is scrolled, in CSS px of the hub
//   scrollMax  how far it can be scrolled
//   game     id of the running game, or null
//   score    its score
//   status   "running", "won" or "lost"
//   paused   pause panel is up
//   moving   the shutter transition is running, input is ignored
//   chrome   in a game, "table" for a card table (Chrome::Table), else "arcade"
//   frameMs  time the last frame took, in ms
//   at       performance.now() at the end of the last frame
//   probe    in test runs (?seed=), the game's own state text, e.g. the
//            Link Tiles board; "" otherwise
//   targets  { name: { x, y, w, h } } in CSS pixels, only for what can be
//            pressed this frame. Lobby: "tab_games", "tab_ranking",
//            "tab_profile", "settings", "points", "me"; on Games
//            "featured_card" (the featured game), "featured" (its Play
//            button) and a game id per grid card in view; on Profile
//            "nickname"; with the settings sheet open "sound", "music",
//            "motion", "lang_en", "lang_vi", "settings_close". In a
//            game "field", "menu" (not while a sheet or the results card is
//            up), "pause" (not once the run is over), "status" (the status
//            panel, when it has room; at a card table the game's own status
//            line, inside the field), plus "stick" and "action" when the
//            touch pad is shown; paused "resume", "sound", "music", "lobby"
//            and in an arcade game "restart" (play again); asking before a
//            hand is left "stay" and "lobby"; on the results card
//            "again", "lobby" and "reason" (the line saying why it ended);
//            on a card game's entry "room0" to "room2" (Tiến lên) or
//            "practice" (Poker), and while a server is set also "quick"
//            (Poker), "create" and "code"; "back" while Poker is joining
//
// In: URL query parameters, read once by the wasm at start:
//   ?game=<id>   open that game instead of the menu (one that is not listed
//                yet only together with ?seed=)
//   ?seed=<n>    seed the random generator
//   ?step=<ms>   fixed game time per frame, 1 to 100
//   ?inset_t= ?inset_r= ?inset_b= ?inset_l=  safe-area insets in CSS px,
//                in place of the page's (a notch on a real phone)
//   ?hold=<n>    lockstep, on a local page (127.0.0.1, localhost) only: draw
//                n frames, then only the frames a test grants
// and two writable fields: `speed`, game updates per frame, 1 to 64, for
// fast-forwarding through a wait in a test; and `hold`, on a page opened with
// ?hold=, the frames it may still draw (null otherwise): a test adds to it,
// each frame takes one, and at 0 the wasm is not called, so input sent
// meanwhile lands on the next granted frame on any machine.
// Without a query string, and with speed left at 1, the game plays exactly as
// it does without this file.
(function () {
  "use strict";
  var STATUS = ["running", "won", "lost"];
  var SECTIONS = ["games", "ranking", "profile"];
  var lobby = { section: "games", sheet: false, scroll: 0, scrollMax: 0 };
  var state = {
    games: [],
    frame: 0,
    screen: "menu",
    section: "games",
    sheet: false,
    scroll: 0,
    scrollMax: 0,
    game: null,
    score: 0,
    status: "running",
    paused: false,
    moving: false,
    chrome: "arcade",
    frameMs: 0,
    at: 0,
    probe: "",
    speed: 1,
    hold: null,
    rest: false,
    targets: {},
  };
  var ids = [];
  var pending = {};
  var probe = "";
  var last = 0;
  var query;
  try {
    query = new URLSearchParams(window.location.search);
  } catch (e) {
    query = null;
  }
  var local = /^(127\.0\.0\.1|localhost)$/.test(window.location.hostname);
  var hold = query && query.get("hold");
  if (hold && /^[0-9]{1,4}$/.test(hold) && local) {
    state.hold = parseInt(hold, 10);
  }

  function on_init() {
    if (state.hold === null) {
      return;
    }
    // gl.js's loop calls wasm_exports.frame(), and an instance's exports
    // object is frozen (https://webassembly.github.io/spec/js-api/#create-an-exports-object),
    // so a copy with a gated frame stands in for it.
    var exports = wasm_exports;
    wasm_exports = Object.assign({}, exports, {
      frame: function () {
        if (state.hold > 0) {
          exports.frame();
        }
      },
    });
  }

  function register_plugin(importObject) {
    importObject.env.arcade_hook_game = function (id, id_len, title, title_len, best) {
      state.games.push({ id: UTF8ToString(id, id_len), title: UTF8ToString(title, title_len), best: best >>> 0 });
      ids.push(UTF8ToString(id, id_len));
    };
    importObject.env.arcade_hook_unlisted = function (id, id_len) {
      ids.push(UTF8ToString(id, id_len));
    };
    // -1 when the parameter is absent or not valid.
    importObject.env.arcade_hook_param = function (ptr, len) {
      var key = UTF8ToString(ptr, len);
      var raw = query && query.get(key);
      if (raw === null || raw === undefined || ((key === "seats" || key === "auto") && !local)) {
        return -1;
      }
      if (key === "game") {
        return ids.indexOf(raw);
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
    importObject.env.arcade_hook_ui = function (section, sheet, scroll, scrollMax) {
      lobby = { section: SECTIONS[section] || "games", sheet: sheet !== 0, scroll: scroll, scrollMax: scrollMax };
    };
    importObject.env.arcade_hook_state = function (game, score, status, flags) {
      var now = performance.now();
      state.frameMs = last ? now - last : 0;
      last = now;
      state.at = now;
      state.probe = probe;
      probe = "";
      state.frame += 1;
      if (state.hold > 0) {
        state.hold -= 1;
      }
      state.screen = game < 0 ? "menu" : "game";
      state.game = game < 0 ? null : ids[game];
      state.score = score >>> 0;
      state.status = STATUS[status] || "running";
      state.paused = (flags & 1) !== 0;
      state.moving = (flags & 2) !== 0;
      state.chrome = (flags & 8) !== 0 ? "table" : "arcade";
      state.section = lobby.section;
      state.sheet = lobby.sheet;
      state.scroll = lobby.scroll;
      state.scrollMax = lobby.scrollMax;
      state.targets = pending;
      pending = {};
    };
  }

  window.arcade = state;
  // `name` and `version` let gl.js check this file against the crate: the wasm
  // exports `arcade_hooks_crate_version` (src/harness.rs) with the same number.
  miniquad_add_plugin({ register_plugin: register_plugin, on_init: on_init, name: "arcade_hooks", version: 3 });
})();
