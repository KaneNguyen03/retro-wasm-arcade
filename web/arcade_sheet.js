// The page's own dialogs, in place of the browser's alert, confirm and
// prompt, which scripts/guardrails.sh keeps out of web/. Each is a modal
// <dialog>, styled as #arcade-sheet in index.html: the canvas behind it gets
// no keys and no taps, Escape (and Android's Back) cancels, Enter in the
// field takes OK, and the focus goes back where it was. One at a time: a new
// question cancels the one open, a notice waits for it to close. Text goes in
// as text, never as HTML. On a touch screen the field takes the focus (and
// the keyboard comes up) only when it is empty. The browser's own menu (to
// paste) works in the field.
//
//   arcadeSheet.ask(title, value, opts) -> the text, or null when cancelled
//       opts: body, max (characters), filter (a test of one character),
//       placeholder, extra ([label, () => a new value]), check (the value ->
//       "" to take it, else why not, shown under the field; or a Promise)
//   arcadeSheet.confirm(title, body, ok, cancel, opts) -> true or false
//       opts: danger (the main button in the danger colour, Cancel focused),
//       code (shown in a read-only field with a Copy button)
//   arcadeSheet.notice(title, body) -> once closed
//   arcadeSheet.copy(title, text, body) -> once closed: `text` in a
//       read-only field with a Copy button
//   arcadeSheet.clip(text) -> whether the clipboard took `text`
//   arcadeSheet.cancel()   closes the open sheet as cancelled
(function () {
  "use strict";
  var STOPPED = ["keydown", "keyup", "keypress", "pointerdown", "paste", "copy", "cut"];
  var open = null;

  function say(en, vi) {
    return document.documentElement.lang === "vi" ? vi : en;
  }

  function fine() {
    return Boolean(window.matchMedia && window.matchMedia("(pointer: fine)").matches);
  }

  function add(parent, tag, text, id) {
    var e = document.createElement(tag);
    if (text) e.textContent = text;
    if (id) e.id = "arcade-sheet-" + id;
    parent.appendChild(e);
    return e;
  }

  function fit() {
    var v = window.visualViewport;
    if (open && v) {
      open.dlg.style.top = v.offsetTop + "px";
      open.dlg.style.height = v.height + "px";
    }
  }

  function clip(text) {
    try {
      return navigator.clipboard.writeText(text).then(
        function () {
          return true;
        },
        function () {
          return false;
        }
      );
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function finish(s, value) {
    if (s !== open) return;
    open = null;
    if (s.field) s.field.value = "";
    if (s.dlg.open && s.dlg.close) s.dlg.close();
    s.dlg.remove();
    var back = s.back && s.back !== document.body && s.back.isConnected ? s.back : document.getElementById("glcanvas");
    if (back) back.focus();
    s.resolve(value);
  }

  function cancel() {
    if (open) finish(open, open.none);
  }

  function later(make) {
    return open
      ? open.done.then(function () {
          return later(make);
        })
      : make();
  }

  function sheet(title, body, none) {
    cancel();
    var s = { none: none, back: document.activeElement, dlg: document.createElement("dialog") };
    s.done = new Promise(function (resolve) {
      s.resolve = resolve;
    });
    s.dlg.id = "arcade-sheet";
    s.dlg.setAttribute("aria-modal", "true");
    s.dlg.setAttribute("aria-labelledby", "arcade-sheet-title");
    s.card = add(s.dlg, "div");
    add(s.card, "h2", title, "title");
    if (body) {
      add(s.card, "p", body, "body");
      s.dlg.setAttribute("aria-describedby", "arcade-sheet-body");
    }
    STOPPED.forEach(function (type) {
      s.dlg.addEventListener(type, function (e) {
        e.stopPropagation();
      });
    });
    s.dlg.addEventListener("contextmenu", function (e) {
      if (e.target === s.field) e.stopPropagation();
    });
    s.dlg.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault();
        finish(s, s.none);
      } else if (e.key === "Tab") {
        var all = s.dlg.querySelectorAll("input, button");
        var first = all[0];
        var last = all[all.length - 1];
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    });
    s.dlg.addEventListener("close", function () {
      finish(s, s.none);
    });
    return s;
  }

  function field(s, value) {
    var f = (s.field = add(s.card, "input"));
    f.type = "text";
    f.value = value || "";
    f.autocomplete = "off";
    f.spellcheck = false;
    f.setAttribute("autocorrect", "off");
    f.setAttribute("autocapitalize", "off");
    f.setAttribute("enterkeyhint", "done");
    f.setAttribute("aria-labelledby", "arcade-sheet-title");
    return f;
  }

  function button(s, id, label, kind, run) {
    if (!s.row) s.row = add(s.card, "div");
    var b = add(s.row, "button", label, id);
    b.type = "button";
    if (kind) b.className = kind;
    b.addEventListener("click", run);
    return b;
  }

  function copyable(s, text) {
    var f = field(s, text);
    f.readOnly = true;
    var c = button(s, "copy", say("Copy", "Sao chép"), "", function () {
      clip(text).then(function (copied) {
        if (copied) {
          c.textContent = say("Copied", "Đã sao chép");
        } else {
          f.focus();
          f.setSelectionRange(0, f.value.length);
        }
      });
    });
    c.setAttribute("aria-live", "polite");
  }

  function show(s, first) {
    document.body.appendChild(s.dlg);
    // Set once inserted: an element inserted with autofocus joins the page's
    // autofocus candidates, https://html.spec.whatwg.org/multipage/interaction.html#the-autofocus-attribute
    first.autofocus = true;
    if (s.dlg.showModal) {
      s.dlg.showModal();
    } else {
      s.dlg.setAttribute("open", "");
    }
    open = s;
    fit();
    first.focus();
    if (first === s.field) first.select();
    return s.done;
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fit);
    window.visualViewport.addEventListener("scroll", fit);
  }

  window.arcadeSheet = {
    ask: function (title, value, opts) {
      opts = opts || {};
      var s = sheet(title, opts.body, null);
      var f = field(s, value);
      if (opts.max) f.maxLength = opts.max;
      if (opts.placeholder) f.placeholder = opts.placeholder;
      if (opts.filter) {
        var keep = function (e) {
          var v = Array.from(f.value.normalize("NFC")).filter(opts.filter).join("");
          if (!e.isComposing && v !== f.value) f.value = v;
        };
        f.addEventListener("input", keep);
        f.addEventListener("compositionend", keep);
      }
      var why = opts.check ? add(s.card, "p") : null;
      if (why) why.setAttribute("role", "alert");
      if (opts.extra) {
        button(s, "extra", opts.extra[0], "", function () {
          f.value = opts.extra[1]();
          if (why) why.textContent = "";
          f.focus();
        });
      }
      button(s, "cancel", say("Cancel", "Huỷ"), "", function () {
        finish(s, null);
      });
      var ok = button(s, "ok", "OK", "main", function () {
        var v = f.value;
        if (!opts.check) {
          finish(s, v);
        } else if (!ok.hasAttribute("aria-disabled")) {
          ok.setAttribute("aria-disabled", "true");
          Promise.resolve(opts.check(v)).then(function (refused) {
            ok.removeAttribute("aria-disabled");
            if (refused) {
              why.textContent = refused;
            } else {
              finish(s, v);
            }
          });
        }
      });
      f.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          ok.click();
        }
      });
      return show(s, !f.value || fine() ? f : ok);
    },
    confirm: function (title, body, ok, no, opts) {
      var s = sheet(title, body, false);
      var danger = Boolean(opts && opts.danger);
      if (opts && opts.code) {
        copyable(s, opts.code);
      }
      var stay = button(s, "cancel", no || say("Cancel", "Huỷ"), "", function () {
        finish(s, false);
      });
      var go = button(s, "ok", ok || "OK", danger ? "danger" : "main", function () {
        finish(s, true);
      });
      return show(s, danger ? stay : go);
    },
    notice: function (title, body) {
      return later(function () {
        var s = sheet(title, body);
        return show(
          s,
          button(s, "ok", "OK", "main", function () {
            finish(s);
          })
        );
      });
    },
    copy: function (title, text, body) {
      var s = sheet(title, body);
      copyable(s, text);
      return show(
        s,
        button(s, "ok", "OK", "main", function () {
          finish(s);
        })
      );
    },
    clip: clip,
    cancel: cancel,
  };
})();
