// miniquad plugin: the arcade server (server/, docs/backend.md) through fetch.
// Rust side: src/online.rs.
//
// The two settings below are the only place the client names the server and
// the Google client. With API_BASE empty no request is ever made, the arcade
// keeps points on the device exactly as before, and the Google button is
// hidden whatever GOOGLE_CLIENT_ID says.
//
// This file owns the account on this device: the account id, its device key
// and its recovery code, in localStorage under
// "retro-wasm-arcade:net.account". The wasm never sees the key. Signing in
// with Google on a second device keeps the guest account it replaces, with
// its recovery code, so no points are dropped (docs/backend.md, "Google
// sign-in").
//
//   arcade_net_flags()                1 server set, 2 Google set, 4 signed in
//                                     with Google, 8 an account is stored,
//                                     16 its recovery code is known here,
//                                     32 Bomb Factory rooms (any server: the
//                                     live one since the switch-on)
//   arcade_net_account_changes()      goes up when the account on this device
//                                     changes (recovery, Google, sign-out,
//                                     another tab)
//   arcade_net_call(method, path, len, body, len) -> handle
//                                     a POST whatever the method, its JSON body
//                                     with the device key (made on first use)
//                                     added: a CORS-simple request, no
//                                     preflight (https://fetch.spec.whatwg.org/#cors-safelisted-request-header)
//   arcade_net_poll(handle) -> i32    0 waiting, the HTTP status, or -1 when
//                                     the server could not be reached
//   arcade_net_read(handle, ptr, cap) -> u32
//                                     the answer as "key=value" lines (JSON
//                                     flattened: "top.0.nickname=Lan"); the
//                                     length, and nothing written if over cap
//   arcade_net_forget(handle)
//   arcade_net_action(kind, lang)     1 show and copy the recovery code,
//                                     2 enter a code, 3 Google sign-in,
//                                     4 sign out; lang 0 English, 1 Vietnamese
//
// For tests and development, `?api=http://127.0.0.1:<port>` points the page
// at a local `wrangler dev`. It is honoured only when the page itself is
// served from localhost or 127.0.0.1, never on the live site, so a link
// cannot send a player's device key anywhere else. `?api=none` on a local
// page makes it play with no server, as the offline browser check does.
(function () {
  "use strict";
  // The server, e.g. "https://neon-arcade-api.<subdomain>.workers.dev".
  var API_BASE = "https://neon-arcade-api.nguyenxuankha5371.workers.dev";
  // The OAuth client id of type Web (public, not a secret; no client secret
  // is used). Keep it equal to GOOGLE_CLIENT_ID in server/wrangler.toml.
  var GOOGLE_CLIENT_ID = "1038887476447-82m0o24ihql42nm06ptoluj5ghftr3q0.apps.googleusercontent.com";
  // The proof-of-concept server (docs/online-tables.md, "PoC"), used only by
  // the Pages preview at https://poc.neon-arcade-f2w.pages.dev, never by the
  // live site: "https://neon-arcade-api-poc.<subdomain>.workers.dev".
  var POC_API_BASE = "https://neon-arcade-api-poc.nguyenxuankha5371.workers.dev";
  var POC_HOST = "poc.neon-arcade-f2w.pages.dev";

  var PREFIX = "retro-wasm-arcade:";
  var TIMEOUT_MS = 10000;
  var base = API_BASE;
  if (POC_API_BASE && window.location.hostname === POC_HOST) {
    base = POC_API_BASE;
  }
  try {
    var override = new URLSearchParams(window.location.search).get("api");
    var localPage = /^(127\.0\.0\.1|localhost)$/.test(window.location.hostname);
    if (localPage && override && /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(override)) {
      base = override;
    }
    // `?api=none` on a local page: no server at all (the offline browser
    // check, tools/harness/check.js, now that API_BASE names the live one).
    if (localPage && override === "none") {
      base = "";
    }
  } catch (e) {
    /* no override */
  }
  var arena = Boolean(base);
  // The board game's rooms: every server but the live one until its switch-on.
  var board = Boolean(base) && base !== API_BASE;

  var requests = {};
  var nextHandle = 1;
  var changes = 0;
  var making = null;
  var googleLinked = false;
  var lastTotal = 0;
  var memory = {};
  var sentWith = new WeakMap();

  function load(key) {
    try {
      var raw = window.localStorage.getItem(PREFIX + key);
      return raw ? JSON.parse(raw) : memory[key] || null;
    } catch (e) {
      return memory[key] || null;
    }
  }
  function save(key, value) {
    memory[key] = value;
    try {
      if (value === null) {
        window.localStorage.removeItem(PREFIX + key);
      } else {
        window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
      }
    } catch (e) {
      /* storage unavailable: the account lasts for this visit */
    }
  }

  function switchAccount(account) {
    save("net.account", account);
    // Another account: this device's name counts as agreed, so that account's
    // own name is taken (or this one is sent if it has none).
    save("net.nick", localNick());
    googleLinked = false;
    lastTotal = 0;
    changes += 1;
  }

  window.addEventListener("storage", function (e) {
    try {
      if (e.storageArea !== window.localStorage) {
        return;
      }
    } catch (err) {
      return;
    }
    var k = e.key;
    if (k === null) {
      memory = {};
    } else if (typeof k === "string" && k.indexOf(PREFIX) === 0) {
      delete memory[k.slice(PREFIX.length)];
    }
    if (k === null || k === PREFIX + "net.account") {
      googleLinked = false;
      lastTotal = 0;
      changes += 1;
    }
  });

  // fetch with a time limit; resolves to { status, data } or rejects.
  function send(path, body, key) {
    var fields = body ? JSON.parse(body) : {};
    if (key) {
      fields.key = key;
    }
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctrl ? window.setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS) : 0;
    return fetch(base + path, { method: "POST", body: JSON.stringify(fields), signal: ctrl ? ctrl.signal : undefined, cache: "no-store" })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch (e) {
            data = null;
          }
          return { status: res.status, data: data };
        });
      })
      .finally(function () {
        if (timer) {
          window.clearTimeout(timer);
        }
      });
  }

  // The stored account, made on first use.
  function account() {
    var stored = load("net.account");
    if (stored && stored.key) {
      return Promise.resolve(stored);
    }
    if (!making) {
      making = send("/v1/accounts", "", null)
        .then(function (r) {
          if (r.status !== 201 || !r.data || !r.data.key) {
            throw new Error("account " + r.status);
          }
          var meanwhile = load("net.account");
          if (meanwhile && meanwhile.key) {
            return meanwhile;
          }
          var made = { id: r.data.id, key: r.data.key, recovery: r.data.recovery };
          save("net.account", made);
          return made;
        })
        .finally(function () {
          making = null;
        });
    }
    return making;
  }

  // What every authorised answer tells us about the account.
  function observe(path, r, used) {
    var d = r.data;
    var gone = load("net.account");
    if (!gone || gone.key !== used) {
      return;
    }
    // Only the server's explicit "key_revoked" (a well-formed key it does not
    // know, or no longer accepts) forgets the stored account; any other 401,
    // a proxy error or a timeout leaves it alone.
    var revoked = r.status === 401 && d && d.error === "key_revoked";
    if (revoked && gone.recovery) {
      // The key is gone (signed out, or revoked by a new recovery code on
      // another device): start again with a new guest account. The old
      // entry, with its recovery code, is kept under "net.lost", so ENTER
      // CODE can still bring the account back.
      save("net.lost", gone);
      switchAccount(null);
      return;
    }
    if (revoked || (path === "/v1/signout" && r.status === 200)) {
      switchAccount(load("net.guest"));
      save("net.guest", null);
      return;
    }
    if (d && typeof d.google === "boolean") {
      googleLinked = d.google;
    }
    if (d && typeof d.total === "number") {
      lastTotal = d.total;
    }
    if (r.status === 200 && d && typeof d.nickname === "string" && (path === "/v1/me" || path === "/v1/recover")) {
      syncNickname(d.nickname);
    }
  }

  // --- Nickname sync ---------------------------------------------------------
  // "net.nick" is the name this device last agreed with the server. A name
  // that differs from it was typed here since: it is sent. Otherwise the
  // server's name (changed on another device) is taken here. So two devices
  // never undo each other's changes.
  function localNick() {
    return window.arcadeDevice ? window.arcadeDevice.nickname() || "" : "";
  }

  function syncNickname(serverName) {
    var local = localNick();
    var synced = load("net.nick");
    if (local && (local !== synced || !serverName) && local !== serverName) {
      pushNickname(local);
    } else if (serverName && serverName !== local) {
      save("net.nick", serverName);
      if (window.arcadeDevice) {
        window.arcadeDevice.setNickname(serverName);
      }
    } else {
      save("net.nick", local);
    }
  }

  // Answers the server's status (0 when it cannot be reached).
  function pushNickname(name) {
    return authorised("/v1/me/nickname", JSON.stringify({ nickname: name })).then(
      function (r) {
        // Taken (as cleaned by the server), or refused: either way this name
        // is settled and is not sent again until the player types another
        // (the name sheet sends it anyway: a refused name must not pass).
        save("net.nick", r.status === 200 && r.data && r.data.nickname ? r.data.nickname : name);
        return r.status;
      },
      function () {
        /* unreachable: sent again after the next /v1/me */
        return 0;
      }
    );
  }

  function authorised(path, body) {
    return account().then(function (acct) {
      return send(path, body, acct.key).then(function (r) {
        sentWith.set(r, acct.key);
        observe(path, r, acct.key);
        return r;
      });
    });
  }

  function stillHolds(r) {
    var acct = load("net.account");
    return Boolean(acct && acct.key && acct.key === sentWith.get(r));
  }

  function flatten(value, prefix, out) {
    if (value === null || value === undefined) {
      return out;
    }
    if (typeof value === "object") {
      for (var k in value) {
        if (Object.prototype.hasOwnProperty.call(value, k)) {
          flatten(value[k], prefix ? prefix + "." + k : k, out);
        }
      }
      return out;
    }
    out.push(prefix + "=" + String(value).replace(/[\r\n]/g, " "));
    return out;
  }

  // --- Account actions (Profile buttons) -------------------------------------

  function say(lang, en, vi) {
    return lang === 1 ? vi : en;
  }

  function showRecovery(lang) {
    var acct = load("net.account");
    if (!acct || !acct.recovery) {
      return;
    }
    window.arcadeSheet.clip(acct.recovery);
    window.arcadeSheet.copy(say(lang, "Your recovery code (copied).", "Mã khôi phục của bạn (đã sao chép)."), acct.recovery, say(lang, "Keep it safe: it opens this account on another device.", "Hãy giữ kín: mã này mở tài khoản trên thiết bị khác."));
  }

  function enterRecovery(lang) {
    var sheet = window.arcadeSheet;
    sheet.ask(say(lang, "Enter a recovery code from your other device", "Nhập mã khôi phục từ thiết bị kia"), "", { placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX" }).then(function (code) {
      if (!code) {
        return;
      }
      var current = load("net.account");
      if (!current) {
        recover(code, lang);
        return;
      }
      // Always ask, and keep the replaced account, if it has a code, under
      // "net.replaced".
      var own = current.recovery
        ? say(lang, "Its own code is " + current.recovery + " (write it down to come back).", "Mã của nó là " + current.recovery + " (ghi lại để quay lại).")
        : say(lang, "It is signed in with Google: sign in again to come back.", "Tài khoản này đăng nhập bằng Google: đăng nhập lại để quay lại.");
      sheet.confirm(
        say(lang, "This device's account (" + lastTotal + " points) will be replaced.", "Tài khoản trên máy này (" + lastTotal + " điểm) sẽ được thay thế."),
        own + say(lang, " Continue?", " Tiếp tục?"),
        say(lang, "Replace", "Thay tài khoản"),
        null,
        { danger: true }
      ).then(function (keep) {
        if (keep) recover(code, lang);
      });
    });
  }

  function recover(code, lang) {
    var current = load("net.account");
    send("/v1/recover", JSON.stringify({ code: code }), null).then(
      function (r) {
        if (r.status === 200 && r.data && r.data.key) {
          if (current && current.recovery) {
            save("net.replaced", current);
          }
          switchAccount({ id: r.data.id, key: r.data.key, recovery: r.data.recovery });
          observe("/v1/recover", r, r.data.key);
        } else {
          window.arcadeSheet.notice(r.status === 429 ? say(lang, "Too many tries. Wait an hour.", "Thử quá nhiều lần. Hãy đợi một giờ.") : say(lang, "That code was not recognised.", "Mã không đúng."));
        }
      },
      function () {
        window.arcadeSheet.notice(say(lang, "The arcade server cannot be reached.", "Không kết nối được máy chủ."));
      }
    );
  }

  var gisLoading = null;
  function loadGoogle() {
    if (!gisLoading) {
      gisLoading = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = "https://accounts.google.com/gsi/client";
        s.async = true;
        s.onload = resolve;
        s.onerror = function () {
          gisLoading = null;
          reject(new Error("gsi"));
        };
        document.head.appendChild(s);
      });
    }
    return gisLoading;
  }

  // A sheet over the canvas with Google's own button: Google draws it, and it
  // only works from a real tap on it.
  function googleSheet(lang) {
    var veil = document.createElement("div");
    veil.style.cssText = "position:fixed;inset:0;z-index:10;display:flex;align-items:center;justify-content:center;background:rgba(7,6,15,.78);font:16px 'Be Vietnam Pro',system-ui,sans-serif;color:#fff";
    var box = document.createElement("div");
    box.style.cssText = "background:#1b1630;border:1px solid #6d4bd8;border-radius:16px;padding:20px;max-width:340px;margin:16px;text-align:center";
    var note = document.createElement("p");
    note.textContent = say(lang, "Sign in to keep this account on every device. In the Zalo or Facebook browser Google blocks this: use the recovery code instead.", "Đăng nhập để giữ tài khoản trên mọi thiết bị. Trong trình duyệt của Zalo hoặc Facebook, Google chặn việc này: hãy dùng mã khôi phục.");
    note.style.cssText = "margin:0 0 16px;line-height:1.4";
    var slot = document.createElement("div");
    slot.style.cssText = "display:flex;justify-content:center;min-height:44px";
    var cancel = document.createElement("button");
    cancel.textContent = say(lang, "Cancel", "Huỷ");
    cancel.style.cssText = "margin-top:16px;min-width:120px;min-height:44px;border-radius:22px;border:1px solid #29e0ff;background:none;color:#29e0ff;font:inherit";
    box.appendChild(note);
    box.appendChild(slot);
    box.appendChild(cancel);
    veil.appendChild(box);
    document.body.appendChild(veil);
    var close = function () {
      if (veil.parentNode) {
        veil.parentNode.removeChild(veil);
      }
      var canvas = document.getElementById("glcanvas");
      if (canvas) {
        canvas.focus();
      }
    };
    cancel.addEventListener("click", close);
    // The nonce from the server ties Google's answer to this device's key.
    Promise.all([loadGoogle(), authorised("/v1/google/nonce", "")]).then(
      function (both) {
        var nonce = both[1] && both[1].status === 200 && both[1].data ? both[1].data.nonce : "";
        if (!nonce) {
          throw new Error("nonce");
        }
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          nonce: nonce,
          callback: function (answer) {
            close();
            linkGoogle(answer.credential, lang);
          },
        });
        window.google.accounts.id.renderButton(slot, { theme: "filled_black", size: "large", shape: "pill", text: "signin_with", locale: lang === 1 ? "vi" : "en" });
      }
    ).catch(
      function () {
        note.textContent = say(lang, "Google sign-in could not load here. Use the recovery code to move your account.", "Không tải được đăng nhập Google ở đây. Hãy dùng mã khôi phục để chuyển tài khoản.");
      }
    );
  }

  function linkGoogle(idToken, lang) {
    var fail = function () {
      window.arcadeSheet.notice(say(lang, "Google sign-in did not work. Try again later, or use the recovery code.", "Đăng nhập Google không thành công. Hãy thử lại sau hoặc dùng mã khôi phục."));
    };
    authorised("/v1/google/link", JSON.stringify({ idToken: idToken })).then(function (r) {
      if (r.status === 200 && r.data && r.data.status === "linked") {
        if (stillHolds(r)) {
          googleLinked = true;
          changes += 1;
        }
      } else if (r.status === 200 && r.data && r.data.status === "other_account") {
        var other = r.data.other;
        var current = r.data.current;
        var here = load("net.account");
        var code = here && here.recovery ? here.recovery : "";
        var aside = code && load("net.guest") ? code : "";
        var stays = aside
          ? say(lang,
            "Switch to it? The " + current.total + " points on this device stay on this guest account; keep its code, below, to come back. Signing out later brings back your earlier guest account, not this one.",
            "Chuyển sang tài khoản đó? " + current.total + " điểm trên máy này vẫn ở tài khoản khách này; hãy giữ mã của nó (bên dưới) để quay lại. Sau này, đăng xuất sẽ đưa bạn về tài khoản khách trước đó, không phải tài khoản này.")
          : !code && current.google
            ? say(lang,
              "Switch to it? The " + current.total + " points stay on the Google account you are signed in with now: sign in with it again to come back.",
              "Chuyển sang tài khoản đó? " + current.total + " điểm vẫn ở tài khoản Google bạn đang đăng nhập: đăng nhập lại bằng tài khoản đó để quay lại.")
            : say(lang,
              "Switch to it? The " + current.total + " points on this device stay on its guest account: signing out brings you back to them.",
              "Chuyển sang tài khoản đó? " + current.total + " điểm trên máy này vẫn ở tài khoản khách: đăng xuất để quay lại.");
        window.arcadeSheet.confirm(
          say(lang, "This Google account already has a game account (" + (other.nickname || "Player") + ", " + other.total + " points).", "Tài khoản Google này đã có tài khoản trò chơi (" + (other.nickname || "Người chơi") + ", " + other.total + " điểm)."),
          stays,
          say(lang, "Switch", "Chuyển tài khoản"),
          null,
          { code: aside }
        ).then(function (go) {
          if (!go) {
            return;
          }
          authorised("/v1/google/link", JSON.stringify({ idToken: idToken, "switch": true })).then(function (s) {
            if (s.status === 200 && s.data && s.data.status === "switched") {
              if (!stillHolds(s)) {
                return;
              }
              var guest = load("net.account");
              if (guest.recovery) {
                save(load("net.guest") ? "net.replaced" : "net.guest", guest);
              }
              switchAccount({ id: s.data.id, key: s.data.key, recovery: "" });
              googleLinked = true;
            } else {
              fail();
            }
          }, fail);
        });
      } else if (r.status === 409) {
        window.arcadeSheet.notice(say(lang, "This game account is already linked to another Google account.", "Tài khoản trò chơi này đã liên kết với một tài khoản Google khác."));
      } else {
        fail();
      }
    }, fail);
  }

  function signOut(lang) {
    window.arcadeSheet.confirm(
      say(lang, "Sign out on this device?", "Đăng xuất trên máy này?"),
      say(lang, "Your points stay in your Google-linked account; you go on playing as a guest.", "Điểm vẫn ở tài khoản đã liên kết Google; bạn tiếp tục chơi với tài khoản khách."),
      say(lang, "Sign out", "Đăng xuất"),
      null,
      { danger: true }
    ).then(function (ok) {
      if (!ok) {
        return;
      }
      authorised("/v1/signout", "").catch(function () {
        window.arcadeSheet.notice(say(lang, "The arcade server cannot be reached.", "Không kết nối được máy chủ."));
      });
    });
  }

  // Called by web/arcade_device.js when the player types a new nickname,
  // and by the name sheet of web/arcade_tables.js. Answers a promise of the
  // server's status (200 when there is nothing to send).
  // `always`: send even a name already settled (the name sheet: the server
  // must take it, a name refused before is refused again).
  window.arcadeNetNickname = function (name, always) {
    if (base && name && (always || name !== load("net.nick"))) {
      return pushNickname(name);
    }
    return Promise.resolve(200);
  };

  function register_plugin(importObject) {
    importObject.env.arcade_net_flags = function () {
      if (!base) {
        return 0;
      }
      var acct = load("net.account");
      return 1 | (GOOGLE_CLIENT_ID ? 2 : 0) | (googleLinked ? 4 : 0) | (acct ? 8 : 0) | (acct && acct.recovery ? 16 : 0) | (arena ? 32 : 0);
    };
    importObject.env.arcade_net_account_changes = function () {
      return changes;
    };
    importObject.env.arcade_net_call = function (method, pathPtr, pathLen, bodyPtr, bodyLen) {
      var handle = nextHandle++;
      var entry = { status: 0, text: "" };
      requests[handle] = entry;
      if (!base) {
        entry.status = -1;
        return handle;
      }
      var path = UTF8ToString(pathPtr, pathLen);
      var body = bodyLen > 0 ? UTF8ToString(bodyPtr, bodyLen) : "";
      authorised(path, body).then(
        function (r) {
          entry.text = flatten(r.data, "", []).join("\n");
          entry.status = r.status || -1;
        },
        function () {
          entry.status = -1;
        }
      );
      return handle;
    };
    importObject.env.arcade_net_poll = function (handle) {
      var entry = requests[handle];
      return entry ? entry.status : -1;
    };
    importObject.env.arcade_net_read = function (handle, ptr, cap) {
      var entry = requests[handle];
      if (!entry) {
        return 0;
      }
      var bytes = new TextEncoder().encode(entry.text);
      if (bytes.length <= cap) {
        new Uint8Array(wasm_memory.buffer, ptr, bytes.length).set(bytes);
      }
      return bytes.length;
    };
    importObject.env.arcade_net_forget = function (handle) {
      delete requests[handle];
    };
    importObject.env.arcade_net_action = function (kind, lang) {
      if (!base) {
        return;
      }
      // After the tap that asked for it has been handled, not inside it.
      window.setTimeout(function () {
        if (kind === 1) {
          showRecovery(lang);
        } else if (kind === 2) {
          enterRecovery(lang);
        } else if (kind === 3 && GOOGLE_CLIENT_ID) {
          googleSheet(lang);
        } else if (kind === 4) {
          signOut(lang);
        }
      }, 0);
    };
  }

  // What the browser check reads: whether the page talks to a server.
  // web/arcade_tables.js (online card tables) joins through `authorised`, so
  // the device key stays in this file's hands.
  window.arcadeNet = { base: base, arena: arena, board: board, google: Boolean(GOOGLE_CLIENT_ID), authorised: function (method, path, body) { return authorised(path, body); }, flatten: flatten };
  // `name` and `version` let gl.js check this file against the crate: the wasm
  // exports `arcade_net_crate_version` (src/online.rs) with the same number.
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_net", version: 1 });
})();
