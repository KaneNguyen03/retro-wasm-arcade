// miniquad plugin: what the lobby needs to know about the browser and the
// player, beyond integer storage. Rust side: src/device.rs.
//
//   arcade_device_rest(ms)          lets the frame loop (web/gl.js, through
//                                   arcadeRest) wait `ms` for its next frame;
//                                   input or a table's message (arcadeWake)
//                                   ends the wait. A test run (?seed=) never
//                                   waits unless window.arcade.rest is true
//   arcade_device_lang()            1 when the page should start in Vietnamese
//   arcade_device_page_lang(vi)     <html lang> to "vi" (1) or "en" (0)
//   arcade_device_load_failed(text, text_len, button, button_len)
//                                   shows #arcade-load-error with that text
//   arcade_device_reduced_motion()  1 when the system asks for less motion
//   arcade_device_utc_offset()      minutes the local clock is ahead of UTC
//   arcade_device_coarse_pointer()  1 when the main pointer is a finger
//   arcade_device_inset(side)       safe-area inset in CSS px: 0 top, 1 right,
//                                   2 bottom, 3 left (phones with a notch)
//   arcade_device_nickname(ptr, cap)       copies the stored nickname (UTF-8)
//                                          into the wasm, returns its length
//   arcade_device_edit_nickname()          asks for a new one in the page's
//                                          sheet (web/arcade_sheet.js)
//   arcade_device_nickname_changes()       counts stored nicknames, so the
//                                          wasm knows when to read again
//   arcade_device_guard_back(depth) keep `depth` history entries of our own on
//                                   top (0, 1 or 2), so Back (the browser's
//                                   button, Android's back gesture) comes to
//                                   the arcade; 0 takes them away again.
//                                   Called every frame.
//   arcade_device_back_presses()    Back presses that popped one of them
//   arcade_device_can_vibrate()     1 when navigator.vibrate exists (Android;
//                                   not iOS)
//   arcade_device_vibrate(on, gap, again)
//                                   vibrates `on` ms, then after `gap` ms
//                                   `again` ms (0: once)
//   arcade_device_screen(side)      the screen's width (0) or height (1) in CSS
//                                   px, whatever the window's size
//   arcade_device_phone_canvas(side)
//                                   on a screen whose short side is under `side`
//                                   CSS px the canvas has at most 2 pixels per
//                                   CSS px; called once, before it is sized
//   arcade_device_can_turn()        1 when the page can go full screen and
//                                   lock the screen on its side
//   arcade_device_turn(on)          1 (from a tap): full screen, locked on its
//                                   side; 0: gives back what 1 took. Refusals
//                                   are ignored: Chrome locks only in full
//                                   screen and iOS Safari has neither on a
//                                   phone (https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/lock)
//
// The entries are pushed with history.pushState (same URL). Entries are only
// ever added, never re-added after a Back, except when the wasm asks for more
// right after a tap (starting a run, Resume): Chrome lets Back skip entries
// pushed without a user gesture, so a run gets two at its start, one for
// "pause" and one for "back to the lobby". None are pushed before the page's
// first user activation: Chrome marks entries added before one as skippable
// and, with session history full, prunes the oldest skippable entry, which
// can be one of ours, so history.go(-depth) could go past the page (seen
// with a run opened by link and history full):
// https://chromium.googlesource.com/chromium/src/+/main/docs/history_manipulation_intervention.md
// When none are wanted (the player went back to the lobby by tapping)
// history.go(-depth) removes them and the popstate that follows is not
// counted. Any other popstate (a Back) also cancels the page's open sheet
// (web/arcade_sheet.js).
//
// Every storage access is wrapped because localStorage throws in some
// private modes. The nickname lives under the same prefix as the scores.
(function () {
  "use strict";
  var KEY = "retro-wasm-arcade:profile.nickname";
  var MAX_CHARS = ARCADE_PROTO.NICKNAME_MAX;
  var NAME_LETTERS = ARCADE_PROTO.NAME_LETTERS;
  var changes = 0;
  var memoryName = "";
  var insets = [0, 0, 0, 0];
  var probe = null;
  var locked = false;
  var entered = false;
  var seeded = /[?&]seed=/.test(window.location.search);
  var resting = 0;
  var waiting = null;
  var restTimer = 0;
  var phoneSide = 0;
  var fullScale = dpi_scale;
  var GUARD = "neon-arcade-guard";
  // How many of our entries are on top (the state survives a reload).
  var depth = (window.history.state && Number(window.history.state[GUARD])) || 0;
  // history.back() calls of our own whose popstate has not come yet.
  var pending = 0;
  var backs = 0;

  window.addEventListener("popstate", function () {
    if (pending > 0) {
      pending -= 1;
      return;
    }
    if (window.arcadeSheet) window.arcadeSheet.cancel();
    if (depth > 0) {
      depth = (window.history.state && Number(window.history.state[GUARD])) || 0;
      backs += 1;
    }
  });

  function canTurn() {
    try {
      return Boolean(document.fullscreenEnabled && window.screen.orientation && typeof window.screen.orientation.lock === "function");
    } catch (e) {
      return false;
    }
  }

  function canvasScale() {
    var phone = Math.min(window.screen.width, window.screen.height) < phoneSide;
    return phone ? Math.min(fullScale(), 2) : fullScale();
  }

  function readInsets() {
    try {
      if (!probe) {
        probe = document.createElement("div");
        probe.style.cssText =
          "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
          "padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);" +
          "padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left);";
        document.body.appendChild(probe);
      }
      var cs = window.getComputedStyle(probe);
      insets = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(function (v) {
        var n = parseFloat(v);
        return isFinite(n) && n > 0 ? n : 0;
      });
    } catch (e) {
      insets = [0, 0, 0, 0];
    }
  }

  // The rule of `clean_nickname` in crates/proto: NFC, ASCII letters and
  // digits, NAME_LETTERS, space, dot, dash, underscore; spaces squeezed;
  // at most MAX_CHARS characters (code points, not bytes).
  function allowed(ch) {
    return /[A-Za-z0-9 ._-]/.test(ch) || NAME_LETTERS.indexOf(ch) >= 0;
  }

  function clean(raw) {
    var out = "";
    var count = 0;
    for (var ch of String(raw || "").normalize("NFC")) {
      if (/\s/.test(ch)) {
        ch = " ";
      }
      if (!allowed(ch) || (ch === " " && (out === "" || out.slice(-1) === " "))) {
        continue;
      }
      out += ch;
      count += 1;
      if (count >= MAX_CHARS) {
        break;
      }
    }
    return out.replace(/ +$/, "");
  }

  function load() {
    try {
      var v = window.localStorage.getItem(KEY);
      return v === null ? memoryName : v;
    } catch (e) {
      return memoryName;
    }
  }

  function store(name) {
    memoryName = name;
    try {
      window.localStorage.setItem(KEY, name);
    } catch (e) {
      /* storage unavailable: the name lasts for this visit */
    }
    changes += 1;
  }

  function register_plugin(importObject) {
    dpi_scale = importObject.env.dpi_scale = canvasScale;
    importObject.env.arcade_device_phone_canvas = function (side) {
      phoneSide = side;
    };
    importObject.env.arcade_device_lang = function () {
      var langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""]);
      var zone = "";
      try {
        zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      } catch (e) {
        zone = "";
      }
      var vi = Array.prototype.some.call(langs, function (l) { return /^vi\b/i.test(String(l || "")); });
      return vi || zone === "Asia/Ho_Chi_Minh" || zone === "Asia/Saigon" || /[?&]room=[^&]/.test(window.location.search) ? 1 : 0;
    };
    importObject.env.arcade_device_page_lang = function (vi) {
      document.documentElement.lang = vi ? "vi" : "en";
    };
    importObject.env.arcade_device_open_page = function (path, path_len) {
      window.location.assign(UTF8ToString(path, path_len) + "?lang=" + document.documentElement.lang);
    };
    importObject.env.arcade_device_load_failed = function (text, text_len, button, button_len) {
      var box = document.getElementById("arcade-load-error");
      box.querySelector("p").textContent = UTF8ToString(text, text_len);
      box.querySelector("button").textContent = UTF8ToString(button, button_len);
      box.hidden = false;
    };
    importObject.env.arcade_device_reduced_motion = function () {
      try {
        return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0;
      } catch (e) {
        return 0;
      }
    };
    importObject.env.arcade_device_utc_offset = function () {
      return -new Date().getTimezoneOffset();
    };
    importObject.env.arcade_device_can_vibrate = function () {
      try {
        return typeof navigator.vibrate === "function" ? 1 : 0;
      } catch (e) {
        return 0;
      }
    };
    importObject.env.arcade_device_vibrate = function (on, gap, again) {
      try {
        navigator.vibrate(again > 0 ? [on, gap, again] : on);
      } catch (e) {
        /* not allowed yet (no tap so far) or not supported: no buzz */
      }
    };
    importObject.env.arcade_device_screen = function (side) {
      try {
        return Number(side ? window.screen.height : window.screen.width) || 0;
      } catch (e) {
        return 0;
      }
    };
    importObject.env.arcade_device_can_turn = function () {
      return canTurn() ? 1 : 0;
    };
    importObject.env.arcade_device_turn = function (on) {
      try {
        if (on && canTurn()) {
          var lock = function () {
            locked = true;
            return window.screen.orientation.lock("landscape");
          };
          if (document.fullscreenElement) {
            lock().catch(function () {});
          } else {
            entered = true;
            document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(lock).catch(function () {});
          }
        } else if (!on) {
          if (locked) {
            window.screen.orientation.unlock();
          }
          if (entered && document.fullscreenElement) {
            document.exitFullscreen().catch(function () {});
          }
          locked = entered = false;
        }
      } catch (e) {
        locked = entered = false;
      }
    };
    importObject.env.arcade_device_coarse_pointer = function () {
      try {
        return window.matchMedia && window.matchMedia("(pointer: coarse)").matches ? 1 : 0;
      } catch (e) {
        return 0;
      }
    };
    importObject.env.arcade_device_inset = function (side) {
      return insets[side] || 0;
    };
    importObject.env.arcade_device_nickname = function (ptr, cap) {
      var bytes = new TextEncoder().encode(load());
      if (bytes.length > cap) {
        return 0;
      }
      new Uint8Array(wasm_memory.buffer, ptr, bytes.length).set(bytes);
      return bytes.length;
    };
    importObject.env.arcade_device_edit_nickname = function () {
      // After the tap that asked for it has been handled, not inside it.
      window.setTimeout(function () {
        var title = document.documentElement.lang === "vi" ? "Biệt danh" : "Nickname";
        window.arcadeSheet.ask(title, load(), { max: MAX_CHARS, filter: allowed }).then(function (answer) {
          var name = answer === null ? "" : clean(answer);
          if (name) {
            store(name);
            // The arcade server, when there is one (web/arcade_net.js).
            if (window.arcadeNetNickname) {
              window.arcadeNetNickname(load());
            }
          }
        });
      }, 0);
    };
    importObject.env.arcade_device_nickname_changes = function () {
      return changes;
    };
    importObject.env.arcade_device_rest = function (ms) {
      resting = seeded && !(window.arcade && window.arcade.rest) ? 0 : ms;
    };
    importObject.env.arcade_device_back_presses = function () {
      return backs;
    };
    importObject.env.arcade_device_guard_back = function (want) {
      if (pending > 0) {
        return;
      }
      try {
        if (want > 0) {
          var seen = window.navigator.userActivation;
          if (seen && !seen.hasBeenActive) {
            return;
          }
          while (depth < Math.min(want, 2)) {
            depth += 1;
            var state = {};
            state[GUARD] = depth;
            window.history.pushState(state, "");
          }
        } else if (depth > 0) {
          pending += 1;
          window.history.go(-depth);
          depth = 0;
        }
      } catch (e) {
        /* history unavailable (a sandboxed frame): Back keeps its default */
      }
    };
  }

  // For web/arcade_net.js: a device that joins an online account takes the
  // account's nickname when it has none of its own.
  window.arcadeDevice = {
    nickname: load,
    setNickname: function (name) {
      var clean_name = clean(name);
      if (clean_name) {
        store(clean_name);
      }
    },
    // The name sheet puts back the name from before a name the server refused.
    restoreNickname: function (name) {
      store(clean(name));
    },
  };

  window.arcadeRest = function (frame) {
    var ms = resting;
    resting = 0;
    if (ms <= 0) {
      return window.requestAnimationFrame(frame);
    }
    waiting = frame;
    restTimer = window.setTimeout(window.arcadeWake, ms);
    return 0;
  };
  window.arcadeWake = function () {
    var frame = waiting;
    if (frame) {
      waiting = null;
      window.clearTimeout(restTimer);
      window.requestAnimationFrame(frame);
    }
  };
  ["pointerdown", "pointermove", "pointerup", "touchstart", "touchmove", "touchend", "touchcancel", "keydown", "keyup", "wheel", "resize", "focus", "blur", "popstate", "storage"].forEach(function (name) {
    window.addEventListener(name, window.arcadeWake, { capture: true, passive: true });
  });

  window.addEventListener("resize", readInsets);
  // iOS can update env() a moment after orientationchange: read again then.
  window.addEventListener("orientationchange", function () {
    readInsets();
    window.requestAnimationFrame(readInsets);
    window.setTimeout(readInsets, 350);
  });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", readInsets);
  } else {
    readInsets();
  }

  // `name` and `version` let gl.js check this file against the crate: the wasm
  // exports `arcade_device_crate_version` (src/device.rs) with the same number.
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_device", version: 9 });
})();
