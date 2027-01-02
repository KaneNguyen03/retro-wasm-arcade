// miniquad plugin: online card tables (server/src/tables/, docs/online-tables.md)
// and Bomb Factory rooms (services/arena, docs/game-services.md, "The page").
// Rust side: src/tables.rs.
//
// Joining goes through web/arcade_net.js (`window.arcadeNet.authorised`), so
// the device key never leaves that file; the join answers with a one-use
// ticket, and this file opens the table's WebSocket with it. Messages from
// the table are queued for the wasm as "key=value" lines (JSON flattened, as
// arcade_net.js does); messages to it are JSON the wasm writes.
//
//   arcade_tables_available() -> u32     1 when a server is set
//   arcade_tables_duel() -> u32          1 when it has rooms for two (caro)
//   arcade_tables_join(kind, ptr, len)   1 quick join (arg: room), 2 open a
//                                        private room (arg: room), 3 join a
//                                        private room (arg: code), 4 back to a
//                                        table (arg: table id); with
//                                        arcadeNet.arena, an arg of
//                                        "bomb_factory:" is a Bomb Factory
//                                        room: 2 opens one, 3 and 4 join one
//                                        by its code ("bomb_factory:CODE");
//                                        5 the last join that was not a 4
//                                        again (arg unused)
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
//   arcade_tables_enter_code(flags)      ask for a room code (in the page's
//                                        sheet, web/arcade_sheet.js), then
//                                        join it; flags: 1 Vietnamese, 2 a
//                                        Poker room, 8 Bomb Factory, 16
//                                        caro
//   arcade_tables_prompt() -> u32        code prompts closed so far (times
//                                        4), plus how the last one ended:
//                                        0 cancelled, 1 a join began,
//                                        2 not a room code; 3 while one is
//                                        open
//   arcade_tables_start_room(ptr, cap) -> u32
//                                        the room code this page was opened
//                                        with (?room=CODE), once; or a table
//                                        left less than SEAT_MS ago ("t:<id>")
//
// The board game's pages (pages/shared/client/room.js) have no wasm: they call
// `window.arcadeTables.listen` and get every message as it came, and join with
// "board:<mode>" (2), "board:CODE" (3) or a table id (4). Their table is
// remembered apart ("net.board"), so neither side takes the other's seat.
//
// The table this device sits at is remembered in localStorage
// ("retro-wasm-arcade:net.table": id and time), so reopening the page, or
// the share link, comes back to the same table and hand. A Bomb Factory
// room is not remembered, is sent no ping and no leave, and its queue holds
// a whole round.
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
  var OTHER;
  try {
    OTHER = new RegExp("[^\\p{L}\\p{N}]", "gu");
  } catch (e) {
    OTHER = /[^0-9A-Za-z]/g;
  }
  var FINAL = [
    ARCADE_PROTO.CLOSE_REPLACED,
    ARCADE_PROTO.CLOSE_TABLE_CLOSED,
    ARCADE_PROTO.CLOSE_SIGNED_OUT,
    ARCADE_PROTO.CLOSE_REMOVED,
    ARCADE_PROTO.CLOSE_DAILY_HANDS,
    ARCADE_PROTO.CLOSE_TABLES_FULL,
    ARCADE_PROTO.CLOSE_GUEST_SHARE,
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
  var mode;
  var arena = false;
  var again = null;
  var typed = "";
  var sitAgain = false;
  var listener = null;
  var called = "";
  var unsure = false;

  function prefix(id) {
    if (listener) {
      return id === "board" ? "board:" : "";
    }
    var arenaOn = id === "bomb_factory" && Boolean(window.arcadeNet && window.arcadeNet.arena);
    var duelOn = id === "caro" && Boolean(window.arcadeNet && window.arcadeNet.duel);
    return id === "poker" || arenaOn || duelOn ? id + ":" : "";
  }

  try {
    var q = new URLSearchParams(window.location.search).get("room");
    if (q) {
      q = q.toUpperCase().replace(/[^0-9A-Z]/g, "");
      var linked = new URLSearchParams(window.location.search).get("g");
      if (CODE_RE.test(q) && linked !== "lantern_quays") {
        startRoom = prefix(linked) + q;
      }
    }
  } catch (e) {
    /* no query */
  }

  function slot() {
    return PREFIX + (listener ? "net.board" : "net.table");
  }

  function store(value) {
    if (arena) {
      return;
    }
    try {
      if (value) {
        window.localStorage.setItem(slot(), JSON.stringify(value));
      } else {
        window.localStorage.removeItem(slot());
      }
    } catch (e) {
      /* no storage: reconnecting still works while the page is open */
    }
  }

  function stored() {
    try {
      var v = JSON.parse(window.localStorage.getItem(slot()) || "null");
      return v && typeof v.table === "string" && Date.now() - v.at < SEAT_MS ? v : null;
    } catch (e) {
      return null;
    }
  }

  function net() {
    return window.arcadeNet && window.arcadeNet.base ? window.arcadeNet : null;
  }

  function wake() {
    if (window.arcadeWake) {
      window.arcadeWake();
    }
  }

  function fail(code) {
    status = 5;
    error = code || "error";
    wake();
  }

  function push(obj) {
    if (listener) {
      listener(obj);
      return;
    }
    queue.push({ text: window.arcadeNet.flatten(obj, "", []).join("\n"), at: clock() });
    // A page that stopped reading (hidden tab) does not grow without end:
    // keep the newest messages, the state messages are complete each time.
    var most = arena ? 3000 : 200;
    if (queue.length > most) {
      queue.splice(0, queue.length - most);
    }
    wake();
  }

  function oldest() {
    var age = clock() - queue[0].at;
    return queue[0].text.replace(/^hand\.turnLeft=(\d+)$/m, function (_, left) {
      return "hand.turnLeft=" + Math.max(0, Math.round(left - age));
    });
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
    if (arena) {
      return;
    }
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

  function comeBack() {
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
      comeBack();
    }
  });
  window.addEventListener("pageshow", comeBack);
  window.addEventListener("online", comeBack);

  function roomLink(code) {
    return window.location.origin + window.location.pathname + "?room=" + code + "&g=bomb_factory";
  }

  function socketUrl(path, ticket) {
    var base = window.arcadeNet.base.replace(/^http/, "ws");
    return base + path + "?ticket=" + encodeURIComponent(ticket);
  }

  // --- A name before the first table -------------------------------------
  // A player with no nickname would sit as "Guest 1": before opening,
  // quick-joining or following a link to a table, a sheet suggests a
  // name of our own making (an animal and a colour, and a number), with
  // another on demand, and saves it through the nickname route (the
  // server cleans it, filters it and limits changes a day). Skipped once a
  // nickname exists; Profile still changes it.
  var NAME_PARTS = {
    en: [["Fox", "Owl", "Bear", "Cat", "Hare", "Crane", "Otter", "Panda"], ["Blue", "Red", "Gold", "Jade", "Violet", "Silver", "Coral", "Mint"]],
    vi: [["Mèo", "Cáo", "Gấu", "Cú", "Hổ", "Rùa", "Thỏ", "Sếu"], ["Xanh", "Đỏ", "Vàng", "Tím", "Hồng", "Bạc", "Cam", "Ngọc"]],
  };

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

  function askName() {
    var dev = window.arcadeDevice;
    if (!dev || dev.nickname()) {
      return Promise.resolve(true);
    }
    var vi = vietnamese();
    var t = function (en, v) {
      return vi ? v : en;
    };
    var check = function (value) {
      var before = dev.nickname();
      dev.setNickname(value);
      var name = dev.nickname();
      if (!name) {
        return t("Use letters and numbers.", "Hãy dùng chữ và số.");
      }
      var push = window.arcadeNetNickname ? window.arcadeNetNickname(name, true) : Promise.resolve(200);
      return push.then(function (code) {
        if (code === 422 || code === 400) {
          // Refused by the server's filter: the device keeps no such name
          // and the sheet stays until one is taken.
          dev.restoreNickname(before);
          return t("Please pick another name.", "Hãy chọn tên khác.");
        }
        // Taken, or not this time (too many changes today, no network):
        // the name stays on this device and is sent again later.
        return "";
      });
    };
    var opts = {
      body: listener ? t("Others in the room see it.", "Người cùng phòng sẽ thấy tên này.") : t("Others at the table see it. You can change it later in Profile.", "Người cùng bàn sẽ thấy tên này. Bạn có thể đổi sau trong Hồ sơ."),
      max: ARCADE_PROTO.NICKNAME_MAX,
      extra: [t("Another name", "Tên khác"), function () {
        return suggestion(vi);
      }],
      check: check,
    };
    return Promise.resolve(called && !unsure ? check(called) : " ").then(function (why) {
      return !why || window.arcadeSheet.ask(t("Your name at the tables", "Tên của bạn ở bàn chơi"), called || suggestion(vi), opts).then(function (name) {
        return name !== null;
      });
    });
  }

  function join(kind, arg) {
    var n = net();
    if (!n) {
      fail("no_server");
      return;
    }
    if (kind === 5 && again) {
      kind = again[0];
      arg = again[1];
    } else if (kind === 5) {
      fail("error");
      return;
    } else if (kind !== 4) {
      again = [kind, arg];
    }
    leaving = false;
    lost = false;
    arena = prefix(String(arg).split(":")[0]) === "bomb_factory:";
    if (kind !== 4) {
      sitAgain = false;
    }
    attempt += 1;
    var mine = attempt;
    status = kind === 4 ? 4 : 1;
    error = "";
    if (kind !== 4) {
      drop();
      queue = [];
      window.clearTimeout(retryTimer);
      retryTimer = 0;
      // A new table: a name first, if the player has none. Cancel: no name,
      // no table; back to the lobby with nothing changed.
      askName().then(function (named) {
        if (leaving || mine !== attempt) {
          return;
        }
        if (named) {
          send_join(kind, arg, n, mine);
        } else {
          fail("no_name");
        }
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
    if (arena) {
      path = kind === 2 ? ARCADE_PROTO.ARENA_ROOMS_PATH : ARCADE_PROTO.ARENA_JOIN_PATH;
      body = kind === 2 ? { v: ARCADE_PROTO.ARENA_WIRE_VERSION } : { code: room, v: ARCADE_PROTO.ARENA_WIRE_VERSION };
    } else if (kind === 1) {
      path = "/v1/tables/quick";
      body = { room: room, game: requested };
      if (poker && parts[2]) body.seats = Number(parts[2]);
    } else if (kind === 2) {
      path = "/v1/tables/rooms";
      body = requested === "board" ? { room: "beginner", game: requested, mode: room } : { room: room, game: requested };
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
        if (r.status !== 200 || !r.data || !r.data.ticket || (arena && (!CODE_RE.test(String(r.data.room)) || typeof r.data.socket !== "string" || r.data.socket.charAt(0) !== "/"))) {
          var code = r.data && r.data.error ? String(r.data.error) : "http_" + r.status;
          if (kind === 4 && (r.status === 404 || code === "not_seated" || code === "bad_table")) {
            store(null);
            fail("seat_lost");
          } else if (kind === 4 && (code === "daily_limit" || code === "arena_off")) {
            store(null);
            table = null;
            fail(code);
          } else if (kind === 4 && r.status >= 500) {
            retry();
          } else {
            if (kind === 4 && listener && r.data && r.data.error && code !== "rate_limited") {
              store(null);
              table = null;
            }
            fail(code);
          }
          return;
        }
        table = r.data.table || (arena ? "bomb_factory:" + r.data.room : null);
        game = r.data.game || (arena ? "bomb_factory" : "tien_len");
        link = r.data.link || (arena ? roomLink(r.data.room) : null);
        mode = r.data.mode;
        store({ table: table, game: game, mode: mode, at: Date.now() });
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
      wake();
      typed = "";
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
        store({ table: table, game: game, mode: mode, at: Date.now() });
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
        wake();
        return;
      }
      if (arena && e.code === ARCADE_PROTO.CLOSE_SIGNED_OUT && !sitAgain) {
        sitAgain = true;
        join(4, table);
        return;
      }
      // Closed by the table for good: no retry.
      if (FINAL.indexOf(e.code) >= 0) {
        if (e.code !== ARCADE_PROTO.CLOSE_REPLACED) {
          store(null);
          table = null;
        }
        fail(listener && e.reason === "switched off" ? "switched_off" : String(e.code));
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
    wake();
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
    if (window.arcadeSheet) window.arcadeSheet.cancel();
    window.clearTimeout(retryTimer);
    retryTimer = 0;
    if (ws && ws.readyState === 1 && !arena) {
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
    wake();
  }

  function say(lang, en, vi) {
    return lang === 1 ? vi : en;
  }

  function share(lang) {
    if (!link) {
      return;
    }
    var text = arena || listener || game === "caro" ? say(lang, "Join my room at Neon Arcade", "Vào phòng của mình ở Neon Arcade") : say(lang, "Join my card table at Neon Arcade", "Vào bàn bài của mình ở Neon Arcade");
    if (navigator.share) {
      navigator.share({ title: "Neon Arcade", text: text, url: link }).catch(function () {});
      return;
    }
    var shown = link;
    window.arcadeSheet.clip(shown).then(function (copied) {
      var title = copied
        ? say(lang, "Link copied: send it in Zalo or Messenger.", "Đã sao chép liên kết: gửi qua Zalo hoặc Messenger.")
        : say(lang, "Copy this link and send it to your friends", "Sao chép liên kết này và gửi cho bạn bè");
      window.arcadeSheet.copy(title, shown);
    });
  }

  function codeIn(raw) {
    var m = new RegExp("[?&]room=(" + CODE + ")", "i").exec(raw);
    var code = (m ? m[1] : raw).toUpperCase().replace(/[^0-9A-Z]/g, "");
    return CODE_RE.test(code) ? code : "";
  }

  function enterCode(flags) {
    var lang = flags & 1;
    var requested = listener ? "board" : flags & 8 ? "bomb_factory" : flags & 16 ? "caro" : flags & 2 ? "poker" : "tien_len";
    var length = ARCADE_PROTO.ROOM_CODE_LENGTH;
    var opts = listener && {
      body: say(lang, "A code has " + length + " letters and digits. A link works too.", "Mã có " + length + " chữ và số. Dán cả liên kết cũng được."),
      check: function (raw) {
        var n = Array.from(raw.normalize("NFC").replace(OTHER, "")).length;
        typed = raw;
        return codeIn(raw) ? "" : n === length ? say(lang, "A code has only A to Z and 2 to 9, without I, L and O.", "Mã chỉ có A đến Z và 2 đến 9, không có I, L, O.") : say(lang, "A code has " + length + " characters, this has " + n + ".", "Mã có " + length + " ký tự, ở đây có " + n + ".");
      },
    };
    var asked = window.arcadeSheet.ask(listener ? say(lang, "Room code", "Mã phòng") : say(lang, "Room code (8 letters and digits)", "Mã phòng (8 chữ và số)"), listener || flags & 8 ? typed : "", opts);
    prompted |= 3;
    asked.then(function (raw) {
      var closed = ((prompted >> 2) + 1) * 4;
      prompted = closed;
      if (flags & 8) {
        typed = raw === null ? "" : raw;
      }
      if (raw === null) {
        return;
      }
      var code = codeIn(raw);
      if (!code) {
        prompted = closed + 2;
        return;
      }
      prompted = closed + 1;
      join(3, prefix(requested) + code);
    });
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
    importObject.env.arcade_tables_duel = function () {
      return net() && net().duel ? 1 : 0;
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
        return new TextEncoder().encode(oldest()).length;
      }
      var n = writeString(oldest(), ptr, cap);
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
    listen: function (heard, name, ask) {
      listener = heard;
      called = name || "";
      unsure = Boolean(ask);
    },
    linked: function () {
      var code = startRoom;
      startRoom = null;
      return code;
    },
    stored: stored,
    join: join,
    send: send,
    leave: leave,
    share: share,
    enterCode: enterCode,
    prompt: function () {
      return prompted;
    },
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
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_tables", version: 4 });
})();
