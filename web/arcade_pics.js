// miniquad plugin: pictures the wasm draws, fetched and decoded by the
// browser, so no image decoder is built into the wasm. Rust side:
// src/pics.rs.
//
//   arcade_pics_load(path, path_len) -> u32   starts loading one picture
//                                             (a path next to the page),
//                                             returns its number
//   arcade_pics_state(id) -> i32              0 loading, 1 ready, 2 taken,
//                                             -1 failed (also an unknown id)
//   arcade_pics_size(id) -> u32               width << 16 | height, once ready
//   arcade_pics_take(id, ptr, cap) -> u32     copies the RGBA pixels into the
//                                             wasm (cap must hold them all),
//                                             returns their length, and
//                                             forgets them
//
// A picture over 1024 pixels on either side counts as failed.
//
// Out: window.arcadePics, { asked, ready, failed } for the browser check.
(function () {
  "use strict";
  var pics = [];
  var seen = { asked: 0, ready: 0, failed: 0 };
  var SIDE_MOST = 1024;

  function bleed(px, w, h) {
    for (var pass = 0; pass < 3; pass++) {
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var i = (y * w + x) * 4;
          if (px[i + 3] !== 0) continue;
          var from = x > 0 && px[i - 1] !== 0 ? i - 4 : x < w - 1 && px[i + 7] !== 0 ? i + 4 : y > 0 && px[i - w * 4 + 3] !== 0 ? i - w * 4 : y < h - 1 && px[i + w * 4 + 3] !== 0 ? i + w * 4 : -1;
          if (from < 0) continue;
          px[i] = px[from];
          px[i + 1] = px[from + 1];
          px[i + 2] = px[from + 2];
          px[i + 3] = 1;
        }
      }
    }
    for (var k = 3; k < px.length; k += 4) {
      if (px[k] === 1) px[k] = 0;
    }
  }

  function load(path) {
    var pic = { state: 0, w: 0, h: 0, px: null };
    seen.asked += 1;
    fetch(path)
      .then(function (r) {
        if (!r.ok) throw new Error(path + ": HTTP " + r.status);
        return r.blob();
      })
      .then(function (blob) {
        return createImageBitmap(blob);
      })
      .then(function (bitmap) {
        var w = bitmap.width;
        var h = bitmap.height;
        if (w < 1 || h < 1 || w > SIDE_MOST || h > SIDE_MOST) {
          bitmap.close();
          throw new Error("too large");
        }
        var canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        var g = canvas.getContext("2d", { willReadFrequently: true });
        g.drawImage(bitmap, 0, 0);
        bitmap.close();
        var px = g.getImageData(0, 0, w, h).data;
        bleed(px, w, h);
        pic.px = new Uint8Array(px.buffer);
        pic.w = w;
        pic.h = h;
        pic.state = 1;
        seen.ready += 1;
      })
      .catch(function () {
        pic.state = -1;
        seen.failed += 1;
      });
    return pic;
  }

  function register_plugin(importObject) {
    importObject.env.arcade_pics_load = function (ptr, len) {
      pics.push(load(UTF8ToString(ptr, len)));
      return pics.length - 1;
    };
    importObject.env.arcade_pics_state = function (id) {
      return pics[id] ? pics[id].state : -1;
    };
    importObject.env.arcade_pics_size = function (id) {
      var pic = pics[id];
      return pic && pic.state === 1 ? ((pic.w << 16) | pic.h) >>> 0 : 0;
    };
    importObject.env.arcade_pics_take = function (id, ptr, cap) {
      var pic = pics[id];
      if (!pic || pic.state !== 1 || cap < pic.px.length) return 0;
      new Uint8Array(wasm_memory.buffer, ptr, pic.px.length).set(pic.px);
      var n = pic.px.length;
      pic.px = null;
      pic.state = 2;
      return n;
    };
  }

  window.arcadePics = seen;
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_pics", version: 1 });
})();
