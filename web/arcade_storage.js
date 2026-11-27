// miniquad plugin: integer key/value storage backed by window.localStorage.
// Rust side: src/common.rs (`store_get` / `store_set`).
// Every access is wrapped because localStorage throws in some private modes.
(function () {
  "use strict";
  var PREFIX = "retro-wasm-arcade:";

  function register_plugin(importObject) {
    importObject.env.arcade_store_get = function (ptr, len) {
      try {
        var raw = window.localStorage.getItem(PREFIX + UTF8ToString(ptr, len));
        var n = raw === null ? 0 : parseInt(raw, 10);
        return isFinite(n) ? n | 0 : 0;
      } catch (e) {
        return 0;
      }
    };
    importObject.env.arcade_store_set = function (ptr, len, value) {
      try {
        window.localStorage.setItem(PREFIX + UTF8ToString(ptr, len), String(value | 0));
      } catch (e) {
        /* storage unavailable: scores simply do not persist */
      }
    };
  }

  // `name` and `version` let gl.js check this file against the crate: the wasm
  // exports `arcade_storage_crate_version` (src/common.rs) with the same number.
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_storage", version: 1 });
})();
