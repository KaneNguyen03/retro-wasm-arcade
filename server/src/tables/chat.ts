import { CHAT_EMOJI, CHAT_MARKS, CHAT_MAX_CHARS, NAME_LETTERS } from "../gen/proto";

export const CHAT_LIMITS = {
  maxChars: CHAT_MAX_CHARS,
  gapMs: 3_000,
  perMinute: 15,
  tablePerMinute: 60,
  history: 20,
};

const MAPPED: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "“": '"', "”": '"', "„": '"', "«": '"', "»": '"', "—": "-", "―": "-",
  "−": "-", "‐": "-", "‑": "-",
};

const EMOJI = new Set(CHAT_EMOJI);
const PICTOGRAPH = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{20E3}]/u;

function allowed(ch: string): boolean {
  if (ch.length === 1) {
    const c = ch.charCodeAt(0);
    if (c >= 0x20 && c <= 0x7e) return true;
  }
  return NAME_LETTERS.includes(ch) || CHAT_MARKS.includes(ch) || EMOJI.has(ch);
}

/** Whether the NFC text holds an emoji, a flag or a keycap other than `CHAT_EMOJI`: the table refuses it. */
export function unsupportedEmoji(raw: string): boolean {
  return [...raw.normalize("NFC")].some((ch) => !allowed(ch) && PICTOGRAPH.test(ch));
}

/**
 * The text as the table may send it: NFC; curly quotes and dashes made
 * ASCII; the chat emoji (`CHAT_EMOJI`) kept as they are; any whitespace a
 * single space; every other emoji and every control, format, bidi or other
 * character outside the safe set dropped; a run of one character kept to
 * six; trimmed. It never makes the text longer, so the caller checks the
 * limit on the text as sent.
 */
export function cleanChat(raw: string): string {
  let out = "";
  let run = 0;
  let last = "";
  for (const ch of String(raw).normalize("NFC")) {
    let piece: string;
    if (/\s/u.test(ch)) piece = " ";
    else if (MAPPED[ch] !== undefined) piece = MAPPED[ch];
    else if (allowed(ch)) piece = ch;
    else continue;
    for (const c of piece) {
      if (c === " " && (out === "" || last === " ")) continue;
      run = c === last ? run + 1 : 1;
      last = c;
      if (run > 6) continue;
      out += c;
    }
  }
  return out.trimEnd();
}

/** Length in characters (code points), as the limit counts it. */
export function chatLength(s: string): number {
  return [...s].length;
}


const PLAIN_WORDS = [
  "fuck", "fck", "fuk", "fuq", "stfu", "shit", "sht", "dick", "cock", "cunt", "bitch", "slut", "whore",
  "fag", "faggot", "nigger", "nigga", "retard", "twat", "wanker", "pussy",
  "dm", "dcm", "dkm", "dmm", "cmm", "cmn", "clm", "clmm", "vl", "vcl", "vkl", "vcc", "vleu", "ditme", "ditmemay",
  "dume", "duma", "dmay", "loz", "cak", "clgt", "cailon", "concac", "occho",
];
const PLAIN_PARTS = [
  "fuck", "shit", "bitch", "nigger", "nigga", "faggot", "whore", "ditme", "ditmia", "dume", "cailon", "concac",
  "occho", "clgt", "dcm", "vcl", "vkl",
];
const EXACT_WORDS = ["đụ", "đĩ", "đéo", "cứt", "lồn", "cặc", "buồi", "địt", "đjt"];
const EXACT_PARTS = ["lồn", "cặc", "buồi", "địt", "đụmá", "đụmẹ", "đéomẹ"];

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };

function plain(word: string): string {
  let out = "";
  for (const ch of word.toLowerCase()) {
    const c = LEET[ch] ?? ch;
    out += c.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");
  }
  return out;
}

