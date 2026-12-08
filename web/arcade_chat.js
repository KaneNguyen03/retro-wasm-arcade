// miniquad plugin: the text field of the table chat (src/chat.rs,
// docs/online-tables.md "Chat"). The canvas draws everything else; this is
// one plain <input> laid over the chat panel while it is open, so phones get
// their own keyboard (and Vietnamese input methods) and desktops type as
// usual. What the player types never becomes HTML: it is read from the
// input's value and handed to the wasm as text.
//
//   arcade_chat_show(x, y, w, h, sw, sh, lang, max)
//                        lays the field over (x, y, w, h), in the canvas's
//                        own units (sw x sh is the whole canvas in them)
//   arcade_chat_hide()   removes it from view (keeps what was typed)
//   arcade_chat_length() -> u32
//                        characters typed so far (code points, NFC)
//   arcade_chat_submit() sends what is typed (as Enter does)
//   arcade_chat_restore(ptr, len)
//                        puts a refused line back (if the field is empty)
//   arcade_chat_take(ptr, cap) -> u32
//                        the oldest text sent, removed when it fits; its
//                        length in bytes; 0 when none
(function () {
  "use strict";
  var input = null;
  var sent = [];
  var max = 250;
  var shown = false;
  var focusedOnce = false;

  function chars(s) {
    return Array.from(s.normalize("NFC")).length;
  }

  function cut(text) {
    if (!window.Intl || !Intl.Segmenter) {
      return Array.from(text).slice(0, max).join("");
    }
    var parts = Array.from(new Intl.Segmenter().segment(text));
    var out = "";
    var n = 0;
    for (var i = 0; i < parts.length; i++) {
      n += Array.from(parts[i].segment).length;
      if (n > max) {
        break;
      }
      out += parts[i].segment;
    }
    return out;
  }

  function make() {
    input = document.createElement("input");
    input.type = "text";
    input.id = "arcade-chat-input";
    input.setAttribute("autocomplete", "off");
    input.setAttribute("autocorrect", "on");
    input.setAttribute("autocapitalize", "sentences");
    input.setAttribute("enterkeyhint", "send");
    input.setAttribute("aria-label", "Chat");
    input.spellcheck = false;
    var st = input.style;
    st.position = "fixed";
    st.zIndex = "5";
    st.boxSizing = "border-box";
    st.margin = "0";
    st.padding = "0 12px";
    st.font = "16px 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    st.color = "#f2f7ff";
    st.background = "#0b1830";
    st.border = "2px solid #2de2c8";
    st.borderRadius = "12px";
    st.outline = "none";
    st.display = "none";
    input.addEventListener("input", function () {
      if (chars(input.value) > max) {
        input.value = cut(input.value.normalize("NFC"));
      }
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submit();
      } else if (e.key === "Escape") {
        input.blur();
      }
      e.stopPropagation();
    });
    document.body.appendChild(input);
  }

  function submit() {
    if (!input) {
      return;
    }
    var text = input.value.replace(/[\r\n]+/g, " ").normalize("NFC");
    if (text.trim() === "") {
      return;
    }
    sent.push(cut(text));
    if (sent.length > 4) {
      sent.shift();
    }
    input.value = "";
  }

  function show(x, y, w, h, sw, sh, lang, limit) {
    if (!input) {
      make();
    }
    max = limit > 0 ? limit : 250;
    input.maxLength = max * 2;
    input.placeholder = lang === 1 ? "Nhập tin nhắn…" : "Type a message…";
    var canvas = document.getElementById("glcanvas") || document.querySelector("canvas");
    var r = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: sw, height: sh };
    var kx = r.width / Math.max(1, sw);
    var ky = r.height / Math.max(1, sh);
    var st = input.style;
    st.left = Math.round(r.left + x * kx) + "px";
    st.top = Math.round(r.top + y * ky) + "px";
    st.width = Math.max(40, Math.round(w * kx)) + "px";
    st.height = Math.max(36, Math.round(h * ky)) + "px";
    if (!shown) {
      st.display = "block";
      shown = true;
      var fine = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
      if (fine || !focusedOnce) {
        focusedOnce = true;
        if (fine) {
          input.focus({ preventScroll: true });
        }
      }
    }
  }

  function hide() {
    if (input && shown) {
      input.blur();
      input.style.display = "none";
    }
    shown = false;
  }

  function register_plugin(importObject) {
    importObject.env.arcade_chat_show = function (x, y, w, h, sw, sh, lang, limit) {
      show(x, y, w, h, sw, sh, lang, limit);
    };
    importObject.env.arcade_chat_hide = hide;
    importObject.env.arcade_chat_length = function () {
      return input ? chars(input.value) : 0;
    };
    importObject.env.arcade_chat_submit = function () {
      submit();
      if (input && shown && window.matchMedia && window.matchMedia("(pointer: fine)").matches) {
        input.focus({ preventScroll: true });
      }
    };
    importObject.env.arcade_chat_restore = function (ptr, len) {
      if (input && input.value === "") {
        input.value = new TextDecoder().decode(new Uint8Array(wasm_memory.buffer, ptr, len));
      }
    };
    importObject.env.arcade_chat_take = function (ptr, cap) {
      if (sent.length === 0) {
        return 0;
      }
      var bytes = new TextEncoder().encode(sent[0]);
      if (bytes.length <= cap) {
        new Uint8Array(wasm_memory.buffer, ptr, bytes.length).set(bytes);
        sent.shift();
      }
      return bytes.length;
    };
  }

  window.arcadeChat = {
    shown: function () {
      return shown;
    },
  };

  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_chat", version: 1 });
})();
