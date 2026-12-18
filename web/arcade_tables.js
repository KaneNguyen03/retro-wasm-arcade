// miniquad plugin: online Tiến lên tables (server/src/tables/, docs/online-tables.md).
// Rust side: src/games/tien_len_online.rs.
//
// Joining goes through web/arcade_net.js (`window.arcadeNet.authorised`), so
// the device key never leaves that file; the join answers with a one-use
// ticket, and this file opens the table's WebSocket with it. Messages from
// the table are queued for the wasm as "key=value" lines (JSON flattened, as
// arcade_net.js does); messages to it are JSON the wasm writes.
//
//   arcade_tables_available() -> u32     1 when a server is set
//   arcade_tables_join(kind, ptr, len)   1 quick join (arg: room), 2 open a
//                                        private room (arg: room), 3 join a
//                                        private room (arg: code), 4 back to a
//                                        table (arg: table id)
//   arcade_tables_status() -> i32        0 idle, 1 joining, 2 connecting,
//                                        3 connected, 4 reconnecting (the
//                                        network dropped; it tries again),
//                                        5 failed (see arcade_tables_error),
//                                        6 left
//   arcade_tables_error(ptr, cap) -> u32 the last error code ("unknown_room",
//                                        "table_full", "rate_limited",
//                                        "unreachable", "seat_lost", ...), or
//                                        the number of the close code that
//                                        ended the table ("4001", ...); the
//                                        wasm says it to the player
//   arcade_tables_next(ptr, cap) -> u32  the oldest queued message, removed
//                                        when it fits; 0 when none
//   arcade_tables_send(ptr, len)         a message for the table (JSON)
//   arcade_tables_leave()                leave the table for good
//   arcade_tables_share(lang)            share the private room's link (the
//                                        phone's share sheet, else copy it)
//   arcade_tables_enter_code(lang)       ask for a room code, then join it
//   arcade_tables_prompt() -> u32        code prompts closed so far (times
//                                        4), plus how the last one ended:
//                                        0 cancelled, 1 a join began,
//                                        2 not a room code
//   arcade_tables_start_room(ptr, cap) -> u32
//                                        the room code this page was opened
//                                        with (?room=CODE), once; or a table
//                                        left less than SEAT_MS ago ("t:<id>")
//
// The table this device sits at is remembered in localStorage
// ("retro-wasm-arcade:net.table": id and time), so reopening the page, or
// the share link, comes back to the same table and hand.
(function () {
  "use strict";
  var PREFIX = "retro-wasm-arcade:";
  // The server keeps a seat two minutes after the socket closes, and always
  // until the end of the hand (CLOCK.seatHold in server/src/tables/config.ts);
  // a phone that comes back later still tries, and the server says if the
  // seat is gone.
  var SEAT_MS = 30 * 60000;
  var CODE = "[" + ARCADE_PROTO.ROOM_CODE_ALPHABET + "]{" + ARCADE_PROTO.ROOM_CODE_LENGTH + "}";
  var CODE_RE = new RegExp("^" + CODE + "$");
  var FINAL = [
    ARCADE_PROTO.CLOSE_REPLACED,
    ARCADE_PROTO.CLOSE_TABLE_CLOSED,
    ARCADE_PROTO.CLOSE_SIGNED_OUT,
    ARCADE_PROTO.CLOSE_REMOVED,
    ARCADE_PROTO.CLOSE_DAILY_HANDS,
    ARCADE_PROTO.CLOSE_TABLES_FULL,
  ];

  var status = 0;
  var prompted = 0;
  var error = "";
  var queue = [];
  var ws = null;
  var table = null;
  var link = null;
  var leaving = false;
  var retries = 0;
  var retryTimer = 0;
  var pingTimer = 0;
  var heardAt = 0;
  var pingAt = 0;
  var opening = 0;
  var stable = 0;
  var attempt = 0;
  var lost = false;
  var limitedAt = 0;
  var floorUntil = 0;
  var BEAT_MS = 5000;
  var QUIET_MS = 20000;
  var ANSWER_MS = 10000;
  var PING_GAP_MS = 5000;
  var STABLE_MS = 30000;
  var LIMITED_MS = 120000;
  var startRoom = null;
  var game = "tien_len";

  function prefix(id) {
    return id === "poker" || id === "lantern_quays" ? id + ":" : "";
  }

  try {
    var q = new URLSearchParams(window.location.search).get("room");
    if (q) {
      q = q.toUpperCase().replace(/[^0-9A-Z]/g, "");
      if (CODE_RE.test(q)) {
        startRoom = prefix(new URLSearchParams(window.location.search).get("g")) + q;
      }
    }
  } catch (e) {
    /* no query */
  }

  function store(value) {
    try {
      if (value) {
        window.localStorage.setItem(PREFIX + "net.table", JSON.stringify(value));
      } else {
        window.localStorage.removeItem(PREFIX + "net.table");
      }
    } catch (e) {
      /* no storage: reconnecting still works while the page is open */
    }
  }

  function stored() {
    try {
      var v = JSON.parse(window.localStorage.getItem(PREFIX + "net.table") || "null");
      return v && typeof v.table === "string" && Date.now() - v.at < SEAT_MS ? v : null;
    } catch (e) {
      return null;
    }
  }

  function net() {
    return window.arcadeNet && window.arcadeNet.base ? window.arcadeNet : null;
  }

  function fail(code) {
    status = 5;
    error = code || "error";
  }

  function push(obj) {
    queue.push(window.arcadeNet.flatten(obj, "", []).join("\n"));
    // A page that stopped reading (hidden tab) does not grow without end:
    // keep the newest messages, the state messages are complete each time.
    if (queue.length > 200) {
      queue.splice(0, queue.length - 200);
    }
  }

  function clock() {
    return window.performance && window.performance.now ? window.performance.now() : Date.now();
  }

  function heartbeat(now, heard, pinged) {
    if (pinged > 0 && heard < pinged) {
      return now - pinged > ANSWER_MS ? "dead" : null;
    }
    return now - heard > QUIET_MS ? "ping" : null;
  }

  function beat() {
    if (!ws || ws.readyState !== 1) {
      return;
    }
    var what = heartbeat(clock(), heardAt, pingAt);
    if (what === "ping") {
      ping();
    } else if (what === "dead") {
      drop();
      retry();
    }
  }

  function ping() {
    var now = clock();
    if (pingAt > 0 && now - pingAt < PING_GAP_MS) {
      return;
    }
    pingAt = now;
    send({ t: "ping" });
  }

  function drop() {
    var old = ws;
    ws = null;
    window.clearInterval(pingTimer);
    window.clearTimeout(opening);
    window.clearTimeout(stable);
    if (old && old.readyState < 2) {
      old.close(1000, "superseded");
    }
  }

  function wake() {
    if (leaving || !table) {
      return;
    }
    if (ws && ws.readyState === 1) {
      ping();
      return;
    }
    if (status === 4 && retryTimer && clock() >= floorUntil) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
      join(4, table);
    } else if (status === 5 && lost) {
      retries = 0;
      join(4, table);
    }
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") {
      wake();
    }
  });
  window.addEventListener("pageshow", wake);
  window.addEventListener("online", wake);

  function socketUrl(path, ticket) {
    var base = window.arcadeNet.base.replace(/^http/, "ws");
    return base + path + "?ticket=" + encodeURIComponent(ticket);
  }

  // --- A name before the first table -------------------------------------
  // A player with no nickname would sit as "Guest 1": before opening,
  // quick-joining or following a link to a table, a small sheet suggests a
  // name of our own making (an animal and a colour, and a number), with
  // another on demand, and saves it through the nickname route (the
  // server cleans it, filters it and limits changes a day). Skipped once a
  // nickname exists; Profile still changes it. DOM text only (textContent).
  var NAME_PARTS = {
    en: [["Fox", "Owl", "Bear", "Cat", "Hare", "Crane", "Otter", "Panda"], ["Blue", "Red", "Gold", "Jade", "Violet", "Silver", "Coral", "Mint"]],
    vi: [["Mèo", "Cáo", "Gấu", "Cú", "Hổ", "Rùa", "Thỏ", "Sếu"], ["Xanh", "Đỏ", "Vàng", "Tím", "Hồng", "Bạc", "Cam", "Ngọc"]],
  };
  var sheet = null;

  function vietnamese() {
    return document.documentElement.lang === "vi";
  }

  function suggestion(vi) {
    var r = new Uint32Array(3);
    window.crypto.getRandomValues(r);
    var p = vi ? NAME_PARTS.vi : NAME_PARTS.en;
    var animal = p[0][r[0] % p[0].length];
    var colour = p[1][r[1] % p[1].length];
    return (vi ? animal + " " + colour : colour + " " + animal) + " " + (10 + (r[2] % 90));
  }

  function closeSheet() {
    if (sheet && sheet.parentNode) {
      sheet.parentNode.removeChild(sheet);
    }
    sheet = null;
  }

  function askName(then) {
    var dev = window.arcadeDevice;
    if (!dev || dev.nickname() || sheet) {
      if (!sheet) then();
      return;
    }
    var vi = vietnamese();
    var t = function (en, v) {
      return vi ? v : en;
    };
    var el = function (tag, css, text) {
      var e = document.createElement(tag);
      e.style.cssText = css;
      if (text) e.textContent = text;
      return e;
    };
    var button = "min-height:48px;min-width:96px;padding:0 18px;border-radius:14px;font:600 17px 'Be Vietnam Pro',system-ui,sans-serif;cursor:pointer;";
    sheet = el("div", "position:fixed;inset:0;z-index:30;display:flex;align-items:flex-start;justify-content:center;padding:12vh 16px 16px;box-sizing:border-box;background:rgba(3,8,22,.72);");
    sheet.id = "arcade-name-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    var box = el("div", "width:100%;max-width:400px;box-sizing:border-box;padding:20px 18px;border-radius:20px;background:#0f1a33;border:2px solid #3fe0ff;color:#fff;font:16px 'Be Vietnam Pro',system-ui,sans-serif;");
    var title = el("div", "font:600 21px 'Be Vietnam Pro',system-ui,sans-serif;margin-bottom:6px;", t("Your name at the tables", "Tên của bạn ở bàn chơi"));
    title.id = "arcade-name-title";
    sheet.setAttribute("aria-labelledby", title.id);
    var note = el("div", "color:#b8c6e8;font-size:15px;margin-bottom:14px;", t("Others at the table see it. You can change it later in Profile.", "Người cùng bàn sẽ thấy tên này. Bạn có thể đổi sau trong Hồ sơ."));
    var input = el("input", "width:100%;box-sizing:border-box;height:52px;padding:0 14px;border-radius:12px;border:2px solid #3a4f7a;background:#071226;color:#fff;font:18px 'Be Vietnam Pro',system-ui,sans-serif;");
    input.type = "text";
    input.maxLength = 16;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("enterkeyhint", "done");
    input.setAttribute("aria-label", t("Name", "Tên"));
    input.value = suggestion(vi);
    var why = el("div", "min-height:22px;margin:8px 2px;color:#ffb36b;font-size:15px;");
    why.setAttribute("role", "alert");
    var row = el("div", "display:flex;gap:10px;justify-content:space-between;");
    var again = el("button", button + "background:#0f1a33;color:#3fe0ff;border:2px solid #3fe0ff;", t("Another name", "Tên khác"));
    again.id = "arcade-name-again";
    again.type = "button";
    var ok = el("button", button + "background:#3fe0ff;color:#06101f;border:0;", "OK");
    ok.id = "arcade-name-ok";
    ok.type = "button";
    var cancel = el("button", button + "display:block;width:100%;margin-top:10px;background:transparent;color:#b8c6e8;border:2px solid #3a4f7a;", t("Cancel", "Huỷ"));
    cancel.id = "arcade-name-cancel";
    cancel.type = "button";
    row.appendChild(again);
    row.appendChild(ok);
    [title, note, input, why, row, cancel].forEach(function (e) {
      box.appendChild(e);
    });
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    // A mouse and keyboard: type at once (a phone keeps its keyboard down
    // until the player taps the field).
    if (window.matchMedia && window.matchMedia("(pointer: fine)").matches) {
      input.focus();
      input.select();
    }
    // Cancel: no name, no table; back to the lobby with nothing changed.
    cancel.onclick = function () {
      closeSheet();
      fail("no_name");
    };
    again.onclick = function () {
      input.value = suggestion(vi);
      why.textContent = "";
      input.focus();
    };
    var busy = false;
    var done = function () {
      if (busy) return;
      var before = dev.nickname();
      dev.setNickname(input.value);
      var name = dev.nickname();
      if (!name) {
        why.textContent = t("Use letters and numbers.", "Hãy dùng chữ và số.");
        return;
      }
      busy = true;
      ok.disabled = true;
      var push = window.arcadeNetNickname ? window.arcadeNetNickname(name, true) : Promise.resolve(200);
      push.then(function (code) {
        busy = false;
        ok.disabled = false;
        if (code === 422 || code === 400) {
          // Refused by the server's filter: the device keeps no such name
          // and the sheet stays until one is taken.
          dev.restoreNickname(before);
          why.textContent = t("Please pick another name.", "Hãy chọn tên khác.");
          return;
        }
        // Taken, or not this time (too many changes today, no network):
        // the name stays on this device and is sent again later.
        closeSheet();
        then();
      });
    };
    ok.onclick = done;
    input.onkeydown = function (e) {
      if (e.key === "Enter") done();
    };
  }

  function join(kind, arg) {
    var n = net();
    if (!n) {
      fail("no_server");
      return;
    }
    leaving = false;
    lost = false;
    attempt += 1;
    var mine = attempt;
    status = kind === 4 ? 4 : 1;
    error = "";
    if (kind !== 4) {
      drop();
      queue = [];
      window.clearTimeout(retryTimer);
      retryTimer = 0;
      // A new table: a name first, if the player has none.
      askName(function () {
        if (!leaving && mine === attempt) send_join(kind, arg, n, mine);
      });
      return;
    }
    send_join(kind, arg, n, mine);
  }

  function send_join(kind, arg, n, mine) {
    var path, body;
    var parts = String(arg).split(":");
    var poker = parts[0] === "poker";
    var requested = prefix(parts[0]) ? parts[0] : "tien_len";
    var room = requested === "tien_len" ? arg : parts[1];
    if (kind === 1) {
      path = "/v1/tables/quick";
      body = { room: room, game: requested };
      if (poker && parts[2]) body.seats = Number(parts[2]);
    } else if (kind === 2) {
      path = "/v1/tables/rooms";
      body = { room: room, game: requested };
      if (poker && parts[2]) body.seats = Number(parts[2]);
    } else if (kind === 3) {
      path = ARCADE_PROTO.TABLE_JOIN_PATH;
      body = { code: room, game: requested };
    } else {
      path = ARCADE_PROTO.TABLE_RESUME_PATH;
      body = { table: String(arg) };
    }
    n.authorised("POST", path, JSON.stringify(body)).then(
      function (r) {
        if (leaving || mine !== attempt) {
          return;
        }
        if (r.status !== 200 || !r.data || !r.data.ticket) {
          var code = r.data && r.data.error ? String(r.data.error) : "http_" + r.status;
          if (kind === 4 && (r.status === 404 || code === "not_seated" || code === "bad_table")) {
            store(null);
            fail("seat_lost");
          } else if (kind === 4 && code === "daily_limit") {
            store(null);
            table = null;
            fail(code);
          } else if (kind === 4 && r.status >= 500) {
            retry();
          } else {
            fail(code);
          }
          return;
        }
        table = r.data.table;
        game = r.data.game || "tien_len";
        link = r.data.link || null;
        store({ table: table, game: game, at: Date.now() });
        open(r.data.socket, r.data.ticket);
      },
      function () {
        if (leaving || mine !== attempt) {
          return;
        }
        if (kind === 4) {
          retry();
        } else {
          fail("unreachable");
        }
      }
    );
  }

  function open(path, ticket) {
    drop();
    status = status === 4 ? 4 : 2;
    var socket;
    try {
      socket = new WebSocket(socketUrl(path, ticket));
    } catch (e) {
      retry();
      return;
    }
    ws = socket;
    opening = window.setTimeout(function () {
      if (ws === socket && socket.readyState === 0) {
        drop();
        retry();
      }
    }, ANSWER_MS);
    socket.onopen = function () {
      if (ws !== socket) {
        socket.close(1000, "superseded");
        return;
      }
      window.clearTimeout(opening);
      window.clearTimeout(retryTimer);
      retryTimer = 0;
      status = 3;
      window.clearTimeout(stable);
      stable = window.setTimeout(function () {
        retries = 0;
      }, STABLE_MS);
      heardAt = clock();
      pingAt = 0;
      window.clearInterval(pingTimer);
      pingTimer = window.setInterval(beat, BEAT_MS);
    };
    socket.onmessage = function (e) {
      if (ws !== socket || typeof e.data !== "string") {
        return;
      }
      heardAt = clock();
      var msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      if (msg && msg.t === "pong") {
        return;
      }
      if (msg && msg.t === "state") {
        store({ table: table, game: game, at: Date.now() });
        if (msg.link) {
          link = msg.link;
        }
      }
      push(msg);
    };
    socket.onclose = function (e) {
      if (ws !== socket) {
        return;
      }
      drop();
      if (leaving) {
        status = 6;
        return;
      }
      // Closed by the table for good: no retry.
      if (FINAL.indexOf(e.code) >= 0) {
        if (e.code !== ARCADE_PROTO.CLOSE_REPLACED) {
          store(null);
          table = null;
        }
        fail(String(e.code));
        return;
      }
      if (e.code === ARCADE_PROTO.CLOSE_TOO_MANY || e.code === ARCADE_PROTO.CLOSE_TOO_LARGE) {
        if (limitedAt > 0 && clock() - limitedAt < LIMITED_MS) {
          fail(String(e.code));
          return;
        }
        limitedAt = clock();
        retry(10000);
        return;
      }
      retry();
    };
  }

  function retry(least) {
    if (leaving || !table) {
      fail("unreachable");
      return;
    }
    status = 4;
    retries += 1;
    window.clearTimeout(retryTimer);
    retryTimer = 0;
    if (retries > 20) {
      lost = true;
      fail("unreachable");
      return;
    }
    // 1, 2, 4, 8 s, then every 10 s while the seat may still be held.
    var wait = Math.min(10000, 1000 * Math.pow(2, Math.min(retries - 1, 3)));
    wait = Math.max(least || 0, Math.round(wait * (0.5 + Math.random() * 0.5)));
    floorUntil = least ? clock() + least : 0;
    retryTimer = window.setTimeout(function () {
      retryTimer = 0;
      join(4, table);
    }, wait);
  }

  function send(obj) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(obj));
    }
  }

  function leave() {
    leaving = true;
    attempt += 1;
    closeSheet();
    window.clearTimeout(retryTimer);
    retryTimer = 0;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ t: "leave" }));
    }
    var old = ws;
    ws = null;
    drop();
    if (old && old.readyState < 2) {
      old.close(1000, "left");
    }
    table = null;
    link = null;
    queue = [];
    store(null);
    status = 6;
  }

  function say(lang, en, vi) {
    return lang === 1 ? vi : en;
  }

  function share(lang) {
    if (!link) {
      return;
    }
    var text = say(lang, "Join my card table at Neon Arcade", "Vào bàn bài của mình ở Neon Arcade");
    if (navigator.share) {
      navigator.share({ title: "Neon Arcade", text: text, url: link }).catch(function () {});
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(
        function () {
          window.alert(say(lang, "Link copied: send it in Zalo or Messenger.\n", "Đã sao chép liên kết: gửi qua Zalo hoặc Messenger.\n") + link);
        },
        function () {
          window.prompt(say(lang, "Copy this link and send it to your friends", "Sao chép liên kết này và gửi cho bạn bè"), link);
        }
      );
      return;
    }
    window.prompt(say(lang, "Copy this link and send it to your friends", "Sao chép liên kết này và gửi cho bạn bè"), link);
  }

  function enterCode(flags) {
    var lang = flags & 1;
    var requested = flags & 4 ? "lantern_quays" : flags & 2 ? "poker" : "tien_len";
    var raw = window.prompt(say(lang, "Room code (8 letters and digits)", "Mã phòng (8 chữ và số)"), "");
    var closed = ((prompted >> 2) + 1) * 4;
    prompted = closed;
    if (raw === null) {
      return;
    }
    var code = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
    // Also accept a pasted link.
    var m = new RegExp("[?&]room=(" + CODE + ")", "i").exec(raw);
    if (m) m[1] = m[1].toUpperCase();
    if (m) {
      code = m[1];
    }
    if (!CODE_RE.test(code)) {
      prompted = closed + 2;
      return;
    }
    prompted = closed + 1;
    join(3, prefix(requested) + code);
  }

  function writeString(text, ptr, cap) {
    var bytes = new TextEncoder().encode(text);
    if (bytes.length <= cap) {
      new Uint8Array(wasm_memory.buffer, ptr, bytes.length).set(bytes);
    }
    return bytes.length;
  }

  function register_plugin(importObject) {
    importObject.env.arcade_tables_available = function () {
      return net() ? 1 : 0;
    };
    importObject.env.arcade_tables_join = function (kind, ptr, len) {
      join(kind, UTF8ToString(ptr, len));
    };
    importObject.env.arcade_tables_status = function () {
      return status;
    };
    importObject.env.arcade_tables_error = function (ptr, cap) {
      return writeString(error, ptr, cap);
    };
    importObject.env.arcade_tables_next = function (ptr, cap) {
      if (queue.length === 0) {
        return 0;
      }
      if (cap === 0) {
        // Asked only whether there is a message, and how long.
        return new TextEncoder().encode(queue[0]).length;
      }
      var n = writeString(queue[0], ptr, cap);
      if (n <= cap) {
        queue.shift();
      }
      return n;
    };
    importObject.env.arcade_tables_send = function (ptr, len) {
      var text = UTF8ToString(ptr, len);
      try {
        send(JSON.parse(text));
      } catch (e) {
        /* the wasm writes valid JSON */
      }
    };
    importObject.env.arcade_tables_leave = function () {
      leave();
    };
    importObject.env.arcade_tables_share = function (lang) {
      window.setTimeout(function () {
        share(lang);
      }, 0);
    };
    importObject.env.arcade_tables_prompt = function () {
      return prompted;
    };
    importObject.env.arcade_tables_enter_code = function (lang) {
      window.setTimeout(function () {
        enterCode(lang);
      }, 0);
    };
    importObject.env.arcade_tables_start_room = function (ptr, cap) {
      var value = "";
      if (startRoom) {
        value = startRoom;
      } else {
        var s = stored();
        value = s ? "t:" + prefix(s.game) + s.table : "";
      }
      var n = writeString(value, ptr, cap);
      if (n <= cap) {
        startRoom = null;
      }
      return n;
    };
  }

  // What the browser check reads.
  window.arcadeTables = {
    status: function () {
      return status;
    },
    error: function () {
      return error;
    },
    link: function () {
      return link;
    },
    table: function () {
      return table;
    },
  };
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_tables", version: 2 });
})();