function stretch(word: string): RegExp {
  const runs = word.match(/(.)\1*/gu) ?? [];
  const body = runs.map((r) => {
    const c = [...r][0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const n = [...r].length;
    return n === 1 ? `${c}+` : `${c}{${n},}`;
  }).join("");
  return new RegExp(`^${body}$`, "u");
}

function squeeze(word: string): string {
  return word.replace(/(.)\1{2,}/gu, "$1");
}

const PLAIN_WORD_RE = PLAIN_WORDS.map((w) => stretch(w));
const EXACT_WORD_RE = EXACT_WORDS.map((w) => stretch(w.normalize("NFC")));

function wordChar(c: string): boolean {
  return /[\p{L}\p{N}]/u.test(c) || c in LEET;
}

function blocked(core: string): boolean {
  if (core.length === 0) return false;
  const exact = core.toLowerCase().normalize("NFC");
  const p = plain(core);
  const [ps, es] = [squeeze(p), squeeze(exact)];
  return (
    PLAIN_WORD_RE.some((r) => r.test(p)) ||
    PLAIN_PARTS.some((part) => ps.includes(part)) ||
    EXACT_WORD_RE.some((r) => r.test(exact)) ||
    EXACT_PARTS.some((part) => es.includes(part.normalize("NFC")))
  );
}

/** The text with every blocked word's letters replaced by `*` (same length). */
export function maskChat(text: string): string {
  return mask(text).text;
}

/** How many words `maskChat` checks for `text`: its work, bounded per message. */
export function maskWork(text: string): number {
  return mask(text).checks;
}

const EMOJI_AS_TEXT: Record<string, string> = {
  "🙂": ":)", "😊": ":)", "☺": ":)", "😀": ":D", "😃": ":D", "😄": ":D", "😁": ":D", "😆": "xD",
  "😂": "xD", "🤣": "xD", "😉": ";)", "😛": ":P", "😜": ";P", "😝": "xP", "😮": ":O", "😲": ":O",
  "😢": ":(", "😭": ":'(", "🙁": ":(", "☹": ":(", "😞": ":(", "😡": ">:(", "😠": ">:(", "😐": ":|",
  "😎": "B)", "❤": "<3", "♥": "<3", "💕": "<3", "💖": "<3", "😍": "<3", "👍": "(y)", "👎": "(n)",
  "👏": "*clap*", "🎉": "*yay*", "🔥": "*fire*",
};

function mask(text: string): { text: string; checks: number } {
  const chars = [...text];
  const hide = new Set<number>();
  let checks = hideWords(chars, (c) => c === " " || EMOJI.has(c), (i) => hide.add(i));
  if (chars.some((c) => EMOJI.has(c))) {
    const read: string[] = [];
    const from: number[] = [];
    chars.forEach((c, i) => {
      for (const r of EMOJI.has(c) ? EMOJI_AS_TEXT[c] ?? "" : c) {
        read.push(r);
        from.push(EMOJI.has(c) ? -1 : i);
      }
    });
    checks += hideWords(read, (c) => c === " ", (k) => from[k] >= 0 && hide.add(from[k]));
  }
  return { text: chars.map((c, i) => (hide.has(i) ? "*" : c)).join(""), checks };
}

function hideWords(chars: string[], ends: (c: string) => boolean, hide: (i: number) => unknown): number {
  let checks = 0;
  const check = (core: string) => {
    if (core.length > 0) checks += 1;
    return blocked(core);
  };
  const tokens: { idx: number[]; core: string }[] = [];
  let cur: number[] = [];
  const flush = () => {
    if (cur.length) {
      const idx = cur.filter((i) => wordChar(chars[i]));
      while (idx.length && "!@$".includes(chars[idx[idx.length - 1]])) idx.pop();
      while (idx.length && "!@$".includes(chars[idx[0]])) idx.shift();
      tokens.push({ idx, core: idx.map((i) => chars[i]).join("") });
    }
    cur = [];
  };
  chars.forEach((c, i) => (ends(c) ? flush() : cur.push(i)));
  flush();
  tokens.forEach((t) => {
    if (check(t.core)) t.idx.forEach((i) => hide(i));
  });
  for (let a = 0; a < tokens.length; ) {
    let b = a;
    while (b < tokens.length && [...tokens[b].core].length === 1) b++;
    if (b - a >= 2) {
      const run = tokens.slice(a, b);
      if (check(run.map((t) => t.core).join(""))) run.forEach((t) => t.idx.forEach((k) => hide(k)));
    }
    a = Math.max(b, a + 1);
  }
  return checks;
}


export interface ChatLine {
  seat: number;
  name: string;
  text: string;
  at: number;
}

/**
 * Message times by account and for the whole table (memory only). The page
 * cannot get round them with more sockets: one account has one socket at a
 * table (a new one closes the old), the count is by account, and the
 * socket's own copy (its attachment, which survives hibernation without a
 * storage write) is merged in, so a table that slept still remembers.
 */
export class ChatLimiter {
  private byAccount = new Map<string, number[]>();
  private table: number[] = [];

  constructor(private limits: { gapMs: number; perMinute: number; tablePerMinute: number } = CHAT_LIMITS) {}

  take(account: string, now: number, prior: number[] = []): { ok: true; times: number[] } | { ok: false; reason: "too_soon" | "busy" } {
    const recent = (xs: number[]) => xs.filter((t) => Number.isFinite(t) && now - t < 60_000 && t <= now);
    const mine = [...new Set([...recent(this.byAccount.get(account) ?? []), ...recent(prior)])].sort((a, b) => a - b);
    this.table = recent(this.table);
    const last = mine[mine.length - 1];
    if ((last !== undefined && now - last < this.limits.gapMs) || mine.length >= this.limits.perMinute) {
      return { ok: false, reason: "too_soon" };
    }
    if (this.table.length >= this.limits.tablePerMinute) return { ok: false, reason: "busy" };
    mine.push(now);
    this.table.push(now);
    this.byAccount.set(account, mine);
    return { ok: true, times: mine };
  }
}


export { STICKERS, THROWABLES } from "../gen/proto";

export const FUN_LIMITS = {
  gapMs: 2_000,
  perMinute: 15,
  tablePerMinute: 60,
};
