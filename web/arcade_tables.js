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
//                                        "unreachable", "seat_lost", ...)
//   arcade_tables_next(ptr, cap) -> u32  the oldest queued message, removed
//                                        when it fits; 0 when none
//   arcade_tables_send(ptr, len)         a message for the table (JSON)
//   arcade_tables_leave()                leave the table for good
//   arcade_tables_share(lang)            share the private room's link (the
//                                        phone's share sheet, else copy it)
//   arcade_tables_enter_code(lang)       ask for a room code, then join it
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
  var CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

  var status = 0;
  var error = "";
  var queue = [];
  var ws = null;
  var table = null;
  var link = null;
  var leaving = false;
  var retries = 0;
  var retryTimer = 0;
  var pingTimer = 0;
  var startRoom = null;
  var game = "tien_len";

  try {
    var q = new URLSearchParams(window.location.search).get("room");
    if (q) {
      q = q.toUpperCase().replace(/[^0-9A-Z]/g, "");
      if (CODE_RE.test(q)) {
        startRoom = new URLSearchParams(window.location.search).get("g") === "poker" ? "poker:" + q : q;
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

  function socketUrl(path, ticket) {
    var base = window.arcadeNet.base.replace(/^http/, "ws");
    return base + path + "?ticket=" + encodeURIComponent(ticket);
  }

  function join(kind, arg) {
    var n = net();
    if (!n) {
      fail("no_server");
      return;
    }
    leaving = false;
    status = kind === 4 ? 4 : 1;
    error = "";
    var path, body;
    var parts = String(arg).split(":");
    var poker = parts[0] === "poker";
    var room = poker ? parts[1] : arg;
    if (kind === 1) {
      path = "/v1/tables/quick";
      body = { room: room, game: poker ? "poker" : "tien_len" };
      if (poker && parts[2]) body.seats = Number(parts[2]);
    } else if (kind === 2) {
      path = "/v1/tables/rooms";
      body = { room: room, game: poker ? "poker" : "tien_len" };
      if (poker && parts[2]) body.seats = Number(parts[2]);
    } else if (kind === 3) {
      path = "/v1/tables/rooms/" + encodeURIComponent(room);
      body = { game: poker ? "poker" : "tien_len" };
    } else {
      path = "/v1/tables/" + encodeURIComponent(arg) + "/resume";
      body = {};
    }
    n.authorised("POST", path, JSON.stringify(body)).then(
      function (r) {
        if (leaving) {
          return;
        }
        if (r.status !== 200 || !r.data || !r.data.ticket) {
          var code = r.data && r.data.error ? String(r.data.error) : "http_" + r.status;
          if (kind === 4 && (r.status === 404 || code === "not_seated")) {
            store(null);
            fail("seat_lost");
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
        if (kind === 4) {
          retry();
        } else {
          fail("unreachable");
        }
      }
    );
  }

  function open(path, ticket) {
    status = status === 4 ? 4 : 2;
    var socket;
    try {
      socket = new WebSocket(socketUrl(path, ticket));
    } catch (e) {
      retry();
      return;
    }
    ws = socket;
    socket.onopen = function () {
      if (ws !== socket) {
        return;
      }
      status = 3;
      retries = 0;
      window.clearInterval(pingTimer);
      // Keeps mobile networks from dropping a quiet connection; the
      // server answers "pong" (an incoming message costs 1/20 of a request).
      pingTimer = window.setInterval(function () {
        send({ t: "ping" });
      }, 45000);
    };
    socket.onmessage = function (e) {
      if (ws !== socket || typeof e.data !== "string") {
        return;
      }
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
      ws = null;
      window.clearInterval(pingTimer);
      if (leaving) {
        status = 6;
        return;
      }
      // Closed by the table for good: no retry.
      var final = { 4001: "replaced", 4002: "table_closed", 4003: "signed_out", 4004: "removed", 4005: "daily_hands", 4008: "too_many_messages", 4009: "too_many_messages" }[e.code];
      if (final) {
        if (e.code !== 4001) {
          store(null);
        }
        fail(final);
        return;
      }
      retry();
    };
  }

  function retry() {
    if (leaving || !table) {
      fail("unreachable");
      return;
    }
    status = 4;
    retries += 1;
    window.clearTimeout(retryTimer);
    // 1, 2, 4, 8 s, then every 10 s while the seat may still be held.
    var wait = Math.min(10000, 1000 * Math.pow(2, Math.min(retries - 1, 3)));
    if (retries > 20) {
      fail("unreachable");
      return;
    }
    retryTimer = window.setTimeout(function () {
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
    window.clearTimeout(retryTimer);
    window.clearInterval(pingTimer);
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ t: "leave" }));
      ws.close(1000, "left");
    }
    ws = null;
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
    var poker = (flags & 2) !== 0;
    var raw = window.prompt(say(lang, "Room code (8 letters and digits)", "Mã phòng (8 chữ và số)"), "");
    if (raw === null) {
      return;
    }
    var code = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
    // Also accept a pasted link.
    var m = /[?&]room=([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8})/i.exec(raw);
    if (m) m[1] = m[1].toUpperCase();
    if (m) {
      code = m[1];
    }
    if (!CODE_RE.test(code)) {
      fail("unknown_room");
      return;
    }
    join(3, (poker ? "poker:" : "") + code);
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
        value = s ? "t:" + (s.game === "poker" ? "poker:" : "") + s.table : "";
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
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_tables", version: 1 });
})();
