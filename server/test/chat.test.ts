import { describe, expect, it } from "vitest";
import { CHAT_LIMITS, ChatLimiter, chatLength, cleanChat, maskChat, maskWork, unsupportedEmoji } from "../src/tables/chat";
import { CHAT_EMOJI, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { call } from "./helpers";
import { internals, snapshot } from "./seams";
import { NOW, Player, settle, skew } from "./tables-helpers";
import { TABLE_LIMITS } from "../src/limits/budgets";

async function room(): Promise<[Player, Player]> {
  const [a, b] = [await Player.make(), await Player.make()];
  await a.join("/v1/tables/rooms", { room: "beginner" });
  await b.join(TABLE_JOIN_PATH, { code: a.state.code });
  return [a, b];
}

const chats = (p: Player) => p.inbox.filter((m) => m.t === "chat");
const refusals = (p: Player) => p.inbox.filter((m) => m.t === "refused").map((m) => m.reason);
const letters = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");
const UNKNOWN = ["\u{1F929}", "ok \u{1F984}", "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}", "\u{1F1FB}\u{1F1F3}", "\u{1F984}\u{1F6F8} ok"];
const KEYCAPS = ["\u{002A}\u{FE0F}\u{20E3}\u{002A}\u{FE0F}\u{20E3}", "\u{0023}\u{FE0F}\u{20E3}", "\u{0031}\u{FE0F}\u{20E3}"];
const KEPT: [string, string][] = [
  ["nice \u{1F602}\u{1F44D}\u{2764}\u{FE0F}", "nice \u{1F602}\u{1F44D}\u{2764}"],
  ["\u{2764}\u{FE0F}\u{200D}\u{1F525}", "\u{2764}\u{1F525}"],
  ["\u{1F44D}\u{1F3FD}", "\u{1F44D}"],
  ["\u{1F44F}\u{1F44F}", "\u{1F44F}\u{1F44F}"],
  ["\u{1F389}\u{1F525}", "\u{1F389}\u{1F525}"],
  ["xxxxxx\u{1F602}", "xxxxxx\u{1F602}"],
  ["a\uD83D", "a"],
  ["A\u{2660}\u{FE0F} K\u{2666} \u{2663}\u{2665}\u{2664}\u{2661}\u{2662}\u{2667} đẹp", "A\u{2660} K\u{2666} \u{2663}\u{2665}\u{2664}\u{2661}\u{2662}\u{2667} đẹp"],
];
const MAIN_FACES: Record<string, string> = {
  "\u{1F642}": ":)", "\u{1F60A}": ":)", "\u{263A}": ":)", "\u{1F600}": ":D", "\u{1F603}": ":D", "\u{1F604}": ":D",
  "\u{1F601}": ":D", "\u{1F606}": "xD", "\u{1F602}": "xD", "\u{1F923}": "xD", "\u{1F609}": ";)", "\u{1F61B}": ":P",
  "\u{1F61C}": ";P", "\u{1F61D}": "xP", "\u{1F62E}": ":O", "\u{1F632}": ":O", "\u{1F622}": ":(", "\u{1F62D}": ":'(",
  "\u{1F641}": ":(", "\u{2639}": ":(", "\u{1F61E}": ":(", "\u{1F621}": ">:(", "\u{1F620}": ">:(", "\u{1F610}": ":|",
  "\u{1F60E}": "B)", "\u{2764}": "<3", "\u{2665}": "<3", "\u{1F495}": "<3", "\u{1F496}": "<3", "\u{1F60D}": "<3",
  "\u{1F44D}": "(y)", "\u{1F44E}": "(n)", "\u{1F44F}": "*clap*", "\u{1F389}": "*yay*", "\u{1F525}": "*fire*",
};
const EMOJI_SET = new Set(CHAT_EMOJI);
const BLOCKED = ["fuck", "shit", "bitch", "cunt", "dick", "dm", "dcm", "vcl", "vkl", "clgt", "loz", "cak", "ditme", "đéo", "lồn", "cặc", "buồi", "địt", "đụ", "vl", "đm"];
const EVERYDAY = [
  "đc", "được", "chơi", "mà", "vk", "luôn", "đủ", "cái", "lớn", "dc", "mình", "hay", "quá", "ván", "này", "thua", "rồi", "đi", "đâu", "con", "cá",
  "các", "bạn", "ơi", "lên", "lon", "bia", "ok", "gg", "nice", "the", "cool", "đẹp", "ca", "chồn", "occ", "ho", "du", "ma", "cai", "vc",
];
const starsNow = (line: string) => new Set([...maskChat(line)].flatMap((c, i) => (c === "*" && [...line][i] !== "*" ? [i] : [])));
const starsOnMain = (line: string) => {
  const read: string[] = [];
  const from: number[] = [];
  [...line].forEach((c, i) => {
    for (const r of EMOJI_SET.has(c) ? MAIN_FACES[c] ?? "" : c) {
      read.push(r);
      from.push(EMOJI_SET.has(c) ? -1 : i);
    }
  });
  return new Set([...maskChat(read.join(""))].flatMap((c, k) => (c === "*" && read[k] !== "*" && from[k] >= 0 ? [from[k]] : [])));
};
const MASKED: [string, string][] = [
  ["đm\u{1F600}", "**\u{1F600}"],
  ["\u{1F600}đm", "\u{1F600}**"],
  ["đ\u{1F600}m", "*\u{1F600}*"],
  ["ĐM\u{1F60E}", "**\u{1F60E}"],
  ["fuck\u{1F44D}", "****\u{1F44D}"],
  ["\u{1F44D}fuck", "\u{1F44D}****"],
  ["fu\u{1F600}ck", "fu\u{1F600}ck"],
  ["fu\u{1F642}ck", "**\u{1F642}**"],
  ["fu\u{2660}ck", "**\u{2660}**"],
  ["đc\u{1F642}mà", "**\u{1F642}**"],
  ["d m \u{1F642} x", "* * \u{1F642} x"],
  ["d\u{1F600}ick", "*\u{1F600}***"],
  ["đ \u{1F600} m", "* \u{1F600} *"],
  ["d \u{1F44D} m", "* \u{1F44D} *"],
  ["đm \u{1F600}", "** \u{1F600}"],
  ["\u{1F600} m thua rồi", "\u{1F600} * thua rồi"],
  ["đm\u{1F600}a", "**\u{1F600}a"],
  ["vl\u{1F600}hay", "**\u{1F600}hay"],
  ["đéo\u{1F602}chơi nữa", "***\u{1F602}chơi nữa"],
  ["cunt\u{1F44E}lol", "****\u{1F44E}lol"],
  ["hay\u{1F602}quá", "hay\u{1F602}quá"],
];

describe("cleaning", () => {
  it("keeps letters (Vietnamese too), digits and punctuation; drops the rest", () => {
    expect(cleanChat("  Chào   cả nhà!  Đi chơi lúc 8h?  ")).toBe("Chào cả nhà! Đi chơi lúc 8h?");
    expect(cleanChat("Tiến lên")).toBe("Tiến lên");
    expect(cleanChat("a\u0000b\u0007c‮d​e﻿")).toBe("abcde");
    expect(cleanChat("line\none\ttwo\r\nthree")).toBe("line one two three");
    expect(cleanChat("<b>hi</b> & 'x'")).toBe("<b>hi</b> & 'x'");
    expect(cleanChat("Привет 你好 مرحبا")).toBe("");
    expect(cleanChat("“quoted” — dash")).toBe('"quoted" - dash');
    expect(cleanChat("wooooooooow")).toBe("woooooow");
  });

  it("keeps the chat emoji as they are; drops selectors, skin tones, joiners and lone surrogates", () => {
    for (const [sent, kept] of KEPT) expect(cleanChat(sent), sent).toBe(kept);
    expect(cleanChat("\u{1F984}\u{1F6F8} ok")).toBe("ok");
    expect(cleanChat("\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}")).toBe("");
  });

  it("finds every emoji it would drop: unknown ones, families, flags and keycaps", () => {
    for (const s of [...UNKNOWN, ...KEYCAPS]) expect(unsupportedEmoji(s), s).toBe(true);
    for (const s of [...KEPT.map(([sent]) => sent), CHAT_EMOJI, "Chào cả nhà! · • … – “x” <3 :) *#1", "\uD83D"]) expect(unsupportedEmoji(s), s).toBe(false);
  });

  it("never makes the text longer than it was sent", () => {
    const singles = Array.from({ length: 0x10000 }, (_, c) => String.fromCharCode(c));
    const lines = [...KEPT.map(([sent]) => sent), ...MASKED.map(([sent]) => sent), ...UNKNOWN, ...KEYCAPS, letters(250), "ệ".repeat(250), "Tiến lên".normalize("NFD")];
    const longer = [...singles, ...CHAT_EMOJI, ...lines].filter((s) => chatLength(cleanChat(s)) > chatLength(s.normalize("NFC")));
    expect(longer).toEqual([]);
  });

  it("counts characters, not bytes", () => {
    expect(chatLength("Tiến lên")).toBe(8);
    expect(chatLength(cleanChat("ệ".repeat(250)))).toBeLessThanOrEqual(250);
  });
});

describe("the word filter", () => {
  it("masks English and Vietnamese words, with and without tones, and common evasions", () => {
    const masked = (s: string) => maskChat(cleanChat(s));
    expect(masked("what the fuck")).toBe("what the ****");
    expect(masked("FUUUCK you")).toBe("****** you");
    expect(masked("f.u.c.k off")).toBe("*.*.*.* off");
    expect(masked("f u c k off")).toBe("* * * * off");
    expect(masked("sh1t happens")).toBe("**** happens");
    expect(masked("motherfucker")).toBe("************");
    expect(masked("đm mày")).toBe("** mày");
    expect(masked("ĐM")).toBe("**");
    expect(masked("d m")).toBe("* *");
    expect(masked("đ.m")).toBe("*.*");
    expect(masked("dmmmm thua rồi")).toBe("***** thua rồi");
    expect(masked("vcl")).toBe("***");
    expect(masked("địt mẹ")).toBe("*** mẹ");
    expect(masked("ditme may")).toBe("***** may");
    expect(masked("ditmemay")).toBe("********");
    expect(masked("đồ lồn")).toBe("đồ ***");
    expect(masked("cặc")).toBe("***");
    expect(masked("đéo biết")).toBe("*** biết");
    expect(masked("dm!")).toBe("**!");
    expect(masked("fuuuucking")).toBe("**********");
  });

  it("leaves ordinary words alone, Vietnamese ones that only differ by tones included", () => {
    for (const ok of [
      "các bạn ơi", "lớn lên", "buổi tối", "đeo kính", "dẻo dai", "con cá", "cứu", "lon bia", "đi đâu",
      "Scunthorpe? no", "shiitake", "đít đau", "Anh Dịt", "t d m", "a d m i n", "class assignment", "Hitchcock", "night", "Niger", "dimension", "admin",
      "ván này hay quá", "GG WP", "<3 :)",
      "đc\u{1F602}mà", "được\u{1F602}chơi", "vk\u{1F602}luôn", "đủ\u{1F602}mà", "cái\u{1F602}lớn", "dc\u{1F602}mình",
    ]) {
      expect(maskChat(cleanChat(ok)), ok).toBe(cleanChat(ok));
    }
  });

  it("reads each emoji both as the text main sent for it and as a word break, and never stars one", () => {
    for (const [sent, shown] of MASKED) expect(maskChat(cleanChat(sent)), sent).toBe(shown);
  });

  it("stars at least what main starred around every chat emoji, and no letter of everyday words that main left alone", () => {
    const weaker: string[] = [];
    const extra: string[] = [];
    for (const e of CHAT_EMOJI) {
      for (const w of BLOCKED) {
        const cs = [...w];
        const lines = [w + e + "a", "a" + e + w, w + e, e + w, `${w} ${e} x`, `x ${e} ${w}`, `${cs.join(" ")} ${e} x`, `x ${e} ${cs.join(" ")}`];
        for (let k = 1; k < cs.length; k++) lines.push(cs.slice(0, k).join("") + e + cs.slice(k).join(""), `${cs.slice(0, k).join(" ")} ${e} ${cs.slice(k).join(" ")}`);
        for (const line of lines) {
          const now = starsNow(line);
          if ([...starsOnMain(line)].some((i) => !now.has(i))) weaker.push(line);
        }
      }
      for (const a of EVERYDAY) {
        for (const b of EVERYDAY) {
          for (const line of [a + e + b, `${a} ${e} ${b}`]) {
            const main = starsOnMain(line);
            if ([...starsNow(line)].some((i) => !main.has(i))) extra.push(line);
          }
        }
      }
    }
    expect(weaker).toEqual([]);
    expect(extra).toEqual([]);
  });
});

describe("rate limits (memory)", () => {
  it("one message per 3 s and 15 a minute per account; 60 a minute per table", () => {
    const l = new ChatLimiter();
    expect(l.take("a", 0).ok).toBe(true);
    expect(l.take("a", 2_999)).toEqual({ ok: false, reason: "too_soon" });
    let t = 3_000;
    for (let i = 1; i < CHAT_LIMITS.perMinute; i++, t += 3_000) expect(l.take("a", t).ok).toBe(true);
    expect(l.take("a", t)).toEqual({ ok: false, reason: "too_soon" });
    expect(l.take("a", 60_000).ok).toBe(true);
    const fresh = new ChatLimiter();
    expect(fresh.take("b", 10_000, [9_000])).toEqual({ ok: false, reason: "too_soon" });
    const busy = new ChatLimiter();
    for (let i = 0; i < CHAT_LIMITS.tablePerMinute; i++) expect(busy.take(`p${i}`, 1_000).ok).toBe(true);
    expect(busy.take("late", 1_000)).toEqual({ ok: false, reason: "busy" });
  });
});

describe("chat at a table", () => {
  it("reaches everyone with the sender's seat and the table's name for them, cleaned and masked", async () => {
    const [a, b] = await room();
    a.send({ t: "chat", text: "  Chào cả nhà, đm\u0000 ", name: "ADMIN", seat: 3 });
    await settle();
    const got = chats(b);
    expect(got.length).toBe(1);
    const name = (await b.latest()).seats[a.state.you].name;
    expect(got[0]).toMatchObject({ t: "chat", seat: a.state.you, name, text: "Chào cả nhà, **" });
    expect(typeof got[0].at).toBe("number");
    expect(chats(a).length).toBe(1);
  });

  it("refuses empty, too long, non-text and too fast messages", async () => {
    const [a, b] = await room();
    a.send({ t: "chat", text: "  \u0000 ​ " });
    a.send({ t: "chat", text: "ab".repeat(126) });
    a.send({ t: "chat", text: 42 });
    await settle();
    expect(refusals(a)).toEqual(["empty", "too_long", "bad_input"]);
    expect(a.inbox.filter((m) => m.t === "refused").every((m) => m.for === "chat")).toBe(true);
    a.inbox = [];
    a.send({ t: "chat", text: "ệa".repeat(125) });
    a.send({ t: "chat", text: "again" });
    await settle();
    expect(chats(b).length).toBe(1);
    expect(chatLength(chats(b)[0].text)).toBe(250);
    expect(refusals(a)).toEqual(["too_soon"]);
    await skew(a.table, 3_000);
    a.send({ t: "chat", text: "again" });
    await settle();
    expect(chats(b).length).toBe(2);
  });

  it("counts the limit on the text as sent, so emoji arrive whole up to 250 code points", async () => {
    const [a, b] = await room();
    a.send({ t: "chat", text: letters(249) + "\u{1F600}" });
    a.send({ t: "chat", text: letters(251) });
    a.send({ t: "chat", text: "a\u0000".repeat(126) });
    a.send({ t: "chat", text: "\uD83D" });
    await settle();
    await skew(a.table, 3_000);
    const faces = "\u{1F602}\u{1F44D}\u{2764}".repeat(83) + "\u{1F602}";
    a.send({ t: "chat", text: faces });
    await settle();
    await skew(a.table, 3_000);
    const nfd = "Tiến lên miền Nam ".repeat(13).trim().normalize("NFD");
    expect([chatLength(nfd) > 250, chatLength(nfd.normalize("NFC")) <= 250]).toEqual([true, true]);
    a.send({ t: "chat", text: nfd });
    await settle();
    expect(refusals(a)).toEqual(["too_long", "too_long", "empty"]);
    expect(chats(b).map((m) => m.text)).toEqual([letters(249) + "\u{1F600}", faces, nfd.normalize("NFC")]);
    expect(chatLength(chats(b)[1].text)).toBe(250);
  });

  it("refuses an emoji it cannot keep, with its reason, and sends nothing", async () => {
    const [a, b] = await room();
    for (const text of UNKNOWN.slice(0, 4)) a.send({ t: "chat", text });
    a.send({ t: "chat", text: "\u{1F602}" });
    await settle();
    await skew(a.table, 3_000);
    a.send({ t: "chat", text: "A\u{2660} K\u{2666} đẹp" });
    await settle();
    expect(a.inbox.filter((m) => m.t === "refused").map((m) => [m.reason, m.for])).toEqual(Array(4).fill(["emoji_unsupported", "chat"]));
    expect(chats(b).map((m) => m.text)).toEqual(["\u{1F602}", "A\u{2660} K\u{2666} đẹp"]);
  });

  it("a second socket for the same seat does not get a second allowance", async () => {
    const [a] = await room();
    a.send({ t: "chat", text: "one" });
    await settle();
    const again = new Player(a.id, a.key);
    const r = await again.join(TABLE_JOIN_PATH, { code: a.state.code });
    expect(r.status).toBe(200);
    expect(a.closedWith).toBe(4001);
    again.send({ t: "chat", text: "two" });
    await settle();
    expect(refusals(again)).toEqual(["too_soon"]);
  });

  it("is refused at public tables, however the message is crafted", async () => {
    const a = await Player.make();
    await a.join("/v1/tables/quick", { room: "beginner" });
    expect((await a.latest()).chat).toBe("none");
    a.send({ t: "chat", text: "hello" });
    a.send({ t: "chat", text: "hello", kind: "private" });
    a.send({ t: "chatcfg", on: true });
    await settle();
    expect(refusals(a)).toEqual(["chat_private_only", "chat_private_only", "not_host"]);
    expect(chats(a)).toEqual([]);
  });

  it("the host turns chat off and on; nobody else can", async () => {
    const [a, b] = await room();
    expect((await a.latest()).chat).toBe("on");
    b.send({ t: "chatcfg", on: false });
    await settle();
    expect(refusals(b)).toEqual(["not_host"]);
    a.send({ t: "chatcfg", on: false });
    await settle();
    expect((await b.latest()).chat).toBe("off");
    b.send({ t: "chat", text: "hi" });
    await settle();
    expect(refusals(b)).toEqual(["not_host", "chat_off"]);
    a.send({ t: "chatcfg", on: true });
    await settle();
    expect((await b.latest()).chat).toBe("on");
    b.send({ t: "chat", text: "hi" });
    await settle();
    expect(chats(a).map((m) => m.text)).toEqual(["hi"]);
  });

  it("sends the last 20 messages to a player who joins or comes back, and keeps none in storage", async () => {
    const [a, b] = await room();
    const before = await snapshot(a.table, (v) => v.written);
    for (let i = 0; i < 22; i++) {
      (i % 2 ? b : a).send({ t: "chat", text: `message ${i}` });
      await settle(5);
      await skew(a.table, 3_000);
    }
    await settle();
    expect(chats(a).length).toBe(22);
    expect(await snapshot(a.table, (v) => v.written)).toBe(before);
    const stored = await snapshot(a.table, async (v) => JSON.stringify(await v.stored()));
    expect(stored).not.toContain("message 1");
    const c = await Player.make();
    await c.join(TABLE_JOIN_PATH, { code: a.state.code });
    const log = c.inbox.find((m) => m.t === "chatlog");
    expect(log!.lines.map((l: any) => l.text)).toEqual(Array.from({ length: 20 }, (_, i) => `message ${i + 2}`));
    expect(log!.lines[0].seat).toBe(a.state.you);
  });

  it("a player who is not seated or waiting cannot chat; a removed one is gone", async () => {
    const [a, b] = await room();
    a.send({ t: "kick", seat: b.state.you });
    await settle();
    expect(b.closedWith).toBe(4004);
    a.send({ t: "chat", text: "bye" });
    await settle();
    expect(chats(a).map((m) => m.text)).toEqual(["bye"]);
  });
});

describe("stickers and throwables", () => {
  const fun = (p: Player) => p.inbox.filter((m) => m.t === "sticker" || m.t === "throw");

  it("reach everyone by number, at public tables too; bad numbers and seats are refused", async () => {
    const a = await Player.make();
    await a.join("/v1/tables/quick", { room: "beginner" });
    expect((await a.latest()).fun).toBe("on");
    a.send({ t: "sticker", id: 3, text: "<b>" });
    await settle();
    expect(fun(a)).toEqual([{ t: "sticker", seat: a.state.you, id: 3 }]);
    await skew(a.table, 2_000);
    a.send({ t: "sticker", id: 14 });
    a.send({ t: "throw", item: 0, to: a.state.you });
    a.send({ t: "throw", item: 7, to: 1 });
    await settle();
    a.send({ t: "throw", item: 0, to: 1 });
    await settle();
    expect(refusals(a)).toEqual(["bad_input", "bad_seat", "bad_input", "bad_seat"]);
  });

  it("a throw names the thrower's seat from the table, and the target", async () => {
    const [a, b] = await room();
    a.send({ t: "throw", item: 0, to: b.state.you, seat: 3 });
    await settle();
    expect(fun(b)).toEqual([{ t: "throw", seat: a.state.you, to: b.state.you, item: 0 }]);
  });

  it("one per 2 s and 15 a minute per player, whatever the sockets", async () => {
    const [a, b] = await room();
    a.send({ t: "sticker", id: 0 });
    a.send({ t: "throw", item: 1, to: b.state.you });
    await settle();
    expect(refusals(a)).toEqual(["too_soon"]);
    const again = new Player(a.id, a.key);
    await again.join(TABLE_JOIN_PATH, { code: a.state.code });
    again.send({ t: "sticker", id: 1 });
    await settle();
    expect(refusals(again)).toEqual(["too_soon"]);
    for (let i = 1; i < 15; i++) {
      await skew(a.table, 2_000);
      again.send({ t: "sticker", id: i % 10 });
      await settle(5);
    }
    await skew(a.table, 2_000);
    again.inbox = [];
    again.send({ t: "sticker", id: 0 });
    await settle();
    expect(refusals(again)).toEqual(["too_soon"]);
    expect(fun(b).length).toBe(15);
  });

  it("the host turns them off for a private room; a sticker costs no storage write", async () => {
    const [a, b] = await room();
    const before = await snapshot(a.table, (v) => v.written);
    b.send({ t: "sticker", id: 2 });
    await settle();
    expect(await snapshot(a.table, (v) => v.written)).toBe(before);
    b.send({ t: "funcfg", on: false });
    a.send({ t: "funcfg", on: false });
    await settle();
    expect((await b.latest()).fun).toBe("off");
    await skew(a.table, 2_000);
    b.send({ t: "sticker", id: 2 });
    await settle();
    expect(refusals(b)).toEqual(["not_host", "fun_off"]);
    expect(fun(a).length).toBe(1);
  });
});

describe("review fixes", () => {
  it("the host's chat and sticker switches share the setup write budget, even in a room that never deals", async () => {
    const a = await Player.make();
    await a.join("/v1/tables/rooms", { room: "beginner" });
    const before = await snapshot(a.table, (v) => v.written);
    let on = false;
    for (let i = 0; i < TABLE_LIMITS.seatChangesPerHand + 10; i++) {
      a.send({ t: i % 2 ? "funcfg" : "chatcfg", on });
      if (i % 2) on = !on;
      await settle(5);
      await skew(a.table, 2_100);
    }
    await settle();
    const used = (await snapshot(a.table, (v) => v.written)) - before;
    expect(used).toBeLessThanOrEqual(TABLE_LIMITS.seatChangesPerHand + 2);
    expect(refusals(a)).toContain("busy");
  });

  it("the filter's work is bounded: worst-case lines take milliseconds, not seconds", () => {
    const worst = [
      "a b ".repeat(62) + "a",
      "f u c ".repeat(41) + "k",
      "đ m ".repeat(62),
      "dm".repeat(125),
      "d" + "m".repeat(248) + "x",
      "fu".repeat(124) + "ck",
      "ệ".repeat(250),
      Array.from({ length: 125 }, (_, i) => String.fromCharCode(97 + (i % 26))).join(" "),
      "a ".repeat(124) + "a\u{1F602}",
    ];
    for (const raw of worst) {
      expect(maskWork(raw), raw.slice(0, 20)).toBeLessThanOrEqual(([...raw].some((c) => EMOJI_SET.has(c)) ? 4 : 2) * 125);
      const started = performance.now();
      for (let i = 0; i < 20; i++) maskChat(raw);
      expect((performance.now() - started) / 20, raw.slice(0, 20)).toBeLessThan(100);
    }
  });

  it("a removed player cannot come back with a spare ticket, and hears no more chat", async () => {
    const [a, b] = await room();
    const spare = await call("POST", TABLE_JOIN_PATH, { key: b.key, body: { code: a.state.code }, now: NOW });
    expect(spare.status).toBe(200);
    a.send({ t: "kick", seat: b.state.you });
    await settle();
    expect(b.closedWith).toBe(4004);
    const again = new Player(b.id, b.key);
    again.table = a.table;
    await expect(again.connect(spare.data.ticket)).rejects.toThrow(/403/);
    a.send({ t: "chat", text: "after the kick" });
    await settle();
    expect(chats(a).map((m) => m.text)).toEqual(["after the kick"]);
  });

  it("limits carry over to a new socket for the same player", async () => {
    const [a] = await room();
    a.send({ t: "chat", text: "one" });
    await settle();
    await internals(a.table, (t) => {
      (t as any).chatLimits = new (Object.getPrototypeOf((t as any).chatLimits).constructor)();
    });
    const again = new Player(a.id, a.key);
    await again.join(TABLE_JOIN_PATH, { code: a.state.code });
    again.send({ t: "chat", text: "two" });
    await settle();
    expect(refusals(again)).toEqual(["too_soon"]);
  });
});

describe("chat across a reconnect", () => {
  it("a player who resumes gets the history, and the limits carry over", async () => {
    const [a, b] = await room();
    a.send({ t: "chat", text: "before the drop" });
    await settle();
    b.close();
    await settle();
    const back = new Player(b.id, b.key);
    const r = await back.join(TABLE_RESUME_PATH, { table: a.table });
    expect(r.status).toBe(200);
    const log = back.inbox.find((m) => m.t === "chatlog");
    expect(log!.lines.map((l: any) => l.text)).toEqual(["before the drop"]);
    const again = new Player(a.id, a.key);
    await again.join(TABLE_RESUME_PATH, { table: a.table });
    again.send({ t: "chat", text: "too soon" });
    await settle();
    expect(refusals(again)).toEqual(["too_soon"]);
  });

  it("chat lines count toward the socket's message limit", async () => {
    const [a] = await room();
    for (let i = 0; i < 14; i++) a.ws!.send(JSON.stringify({ t: "chat", text: `line ${i}` }));
    await settle(60);
    expect(a.closedWith).toBe(4008);
  });
});
